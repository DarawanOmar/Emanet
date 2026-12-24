import { COPY_MIN_AGENT, versionAtLeast, type CopyJobSpec } from "@/lib/agent-protocol";
import { withDatabases } from "@/lib/databases";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { newestBackups } from "@/lib/server/newest";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import { downloadFor } from "@/lib/server/restore";

/**
 * Policies that keep every backup in more than one storage. A backup run
 * uploads its file to each. When one of them has no copy of the newest backup
 * (its upload failed, the file is gone, or the storage was only just added), a
 * COPY run fetches a good copy and uploads it there. The backup itself isn't
 * made again.
 */

const COPY_ATTEMPTS = 3;
/** Wait after the 1st and the 2nd failed copy. */
const COPY_DELAYS_MS = [15 * 60_000, 2 * 60 * 60_000];

/** The newest backup of each policy with extra storages (of each database, if it has them all), and which of its storages have no copy of it. */
async function lackingCopies() {
  const storage = { select: { id: true, name: true, status: true } } as const;
  const policies = await db.backupPolicy.findMany({
    where: { paused: false, extraStorages: { some: {} } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      storage,
      extraStorages: { orderBy: { position: "asc" }, select: { storage } },
      server: {
        select: {
          id: true,
          agentVersion: true,
          lastSeenAt: true,
          credentials: { where: { revokedAt: null }, take: 1, select: { id: true } },
          jobs: { where: { status: { in: [...ACTIVE_STATUSES] } }, take: 1, select: { id: true } },
        },
      },
    },
  });
  const backups = (await newestBackups(policies.map((policy) => policy.id))).filter((backup) => backup.jobId);
  const copies = await db.artifact.findMany({
    where: { jobId: { in: backups.map((backup) => backup.jobId!) } },
    select: { id: true, jobId: true, storageId: true, status: true, storage: { select: { status: true } }, job: { select: { cancelRequested: true } } },
  });
  return backups.flatMap((newest) => {
    const policy = policies.find((row) => row.id === newest.policyId)!;
    const mine = copies.filter((copy) => copy.jobId === newest.jobId);
    // A copy that arrived damaged, was never confirmed, or is gone from storage is made again.
    const lacking = [policy.storage, ...policy.extraStorages.map((extra) => extra.storage)].filter(
      (target) => !mine.some((copy) => copy.storageId === target.id && copy.status !== "MISMATCH" && copy.status !== "MISSING"),
    );
    return [{ policy, newest, copies: mine, lacking }];
  });
}

/** For the overview: policies whose newest backup has been without one of its copies for longer than this. */
const LATE_MS = 6 * 60 * 60_000;
export async function lateCopies(now = new Date()) {
  const late = (await lackingCopies()).filter(({ newest, lacking }) => lacking.length > 0 && now.getTime() - newest.createdAt.getTime() > LATE_MS);
  return [...new Set(late.map(({ policy }) => policy))].map((policy) => {
    const mine = late.filter((row) => row.policy === policy);
    return {
      id: policy.id,
      name: withDatabases(policy.name, mine.map(({ newest }) => newest.database)),
      storage: [...new Set(mine.flatMap(({ lacking }) => lacking.map((storage) => storage.name)))].join(", "),
    };
  });
}

/** The worker's step: queues the copies that are lacking, one per idle server. */
export async function queueMissingCopies(now = new Date()) {
  const taken = new Set<string>();
  let queued = 0;
  for (const { policy, newest, copies, lacking } of await lackingCopies()) {
    const { server } = policy;
    if (
      lacking.length === 0 ||
      taken.has(server.id) ||
      server.jobs.length > 0 ||
      server.credentials.length === 0 ||
      !server.lastSeenAt ||
      now.getTime() - server.lastSeenAt.getTime() > ONLINE_WINDOW_MS ||
      !versionAtLeast(server.agentVersion, COPY_MIN_AGENT) ||
      copies.some((copy) => copy.job?.cancelRequested) // the owner stopped it: the next backup goes to all of them again
    ) {
      continue;
    }
    const from = copies.find((copy) => copy.status === "VERIFIED" && copy.storage.status !== "FAILED");
    if (!from) continue;
    const earlier = await db.job.findMany({
      where: { kind: "COPY", policyId: policy.id, sourceArtifact: { jobId: newest.jobId } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { status: true, attempt: true, finishedAt: true, storageIds: true },
    });
    for (const target of lacking) {
      // A storage that's failing has its own alert, and is tested until it works again.
      if (target.status === "FAILED") continue;
      const attempt = nextAttempt(
        earlier.find((job) => (job.storageIds as string[] | null)?.[0] === target.id),
        now,
      );
      if (!attempt) continue; // the next storage may still get its copy
      if (await enqueueCopy({ policyId: policy.id, serverId: server.id, database: newest.database, artifactId: from.id, target, attempt })) {
        queued++;
        taken.add(server.id);
      }
      break;
    }
  }
  return queued;
}

/** Which attempt is due now, after the last copy to this storage; null: none (yet). */
function nextAttempt(last: { status: string; attempt: number; finishedAt: Date | null } | undefined, now: Date) {
  if (last?.status === "CANCELED") return null;
  if (last?.status !== "FAILED") return 1;
  if (last.attempt >= COPY_ATTEMPTS) return null;
  if (last.finishedAt && now.getTime() - last.finishedAt.getTime() < COPY_DELAYS_MS[last.attempt - 1]) return null;
  return last.attempt + 1;
}

async function enqueueCopy(options: { policyId: string; serverId: string; database: string | null; artifactId: string; target: { id: string; name: string }; attempt: number }) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM BackupPolicy WHERE id = ${options.policyId} FOR UPDATE`;
    const active = await tx.job.count({ where: { policyId: options.policyId, status: { in: [...ACTIVE_STATUSES] } } });
    if (active > 0) return false;
    const job = await tx.job.create({
      data: {
        kind: "COPY",
        trigger: "SCHEDULE",
        policyId: options.policyId,
        serverId: options.serverId,
        database: options.database,
        sourceArtifactId: options.artifactId,
        storageIds: [options.target.id],
        attempt: options.attempt,
        maxAttempts: COPY_ATTEMPTS,
      },
      select: { id: true },
    });
    await tx.jobEvent.create({
      data: { jobId: job.id, message: `Queued: the newest backup has no copy in ${options.target.name} yet. Waiting for the agent.` },
    });
    return true;
  });
}

/** Everything the agent needs to copy a backup file from one storage to the other. It is copied as it is, still encrypted. */
export async function copySpecFor(jobId: string): Promise<CopyJobSpec> {
  const job = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: { id: true, storageIds: true, policy: { select: { id: true, name: true } }, sourceArtifact: { include: { storage: true } } },
  });
  const artifact = job.sourceArtifact;
  if (!artifact || artifact.status !== "VERIFIED") throw new Error("The backup to copy is no longer available.");
  const [storageId] = (job.storageIds as string[] | null) ?? [];
  const to = storageId ? await db.storageConnection.findUnique({ where: { id: storageId }, select: { id: true, name: true } }) : null;
  if (!to) throw new Error("The storage to copy to no longer exists.");
  return {
    id: job.id,
    kind: "COPY",
    policy: job.policy,
    from: artifact.storage.name,
    to,
    artifact: {
      id: artifact.id,
      size: Number(artifact.size),
      sha256: artifact.sha256,
      format: artifact.format,
      encrypted: artifact.encrypted,
      createdAt: artifact.createdAt.toISOString(),
      partSize: artifact.partSize,
      partMd5s: artifact.partMd5s as string[],
    },
    download: await downloadFor(artifact),
  };
}
