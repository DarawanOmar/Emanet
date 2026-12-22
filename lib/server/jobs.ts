import { createHash } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import type { HeadObjectCommandOutput, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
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
import type { JobKind, JobStage, JobStatus, JobTrigger, Prisma } from "@/lib/generated/prisma/client";
import { openSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { notify } from "@/lib/server/notifications";
import { policySourceSelect, savedSource, sourceOf } from "@/lib/server/source";
import { clientFor, isGone, keepsVersions, messageOf } from "@/lib/server/storage";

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
/** Presigned part URLs work this long; the agent asks again for fresh ones if needed. */
const PRESIGN_SECONDS = 12 * 60 * 60;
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
  | { ok: false; error: "notFound" | "jobActive" | "agentNotConnected" | "agentTooOldPostgres"; activeJobId?: string };

/**
 * Queues a backup of a policy. Refused while another run of the same policy
 * is queued or running, so runs never overlap (the policy row is locked
 * while this is decided).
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
        server: { select: { agentVersion: true, _count: { select: { credentials: { where: { revokedAt: null } } } } } },
      },
    });
    const active = await tx.job.findFirst({
      where: { policyId, status: { in: [...ACTIVE_STATUSES] } },
      select: { id: true },
    });
    if (active) return { ok: false, error: "jobActive", activeJobId: active.id };
    if (options.requireAgent && policy.server._count.credentials === 0) return { ok: false, error: "agentNotConnected" };
    if (options.requireAgent && policy.sourceType === "POSTGRES" && !versionAtLeast(policy.server.agentVersion, POSTGRES_MIN_AGENT)) {
      return { ok: false, error: "agentTooOldPostgres" };
    }

    const attempt = options.attempt ?? 1;
    const job = await tx.job.create({
      data: {
        kind: "BACKUP",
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
    return { ok: true, jobId: job.id };
  });
}

/**
 * Stops a run. A queued one is cancelled at once; a running one is flagged
 * and the agent stops at its next report (within seconds).
 */
export async function cancelJob(jobId: string): Promise<{ ok: true; policyName: string } | { ok: false; error: "notFound" | "jobFinished" }> {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { status: true, policy: { select: { name: true } } } });
  if (!job) return { ok: false, error: "notFound" };
  const now = new Date();
  const queued = await db.job.updateMany({
    where: { id: jobId, status: "QUEUED" },
    data: { status: "CANCELED", finishedAt: now, error: "Cancelled before it started." },
  });
  if (queued.count === 1) {
    await logJob(jobId, [{ level: "WARN", message: "Cancelled before the agent picked it up." }]);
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
    select: { kind: true, trigger: true, attempt: true, maxAttempts: true, policyId: true, scheduledFor: true, stage: true },
  });
  // The agent usually logged the same error just before reporting it: say it once.
  const last = await db.jobEvent.findFirst({ where: { jobId }, orderBy: { id: "desc" }, select: { message: true } });
  const line = outcome.canceled ? "Cancelled." : error;
  if (last?.message !== line) {
    await logJob(jobId, [{ level: outcome.canceled ? "WARN" : "ERROR", message: line, stage: job.stage ?? undefined }]);
  }
  await dropUpload(jobId);
  if (job.kind === "BACKUP") {
    await db.backupPolicy.update({ where: { id: job.policyId }, data: { lastRunAt: now } }).catch(() => undefined);
  }

  const retry = !outcome.canceled && outcome.retryable !== false && job.kind === "BACKUP" && job.attempt < job.maxAttempts;
  if (retry) {
    const delay = RETRY_DELAYS_MS[Math.min(job.attempt - 1, RETRY_DELAYS_MS.length - 1)];
    const next = await enqueueBackup(job.policyId, {
      trigger: "RETRY",
      attempt: job.attempt + 1,
      runAfter: new Date(now.getTime() + delay),
      scheduledFor: job.scheduledFor ?? undefined,
    });
    if (next.ok) {
      await logJob(jobId, [
        { level: "INFO", message: `Trying again in ${Math.round(delay / 60_000)} min (attempt ${job.attempt + 1} of ${job.maxAttempts}).` },
      ]);
      return; // the alert waits for the last attempt
    }
  }
  if (outcome.canceled) return;
  if (job.kind === "BACKUP") await notifyRun(jobId, "BACKUP_FAILED");
  else await notifyRestore(jobId, "RESTORE_FAILED");
}

