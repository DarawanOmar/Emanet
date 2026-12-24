import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  POSTGRES_MIN_AGENT,
  RESTORE_MIN_AGENT,
  versionAtLeast,
  type DownloadResponse,
  type RestoredRequest,
  type RestoreJobSpec,
} from "@/lib/agent-protocol";
import type { ErrorKey } from "@/lib/action-types";
import { insideFolder, isProtectedFolder } from "@/lib/protected-folders";
import type { Artifact, RestoreMode, SourceType, StorageConnection } from "@/lib/generated/prisma/client";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { backupKey } from "@/lib/retention";
import { MAX_STORAGES } from "@/lib/storages";
import { db } from "@/lib/server/db";
import { fileLink } from "@/lib/server/file-links";
import { newestBackups } from "@/lib/server/newest";
import { ACTIVE_STATUSES, logJob, notifyRestore, type JobFailure } from "@/lib/server/jobs";
import { DB_NAME, DEFAULT_PORT } from "@/lib/server/policies";
import { artifactSourceSelect, sourceOfArtifact, type BackupSource } from "@/lib/server/source";
import { clientFor } from "@/lib/server/storage";

/**
 * Restores (docs/plan.md, step 7). The owner picks a verified backup, a
 * server with a connected agent, and a mode: a copy next to the original
 * (default), replacing the original (after a safety copy), or a test that
 * restores into a temporary place, checks it and removes it. The agent
 * downloads the file with a presigned link, checks its SHA-256 before
 * touching anything, decrypts it, and feeds it to mysql, psql or tar.
 */

export const RESTORE_MODES = ["NEW_TARGET", "OVERWRITE", "TEST"] as const satisfies readonly RestoreMode[];
/** Links handed to the agent work this long; it asks again for fresh ones. */
const AGENT_LINK_SECONDS = 12 * 60 * 60;
/** A browser download link works this long. */
const BROWSER_LINK_SECONDS = 15 * 60;

/** An automatic test that failed is tried once more. */
const AUTO_TEST_ATTEMPTS = 2;

export const agentAtLeast = versionAtLeast;

/** The agent version a restore of this kind of backup needs. */
export const restoreMinAgent = (sourceType: SourceType) => (sourceType === "POSTGRES" ? POSTGRES_MIN_AGENT : RESTORE_MIN_AGENT);

/** "20261209" for a moment (UTC): short, sortable, safe in names. */
const stamp = (date: Date) => date.toISOString().slice(0, 10).replaceAll("-", "");

/** What the restore form starts with: a new name next to the original. */
export function defaultTarget(source: Pick<BackupSource, "type" | "name">, backupAt: Date) {
  if (source.type !== "DIRECTORY") {
    const suffix = `_restored_${stamp(backupAt)}`;
    const max = source.type === "POSTGRES" ? 63 : 64;
    // Only names the agent writes to (DB_NAME).
    const name = (source.name || "restore").replace(source.type === "POSTGRES" ? /[^A-Za-z0-9_-]/g : /[^A-Za-z0-9_$-]/g, "_");
    return `${name.slice(0, max - suffix.length)}${suffix}`;
  }
  const time = backupAt.toISOString().slice(11, 16).replace(":", "");
  return `${source.name || "/restore"}-restored-${stamp(backupAt)}-${time}`;
}

export type RestoreInput = {
  artifactId: string;
  serverId: string;
  mode: RestoreMode;
  /** NEW_TARGET: the new database name or folder path. */
  target: string;
  /** OVERWRITE: the original's name, typed again. */
  confirm: string;
  /** MySQL / PostgreSQL: "policy" signs in as the policy's user; "other" with dbUser / dbPassword. */
  account: "policy" | "other";
  dbUser: string;
  dbPassword: string;
};

type Refused = { ok: false; error: ErrorKey; field?: string };
const no = (error: ErrorKey, field?: string): Refused => ({ ok: false, error, field });

function checkPath(path: string, original: string | null, sameServer: boolean): Refused | null {
  const segments = path.split("/");
  if (!path.startsWith("/") || path.length < 2 || path.length > 1024 || segments.includes("..") || segments.includes(".") || /[\0\n]/.test(path)) {
    return no("pathInvalid", "target");
  }
  if (isProtectedFolder(path)) return no("targetProtected", "target");
  if (sameServer && original && (insideFolder(path, original) || insideFolder(original, path))) return no("targetOverlaps", "target");
  return null;
}

