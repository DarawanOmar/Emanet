import type { DatabasesRequest, ListJobSpec } from "@/lib/agent-protocol";
import { isExcluded, MAX_DATABASES, usableName, withDatabases } from "@/lib/databases";
import type { JobStatus, Prisma } from "@/lib/generated/prisma/client";
import { openSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES, finishFailed, logJob, SCHEDULED_ATTEMPTS, type JobFailure } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";

/**
 * Policies that back up every database of a server. Each time, a LIST run asks
 * the agent which databases there are, and queues an ordinary BACKUP run for
 * each (its `parentId` is the LIST run): one that fails doesn't stop the
 * others, and is tried again on its own. On screens, in counts and in alerts
 * the LIST run stands for all of them: `batchStatus` says how they ended.
 */

export const excludesOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** How a run ended or is doing: for a LIST run, together with the backups it queued. */
export const effectiveStatus = (job: { status: JobStatus; batchStatus: JobStatus | null }) => job.batchStatus ?? job.status;

/** Runs as the screens count them: a LIST run stands for its backups. */
export const withStatus = (statuses: readonly JobStatus[]): Prisma.JobWhereInput => ({
  parentId: null,
  OR: [{ batchStatus: null, status: { in: [...statuses] } }, { batchStatus: { in: [...statuses] } }],
});

export async function listSpecFor(jobId: string): Promise<ListJobSpec> {
  const { policy: p } = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: { policy: { select: { id: true, name: true, sourceType: true, allDatabases: true, dbHost: true, dbPort: true, dbUser: true, dbPasswordEnc: true } } },
  });
  if (p.sourceType === "DIRECTORY" || !p.allDatabases) throw new Error("The policy no longer backs up all databases.");
  return {
    id: jobId,
    kind: "LIST",
    policy: { id: p.id, name: p.name },
    source: {
      type: p.sourceType,
      host: p.dbHost ?? "127.0.0.1",
      port: p.dbPort ?? (p.sourceType === "MYSQL" ? 3306 : 5432),
      user: p.dbUser ?? "",
      password: p.dbPasswordEnc ? openSecret(p.dbPasswordEnc) : "",
      database: "",
    },
  };
}

/** For log lines: a server can have hundreds. */
const some = (names: string[]) => `${names.slice(0, 50).join(", ")}${names.length > 50 ? `, and ${names.length - 50} more` : ""}`;