/** Queues the email about a finished restore (restores always say how they ended). */
export async function notifyRestore(jobId: string, kind: "RESTORE_FAILED" | "RESTORE_SUCCEEDED") {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: {
      restoreMode: true,
      restoreTarget: true,
      safetyCopy: true,
      error: true,
      finishedAt: true,
      policy: { select: { name: true } },
      server: { select: { name: true } },
    },
  });
  if (!job) return;
  await notify(kind, {
    jobId,
    policyName: job.policy.name,
    serverName: job.server.name,
    mode: job.restoreMode ?? "NEW_TARGET",
    target: job.restoreTarget ?? "",
    safetyCopy: job.safetyCopy,
    error: job.error ?? "",
    at: (job.finishedAt ?? new Date()).toISOString(),
  });
}

/** Queues the email about a finished run (sent if that alert is switched on). */
async function notifyRun(jobId: string, kind: "BACKUP_FAILED" | "BACKUP_SUCCEEDED") {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: {
      attempt: true,
      error: true,
      claimedAt: true,
      finishedAt: true,
      policy: { select: { id: true, name: true } },
      server: { select: { name: true } },
      artifact: { select: { size: true } },
    },
  });
  if (!job) return;
  const at = (job.finishedAt ?? new Date()).toISOString();
  if (kind === "BACKUP_FAILED") {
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
      size: Number(job.artifact?.size ?? 0),
      durationMs: job.claimedAt && job.finishedAt ? job.finishedAt.getTime() - job.claimedAt.getTime() : null,
      at,
    });
  }
}

/**
 * Removes what a failed job uploaded, so it doesn't linger in the bucket: the
 * parts of an unfinished upload, or a finished file that was never verified.
 * A file that can't be removed stays on record as MISSING, and is looked up later.
 */
