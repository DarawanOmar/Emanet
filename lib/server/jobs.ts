import { createHash } from "node:crypto";
import {
  ALL_DATABASES_MIN_AGENT,
  COPY_MIN_AGENT,
  DRIVE_MIN_AGENT,
  MAX_PART_SIZE,
  MAX_PARTS,
  MIN_PART_SIZE,
  POSTGRES_MIN_AGENT,
  versionAtLeast,
  type BackupJobSpec,
  type CompleteRequest,
  type EventsRequest,
  type FailRequest,
  type Level,
  type LogLine,
  type Stage,
  type UploadRequest,
} from "@/lib/agent-protocol";
import type { Artifact, JobKind, JobStage, JobStatus, JobTrigger, Prisma, StorageConnection } from "@/lib/generated/prisma/client";
import { withDatabases } from "@/lib/databases";
import { cancelBatch, closeBatch, effectiveStatus, withStatus } from "@/lib/server/batches";
import { openSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { filesFor, type Seen, type StorageFiles, type StoredFile } from "@/lib/server/files";
import { notify } from "@/lib/server/notifications";
import { policySourceSelect, savedSource, sourceOf } from "@/lib/server/source";
import { checkBackupSize } from "@/lib/server/size-check";
import { messageOf } from "@/lib/server/storage";

/**
 * Backup runs. The Job table is the queue: a run is queued by the schedule
 * (worker) or by hand, claimed by its server's agent, reported on as it
 * goes, and finished by the app once the upload is checked. Failed
 * scheduled runs are tried again later, each attempt its own row.
 */

export const ACTIVE_STATUSES = ["QUEUED", "RUNNING"] as const satisfies readonly JobStatus[];
export const STAGES = ["PREPARE", "CREATE", "PROTECT", "TRANSFER", "VERIFY"] as const satisfies readonly JobStage[];

/** Scheduled runs get this many attempts; one started by hand gets one. */
export const SCHEDULED_ATTEMPTS = 3;
/** Wait before attempt 2, attempt 3. */
const RETRY_DELAYS_MS = [5 * 60_000, 15 * 60_000];
/** A failed automatic test restore is tried once more after this. */
const TEST_AGAIN_MS = 24 * 60 * 60_000;
/** Putting thousands of parts together can take storage minutes. */
const COMPLETE_TIMEOUT_MS = 5 * 60_000;
/** Pauses between looks at a finished upload while storage has a hiccup. */
const LOOK_PAUSES_MS = [1000, 3000, 8000];
const LOOK_FOR_MS = 60_000;
const FORMATS = ["sql.gz", "tar.gz", "sql.gz.enc", "tar.gz.enc"] as const;
const MAX_BACKUP_BYTES = 5 * 1024 ** 4;

/** Why an agent call was refused, with the HTTP status it maps to. */
export type JobFailure = { ok: false; status: 400 | 404 | 409 | 502; error: string; message: string };
const refuse = (status: JobFailure["status"], error: string, message: string): JobFailure => ({
  ok: false,
  status,
  error,
  message,
});

const isStage = (value: unknown): value is Stage =>
  typeof value === "string" && ["PREPARE", "CREATE", "PROTECT", "TRANSFER", "VERIFY", "RESTORE"].includes(value);
const isLevel = (value: unknown): value is Level => value === "INFO" || value === "WARN" || value === "ERROR";

/** Adds lines to a job's log. */
export async function logJob(jobId: string, lines: LogLine[]) {
  if (lines.length === 0) return;
  await db.jobEvent.createMany({
    data: lines.map((line) => ({
      jobId,
      level: line.level,
      stage: line.stage ?? null,
      message: line.message.slice(0, 4000),
    })),
  });
}

// ─── Queueing ────────────────────────────────────────────────────────────────

export type EnqueueResult =
  | { ok: true; jobId: string }
  | { ok: false; error: "notFound" | "jobActive" | "agentNotConnected" | "agentTooOldPostgres" | "agentTooOldDrive" | "agentTooOldAll"; activeJobId?: string };

/**
 * Queues a backup of a policy. Refused while another run of the same policy
 * is queued or running, so runs never overlap (the policy row is locked
 * while this is decided). For a policy that backs up all databases this is the
 * LIST run, which queues the backups (batches.ts); `database` tries one of
 * those again, while the others may still be going.
 */
export async function enqueueBackup(
  policyId: string,
  options: {
    trigger: JobTrigger;
    requestedById?: string;
    scheduledFor?: Date;
    attempt?: number;
    runAfter?: Date;
    /** Refuse when no agent is connected to the server (runs started by hand). */
    requireAgent?: boolean;
    database?: { name: string; parentId: string | null };
  },
): Promise<EnqueueResult> {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM BackupPolicy WHERE id = ${policyId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false, error: "notFound" };
    const policy = await tx.backupPolicy.findUniqueOrThrow({
      where: { id: policyId },
      select: {
        serverId: true,
        sourceType: true,
        allDatabases: true,
        storage: { select: { provider: true } },
        server: { select: { agentVersion: true, _count: { select: { credentials: { where: { revokedAt: null } } } } } },
      },
    });
    const active = await tx.job.findFirst({
      where: { policyId, status: { in: [...ACTIVE_STATUSES] }, ...(options.database ? { database: options.database.name } : {}) },
      select: { id: true },
    });
    if (active) return { ok: false, error: "jobActive", activeJobId: active.id };
    if (options.requireAgent && policy.server._count.credentials === 0) return { ok: false, error: "agentNotConnected" };
    if (options.requireAgent && policy.sourceType === "POSTGRES" && !versionAtLeast(policy.server.agentVersion, POSTGRES_MIN_AGENT)) {
      return { ok: false, error: "agentTooOldPostgres" };
    }
    if (options.requireAgent && policy.storage.provider === "GDRIVE" && !versionAtLeast(policy.server.agentVersion, DRIVE_MIN_AGENT)) {
      return { ok: false, error: "agentTooOldDrive" };
    }
    const all = policy.allDatabases && !options.database;
    if (options.requireAgent && all && !versionAtLeast(policy.server.agentVersion, ALL_DATABASES_MIN_AGENT)) {
      return { ok: false, error: "agentTooOldAll" };
    }

    const attempt = options.attempt ?? 1;
    const job = await tx.job.create({
      data: {
        kind: all ? "LIST" : "BACKUP",
        database: options.database?.name,
        parentId: options.database?.parentId,
        trigger: options.trigger,
        policyId,
        serverId: policy.serverId,
        attempt,
        maxAttempts: options.trigger === "MANUAL" ? 1 : SCHEDULED_ATTEMPTS,
        runAfter: options.runAfter ?? new Date(),
        scheduledFor: options.scheduledFor ?? null,
        requestedById: options.requestedById ?? null,
      },
      select: { id: true },
    });
    const why =
      options.trigger === "MANUAL"
        ? "Queued: started by hand."
        : options.trigger === "RETRY"
          ? `Queued: attempt ${attempt}, after the previous one failed.`
          : "Queued by the schedule.";
    await tx.jobEvent.create({ data: { jobId: job.id, message: `${why} Waiting for the agent to pick it up.` } });
    // Had it just been closed as failed, it goes on.
    if (options.database?.parentId) {
      await tx.job.updateMany({ where: { id: options.database.parentId, kind: "LIST" }, data: { batchStatus: "RUNNING", finishedAt: null } });
    }
    return { ok: true, jobId: job.id };
  });
}