/** The agent's list is in: queues a backup of each database the policy doesn't leave out. Safe to ask again. */
export async function finishList(serverId: string, jobId: string, body: DatabasesRequest): Promise<{ ok: true } | JobFailure> {
  const job = await db.job.findFirst({
    where: { id: jobId, serverId },
    select: {
      kind: true,
      status: true,
      trigger: true,
      maxAttempts: true,
      scheduledFor: true,
      requestedById: true,
      cancelRequested: true,
      policy: { select: { id: true, name: true, allDatabases: true, dbExcludes: true, databases: true } },
      server: { select: { name: true } },
    },
  });
  if (!job) return { ok: false, status: 404, error: "jobNotFound", message: "No such job for this server." };
  if (job.kind !== "LIST") return { ok: false, status: 409, error: "notList", message: "This job doesn't list databases." };
  if (job.status === "SUCCEEDED") return { ok: true };
  if (job.status !== "RUNNING") return { ok: false, status: 409, error: "jobNotRunning", message: "This job is no longer running." };
  if (!Array.isArray(body?.databases) || body.databases.length > MAX_DATABASES || body.databases.some((name) => typeof name !== "string")) {
    return { ok: false, status: 400, error: "databasesInvalid", message: `Send up to ${MAX_DATABASES} names.` };
  }
  const { policy } = job;
  if (job.cancelRequested || !policy.allDatabases) {
    await finishFailed(jobId, { error: "Cancelled: the policy no longer backs up all databases, or the run was stopped.", canceled: true });
    return { ok: true };
  }

  const found = [...new Set(body.databases)];
  const patterns = excludesOf(policy.dbExcludes);
  const excluded = found.filter((name) => isExcluded(name, patterns));
  const wanted = found.filter((name) => !isExcluded(name, patterns));
  const names = wanted.filter(usableName);
  const unusable = wanted.filter((name) => !usableName(name));
  if (names.length === 0) {
    await finishFailed(jobId, {
      error: `There is no database to back up: the account sees ${found.length}, and the policy leaves out ${excluded.length}.`,
      retryable: false,
    });
    return { ok: true };
  }

  const now = new Date();
  const known = new Set(policy.databases.map((row) => row.name));
  const gone = policy.databases.filter((row) => !row.missingSince && !found.includes(row.name) && !isExcluded(row.name, patterns)).map((row) => row.name);
  const queued = await db.$transaction(
    async (tx) => {
      const listed = await tx.job.updateMany({
        where: { id: jobId, status: "RUNNING" },
        data: { status: "SUCCEEDED", batchStatus: "RUNNING", heartbeatAt: now, error: null },
      });
      if (listed.count !== 1) return false; // the same list, twice at once
      await tx.job.createMany({
        data: names.map((database, index) => ({
          kind: "BACKUP" as const,
          trigger: job.trigger === "MANUAL" ? ("MANUAL" as const) : ("SCHEDULE" as const),
          policyId: policy.id,
          serverId,
          database,
          parentId: jobId,
          maxAttempts: job.trigger === "MANUAL" ? 1 : SCHEDULED_ATTEMPTS,
          runAfter: now,
          // One after the other, in the order of the list.
          createdAt: new Date(now.getTime() + index),
          scheduledFor: job.scheduledFor,
          requestedById: job.requestedById,
        })),
      });
      await tx.policyDatabase.createMany({ data: names.filter((name) => !known.has(name)).map((name) => ({ policyId: policy.id, name, lastSeenAt: now })) });
      await tx.policyDatabase.updateMany({ where: { policyId: policy.id, name: { in: names } }, data: { lastSeenAt: now, missingSince: null } });
      if (gone.length > 0) await tx.policyDatabase.updateMany({ where: { policyId: policy.id, name: { in: gone } }, data: { missingSince: now } });
      return true;
    },
    { timeout: 30_000 },
  );
  if (!queued) return { ok: true };

  const fresh = names.filter((name) => known.size > 0 && !known.has(name));
  await logJob(jobId, [
    { level: "INFO", stage: "PREPARE", message: `${names.length} database(s) to back up, one after the other: ${some(names)}.` },
    ...(fresh.length > 0 ? [{ level: "INFO" as const, stage: "PREPARE" as const, message: `New since the last run: ${some(fresh)}.` }] : []),
    ...(excluded.length > 0 ? [{ level: "INFO" as const, stage: "PREPARE" as const, message: `Left out by the policy: ${some(excluded)}.` }] : []),
    ...(unusable.length > 0
      ? [{ level: "ERROR" as const, stage: "PREPARE" as const, message: `Not backed up, because of characters in the name that Emanet can't handle: ${some(unusable.map((name) => JSON.stringify(name)))}.` }]
      : []),
    ...(gone.length > 0
      ? [{ level: "WARN" as const, stage: "PREPARE" as const, message: `No longer on the server: ${some(gone)}. The backups are kept until you confirm on the policy's page.` }]
      : []),
  ]);
  if (gone.length > 0) {
    await notify("DATABASE_GONE", { policyId: policy.id, policyName: policy.name, serverName: job.server.name, databases: gone });
  }
  return { ok: true };
}

