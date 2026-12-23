import { COPY_MIN_AGENT, versionAtLeast, type CopyJobSpec } from "@/lib/agent-protocol";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import { downloadFor } from "@/lib/server/restore";

/**
 * Policies that keep every backup in two storages. A backup run uploads its
 * file to both. When one of them has no copy of the newest backup (its upload
 * failed, or the second storage was only just chosen), a COPY run fetches the
 * good copy and uploads it to the other. The backup itself isn't made again.
 */

const COPY_ATTEMPTS = 3;
/** Wait after the 1st and the 2nd failed copy. */
const COPY_DELAYS_MS = [15 * 60_000, 2 * 60 * 60_000];

/** The newest backup of each policy with two storages, and which of the two have no copy of it. */
async function newestBackups() {
  const storage = { select: { id: true, name: true, status: true } } as const;
  const policies = await db.backupPolicy.findMany({
    where: { paused: false, secondStorageId: { not: null } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      storage,
      secondStorage: storage,
      server: {
        select: {
          id: true,
          agentVersion: true,
          lastSeenAt: true,
          credentials: { where: { revokedAt: null }, take: 1, select: { id: true } },
          jobs: { where: { status: { in: [...ACTIVE_STATUSES] } }, take: 1, select: { id: true } },
        },
      },
      artifacts: {
        where: { status: "VERIFIED", jobId: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { jobId: true, createdAt: true, job: { select: { cancelRequested: true } } },
      },
    },
  });
  const jobIds = policies.flatMap((policy) => policy.artifacts.map((row) => row.jobId!));
  const copies = await db.artifact.findMany({
    where: { jobId: { in: jobIds } },
    select: { id: true, jobId: true, storageId: true, status: true, storage: { select: { status: true } } },
  });
  return policies.flatMap(({ artifacts: [newest], ...policy }) => {
    if (!newest) return [];
    const mine = copies.filter((copy) => copy.jobId === newest.jobId);
    // A copy that is on record as missing or deleted has its own story; one that arrived damaged is made again.
    const lacking = [policy.storage, policy.secondStorage!].filter(
      (target) => !mine.some((copy) => copy.storageId === target.id && copy.status !== "MISMATCH"),
    );
    return [{ policy, newest, copies: mine, lacking }];
  });
}

/** For the overview: policies whose newest backup has been in only one storage for longer than this. */
const LATE_MS = 6 * 60 * 60_000;
export async function lateCopies(now = new Date()) {
  return (await newestBackups())
    .filter(({ newest, lacking }) => lacking.length > 0 && now.getTime() - newest.createdAt.getTime() > LATE_MS)
    .map(({ policy, lacking }) => ({ id: policy.id, name: policy.name, storage: lacking[0].name }));
}

/** The worker's step: queues the copies that are lacking, one per idle server. */
export async function queueMissingCopies(now = new Date()) {
  const taken = new Set<string>();
  let queued = 0;
  for (const { policy, newest, copies, lacking } of await newestBackups()) {
    const { server } = policy;
    if (
      taken.has(server.id) ||
      server.jobs.length > 0 ||
      server.credentials.length === 0 ||
      !server.lastSeenAt ||
      now.getTime() - server.lastSeenAt.getTime() > ONLINE_WINDOW_MS ||
      !versionAtLeast(server.agentVersion, COPY_MIN_AGENT) ||
      newest.job?.cancelRequested // the owner stopped it: the next backup goes to both again
    ) {
      continue;
    }
    // A storage that's failing has its own alert, and is tested until it works again.
    const target = lacking.find((storage) => storage.status !== "FAILED");
    const from = copies.find((copy) => copy.status === "VERIFIED" && copy.storage.status !== "FAILED");
    if (!target || !from) continue;

    const earlier = await db.job.findMany({
      where: { kind: "COPY", policyId: policy.id, sourceArtifact: { jobId: newest.jobId } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { status: true, attempt: true, finishedAt: true, storageIds: true },
    });
    const last = earlier.find((job) => (job.storageIds as string[] | null)?.[0] === target.id);
    let attempt = 1;
    if (last?.status === "CANCELED") continue;
    if (last?.status === "FAILED") {
      if (last.attempt >= COPY_ATTEMPTS) continue;
      if (last.finishedAt && now.getTime() - last.finishedAt.getTime() < COPY_DELAYS_MS[last.attempt - 1]) continue;
      attempt = last.attempt + 1;
    }
    if (await enqueueCopy({ policyId: policy.id, serverId: server.id, artifactId: from.id, target, attempt })) {
      queued++;
      taken.add(server.id);
    }
  }
  return queued;
}

async function enqueueCopy(options: { policyId: string; serverId: string; artifactId: string; target: { id: string; name: string }; attempt: number }) {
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