/**
 * Stops a run. A queued one is cancelled at once; a running one is flagged
 * and the agent stops at its next report (within seconds).
 */
export async function cancelJob(jobId: string): Promise<{ ok: true; policyName: string } | { ok: false; error: "notFound" | "jobFinished" }> {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { status: true, batchStatus: true, parentId: true, policy: { select: { name: true } } } });
  if (!job) return { ok: false, error: "notFound" };
  if (job.batchStatus === "RUNNING") {
    await cancelBatch(jobId);
    return { ok: true, policyName: job.policy.name };
  }
  const now = new Date();
  const queued = await db.job.updateMany({
    where: { id: jobId, status: "QUEUED" },
    data: { status: "CANCELED", finishedAt: now, error: "Cancelled before it started." },
  });
  if (queued.count === 1) {
    await logJob(jobId, [{ level: "WARN", message: "Cancelled before the agent picked it up." }]);
    if (job.parentId) await closeBatch(job.parentId);
    return { ok: true, policyName: job.policy.name };
  }
  const running = await db.job.updateMany({ where: { id: jobId, status: "RUNNING" }, data: { cancelRequested: true } });
  if (running.count === 1) {
    await logJob(jobId, [{ level: "WARN", message: "Cancel requested. The agent stops at its next report." }]);
    return { ok: true, policyName: job.policy.name };
  }
  return { ok: false, error: "jobFinished" };
}

// ─── Agent side ──────────────────────────────────────────────────────────────

/** Ends a run as failed (or cancelled), drops its unfinished upload, and queues a retry when one is due. */
export async function finishFailed(
  jobId: string,
  outcome: { error: string; stage?: Stage; canceled?: boolean; retryable?: boolean; safetyCopy?: string },
) {
  const now = new Date();
  const error = outcome.error.trim().slice(0, 4000) || "Failed without a message.";
  if (await closeWithOneCopy(jobId, error, outcome.canceled === true)) return;
  const closed = await db.job.updateMany({
    where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
    data: {
      status: outcome.canceled ? "CANCELED" : "FAILED",
      finishedAt: now,
      error,
      // A restore's sealed MySQL password is only kept while it runs.
      restoreDbPassEnc: null,
      ...(outcome.stage ? { stage: outcome.stage } : {}),
      ...(outcome.safetyCopy ? { safetyCopy: outcome.safetyCopy.slice(0, 1024) } : {}),
    },
  });
  if (closed.count !== 1) return; // already finished

  const job = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      kind: true,
      trigger: true,
      attempt: true,
      maxAttempts: true,
      policyId: true,
      scheduledFor: true,
      stage: true,
      database: true,
      parentId: true,
    },
  });
  // The agent usually logged the same error just before reporting it: say it once.
  const last = await db.jobEvent.findFirst({ where: { jobId }, orderBy: { id: "desc" }, select: { message: true } });
  const line = outcome.canceled ? "Cancelled." : error;
  if (last?.message !== line) {
    await logJob(jobId, [{ level: outcome.canceled ? "WARN" : "ERROR", message: line, stage: job.stage ?? undefined }]);
  }
  await dropUploads(jobId);
  const backup = job.kind === "BACKUP" || job.kind === "LIST";
  if (backup) {
    await db.backupPolicy.update({ where: { id: job.policyId }, data: { lastRunAt: now } }).catch(() => undefined);
  }

  const retry = !outcome.canceled && outcome.retryable !== false && backup && job.attempt < job.maxAttempts;
  if (retry) {
    const delay = RETRY_DELAYS_MS[Math.min(job.attempt - 1, RETRY_DELAYS_MS.length - 1)];
    const next = await enqueueBackup(job.policyId, {
      trigger: "RETRY",
      attempt: job.attempt + 1,
      runAfter: new Date(now.getTime() + delay),
      scheduledFor: job.scheduledFor ?? undefined,
      database: job.database ? { name: job.database, parentId: job.parentId } : undefined,
    });
    if (next.ok) {
      await logJob(jobId, [
        { level: "INFO", message: `Trying again in ${Math.round(delay / 60_000)} min (attempt ${job.attempt + 1} of ${job.maxAttempts}).` },
      ]);
      return; // the alert waits for the last attempt
    }
  }
  if (outcome.canceled) {
    if (job.parentId) await closeBatch(job.parentId);
    return;
  }
  if (job.kind === "RESTORE" && job.trigger === "SCHEDULE" && job.attempt < job.maxAttempts) {
    const nextTestAt = new Date(now.getTime() + TEST_AGAIN_MS);
    if (job.database) await db.policyDatabase.updateMany({ where: { policyId: job.policyId, name: job.database }, data: { nextTestAt } });
    // With all databases, the policy's own date is when the first of them is due (auto-test.ts).
    await db.backupPolicy.updateMany({
      where: { id: job.policyId, testEvery: { not: "OFF" }, ...(job.database ? { nextTestAt: { gt: nextTestAt } } : {}) },
      data: { nextTestAt },
    });
  }
  if (backup) await notifyRun(jobId, "BACKUP_FAILED");
  else if (job.kind === "RESTORE") await notifyRestore(jobId, "RESTORE_FAILED");
  // A copy that failed is queued again by the worker (copies.ts); the alert waits for its last attempt.
  else if (job.attempt >= job.maxAttempts) await notifyCopyFailed(jobId);
}