/**
 * Queues a restore; `auto` for one nobody asked for (auto-test.ts). Refused while a backup or restore of
 * the same policy is queued or running.
 */
export async function enqueueRestore(
  raw: RestoreInput,
  requestedById: string | null,
  auto?: { attempt: number },
): Promise<{ ok: true; jobId: string; policyName: string } | Refused> {
  if (!RESTORE_MODES.includes(raw.mode)) return no("generic", "mode");
  const artifact = await db.artifact.findUnique({
    where: { id: raw.artifactId },
    select: {
      id: true,
      status: true,
      database: true,
      ...artifactSourceSelect,
      policy: { select: { ...artifactSourceSelect.policy.select, name: true } },
    },
  });
  if (!artifact) return no("notFound");
  if (artifact.status !== "VERIFIED") return no("backupUnavailable");
  const policy = artifact.policy;
  const { source, known } = await sourceOfArtifact(artifact);

  const server = await db.server.findUnique({
    where: { id: raw.serverId },
    select: { id: true, agentVersion: true, _count: { select: { credentials: { where: { revokedAt: null } } } } },
  });
  if (!server) return no("serverRequired", "serverId");
  if (server._count.credentials === 0) return no("agentNotConnected", "serverId");
  if (!agentAtLeast(server.agentVersion, RESTORE_MIN_AGENT)) return no("agentTooOld", "serverId");
  if (!agentAtLeast(server.agentVersion, restoreMinAgent(source.type))) return no("agentTooOldPostgres", "serverId");
  const sameServer = server.id === source.serverId;
  const database = source.type === "DIRECTORY" ? null : source.type;
  // The original of this backup, whatever its policy backs up today.
  const original = source.name || null;

  let target: string | null = null;
  if (raw.mode === "NEW_TARGET") {
    target = raw.target.trim();
    if (database) {
      if (!DB_NAME[database].test(target)) return no("dbNameInvalid", "target");
      if (sameServer && target.toLowerCase() === (original ?? "").toLowerCase()) return no("targetIsOriginal", "target");
    } else {
      target = target.replace(/\/+$/, "");
      const bad = checkPath(target, original, sameServer);
      if (bad) return bad;
    }
  } else if (raw.mode === "OVERWRITE") {
    if (!known || !original) return no("sourceUnknown", "confirm");
    if (!database && isProtectedFolder(original.replace(/\/+$/, ""), true)) return no("targetProtected", "confirm");
    if (raw.confirm.trim() !== original) return no("confirmMismatch", "confirm");
    target = original;
  }

  let dbUser: string | null = null;
  let dbPassEnc: string | null = null;
  if (database && raw.account === "other") {
    dbUser = raw.dbUser.trim();
    if (!dbUser || dbUser.length > 80) return no("dbUserRequired", "dbUser");
    if (raw.dbPassword.length > 200) return no("generic", "dbPassword");
    dbPassEnc = raw.dbPassword ? sealSecret(raw.dbPassword) : null;
  } else if (database && policy.sourceType !== database) {
    // The policy signs in to another kind of database by now.
    return no("dbUserRequired", "dbUser");
  }

  const queued = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM BackupPolicy WHERE id = ${policy.id} FOR UPDATE`;
    const active = await tx.job.findFirst({
      where: { policyId: policy.id, status: { in: [...ACTIVE_STATUSES] } },
      select: { id: true },
    });
    if (active) return null;
    const job = await tx.job.create({
      data: {
        kind: "RESTORE",
        trigger: auto ? "SCHEDULE" : "MANUAL",
        policyId: policy.id,
        serverId: server.id,
        database: artifact.database,
        sourceArtifactId: artifact.id,
        restoreMode: raw.mode,
        restoreTarget: target,
        restoreDbUser: dbUser,
        restoreDbPassEnc: dbPassEnc,
        attempt: auto?.attempt ?? 1,
        maxAttempts: auto ? AUTO_TEST_ATTEMPTS : 1,
        requestedById,
      },
      select: { id: true },
    });
    const what =
      raw.mode === "TEST"
        ? `Queued${auto ? " automatically" : ""}: test restore into a temporary place, checked and then removed.`
        : raw.mode === "OVERWRITE"
          ? `Queued: restore replacing ${target}, after a safety copy of it.`
          : `Queued: restore into ${target}.`;
    await tx.jobEvent.create({
      data: { jobId: job.id, message: `${what} Backup from ${artifact.createdAt.toISOString()}. Waiting for the agent.` },
    });
    return job.id;
  });
  if (!queued) return no("jobActive");
  return { ok: true, jobId: queued, policyName: policy.name };
}

/** A fresh link for an agent, for a restore or a copy. */
export async function downloadFor(artifact: Parameters<typeof linkTo>[0]): Promise<DownloadResponse> {
  return {
    url: await linkTo(artifact, AGENT_LINK_SECONDS),
    expiresAt: new Date(Date.now() + AGENT_LINK_SECONDS * 1000).toISOString(),
  };
}

/** A link to the backup file: straight from the bucket, or through the app for Google Drive. */
async function linkTo(artifact: Pick<Artifact, "id" | "objectKey" | "versionId"> & { storage: StorageConnection }, seconds: number, filename?: string) {
  const { storage } = artifact;
  if (storage.provider === "GDRIVE") return fileLink(artifact.id, seconds, filename);
  const s3 = clientFor(storage);
  const command = new GetObjectCommand({
    Bucket: storage.bucket,
    Key: artifact.objectKey,
    VersionId: artifact.versionId ?? undefined,
    ...(filename ? { ResponseContentDisposition: `attachment; filename="${filename}"` } : {}),
  });
  return getSignedUrl(s3, command, { expiresIn: seconds }).finally(() => s3.destroy());
}

/** Everything the agent needs for a restore, secrets included (sent over HTTPS only). */
export async function restoreSpecFor(jobId: string): Promise<RestoreJobSpec> {
  const job = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      id: true,
      restoreMode: true,
      restoreTarget: true,
      restoreDbUser: true,
      restoreDbPassEnc: true,
      policy: {
        select: {
          id: true,
          name: true,
          sourceType: true,
          dbHost: true,
          dbPort: true,
          dbUser: true,
          dbPasswordEnc: true,
          passphraseEnc: true,
        },
      },
      sourceArtifact: {
        include: { storage: true, job: artifactSourceSelect.job, policy: artifactSourceSelect.policy },
      },
    },
  });
  const artifact = job.sourceArtifact;
  if (!artifact || artifact.status !== "VERIFIED") {
    throw new Error("The backup is no longer available: it was deleted, or is missing from storage.");
  }
  const p = job.policy;
  if (artifact.encrypted && !p.passphraseEnc) throw new Error("The backup is encrypted, but its policy has no passphrase.");
  const mode = job.restoreMode ?? "NEW_TARGET";
  const target = mode === "TEST" ? "" : (job.restoreTarget ?? "");

  const { source } = await sourceOfArtifact(artifact);
  let restoreTarget: RestoreJobSpec["target"];
  if (source.type !== "DIRECTORY") {
    const other = !!job.restoreDbUser;
    const samePolicy = p.sourceType === source.type;
    if (!samePolicy && !other) throw new Error("The policy now backs up something else, so its account can't be used. Start the restore again.");
    // The policy knows best where its database server is now.
    const { host, port } = samePolicy
      ? { host: p.dbHost ?? "127.0.0.1", port: p.dbPort }
      : { host: source.host ?? "127.0.0.1", port: source.port };
    const password = other ? (job.restoreDbPassEnc ? openSecret(job.restoreDbPassEnc) : "") : p.dbPasswordEnc ? openSecret(p.dbPasswordEnc) : "";
    restoreTarget = {
      type: source.type,
      host,
      port: port ?? DEFAULT_PORT[source.type],
      user: other ? job.restoreDbUser! : (p.dbUser ?? ""),
      password,
      database: target,
      // Another account with no password, on this machine: through the local socket
      // (MySQL's root, or PostgreSQL's postgres, on Debian/Ubuntu).
      socket: other && !password && ["127.0.0.1", "localhost", "::1"].includes(host),
    };
  } else {
    restoreTarget = { type: "DIRECTORY", path: target };
  }

  return {
    id: job.id,
    kind: "RESTORE",
    policy: { id: p.id, name: p.name },
    mode,
    target: restoreTarget,
    artifact: {
      id: artifact.id,
      size: Number(artifact.size),
      sha256: artifact.sha256,
      format: artifact.format,
      encrypted: artifact.encrypted,
      createdAt: artifact.createdAt.toISOString(),
    },
    download: await downloadFor(artifact),
    encryption: artifact.encrypted && p.passphraseEnc ? { passphrase: openSecret(p.passphraseEnc) } : null,
  };
}

const refuse = (status: JobFailure["status"], error: string, message: string): JobFailure => ({ ok: false, status, error, message });

async function runningDownload(serverId: string, jobId: string) {
  const job = await db.job.findFirst({
    where: { id: jobId, serverId },
    select: { id: true, kind: true, status: true, sourceArtifact: { include: { storage: true } } },
  });
  if (!job) return refuse(404, "jobNotFound", "No such job for this server.");
  if (job.kind === "BACKUP") return refuse(409, "notRestore", "This job downloads nothing.");
  if (job.status !== "RUNNING") return refuse(409, "jobNotRunning", "This job is no longer running.");
  return job;
}

/** A fresh link to the backup file, for a download that outlived the first one. */
export async function freshDownload(serverId: string, jobId: string): Promise<({ ok: true } & DownloadResponse) | JobFailure> {
  const job = await runningDownload(serverId, jobId);
  if ("ok" in job) return job;
  const artifact = job.sourceArtifact;
  if (!artifact || artifact.status !== "VERIFIED") return refuse(409, "backupUnavailable", "The backup is no longer available.");
  return { ok: true, ...(await downloadFor(artifact)) };
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/**
 * The agent finished a restore: the run succeeds, with what it reported. Safe
 * to ask again when the answer got lost. A run the app had given up on counts
 * too: the restore is there.
 */
export async function finishRestore(serverId: string, jobId: string, body: RestoredRequest) {
  const job = await db.job.findFirst({ where: { id: jobId, serverId }, select: { kind: true, status: true, restoreMode: true, policyId: true, database: true } });
  if (!job) return refuse(404, "jobNotFound", "No such job for this server.");
  if (job.kind !== "RESTORE") return refuse(409, "notRestore", "This job isn't a restore.");
  if (job.status === "SUCCEEDED") return { ok: true as const };
  if (job.status === "QUEUED") return refuse(409, "jobNotRunning", "This job hasn't started.");
  const target = text(body?.target, 1024);
  const safetyCopy = text(body?.safetyCopy, 1024) || null;
  const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
  const details = Array.isArray(body?.details) ? body.details.slice(0, 20).map((line) => text(line, 300)).filter(Boolean) : [];
  const now = new Date();
  const closed = await db.job.updateMany({
    where: { id: jobId, status: { in: ["RUNNING", "FAILED", "CANCELED"] } },
    data: {
      status: "SUCCEEDED",
      stage: "RESTORE",
      finishedAt: now,
      heartbeatAt: now,
      error: null,
      safetyCopy,
      restoreDbPassEnc: null,
      result: { target, items: count(body?.items), bytes: count(body?.bytes), details },
    },
  });
  if (closed.count !== 1) return { ok: true as const }; // the same report, twice at once
  if (job.restoreMode === "TEST") {
    await db.backupPolicy.update({ where: { id: job.policyId }, data: { lastTestedAt: now } });
    if (job.database) await db.policyDatabase.updateMany({ where: { policyId: job.policyId, name: job.database }, data: { lastTestedAt: now } });
  }
  await logJob(jobId, [
    ...details.map((message) => ({ level: "INFO" as const, stage: "RESTORE" as const, message })),
    ...(safetyCopy ? [{ level: "INFO" as const, stage: "RESTORE" as const, message: `Safety copy of what was there before: ${safetyCopy}` }] : []),
    { level: "INFO", stage: "RESTORE", message: "Restore finished." },
  ]);
  await notifyRestore(jobId, "RESTORE_SUCCEEDED");
  return { ok: true as const };
}

// ─── Screens ─────────────────────────────────────────────────────────────────

/** "web-1-shop-db-20261209T020000Z-ab12cd34.sql.gz.enc": a file name that says what it is. */
function fileNameFor(objectKey: string, prefix: string) {
  const rest = objectKey.startsWith(prefix) ? objectKey.slice(prefix.length) : objectKey;
  return rest.split("/").filter(Boolean).join("-").replace(/[^A-Za-z0-9._-]/g, "_");
}

/** A short-lived link the browser downloads the file from. */
export async function browserDownload(artifactId: string) {
  const artifact = await db.artifact.findUnique({
    where: { id: artifactId },
    include: { storage: true, policy: { select: { id: true, name: true } } },
  });
  if (!artifact || artifact.status !== "VERIFIED") return null;
  const url = await linkTo(artifact, BROWSER_LINK_SECONDS, fileNameFor(artifact.objectKey, artifact.storage.prefix));
  return { url, policy: artifact.policy };
}

const pointSelect = { id: true, createdAt: true, size: true, encrypted: true, checkedAt: true, jobId: true } as const;

/** Policies with verified backups, each with its newest restore points. */
export async function restorePoints(options: { policyId?: string; perPolicy?: number; database?: string } = {}) {
  const perPolicy = options.perPolicy ?? 5;
  const rows = await db.backupPolicy.findMany({
    where: { ...(options.policyId ? { id: options.policyId } : {}), artifacts: { some: { status: "VERIFIED" } } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      sourceType: true,
      dbName: true,
      sourcePath: true,
      server: { select: { id: true, name: true } },
      artifacts: {
        where: { status: "VERIFIED", database: options.database ?? null },
        orderBy: { createdAt: "desc" },
        // Each may be there more than once: one copy per storage.
        take: perPolicy * MAX_STORAGES,
        select: { ...pointSelect, storage: { select: { status: true } } },
      },
    },
  });
  const newest = await newestBackups(rows.map((row) => row.id));
  return rows.map((row) => {
    const points = new Map<string, (typeof row.artifacts)[number]>();
    for (const copy of row.artifacts) {
      const known = points.get(backupKey(copy));
      // The copy to restore from is one whose storage works.
      if (!known || (known.storage.status === "FAILED" && copy.storage.status !== "FAILED")) points.set(backupKey(copy), copy);
    }
    return {
      ...row,
      /** For a policy with all databases: the newest backup of each. Pick one to see its others. */
      databases: newest.flatMap((backup) => (backup.policyId === row.id && backup.database !== null ? [{ ...backup, database: backup.database }] : [])),
      count: newest.find((backup) => backup.policyId === row.id && backup.database === (options.database ?? null))?.count ?? 0,
      artifacts: [...points.values()].slice(0, perPolicy).map((a) => ({ ...a, size: Number(a.size) })),
    };
  });
}

export type RestorePolicy = Awaited<ReturnType<typeof restorePoints>>[number];

/** One restore point with what the restore form needs: the servers it can go to. */
export async function getRestorePoint(artifactId: string) {
  const artifact = await db.artifact.findUnique({
    where: { id: artifactId },
    select: {
      ...pointSelect,
      status: true,
      database: true,
      sha256: true,
      ...artifactSourceSelect,
      storage: { select: { name: true, bucket: true } },
      policy: { select: { ...artifactSourceSelect.policy.select, name: true, dbUser: true } },
    },
  });
  if (!artifact) return null;
  const { source, known } = await sourceOfArtifact(artifact);
  const [newest, otherCopies, servers] = await Promise.all([
    db.artifact.findFirst({
      where: { policyId: artifact.policy.id, database: artifact.database, status: "VERIFIED" },
      orderBy: { createdAt: "desc" },
      select: { id: true, jobId: true },
    }),
    db.artifact.findMany({
      where: { jobId: artifact.jobId ?? "", id: { not: artifact.id }, status: "VERIFIED" },
      select: { id: true, storage: { select: { name: true } } },
    }),
    db.server.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        agentVersion: true,
        lastSeenAt: true,
        _count: { select: { credentials: { where: { revokedAt: null } } } },
      },
    }),
  ]);
  return {
    ...artifact,
    size: Number(artifact.size),
    latest: !!newest && backupKey(newest) === backupKey(artifact),
    /** The same backup in the policy's other storages. */
    otherCopies,
    source,
    /** False: the policy was edited since, and this older backup doesn't say what it was made from. */
    sourceKnown: known,
    /** The policy's own account can sign in for this restore. */
    policyAccount: artifact.policy.sourceType === source.type,
    servers: servers.map((s) => ({
      id: s.id,
      name: s.name,
      agentVersion: s.agentVersion,
      connected: s._count.credentials > 0,
      canRestore: s._count.credentials > 0 && agentAtLeast(s.agentVersion, restoreMinAgent(source.type)),
    })),
    defaultTarget: defaultTarget(source, artifact.createdAt),
  };
}

export type RestorePoint = NonNullable<Awaited<ReturnType<typeof getRestorePoint>>>;