async function dropUpload(jobId: string) {
  const artifact = await db.artifact.findUnique({
    where: { jobId },
    select: { id: true, status: true, uploadId: true, objectKey: true, versionId: true, storage: true },
  });
  if (!artifact || artifact.status !== "UPLOADING") return;
  const file = { Bucket: artifact.storage.bucket, Key: artifact.objectKey };
  const s3 = clientFor(artifact.storage);
  try {
    if (artifact.uploadId) await s3.send(new AbortMultipartUploadCommand({ ...file, UploadId: artifact.uploadId }));
    else await s3.send(new DeleteObjectCommand({ ...file, VersionId: artifact.versionId ?? undefined }));
  } catch (error) {
    console.warn("[jobs] could not remove the upload", artifact.objectKey, error);
    if (!artifact.uploadId) return keepUnchecked(artifact.id);
  } finally {
    s3.destroy();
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
        },
      },
    },
  });
  const p = job.policy;
  if (p.encrypt && !p.passphraseEnc) throw new Error("The policy encrypts, but it has no passphrase.");
  await db.job.update({ where: { id: jobId }, data: { source: sourceOf(p) } });
  const database = () => ({
    host: p.dbHost ?? "127.0.0.1",
    user: p.dbUser ?? "",
    password: p.dbPasswordEnc ? openSecret(p.dbPasswordEnc) : "",
    database: p.dbName ?? "",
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
};

async function runningJobOf(serverId: string, jobId: string): Promise<RunningJob | JobFailure> {
  const job = await db.job.findFirst({
    where: { id: jobId, serverId },
    select: { id: true, kind: true, status: true, cancelRequested: true, policyId: true, serverId: true, source: true },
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

/** <prefix><server>/<policy>/20261209T020000Z-<job>.sql.gz.enc */
function objectKeyFor(prefix: string, server: { id: string; name: string }, policy: { id: string; name: string }, jobId: string, format: string) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${prefix}${slug(server.name, server.id)}/${slug(policy.name, policy.id)}/${stamp}-${jobId.slice(-8)}.${format}`;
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
 * Starts the multipart upload of a finished backup file and hands back one
 * presigned URL per part. Asking again (expired links) re-signs the same
 * upload.
 */
export async function startUpload(serverId: string, jobId: string, body: UploadRequest) {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  if (job.status !== "RUNNING") return refuse(409, "jobNotRunning", "This job is no longer running.");
  if (job.kind !== "BACKUP") return refuse(409, "notBackup", "Only a backup uploads a file.");

  const policy = await db.backupPolicy.findUniqueOrThrow({
    where: { id: job.policyId },
    select: {
      id: true,
      name: true,
      sourceType: true,
      encrypt: true,
      storage: true,
      server: { select: { id: true, name: true } },
    },
  });
  // As it was when the run started: the policy may have been edited since.
  const source = savedSource(job.source);
  const invalid = checkUpload(body, { sourceType: source?.type ?? policy.sourceType, encrypt: policy.encrypt });
  if (invalid) return refuse(400, "uploadInvalid", invalid);

  const storage = policy.storage;
  const s3 = clientFor(storage);
  try {
    let artifact = await db.artifact.findUnique({ where: { jobId } });
    if (artifact) {
      const same =
        artifact.status === "UPLOADING" &&
        artifact.uploadId &&
        artifact.sha256 === body.sha256 &&
        Number(artifact.size) === body.size &&
        artifact.partSize === body.partSize;
      if (!same) return refuse(409, "uploadExists", "This job already uploaded a different file.");
    } else {
      const objectKey = objectKeyFor(storage.prefix, policy.server, policy, jobId, body.format);
      const created = await s3.send(
        new CreateMultipartUploadCommand({
          Bucket: storage.bucket,
          Key: objectKey,
          ContentType: "application/octet-stream",
          Metadata: { sha256: body.sha256, job: jobId, policy: policy.id, format: body.format },
        }),
      );
      if (!created.UploadId) throw new Error("Storage did not return an upload id.");
      artifact = await db.artifact.create({
        data: {
          jobId,
          policyId: policy.id,
          storageId: storage.id,
          source: source ?? undefined,
          objectKey,
          uploadId: created.UploadId,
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
        { level: "INFO", stage: "TRANSFER", message: `Upload started: ${body.partMd5s.length} part(s) to ${storage.bucket}/${objectKey}` },
      ]);
    }

    const md5s = artifact.partMd5s as string[];
    const parts = await Promise.all(
      md5s.map(async (md5, index) => ({
        partNumber: index + 1,
        url: await getSignedUrl(
          s3,
          new UploadPartCommand({
            Bucket: storage.bucket,
            Key: artifact.objectKey,
            UploadId: artifact.uploadId!,
            PartNumber: index + 1,
            ContentMD5: md5,
          }),
          // Content-MD5 is signed: a part with other bytes, or without the header, is refused.
          { expiresIn: PRESIGN_SECONDS, signableHeaders: new Set(["content-md5"]) },
        ),
      })),
    );
    return {
      ok: true as const,
      artifactId: artifact.id,
      objectKey: artifact.objectKey,
      expiresAt: new Date(Date.now() + PRESIGN_SECONDS * 1000).toISOString(),
      parts,
    };
  } catch (error) {
    return refuse(502, "storageError", `Storage refused the upload: ${messageOf(error)}`);
  } finally {
    s3.destroy();
  }
}

/** S3's ETag for a multipart object: MD5 of the parts' MD5s, then "-<parts>". */
function multipartEtag(partMd5s: string[]) {
  const joined = Buffer.concat(partMd5s.map((md5) => Buffer.from(md5, "base64")));
  return `${createHash("md5").update(joined).digest("hex")}-${partMd5s.length}`;
}

/** Looks at a file, again after a pause while storage has a hiccup. Null: it isn't there. */
async function lookAt(s3: S3Client, bucket: string, key: string, versionId: string | null, expected: boolean): Promise<HeadObjectCommandOutput | null> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId ?? undefined }));
    } catch (error) {
      const gone = await isGone(s3, bucket, error).catch(() => false);
      if (gone && !expected) return null;
      const pause = LOOK_PAUSES_MS[attempt];
      if (pause === undefined || Date.now() - started > LOOK_FOR_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/**
 * Finishes the upload and checks what storage now holds: the size must
 * match, and so must the multipart ETag where the provider computes it from
 * MD5s. Only then is the job SUCCEEDED and the file a VERIFIED restore point.
 * Safe to ask again: the agent does when the answer got lost.
 */
export async function completeUpload(serverId: string, jobId: string, body: CompleteRequest) {
  const job = await runningJobOf(serverId, jobId);
  if ("ok" in job) return job;
  if (job.kind !== "BACKUP") return refuse(409, "notBackup", "Only a backup uploads a file.");
  const artifact = await db.artifact.findUnique({ where: { jobId }, include: { storage: true } });
  const already = { ok: true as const, status: "VERIFIED" as const, checks: ["Checked before."] };
  if (job.status === "SUCCEEDED" && artifact?.status === "VERIFIED") return already;
  if (job.status !== "RUNNING") return refuse(409, "jobNotRunning", "This job is no longer running.");
  if (!artifact || artifact.status !== "UPLOADING") {
    return refuse(409, "noUpload", "There is no upload in progress for this job.");
  }
  const parts = Array.isArray(body?.parts) ? body.parts : [];
  const ordered =
    parts.length === artifact.partCount &&
    parts.every(
      (part, index) => part?.partNumber === index + 1 && typeof part.etag === "string" && part.etag.length > 0 && part.etag.length < 200,
    );
  if (!ordered) return refuse(400, "partsInvalid", `Send all ${artifact.partCount} parts, in order, with their ETags.`);

  await db.job.update({ where: { id: jobId }, data: { stage: "VERIFY", heartbeatAt: new Date() } });
  const { bucket } = artifact.storage;
  const key = artifact.objectKey;
  const s3 = clientFor(artifact.storage, { timeoutMs: COMPLETE_TIMEOUT_MS });
  /** Storage can't say whether the file is good: the run fails, the file stays on record. */
  const unchecked = async (error: unknown) => {
    await keepUnchecked(artifact.id);
    await finishFailed(jobId, {
      error: `Could not check the upload: ${messageOf(error)}. The file is kept, and looked up again later.`,
      stage: "VERIFY",
    });
    return refuse(502, "verifyError", "Could not check the upload.");
  };
  try {
    // R2 reports a version id it won't accept back: don't keep it.
    const versionOf = (reply: { VersionId?: string }) => (keepsVersions(artifact.storage.provider) ? (reply.VersionId ?? null) : null);
    let { versionId } = artifact;
    let head: HeadObjectCommandOutput | null = null;
    if (artifact.uploadId) {
      try {
        const completed = await s3.send(
          new CompleteMultipartUploadCommand({
            Bucket: bucket,
            Key: key,
            UploadId: artifact.uploadId,
            MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
          }),
        );
        versionId = versionOf(completed);
      } catch (error) {
        // It may have worked all the same, with only the answer lost.
        try {
          head = await lookAt(s3, bucket, key, null, false);
        } catch {
          return await unchecked(error);
        }
        if (!head) {
          await finishFailed(jobId, { error: `Storage could not finish the upload: ${messageOf(error)}`, stage: "VERIFY" });
          return refuse(502, "completeFailed", "Storage could not finish the upload.");
        }
        versionId = versionOf(head);
      }
      // From here on there is a file, not an upload.
      await db.artifact.updateMany({ where: { id: artifact.id, status: "UPLOADING" }, data: { uploadId: null, versionId } });
    }

    if (!head) {
      try {
        head = await lookAt(s3, bucket, key, versionId, true);
      } catch (error) {
        return await unchecked(error);
      }
    }
    if (!head) return await unchecked(new Error("The file isn't there."));
    const checks: string[] = [];
    const problems: string[] = [];
    const size = Number(artifact.size);
    if (head.ContentLength === size) checks.push(`Size matches: ${size} bytes.`);
    else problems.push(`Size differs: storage has ${head.ContentLength ?? "?"} bytes, the agent sent ${size}.`);

    const etag = (head.ETag ?? "").replaceAll('"', "");
    if (/^[0-9a-f]{32}-\d+$/.test(etag)) {
      const expected = multipartEtag(artifact.partMd5s as string[]);
      if (etag === expected) checks.push(`ETag matches the parts' MD5 checksums (${etag}).`);
      else problems.push(`ETag differs: storage has ${etag}, the parts add up to ${expected}.`);
    } else {
      checks.push("Each part was checked by storage on arrival (Content-MD5); this provider's ETag isn't MD5-based.");
    }

    const now = new Date();
    if (problems.length > 0) {
      // A file that doesn't match is useless as a restore point: remove it, keep the record.
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId ?? undefined })).catch(() => undefined);
      await db.artifact.update({
        where: { id: artifact.id },
        data: { status: "MISMATCH", uploadId: null, versionId, etag: etag || null, deletedAt: now },
      });
      await logJob(jobId, problems.map((message) => ({ level: "ERROR" as const, stage: "VERIFY" as const, message })));
      await finishFailed(jobId, { error: `Verification failed. ${problems.join(" ")}`, stage: "VERIFY" });
      return refuse(409, "verifyFailed", problems.join(" "));
    }

    const won = await db.$transaction(async (tx) => {
      const closed = await tx.job.updateMany({
        where: { id: jobId, status: "RUNNING" },
        data: { status: "SUCCEEDED", stage: "VERIFY", finishedAt: now, bytesDone: artifact.size, heartbeatAt: now, error: null },
      });
      if (closed.count !== 1) return false;
      await tx.artifact.update({
        where: { id: artifact.id },
        data: { status: "VERIFIED", uploadId: null, versionId, etag: etag || null, verifiedAt: now, checkedAt: now },
      });
      await tx.backupPolicy.update({ where: { id: job.policyId }, data: { lastRunAt: now } });
      return true;
    });
    if (!won) {
      // The same question asked twice at once, or the run was given up meanwhile.
      const now = await db.job.findUnique({ where: { id: jobId }, select: { status: true } });
      return now?.status === "SUCCEEDED" ? already : refuse(409, "jobNotRunning", "This job is no longer running.");
    }
    await logJob(jobId, [
      ...checks.map((message) => ({ level: "INFO" as const, stage: "VERIFY" as const, message })),
      { level: "INFO", stage: "VERIFY", message: "Verified. This backup is a restore point." },
    ]);
    await notifyRun(jobId, "BACKUP_SUCCEEDED");
    return { ok: true as const, status: "VERIFIED" as const, checks };
  } catch (error) {
    return await unchecked(error);
  } finally {
    s3.destroy();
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
  policy: { select: { id: true, name: true, sourceType: true, encrypt: true } },
  server: { select: { id: true, name: true } },
  artifact: { select: { size: true, status: true, encrypted: true } },
} as const;