/**
 * A backup run that breaks off after one storage has its verified file is a
 * backup all the same: it succeeds, and only the other copies are still to be
 * made (copies.ts). False: there is no such file, or the run is over.
 */
async function closeWithOneCopy(jobId: string, error: string, canceled: boolean) {
  const copies = await db.artifact.findMany({
    where: { jobId, status: "VERIFIED", job: { is: { kind: "BACKUP", status: "RUNNING" } } },
    select: { size: true, policyId: true, storageId: true, storage: { select: { name: true } }, job: { select: { storageIds: true } } },
  });
  const [kept] = copies;
  if (!kept) return false;
  const without = await db.storageConnection.findMany({
    where: { id: { in: storageIdsOf(kept.job?.storageIds).filter((id) => !copies.some((copy) => copy.storageId === id)) } },
    select: { name: true },
  });
  const names = (list: Array<{ name: string }>) => list.map((storage) => storage.name).join(", ");
  const safeIn = names(copies.map((copy) => copy.storage));
  const now = new Date();
  const closed = await db.job.updateMany({
    where: { id: jobId, status: "RUNNING" },
    data: { status: "SUCCEEDED", stage: "VERIFY", finishedAt: now, bytesDone: kept.size, bytesTotal: kept.size, error: null },
  });
  if (closed.count !== 1) return true;
  await logJob(jobId, [
    {
      level: "WARN",
      stage: "VERIFY",
      message: canceled
        ? `Cancelled. The backup is already in ${safeIn} and stays; it isn't copied to ${names(without)}.`
        : `The backup is safe in ${safeIn}, but not in ${names(without)}. It is copied there later. ${error}`,
    },
  ]);
  await dropUploads(jobId);
  await db.backupPolicy.update({ where: { id: kept.policyId }, data: { lastRunAt: now } }).catch(() => undefined);
  await notifyRun(jobId, "BACKUP_SUCCEEDED");
  return true;
}

async function notifyCopyFailed(jobId: string) {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: { attempt: true, error: true, finishedAt: true, storageIds: true, database: true, policy: { select: { name: true } }, server: { select: { name: true } } },
  });
  const target = await db.storageConnection.findUnique({ where: { id: storageIdsOf(job?.storageIds)[0] ?? "" }, select: { name: true } });
  if (!job || !target) return;
  await notify("COPY_FAILED", {
    jobId,
    policyName: withDatabases(job.policy.name, [job.database]),
    serverName: job.server.name,
    storageName: target.name,
    attempts: job.attempt,
    error: job.error ?? "",
    at: (job.finishedAt ?? new Date()).toISOString(),
  });
}

const storageIdsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);

/**
 * Queues the email about a finished restore: it always says how it ended,
 * except an automatic test that passed.
 */
export async function notifyRestore(jobId: string, kind: "RESTORE_FAILED" | "RESTORE_SUCCEEDED") {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: {
      trigger: true,
      restoreMode: true,
      restoreTarget: true,
      safetyCopy: true,
      error: true,
      finishedAt: true,
      database: true,
      policy: { select: { name: true } },
      server: { select: { name: true } },
    },
  });
  if (!job) return;
  const auto = job.trigger === "SCHEDULE";
  if (auto && kind === "RESTORE_SUCCEEDED") return;
  await notify(kind, {
    jobId,
    auto,
    policyName: withDatabases(job.policy.name, [job.database]),
    serverName: job.server.name,
    mode: job.restoreMode ?? "NEW_TARGET",
    target: job.restoreTarget ?? "",
    safetyCopy: job.safetyCopy,
    error: job.error ?? "",
    at: (job.finishedAt ?? new Date()).toISOString(),
  });
}

/** Queues the alerts about a finished run (sent if their switches are on). Those of one LIST run share an alert, when the last has ended. */
async function notifyRun(jobId: string, kind: "BACKUP_FAILED" | "BACKUP_SUCCEEDED") {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: {
      attempt: true,
      error: true,
      claimedAt: true,
      finishedAt: true,
      parentId: true,
      database: true,
      policy: { select: { id: true, name: true } },
      server: { select: { name: true } },
      artifacts: { orderBy: { status: "asc" }, take: 1, select: { size: true } },
    },
  });
  if (!job) return;
  const at = (job.finishedAt ?? new Date()).toISOString();
  if (job.parentId) await closeBatch(job.parentId);
  else if (kind === "BACKUP_FAILED") {
    await notify("BACKUP_FAILED", {
      jobId,
      policyId: job.policy.id,
      policyName: job.policy.name,
      serverName: job.server.name,
      error: job.error ?? "",
      attempt: job.attempt,
      at,
    });
  } else {
    await notify("BACKUP_SUCCEEDED", {
      jobId,
      policyName: job.policy.name,
      serverName: job.server.name,
      size: Number(job.artifacts[0]?.size ?? 0),
      durationMs: job.claimedAt && job.finishedAt ? job.finishedAt.getTime() - job.claimedAt.getTime() : null,
      at,
    });
  }
  if (kind === "BACKUP_SUCCEEDED") await checkBackupSize(jobId);
}

/**
 * Removes what a failed job uploaded, so it doesn't linger in the bucket: the
 * parts of an unfinished upload, or a finished file that was never verified.
 * A file that can't be removed stays on record as MISSING, and is looked up later.
 */
async function dropUploads(jobId: string) {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { kind: true, storageIds: true, sourceArtifact: { select: { jobId: true } } } });
  if (!job || job.kind === "RESTORE") return;
  // A copy's file belongs to the run that made the backup.
  const where = job.kind === "COPY" ? { jobId: job.sourceArtifact?.jobId ?? "", storageId: { in: storageIdsOf(job.storageIds) } } : { jobId };
  const unfinished = await db.artifact.findMany({
    where: { ...where, status: "UPLOADING" },
    select: { id: true, uploadId: true, objectKey: true, versionId: true, storage: true },
  });
  for (const artifact of unfinished) await dropUpload(artifact);
}

