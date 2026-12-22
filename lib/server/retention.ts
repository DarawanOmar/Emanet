import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import type { Prisma, RetentionMode } from "@/lib/generated/prisma/client";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";
import { clientFor, isGone, messageOf } from "@/lib/server/storage";

/**
 * How long backups are kept (docs/plan.md, step 6). A policy keeps its
 * verified backups for N days, or the last N, or only the latest. Whatever
 * the rule, the newest verified backup is never deleted, and neither is one
 * a restore is reading. Deletes name the stored version, so versioned
 * buckets (B2) really free the space.
 */

const DAY_MS = 24 * 60 * 60_000;

export type RetentionRule = { retentionMode: RetentionMode; retentionValue: number };
type Point = { id: string; createdAt: Date };

/** Which of a policy's verified backups its rule lets go. */
export function expiredIds(rule: RetentionRule, points: Point[], now = new Date()): Set<string> {
  const newestFirst = [...points].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  // The newest one is out of reach of every rule.
  const older = newestFirst.slice(1);
  switch (rule.retentionMode) {
    case "LATEST":
      return new Set(older.map((p) => p.id));
    case "COUNT":
      return new Set(newestFirst.slice(Math.max(1, rule.retentionValue)).map((p) => p.id));
    case "DAYS": {
      const cutoff = now.getTime() - Math.max(1, rule.retentionValue) * DAY_MS;
      return new Set(older.filter((p) => p.createdAt.getTime() < cutoff).map((p) => p.id));
    }
  }
}

/** Verified backups a restore is reading right now: kept until it's done. */
const inUse = {
  restores: { where: { status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } },
} satisfies Prisma.ArtifactSelect;

/**
 * A policy's restore points as the policy page lists them, newest first, each
 * marked latest / expired / missing, with the totals the clean-up would free.
 */
export async function storedBackups(policyId: string, now = new Date()) {
  const policy = await db.backupPolicy.findUnique({
    where: { id: policyId },
    select: { retentionMode: true, retentionValue: true, autoClean: true },
  });
  if (!policy) return null;
  const rows = await db.artifact.findMany({
    where: { policyId, status: { in: ["VERIFIED", "MISSING"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, createdAt: true, size: true, status: true, checkedAt: true, ...inUse },
  });
  const verified = rows.filter((row) => row.status === "VERIFIED");
  const expired = expiredIds(policy, verified, now);
  for (const row of verified) if (row.restores.length > 0) expired.delete(row.id);

  const items = rows.map((row) => ({
    id: row.id,
    jobId: row.jobId,
    createdAt: row.createdAt,
    size: Number(row.size),
    status: row.status,
    latest: row.id === verified[0]?.id,
    expired: expired.has(row.id),
    inUse: row.restores.length > 0,
  }));
  const sum = (list: typeof items) => list.reduce((total, item) => total + item.size, 0);
  const verifiedItems = items.filter((item) => item.status === "VERIFIED");
  const expiredItems = items.filter((item) => item.expired);
  // "Each one confirmed since …": the oldest check; null while any one is unchecked.
  const checks = verified.map((row) => row.checkedAt);
  const checkedSince = checks.length > 0 && checks.every(Boolean) ? new Date(Math.min(...checks.map((d) => d!.getTime()))) : null;

  return {
    autoClean: policy.autoClean,
    items,
    count: verifiedItems.length,
    bytes: sum(verifiedItems),
    missing: items.length - verifiedItems.length,
    expiredCount: expiredItems.length,
    expiredBytes: sum(expiredItems),
    checkedSince,
  };
}

export type StoredBackups = NonNullable<Awaited<ReturnType<typeof storedBackups>>>;

export type CleanResult = {
  deleted: number;
  freedBytes: number;
  /** Expired backups left in place because storage refused (or was never asked, after it refused). */
  failed: number;
  error: string | null;
  policyName: string;
};

/**
 * Deletes a policy's expired backups from storage, oldest last. Stops at the
 * first refusal (the connection is likely broken: no point hammering it) and
 * queues a storage alert.
 */
export async function applyRetention(policyId: string, now = new Date()): Promise<CleanResult | null> {
  const policy = await db.backupPolicy.findUnique({
    where: { id: policyId },
    select: { name: true, retentionMode: true, retentionValue: true, storage: true },
  });
  if (!policy) return null;
  const verified = await db.artifact.findMany({
    where: { policyId, status: "VERIFIED" },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, objectKey: true, versionId: true, size: true, storageId: true, ...inUse },
  });
  const expired = expiredIds(policy, verified, now);
  const doomed = verified.filter((row) => expired.has(row.id) && row.restores.length === 0);
  const result: CleanResult = { deleted: 0, freedBytes: 0, failed: 0, error: null, policyName: policy.name };
  if (doomed.length === 0) return result;

  // Backups keep the storage they were written to, even if the policy moved on.
  const storages = new Map([[policy.storage.id, policy.storage]]);
  for (const id of new Set(doomed.map((row) => row.storageId))) {
    if (!storages.has(id)) {
      const other = await db.storageConnection.findUnique({ where: { id } });
      if (other) storages.set(id, other);
    }
  }
  const clients = new Map([...storages].map(([id, storage]) => [id, clientFor(storage)]));

  try {
    for (const [index, row] of doomed.entries()) {
      const storage = storages.get(row.storageId);
      const s3 = clients.get(row.storageId);
      if (!storage || !s3) continue;
      try {
        await s3.send(
          new DeleteObjectCommand({ Bucket: storage.bucket, Key: row.objectKey, VersionId: row.versionId ?? undefined }),
        );
      } catch (error) {
        // Already gone is what we wanted; anything else stops the clean-up.
        let problem = error;
        const gone = await isGone(s3, storage.bucket, error).catch((bucketProblem) => {
          problem = bucketProblem;
          return false;
        });
        if (!gone) {
          result.failed = doomed.length - index;
          result.error = messageOf(problem);
          await notify(
            "STORAGE_ERROR",
            {
              storageId: storage.id,
              storageName: storage.name,
              bucket: storage.bucket,
              problem: "delete",
              error: result.error,
              at: new Date().toISOString(),
            },
            `storage:${storage.id}:delete`,
          );
          break;
        }
      }
      const marked = await db.artifact.updateMany({
        where: { id: row.id, status: "VERIFIED" },
        data: { status: "DELETED", deletedAt: new Date() },
      });
      if (marked.count === 1) {
        result.deleted++;
        result.freedBytes += Number(row.size);
      }
    }
  } finally {
    for (const s3 of clients.values()) s3.destroy();
  }
  return result;
}

/** The worker's pass over policies with auto-clean on. */
export async function autoCleanAll(now = new Date()) {
  const policies = await db.backupPolicy.findMany({ where: { autoClean: true }, select: { id: true } });
  let deleted = 0;
  for (const { id } of policies) {
    const result = await applyRetention(id, now);
    if (!result || (result.deleted === 0 && result.failed === 0)) continue;
    deleted += result.deleted;
    await audit({
      actor: { type: "SYSTEM" },
      action: "retention.auto",
      target: { type: "policy", id, name: result.policyName },
      details: { deleted: result.deleted, freedBytes: result.freedBytes, failed: result.failed, error: result.error },
    });
  }
  return deleted;
}
