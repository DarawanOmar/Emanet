import type { Prisma } from "@/lib/generated/prisma/client";
import { backupKey, expiredCopies, type StoredCopy } from "@/lib/retention";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { filesFor } from "@/lib/server/files";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";
import { messageOf } from "@/lib/server/storage";

/**
 * Deletes the backups a policy's keep rule lets go (the rule itself:
 * lib/retention.ts). Whatever the rule, the newest verified backup is never
 * deleted, and neither is one a restore is reading. After a backup that is far
 * smaller than usual nothing is, until the owner says it is fine. Deletes name
 * the stored version, so versioned buckets (B2) really free the space.
 */

/** Auto-clean leaves out backups newer than this: their size may not be checked yet (size-check.ts). */
const SETTLE_MS = 60_000;

const ruleSelect = {
  retentionMode: true,
  retentionValue: true,
  keepDaily: true,
  keepWeekly: true,
  keepMonthly: true,
  timezone: true,
  cleanHoldAt: true,
  cleanHoldJobId: true,
  storageId: true,
  extraStorages: { select: { storageId: true } },
} satisfies Prisma.BackupPolicySelect;

type UsedStorages = { storageId: string; extraStorages: Array<{ storageId: string }> };
const storageIdsOf = (policy: UsedStorages) => [policy.storageId, ...policy.extraStorages.map((extra) => extra.storageId)];

const asCopy = <T extends { id: string; jobId: string | null; storageId: string; createdAt: Date; restores: unknown[] }>(row: T): StoredCopy => ({
  id: row.id,
  jobId: row.jobId,
  storageId: row.storageId,
  createdAt: row.createdAt,
  inUse: row.restores.length > 0,
});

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
    select: { ...ruleSelect, autoClean: true },
  });
  if (!policy) return null;
  const rows = await db.artifact.findMany({
    where: { policyId, status: { in: ["VERIFIED", "MISSING"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, createdAt: true, size: true, status: true, checkedAt: true, storageId: true, storage: { select: { name: true, status: true } }, ...inUse },
  });
  const verified = rows.filter((row) => row.status === "VERIFIED");
  const expired = expiredCopies(policy, storageIdsOf(policy), verified.map(asCopy), now);
  // Old runs are cleared from the history: then there is no page to link to.
  const heldBy = policy.cleanHoldJobId
    ? await db.job.findUnique({ where: { id: policy.cleanHoldJobId }, select: { id: true } })
    : null;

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
    /** Nothing is deleted until the owner has looked at a backup that is far too small. */
    hold: policy.cleanHoldAt ? { at: policy.cleanHoldAt, jobId: heldBy?.id ?? null } : null,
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

/** What the policy form needs to preview another rule on the backups there are now. */
export async function retentionSnapshot(policyId: string, now = new Date()) {
  const [policy, rows] = await Promise.all([
    db.backupPolicy.findUnique({ where: { id: policyId }, select: { cleanHoldAt: true } }),
    db.artifact.findMany({
      where: { policyId, status: "VERIFIED" },
      select: { id: true, jobId: true, storageId: true, createdAt: true, size: true, ...inUse },
    }),
  ]);
  return { now, held: !!policy?.cleanHoldAt, copies: rows.map((row) => ({ ...asCopy(row), size: Number(row.size) })) };
}

export type RetentionSnapshot = Awaited<ReturnType<typeof retentionSnapshot>>;

/** The owner has looked at that run's small backup: older ones may go again. A later one keeps its own hold. */
export async function releaseHold(policyId: string, heldAt: Date): Promise<string | null> {
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { name: true } });
  if (!policy) return null;
  await db.backupPolicy.updateMany({
    where: { id: policyId, cleanHoldAt: { lte: heldAt } },
    data: { cleanHoldAt: null, cleanHoldJobId: null },
  });
  return policy.name;
}

export type CleanResult = {
  /** Nothing was deleted: a backup that is far too small waits for the owner. */
  held: boolean;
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
 * `settled`: as if the backups of the last minute weren't there yet.
 */
export async function applyRetention(policyId: string, now = new Date(), { settled = false } = {}): Promise<CleanResult | null> {
  const rows = await db.artifact.findMany({
    where: { policyId, status: "VERIFIED" },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, createdAt: true, objectKey: true, versionId: true, uploadId: true, size: true, storageId: true, verifiedAt: true, ...inUse },
  });
  // Read after the backups: a hold set by the newest of them is seen.
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { ...ruleSelect, name: true, storage: true } });
  if (!policy) return null;
  const verified = settled ? rows.filter((row) => !row.verifiedAt || row.verifiedAt.getTime() <= now.getTime() - SETTLE_MS) : rows;
  const expired = policy.cleanHoldAt ? new Set<string>() : expiredCopies(policy, storageIdsOf(policy), verified.map(asCopy), now);
  const doomed = verified.filter((row) => expired.has(row.id));
  const result: CleanResult = { held: !!policy.cleanHoldAt, deleted: 0, freedBytes: 0, failed: 0, error: null, policyName: policy.name };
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
    const result = await applyRetention(id, now, { settled: true });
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