async function dropUpload(artifact: StoredFile & { id: string; storage: StorageConnection }) {
  const files = filesFor(artifact.storage);
  try {
    if (artifact.uploadId) await files.abort(artifact);
    else await files.remove(artifact);
  } catch (error) {
    console.warn("[jobs] could not remove the upload", artifact.objectKey, error);
    if (!artifact.uploadId || files.closesItself) return keepUnchecked(artifact.id);
  } finally {
    files.close();
  }
  await db.artifact.delete({ where: { id: artifact.id } });
}

/** The file is (or may be) in storage, but storage couldn't confirm it: keep track of it, and look again later (verify.ts). */
async function keepUnchecked(artifactId: string) {
  await db.artifact.updateMany({ where: { id: artifactId, status: "UPLOADING" }, data: { status: "MISSING", checkedAt: new Date() } });
}

/**
 * Everything the agent needs for one backup, secrets included (sent over HTTPS
 * only). Writes down on the job what is about to be backed up.
 */
export async function backupSpecFor(jobId: string): Promise<BackupJobSpec> {
  const job = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      id: true,
      attempt: true,
      database: true,
      policy: {
        select: {
          id: true,
          name: true,
          ...policySourceSelect,
          dbUser: true,
          dbPasswordEnc: true,
          compressionLevel: true,
          encrypt: true,
          passphraseEnc: true,
          storage: { select: { id: true, name: true, status: true } },
          extraStorages: { orderBy: { position: "asc" }, select: { storage: { select: { id: true, name: true, status: true } } } },
        },
      },
      server: { select: { agentVersion: true } },
    },
  });
  const p = job.policy;
  let storages = [p.storage];
  const extra = p.extraStorages.map((row) => row.storage);
  if (extra.length > 0 && versionAtLeast(job.server.agentVersion, COPY_MIN_AGENT)) {
    // Those that are failing go last, so the backup is safe in another one sooner.
    const all = [p.storage, ...extra];
    storages = [...all.filter((storage) => storage.status !== "FAILED"), ...all.filter((storage) => storage.status === "FAILED")];
  } else if (extra.length > 0) {
    await logJob(jobId, [
      { level: "WARN", message: `This server's agent uploads to one storage only; ${COPY_MIN_AGENT} or newer is needed for more. Copies for ${extra.map((storage) => storage.name).join(", ")} are made once the agent has updated.` },
    ]);
  }
  // The one database this run is for, when the policy backs up all of them.
  const name = job.database ?? p.dbName;
  if (p.sourceType !== "DIRECTORY" && !name) throw new Error("The policy now backs up all databases; this run was queued before that.");
  if (p.encrypt && !p.passphraseEnc) throw new Error("The policy encrypts, but it has no passphrase.");
  await db.job.update({ where: { id: jobId }, data: { source: sourceOf({ ...p, dbName: name }), encrypt: p.encrypt, storageIds: storages.map((storage) => storage.id) } });
  const database = () => ({
    host: p.dbHost ?? "127.0.0.1",
    user: p.dbUser ?? "",
    password: p.dbPasswordEnc ? openSecret(p.dbPasswordEnc) : "",
    database: name ?? "",
  });
  return {
    id: job.id,
    kind: "BACKUP",
    attempt: job.attempt,
    policy: { id: p.id, name: p.name },
    source:
      p.sourceType === "MYSQL"
        ? { type: "MYSQL", port: p.dbPort ?? 3306, ...database() }
        : p.sourceType === "POSTGRES"
          ? { type: "POSTGRES", port: p.dbPort ?? 5432, ...database() }
          : {
              type: "DIRECTORY",
              path: p.sourcePath ?? "",
              excludes: Array.isArray(p.excludes) ? (p.excludes as string[]) : [],
            },
    compressionLevel: p.compressionLevel,
    encryption: p.encrypt && p.passphraseEnc ? { passphrase: openSecret(p.passphraseEnc) } : null,
    storages: storages.map(({ id, name }) => ({ id, name })),
  };
}

type RunningJob = {
  id: string;
  kind: JobKind;
  status: JobStatus;
  cancelRequested: boolean;
  policyId: string;
  serverId: string;
  source: Prisma.JsonValue;
  database: string | null;
  encrypt: boolean | null;
  storageIds: Prisma.JsonValue;
  sourceArtifact: Artifact | null;
};

async function runningJobOf(serverId: string, jobId: string): Promise<RunningJob | JobFailure> {
  const job = await db.job.findFirst({
    where: { id: jobId, serverId },
    select: { id: true, kind: true, status: true, cancelRequested: true, policyId: true, serverId: true, source: true, database: true, encrypt: true, storageIds: true, sourceArtifact: true },
  });
  if (!job) return refuse(404, "jobNotFound", "No such job for this server.");
  return job;
}

/** Stage, progress and log lines from the agent. The reply tells it whether to stop. */
export async function recordJobEvents(
  serverId: string,
  jobId: string,
  body: EventsRequest,
): Promise<{ ok: true; cancel: boolean } | JobFailure> {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  // Finished meanwhile (timed out, cancelled): the agent should stop.
  if (job.status !== "RUNNING") return { ok: true, cancel: true };

  const data: Prisma.JobUpdateInput = { heartbeatAt: new Date() };
  if (isStage(body?.stage)) data.stage = body.stage;
  if (Number.isFinite(body?.bytesDone) && (body.bytesDone ?? 0) >= 0) data.bytesDone = BigInt(Math.floor(body.bytesDone!));
  if (body?.bytesTotal === null) data.bytesTotal = null;
  else if (Number.isFinite(body?.bytesTotal) && (body.bytesTotal ?? 0) >= 0) data.bytesTotal = BigInt(Math.floor(body.bytesTotal!));
  await db.job.update({ where: { id: jobId }, data });

  const lines = Array.isArray(body?.logs) ? body.logs.slice(0, 100) : [];
  await logJob(
    jobId,
    lines
      .filter((line) => line && typeof line.message === "string" && line.message.trim())
      .map((line) => ({
        level: isLevel(line.level) ? line.level : "INFO",
        stage: isStage(line.stage) ? line.stage : undefined,
        message: line.message,
      })),
  );
  return { ok: true, cancel: job.cancelRequested };
}

