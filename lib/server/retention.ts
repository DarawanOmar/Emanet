import type { Prisma, RetentionMode } from "@/lib/generated/prisma/client";
import { backupKey } from "@/lib/server/backup-count";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { filesFor } from "@/lib/server/files";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";
import { messageOf } from "@/lib/server/storage";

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

type UsedStorages = { storageId: string; extraStorages: Array<{ storageId: string }> };
const storageIdsOf = (policy: UsedStorages) => [policy.storageId, ...policy.extraStorages.map((extra) => extra.storageId)];

type Copy = { id: string; jobId: string | null; storageId: string; createdAt: Date; restores: unknown[] };

/**
 * Which copies the policy's rule lets go. The rule counts backups, not files:
 * one kept in several storages is one backup, and goes from all. In each storage
 * the policy uses now, the newest verified copy stays whatever the rule says,
 * so a storage that misses the latest backup isn't emptied.
 */
export function expiredCopies(policy: RetentionRule & UsedStorages, verified: Copy[], now = new Date()): Set<string> {
  const points = new Map(verified.map((copy) => [backupKey(copy), { id: backupKey(copy), createdAt: copy.createdAt }]));
  const expired = expiredIds(policy, [...points.values()], now);
  const newestFirst = [...verified].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const kept = new Set(storageIdsOf(policy).map((id) => newestFirst.find((copy) => copy.storageId === id)?.id));
  return new Set(verified.filter((copy) => expired.has(backupKey(copy)) && !kept.has(copy.id) && copy.restores.length === 0).map((copy) => copy.id));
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
    select: { retentionMode: true, retentionValue: true, autoClean: true, storageId: true, extraStorages: { select: { storageId: true } } },
  });
  if (!policy) return null;
  const rows = await db.artifact.findMany({
    where: { policyId, status: { in: ["VERIFIED", "MISSING"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, createdAt: true, size: true, status: true, checkedAt: true, storageId: true, storage: { select: { name: true, status: true } }, ...inUse },
  });
  const verified = rows.filter((row) => row.status === "VERIFIED");
  const expired = expiredCopies(policy, verified, now);

  /** One item per backup, with its copies. */
  const backups = new Map<string, typeof rows>();
  for (const row of rows) backups.set(backupKey(row), [...(backups.get(backupKey(row)) ?? []), row]);
  const newest = verified[0] && backupKey(verified[0]);
  const items = [...backups].map(([key, copies]) => {
    const good = copies.filter((copy) => copy.status === "VERIFIED");
    // The one to restore from: verified, in a storage that works.
    const best = good.find((copy) => copy.storage.status !== "FAILED") ?? good[0] ?? copies[0];
    return {
      id: best.id,
      jobId: best.jobId,
      createdAt: best.createdAt,
      size: Number(best.size),
      status: best.status,
      copies: copies.map((copy) => ({ id: copy.id, storage: copy.storage.name, status: copy.status })),
      latest: key === newest,
      expired: copies.some((copy) => expired.has(copy.id)),
      inUse: copies.some((copy) => copy.restores.length > 0),
    };
  });
  const sum = (list: typeof rows) => list.reduce((total, copy) => total + Number(copy.size), 0);
  // "Each one confirmed since …": the oldest check; null while any one is unchecked.
  const checks = verified.map((row) => row.checkedAt);
  const checkedSince = checks.length > 0 && checks.every(Boolean) ? new Date(Math.min(...checks.map((d) => d!.getTime()))) : null;

  return {
    autoClean: policy.autoClean,
    items,
    /** The policy keeps every backup in more than one storage. */
    manyStorages: policy.extraStorages.length > 0,
    count: items.filter((item) => item.status === "VERIFIED").length,
    bytes: sum(verified),
    missing: rows.length - verified.length,
    expiredCount: items.filter((item) => item.expired).length,
    expiredBytes: sum(verified.filter((copy) => expired.has(copy.id))),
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
 * Deletes a policy's expired backups from storage, oldest last. A storage
 * that refuses is left alone from then on (the connection is likely broken:
 * no point hammering it), with a storage alert; the others are still cleaned.
 */
export async function applyRetention(policyId: string, now = new Date()): Promise<CleanResult | null> {
  const policy = await db.backupPolicy.findUnique({
    where: { id: policyId },
    select: { name: true, retentionMode: true, retentionValue: true, storageId: true, extraStorages: { select: { storageId: true } }, storage: true },
  });
  if (!policy) return null;
  const verified = await db.artifact.findMany({
    where: { policyId, status: "VERIFIED" },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, createdAt: true, objectKey: true, versionId: true, uploadId: true, size: true, storageId: true, ...inUse },
  });
  const expired = expiredCopies(policy, verified, now);
  const doomed = verified.filter((row) => expired.has(row.id));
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
  const opened = new Map([...storages].map(([id, storage]) => [id, filesFor(storage)]));

  const refusing = new Set<string>();
  /** Backups, not files: one that goes from several storages counts once. */
  const deleted = new Set<string>();
  const failed = new Set<string>();
  try {
    for (const row of doomed) {
      const storage = storages.get(row.storageId);
      const files = opened.get(row.storageId);
      if (!storage || !files) continue;
      if (refusing.has(storage.id)) {
        failed.add(backupKey(row));
        continue;
      }
      try {
        await files.remove(row);
      } catch (error) {
        // Already gone is what we wanted, and no error; anything else stops the clean-up of this storage.
        refusing.add(storage.id);
        failed.add(backupKey(row));
        result.error = messageOf(error);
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
        continue;
      }
      const marked = await db.artifact.updateMany({
        where: { id: row.id, status: "VERIFIED" },
        data: { status: "DELETED", deletedAt: new Date() },
      });
      if (marked.count === 1) {
        deleted.add(backupKey(row));
        result.freedBytes += Number(row.size);
      }
    }
  } finally {
    for (const files of opened.values()) files.close();
  }
  for (const key of failed) deleted.delete(key);
  result.deleted = deleted.size;
  result.failed = failed.size;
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