/** When the last backup of a LIST run has ended: how it went for all of them, and one alert about it. */
export async function closeBatch(parentId: string) {
  if ((await db.job.count({ where: { parentId, status: { in: [...ACTIVE_STATUSES] } } })) > 0) return;
  const parent = await db.job.findFirst({
    where: { id: parentId, batchStatus: "RUNNING" },
    select: {
      claimedAt: true,
      policy: { select: { id: true, name: true } },
      server: { select: { name: true } },
      children: {
        orderBy: { createdAt: "asc" },
        select: { id: true, status: true, database: true, error: true, attempt: true, artifacts: { where: { status: "VERIFIED" }, take: 1, select: { size: true } } },
      },
    },
  });
  if (!parent) return;
  // The last attempt of each database is what counts.
  const last = [...new Map(parent.children.map((job) => [job.database ?? "", job])).values()];
  const failed = last.filter((job) => job.status === "FAILED");
  const canceled = last.filter((job) => job.status === "CANCELED");
  const status: JobStatus = failed.length > 0 ? "FAILED" : canceled.length > 0 ? "CANCELED" : "SUCCEEDED";
  const now = new Date();
  const summary =
    failed.length > 0
      ? `${failed.length} of ${last.length} databases failed: ${some(failed.map((job) => job.database ?? "?"))}.`
      : canceled.length > 0
        ? `Cancelled for ${canceled.length} of ${last.length} databases.`
        : `All ${last.length} databases are backed up.`;
  const closed = await db.job.updateMany({
    where: { id: parentId, batchStatus: "RUNNING" },
    data: { batchStatus: status, finishedAt: now, error: status === "SUCCEEDED" ? null : summary },
  });
  if (closed.count !== 1) return;
  await logJob(parentId, [{ level: status === "FAILED" ? "ERROR" : status === "CANCELED" ? "WARN" : "INFO", message: summary }]);

  const about = { policyName: parent.policy.name, serverName: parent.server.name, at: now.toISOString() };
  if (failed.length > 0) {
    await notify("BACKUP_FAILED", {
      ...about,
      jobId: failed.length === 1 ? failed[0].id : parentId,
      policyId: parent.policy.id,
      policyName: withDatabases(parent.policy.name, failed.map((job) => job.database)),
      error: [summary, ...failed.slice(0, 5).map((job) => `${job.database}: ${(job.error ?? "").slice(0, 500)}`)].join("\n"),
      attempt: Math.max(...failed.map((job) => job.attempt)),
    });
  } else if (status === "SUCCEEDED") {
    await notify("BACKUP_SUCCEEDED", {
      ...about,
      jobId: parentId,
      size: last.reduce((sum, job) => sum + Number(job.artifacts[0]?.size ?? 0), 0),
      durationMs: parent.claimedAt ? now.getTime() - parent.claimedAt.getTime() : null,
    });
  }
}

/** The worker's step: closes what was left open when a process stopped between a backup's end and closeBatch. */
export async function closeFinishedBatches(now = new Date()) {
  const open = await db.job.findMany({
    where: {
      kind: "LIST",
      batchStatus: "RUNNING",
      // One that ended this moment may be about to be tried again.
      children: { none: { OR: [{ status: { in: [...ACTIVE_STATUSES] } }, { finishedAt: { gt: new Date(now.getTime() - 60_000) } }] } },
    },
    select: { id: true },
  });
  for (const { id } of open) await closeBatch(id);
  return open.length;
}

/** Stops the backups of a LIST run that haven't ended. */
export async function cancelBatch(parentId: string) {
  const now = new Date();
  const waiting = await db.job.updateMany({
    where: { parentId, status: "QUEUED" },
    data: { status: "CANCELED", finishedAt: now, error: "Cancelled before it started." },
  });
  await db.job.updateMany({ where: { parentId, status: "RUNNING" }, data: { cancelRequested: true } });
  await db.job.update({ where: { id: parentId }, data: { cancelRequested: true } });
  await logJob(parentId, [{ level: "WARN", message: `Cancel requested: ${waiting.count} database(s) that were waiting are skipped.` }]);
  await closeBatch(parentId);
}