/** "Shop DB" → "shop-db"; names with no Latin letters fall back to the record id. */
function slug(name: string, id: string) {
  const value = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return value || id.slice(-10);
}

/**
 * The file an upload call is about: which storage it goes to, and the run
 * whose backup it is (for a copy, the one that made the original). Null: not
 * a storage of this job.
 */
async function uploadTarget(job: RunningJob, storageId: unknown) {
  let ids = storageIdsOf(job.storageIds);
  // A run that started before 0.3.0.
  if (ids.length === 0) ids = [(await db.backupPolicy.findUniqueOrThrow({ where: { id: job.policyId }, select: { storageId: true } })).storageId];
  const id = storageId === undefined ? ids[0] : ids.find((known) => known === storageId);
  const madeBy = job.kind === "COPY" ? job.sourceArtifact?.jobId : job.id;
  return id && madeBy ? { storageId: id, madeBy } : null;
}

/** <prefix><server>/<policy>/20261209T020000Z-<job>.sql.gz.enc, with a folder per database for a policy that has them all */
function objectKeyFor(prefix: string, server: { id: string; name: string }, policy: { id: string; name: string }, database: string | null, jobId: string, format: string, madeAt: Date) {
  const stamp = madeAt.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${prefix}${slug(server.name, server.id)}/${slug(policy.name, policy.id)}/${database ? `${slug(database, "database")}/` : ""}${stamp}-${jobId.slice(-8)}.${format}`;
}

function checkUpload(body: UploadRequest, policy: { sourceType: string; encrypt: boolean }): string | null {
  const size = Number(body?.size);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BACKUP_BYTES) return "size is out of range";
  if (typeof body.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(body.sha256)) return "sha256 must be 64 hex characters";
  const partSize = Number(body.partSize);
  if (!Number.isSafeInteger(partSize) || partSize < 1 || partSize > MAX_PART_SIZE) return "partSize is out of range";
  const parts = Math.ceil(size / partSize);
  if (parts > MAX_PARTS) return `too many parts (${parts}); use bigger parts`;
  if (parts > 1 && partSize < MIN_PART_SIZE) return "parts must be at least 5 MiB";
  if (!Array.isArray(body.partMd5s) || body.partMd5s.length !== parts) return `expected ${parts} part checksums`;
  if (body.partMd5s.some((md5) => typeof md5 !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(md5))) {
    return "each part checksum must be a base64 MD5";
  }
  if (!(FORMATS as readonly string[]).includes(body.format)) return "unknown format";
  const expected = `${policy.sourceType === "DIRECTORY" ? "tar" : "sql"}.gz${policy.encrypt ? ".enc" : ""}`;
  if (body.format !== expected || body.encrypted !== policy.encrypt) return `this policy stores ${expected} files`;
  return null;
}

/**
 * Starts the upload of a finished backup file and hands back where to send
 * it: one presigned URL per part, or Google Drive's upload session. Asking
 * again (expired links) renews the links of the same upload.
 */
export async function startUpload(serverId: string, jobId: string, body: UploadRequest) {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  if (job.status !== "RUNNING") return refuse(409, "jobNotRunning", "This job is no longer running.");
  if (job.kind === "RESTORE" || job.kind === "LIST") return refuse(409, "notBackup", "Only a backup uploads a file.");
  const original = job.kind === "COPY" ? job.sourceArtifact : null;
  if (job.kind === "COPY" && original?.status !== "VERIFIED") return refuse(409, "backupUnavailable", "The backup to copy is no longer available.");
  const target = await uploadTarget(job, body?.storageId);
  if (!target) return refuse(400, "storageInvalid", "This job doesn't upload to that storage.");

  const policy = await db.backupPolicy.findUniqueOrThrow({
    where: { id: job.policyId },
    select: {
      id: true,
      name: true,
      sourceType: true,
      encrypt: true,
      server: { select: { id: true, name: true } },
    },
  });
  // As it was when the run started: the policy may have been edited since.
  const source = savedSource((original ?? job).source);
  const { database } = original ?? job;
  const folder = original ? original.format.startsWith("tar") : (source?.type ?? policy.sourceType) === "DIRECTORY";
  const invalid = checkUpload(body, { sourceType: folder ? "DIRECTORY" : "MYSQL", encrypt: original?.encrypted ?? job.encrypt ?? policy.encrypt });
  if (invalid) return refuse(400, "uploadInvalid", invalid);
  if (original && (body.sha256 !== original.sha256 || body.size !== Number(original.size))) {
    return refuse(400, "uploadInvalid", "this isn't the backup to copy");
  }

  const storage = await db.storageConnection.findUnique({ where: { id: target.storageId } });
  if (!storage) return refuse(409, "storageGone", "The storage no longer exists.");
  const files = filesFor(storage);
  try {
    const copies = await db.artifact.findMany({ where: { jobId: target.madeBy } });
    let artifact = copies.find((copy) => copy.storageId === storage.id) ?? null;
    if (original && (artifact?.status === "MISMATCH" || artifact?.status === "MISSING")) {
      // An earlier copy that arrived damaged, was never confirmed, or is gone from storage: this one takes its place.
      if (artifact.status === "MISSING") await files.remove(artifact).catch(() => undefined);
      await db.artifact.delete({ where: { id: artifact.id } });
      artifact = null;
    }
    if (artifact) {
      const same =
        artifact.status === "UPLOADING" &&
        artifact.uploadId &&
        artifact.sha256 === body.sha256 &&
        Number(artifact.size) === body.size &&
        artifact.partSize === body.partSize;
      if (!same) return refuse(409, "uploadExists", "This job already uploaded a different file.");
    } else {
      // Every copy carries the time of the backup itself: that decides how long it is kept.
      const createdAt = original?.createdAt ?? copies[0]?.createdAt ?? new Date();
      const objectKey = objectKeyFor(storage.prefix, policy.server, policy, database, target.madeBy, body.format, createdAt);
      const created = await files.begin({
        objectKey,
        size: body.size,
        sha256: body.sha256,
        format: body.format,
        jobId: target.madeBy,
        policyId: policy.id,
      });
      artifact = await db.artifact.create({
        data: {
          jobId: target.madeBy,
          createdAt,
          policyId: policy.id,
          storageId: storage.id,
          source: source ?? undefined,
          database,
          objectKey,
          uploadId: created.uploadId,
          versionId: created.versionId,
          size: BigInt(body.size),
          sha256: body.sha256,
          partSize: body.partSize,
          partCount: body.partMd5s.length,
          partMd5s: body.partMd5s,
          format: body.format,
          encrypted: body.encrypted,
        },
      });
      await db.job.update({
        where: { id: jobId },
        data: { stage: "TRANSFER", bytesDone: BigInt(0), bytesTotal: BigInt(body.size), heartbeatAt: new Date() },
      });
      await logJob(jobId, [
        { level: "INFO", stage: "TRANSFER", message: `Upload started: ${files.closesItself ? "" : `${body.partMd5s.length} part(s) `}to ${storage.bucket}/${objectKey}` },
      ]);
    }

    const { seconds, uploadId, ...targets } = await files.targets(artifact, artifact.partMd5s as string[]);
    if (uploadId) await db.artifact.updateMany({ where: { id: artifact.id, status: "UPLOADING" }, data: { uploadId } });
    return {
      ok: true as const,
      artifactId: artifact.id,
      objectKey: artifact.objectKey,
      expiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
      ...targets,
    };
  } catch (error) {
    return refuse(502, "storageError", `Storage refused the upload: ${messageOf(error)}`);
  } finally {
    files.close();
  }
}

/** S3's ETag for a multipart object: MD5 of the parts' MD5s, then "-<parts>". */
function multipartEtag(partMd5s: string[]) {
  const joined = Buffer.concat(partMd5s.map((md5) => Buffer.from(md5, "base64")));
  return `${createHash("md5").update(joined).digest("hex")}-${partMd5s.length}`;
}

/** Looks at a file, again after a pause while storage has a hiccup. Null: it isn't there (and wasn't `expected` to be). */
async function lookAt(files: StorageFiles, file: StoredFile, expected: boolean): Promise<Seen | null> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    let problem: unknown = new Error("The file isn't there.");
    try {
      const seen = await files.look(file);
      if (seen || !expected) return seen;
    } catch (error) {
      problem = error;
    }
    const pause = LOOK_PAUSES_MS[attempt];
    if (pause === undefined || Date.now() - started > LOOK_FOR_MS) throw problem;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

/**
 * Finishes the upload and checks what storage now holds: the size must
 * match, and so must the multipart ETag where the provider computes it from
 * MD5s, or the whole file's SHA-256 (Google Drive). Only then is the job
 * SUCCEEDED and the file a VERIFIED restore point.
 * Safe to ask again: the agent does when the answer got lost.
 */
export async function completeUpload(serverId: string, jobId: string, body: CompleteRequest) {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  if (job.kind === "RESTORE" || job.kind === "LIST") return refuse(409, "notBackup", "Only a backup uploads a file.");
  const target = await uploadTarget(job, body?.storageId);
  if (!target) return refuse(400, "storageInvalid", "This job doesn't upload to that storage.");
  const artifact = await db.artifact.findUnique({
    where: { jobId_storageId: { jobId: target.madeBy, storageId: target.storageId } },
    include: { storage: true },
  });
  /** Another storage follows, so this upload doesn't end the run, good or bad. */
  const more = body?.more === true && job.kind === "BACKUP";
  const already = { ok: true as const, status: "VERIFIED" as const, checks: ["Checked before."] };
  if ((job.status === "SUCCEEDED" || (more && job.status === "RUNNING")) && artifact?.status === "VERIFIED") return already;
  if (job.status !== "RUNNING") return refuse(409, "jobNotRunning", "This job is no longer running.");
  if (!artifact || artifact.status !== "UPLOADING") {
    return refuse(409, "noUpload", "There is no upload in progress for this job.");
  }
  const parts = Array.isArray(body?.parts) ? body.parts : [];
  const files = filesFor(artifact.storage, { timeoutMs: COMPLETE_TIMEOUT_MS });
  const ordered =
    files.closesItself ||
    (parts.length === artifact.partCount &&
      parts.every(
        (part, index) => part?.partNumber === index + 1 && typeof part.etag === "string" && part.etag.length > 0 && part.etag.length < 200,
      ));
  if (!ordered) {
    files.close();
    return refuse(400, "partsInvalid", `Send all ${artifact.partCount} parts, in order, with their ETags.`);
  }

  await db.job.update({ where: { id: jobId }, data: { stage: "VERIFY", heartbeatAt: new Date() } });
  const giveUp = async (outcome: { error: string; stage: Stage }) => {
    if (more) await logJob(jobId, [{ level: "ERROR", stage: outcome.stage, message: `${artifact.storage.name}: ${outcome.error}` }]);
    else await finishFailed(jobId, outcome);
  };
  /** Storage can't say whether the file is good: the upload fails, the file stays on record. */
  const unchecked = async (error: unknown) => {
    await keepUnchecked(artifact.id);
    await giveUp({
      error: `Could not check the upload: ${messageOf(error)}. The file is kept, and looked up again later.`,
      stage: "VERIFY",
    });
    return refuse(502, "verifyError", "Could not check the upload.");
  };
  try {
    let { versionId } = artifact;
    let seen: Seen | null = null;
    if (artifact.uploadId) {
      try {
        versionId = await files.finish(artifact, parts);
      } catch (error) {
        // It may have worked all the same, with only the answer lost.
        try {
          seen = await lookAt(files, artifact, false);
        } catch {
          return await unchecked(error);
        }
        if (!seen) {
          await giveUp({ error: `Storage could not finish the upload: ${messageOf(error)}`, stage: "VERIFY" });
          return refuse(502, "completeFailed", "Storage could not finish the upload.");
        }
        versionId = seen.versionId;
      }
      // From here on there is a file, not an upload.
      await db.artifact.updateMany({ where: { id: artifact.id, status: "UPLOADING" }, data: { uploadId: null, versionId } });
    }

    const file = { objectKey: artifact.objectKey, versionId, uploadId: null };
    if (!seen) {
      try {
        seen = await lookAt(files, file, true);
      } catch (error) {
        return await unchecked(error);
      }
    }
    if (!seen) return await unchecked(new Error("The file isn't there."));
    // Drive has a checksum of every file it stores. Without it there is nothing to check the content by.
    if (files.closesItself && !seen.sha256) return await unchecked(new Error("Google Drive reported no checksum yet."));
    const checks: string[] = [];
    const problems: string[] = [];
    const size = Number(artifact.size);
    if (seen.size === size) checks.push(`Size matches: ${size} bytes.`);
    else problems.push(`Size differs: storage has ${seen.size ?? "?"} bytes, the agent sent ${size}.`);

    const etag = seen.etag ?? "";
    if (seen.sha256) {
      if (seen.sha256 === artifact.sha256) checks.push(`SHA-256 of the stored file matches (${seen.sha256}).`);
      else problems.push(`SHA-256 differs: storage has ${seen.sha256}, the agent sent ${artifact.sha256}.`);
    } else if (/^[0-9a-f]{32}-\d+$/.test(etag)) {
      const expected = multipartEtag(artifact.partMd5s as string[]);
      if (etag === expected) checks.push(`ETag matches the parts' MD5 checksums (${etag}).`);
      else problems.push(`ETag differs: storage has ${etag}, the parts add up to ${expected}.`);
    } else {
      checks.push("Each part was checked by storage on arrival (Content-MD5); this provider's ETag isn't MD5-based.");
    }

    const now = new Date();
    if (problems.length > 0) {
      // A file that doesn't match is useless as a restore point: remove it, keep the record.
      await files.remove(file).catch(() => undefined);
      await db.artifact.update({
        where: { id: artifact.id },
        data: { status: "MISMATCH", uploadId: null, versionId, etag: etag || null, deletedAt: now },
      });
      await logJob(jobId, problems.map((message) => ({ level: "ERROR" as const, stage: "VERIFY" as const, message })));
      await giveUp({ error: `Verification failed. ${problems.join(" ")}`, stage: "VERIFY" });
      return refuse(409, "verifyFailed", problems.join(" "));
    }

    const won = await db.$transaction(async (tx) => {
      const closed = await tx.job.updateMany({
        where: { id: jobId, status: "RUNNING" },
        data: more
          ? { heartbeatAt: now }
          : { status: "SUCCEEDED", stage: "VERIFY", finishedAt: now, bytesDone: artifact.size, heartbeatAt: now, error: null },
      });
      if (closed.count !== 1) return false;
      await tx.artifact.update({
        where: { id: artifact.id },
        data: { status: "VERIFIED", uploadId: null, versionId, etag: etag || null, verifiedAt: now, checkedAt: now },
      });
      if (!more && job.kind === "BACKUP") await tx.backupPolicy.update({ where: { id: job.policyId }, data: { lastRunAt: now } });
      return true;
    });
    if (!won) {
      // The same question asked twice at once, or the run was given up meanwhile.
      const now = await db.job.findUnique({ where: { id: jobId }, select: { status: true } });
      return now?.status === "SUCCEEDED" ? already : refuse(409, "jobNotRunning", "This job is no longer running.");
    }
    await logJob(jobId, [
      ...checks.map((message) => ({ level: "INFO" as const, stage: "VERIFY" as const, message })),
      { level: "INFO", stage: "VERIFY", message: `Verified in ${artifact.storage.name}. This backup is a restore point.` },
    ]);
    if (!more) {
      // What uploads to the other storages left behind, if any failed.
      await dropUploads(jobId);
      if (job.kind === "BACKUP") await notifyRun(jobId, "BACKUP_SUCCEEDED");
    }
    return { ok: true as const, status: "VERIFIED" as const, checks };
  } catch (error) {
    return await unchecked(error);
  } finally {
    files.close();
  }
}