type RawJob = Prisma.JobGetPayload<{ select: typeof jobListSelect }>;

/** BigInts become numbers before anything reaches a screen. */
function publicJob(row: RawJob) {
  return {
    ...row,
    bytesDone: Number(row.bytesDone),
    bytesTotal: row.bytesTotal === null ? null : Number(row.bytesTotal),
    artifact: row.artifact ? { ...row.artifact, size: Number(row.artifact.size) } : null,
  };
}

export type JobRow = ReturnType<typeof publicJob>;

export const JOB_FILTERS = ["all", "active", "succeeded", "failed", "restores"] as const;
export type JobFilter = (typeof JOB_FILTERS)[number];

const FILTER_WHERE: Record<JobFilter, Prisma.JobWhereInput> = {
  all: {},
  active: { status: { in: [...ACTIVE_STATUSES] } },
  succeeded: { status: "SUCCEEDED" },
  failed: { status: { in: ["FAILED", "CANCELED"] } },
  restores: { kind: "RESTORE" },
};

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
      ...FILTER_WHERE[options.filter ?? "all"],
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
    where: { status: { in: [...ACTIVE_STATUSES] } },
    select: jobListSelect,
    orderBy: [{ status: "desc" }, { createdAt: "asc" }],
    take: 20,
  });
  return rows.map(publicJob);
}

/** The last runs that ended, for the overview. */
export async function recentRuns(take = 6) {
  const rows = await db.job.findMany({
    where: { status: { in: ["SUCCEEDED", "FAILED", "CANCELED"] } },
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
      requestedById: true,
      restoreTarget: true,
      restoreDbUser: true,
      safetyCopy: true,
      result: true,
      sourceArtifact: { select: { id: true, createdAt: true, size: true, encrypted: true, format: true, status: true } },
      artifact: {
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
          storage: { select: { id: true, name: true, bucket: true } },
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
  return {
    ...row,
    bytesDone: Number(row.bytesDone),
    bytesTotal: row.bytesTotal === null ? null : Number(row.bytesTotal),
    artifact: row.artifact ? { ...row.artifact, size: Number(row.artifact.size) } : null,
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