/**
 * A restore the app had given up on (the server was down for long): what the
 * agent says now, above all where the original is saved, is worth more.
 */
async function recordLateOutcome(jobId: string, body: FailRequest) {
  const error = typeof body?.error === "string" ? body.error.trim().slice(0, 4000) : "";
  if (!error) return;
  const safetyCopy = typeof body.safetyCopy === "string" ? body.safetyCopy.slice(0, 1024) : undefined;
  const changed = await db.job.updateMany({
    where: { id: jobId, status: { in: ["FAILED", "CANCELED"] }, NOT: { error } },
    data: { error, ...(safetyCopy ? { safetyCopy } : {}) },
  });
  if (changed.count === 1) await logJob(jobId, [{ level: "WARN", stage: "RESTORE", message: error }]);
}

/** The agent gives up on a job, or confirms it stopped after a cancel. */
export async function failJobFromAgent(serverId: string, jobId: string, body: FailRequest) {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  if (job.kind === "RESTORE" && (job.status === "FAILED" || job.status === "CANCELED")) {
    await recordLateOutcome(jobId, body);
    return { ok: true as const };
  }
  await finishFailed(jobId, {
    error: typeof body?.error === "string" ? body.error : "The agent reported a failure.",
    stage: isStage(body?.stage) ? body.stage : undefined,
    canceled: body?.canceled === true && job.cancelRequested,
    retryable: body?.retryable !== false,
    safetyCopy: typeof body?.safetyCopy === "string" ? body.safetyCopy : undefined,
  });
  return { ok: true as const };
}

// ─── Screens ─────────────────────────────────────────────────────────────────

const jobListSelect = {
  id: true,
  kind: true,
  trigger: true,
  status: true,
  stage: true,
  attempt: true,
  maxAttempts: true,
  bytesDone: true,
  bytesTotal: true,
  error: true,
  cancelRequested: true,
  runAfter: true,
  scheduledFor: true,
  claimedAt: true,
  finishedAt: true,
  createdAt: true,
  restoreMode: true,
  database: true,
  batchStatus: true,
  children: {
    orderBy: { createdAt: "asc" },
    select: { id: true, database: true, status: true, error: true, artifacts: { where: { status: "VERIFIED" }, take: 1, select: { size: true } } },
  },
  policy: { select: { id: true, name: true, sourceType: true, encrypt: true } },
  server: { select: { id: true, name: true } },
  artifacts: { orderBy: { createdAt: "asc" }, select: { size: true, status: true, encrypted: true } },
} as const;

type RawJob = Prisma.JobGetPayload<{ select: typeof jobListSelect }>;

/** BigInts become numbers before anything reaches a screen. */
function publicJob({ artifacts, children, ...row }: RawJob) {
  const artifact = bestOf(artifacts);
  return {
    ...row,
    status: effectiveStatus(row),
    batch: batchOf(row, children),
    bytesDone: Number(row.bytesDone),
    bytesTotal: row.bytesTotal === null ? null : Number(row.bytesTotal),
    artifact: artifact ? { ...artifact, size: Number(artifact.size) } : null,
  };
}

/** A LIST run's backups: the last attempt of each database, and what they add up to. Null for any other run. */
function batchOf(row: { batchStatus: JobStatus | null }, children: RawJob["children"]) {
  if (!row.batchStatus) return null;
  const items = [...new Map(children.map((job) => [job.database ?? "", job])).values()].map(({ artifacts, ...job }) => ({
    ...job,
    size: artifacts[0] ? Number(artifacts[0].size) : null,
  }));
  const count = (statuses: JobStatus[]) => items.filter((item) => statuses.includes(item.status)).length;
  return {
    items,
    total: items.length,
    done: count(["SUCCEEDED", "FAILED", "CANCELED"]),
    succeeded: count(["SUCCEEDED"]),
    failed: count(["FAILED"]),
    bytes: items.reduce((sum, item) => sum + (item.size ?? 0), 0),
  };
}

export type Batch = NonNullable<ReturnType<typeof batchOf>>;

/** The copy that stands for the backup: a verified one, if there is any. */
const bestOf = <T extends { status: string }>(copies: T[]): T | undefined => copies.find((copy) => copy.status === "VERIFIED") ?? copies[0];

export type JobRow = ReturnType<typeof publicJob>;

export const JOB_FILTERS = ["all", "active", "succeeded", "failed", "restores"] as const;
export type JobFilter = (typeof JOB_FILTERS)[number];

const filterWhere = (): Record<JobFilter, Prisma.JobWhereInput> => ({
  // The backups of a LIST run are on that run's page.
  all: { parentId: null },
  active: withStatus(["QUEUED", "RUNNING"]),
  succeeded: withStatus(["SUCCEEDED"]),
  failed: withStatus(["FAILED", "CANCELED"]),
  restores: { kind: "RESTORE" },
});

/** Newest first. `before` is the id of the last row already shown. */
export async function listJobs(options: {
  filter?: JobFilter;
  policyId?: string;
  serverId?: string;
  before?: string;
  take?: number;
}) {
  const take = options.take ?? 30;
  const rows = await db.job.findMany({
    where: {
      ...filterWhere()[options.filter ?? "all"],
      ...(options.policyId ? { policyId: options.policyId } : {}),
      ...(options.serverId ? { serverId: options.serverId } : {}),
    },
    select: jobListSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(options.before ? { cursor: { id: options.before }, skip: 1 } : {}),
  });
  return { jobs: rows.slice(0, take).map(publicJob), more: rows.length > take };
}

/** Runs queued or going right now, for the overview. */
export async function activeJobs() {
  const rows = await db.job.findMany({
    where: withStatus(ACTIVE_STATUSES),
    select: jobListSelect,
    orderBy: [{ status: "desc" }, { createdAt: "asc" }],
    take: 20,
  });
  return rows.map(publicJob);
}

/** The last runs that ended, for the overview. */
export async function recentRuns(take = 6) {
  const rows = await db.job.findMany({
    where: withStatus(["SUCCEEDED", "FAILED", "CANCELED"]),
    select: jobListSelect,
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map(publicJob);
}

export async function getJob(id: string) {
  const row = await db.job.findUnique({
    where: { id },
    select: {
      ...jobListSelect,
      heartbeatAt: true,
      parentId: true,
      requestedById: true,
      restoreTarget: true,
      restoreDbUser: true,
      safetyCopy: true,
      result: true,
      sourceArtifact: { select: { id: true, createdAt: true, size: true, encrypted: true, format: true, status: true } },
      storageIds: true,
      artifacts: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          objectKey: true,
          size: true,
          sha256: true,
          status: true,
          encrypted: true,
          format: true,
          partCount: true,
          versionId: true,
          etag: true,
          verifiedAt: true,
          checkedAt: true,
          deletedAt: true,
          storage: { select: { id: true, name: true, bucket: true, provider: true } },
        },
      },
    },
  });
  if (!row) return null;
  const events = await db.jobEvent.findMany({
    where: { jobId: id },
    orderBy: { id: "asc" },
    take: 1000,
    select: { id: true, at: true, level: true, stage: true, message: true },
  });
  const copyTo =
    row.kind === "COPY"
      ? await db.storageConnection.findUnique({ where: { id: storageIdsOf(row.storageIds)[0] ?? "" }, select: { name: true } })
      : null;
  const artifacts = row.artifacts.map((copy) => ({ ...copy, size: Number(copy.size) }));
  const { children, ...rest } = row;
  return {
    ...rest,
    status: effectiveStatus(row),
    batch: batchOf(row, children),
    bytesDone: Number(row.bytesDone),
    bytesTotal: row.bytesTotal === null ? null : Number(row.bytesTotal),
    artifacts,
    artifact: bestOf(artifacts) ?? null,
    /** COPY: the name of the storage it copies to. */
    copyTo: copyTo?.name ?? null,
    sourceArtifact: row.sourceArtifact ? { ...row.sourceArtifact, size: Number(row.sourceArtifact.size) } : null,
    result: restoreResult(row.result),
    events: events.map((event) => ({ ...event, id: event.id.toString() })),
  };
}

export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJob>>>;

/** A finished restore's report, as saved (JSON from the agent, checked on the way in). */
export type RestoreResult = { target: string; items: number; bytes: number; details: string[] };

function restoreResult(value: unknown): RestoreResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  return {
    target: typeof v.target === "string" ? v.target : "",
    items: typeof v.items === "number" ? v.items : 0,
    bytes: typeof v.bytes === "number" ? v.bytes : 0,
    details: Array.isArray(v.details) ? v.details.filter((d): d is string => typeof d === "string") : [],
  };
}
