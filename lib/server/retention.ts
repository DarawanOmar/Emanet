import type { Prisma } from "@/lib/generated/prisma/client";
import { backupKey, byDatabase, expiredCopies, type StoredCopy } from "@/lib/retention";
import { isExcluded } from "@/lib/databases";
import { audit } from "@/lib/server/audit";
import { excludesOf } from "@/lib/server/batches";
import { db } from "@/lib/server/db";
import { filesFor } from "@/lib/server/files";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { newestBackups } from "@/lib/server/newest";
import { notify } from "@/lib/server/notifications";
import { messageOf } from "@/lib/server/storage";

/**
 * Deletes the backups a policy's keep rule lets go (the rule itself:
 * lib/retention.ts). Whatever the rule, the newest verified backup is never
 * deleted, and neither is one a restore is reading. After a backup that is far
 * smaller than usual nothing is, until the owner says it is fine. Deletes name
 * the stored version, so versioned buckets (B2) really free the space.
 *
 * A policy that backs up all databases has all of this per database, and one
 * that is gone from the server keeps every backup until the owner decides.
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
  databases: { select: { name: true, cleanHoldAt: true, cleanHoldJobId: true, missingSince: true } },
} satisfies Prisma.BackupPolicySelect;

type Holds = Prisma.BackupPolicyGetPayload<{ select: Pick<typeof ruleSelect, "cleanHoldAt" | "cleanHoldJobId" | "databases"> }>;

/** What waits for the owner's look: the policy's one source (null), or some of its databases. */
const holdsOf = (policy: Holds) => [
  ...(policy.cleanHoldAt ? [{ database: null, at: policy.cleanHoldAt, jobId: policy.cleanHoldJobId }] : []),
  ...policy.databases.flatMap((row) => (row.cleanHoldAt ? [{ database: row.name as string | null, at: row.cleanHoldAt, jobId: row.cleanHoldJobId }] : [])),
];
const missingOf = (policy: Pick<Holds, "databases">) => new Set(policy.databases.filter((row) => row.missingSince).map((row) => row.name));

type UsedStorages = { storageId: string; extraStorages: Array<{ storageId: string }> };
const storageIdsOf = (policy: UsedStorages) => [policy.storageId, ...policy.extraStorages.map((extra) => extra.storageId)];

type Row = { id: string; jobId: string | null; storageId: string; createdAt: Date; database: string | null; restores: unknown[] };
const asCopy = (missing: Set<string>) => (row: Row): StoredCopy => ({
  id: row.id,
  jobId: row.jobId,
  storageId: row.storageId,
  createdAt: row.createdAt,
  database: row.database,
  inUse: row.restores.length > 0 || (row.database !== null && missing.has(row.database)),
});

/** Verified backups a restore is reading right now: kept until it's done. */
const inUse = {
  restores: { where: { status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } },
} satisfies Prisma.ArtifactSelect;

/**
 * A policy's restore points as the policy page lists them, newest first, each
 * marked latest / expired / missing, with the totals the clean-up would free.
 * `database`: only those of one, for a policy that backs up all of them.
 */
export async function storedBackups(policyId: string, now = new Date(), database?: string) {
  const policy = await db.backupPolicy.findUnique({
    where: { id: policyId },
    select: { ...ruleSelect, autoClean: true },
  });
  if (!policy) return null;
  const rows = await db.artifact.findMany({
    where: { policyId, status: { in: ["VERIFIED", "MISSING"] }, ...(database === undefined ? {} : { database }) },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobId: true, database: true, createdAt: true, size: true, status: true, checkedAt: true, storageId: true, storage: { select: { name: true, status: true } }, ...inUse },
  });
  const verified = rows.filter((row) => row.status === "VERIFIED");
  const expired = expiredCopies(policy, storageIdsOf(policy), verified.map(asCopy(missingOf(policy))), now);
  const holds = holdsOf(policy).filter((hold) => database === undefined || hold.database === database);
  const held = new Set(holds.map((hold) => hold.database));
  // Old runs are cleared from the history: then there is no page to link to.
  const heldBy = await db.job.findMany({ where: { id: { in: holds.flatMap((hold) => hold.jobId ?? []) } }, select: { id: true } });

  /** One item per backup, with its copies. */
  const backups = new Map<string, typeof rows>();
  for (const row of rows) backups.set(backupKey(row), [...(backups.get(backupKey(row)) ?? []), row]);
  const newest = new Set(byDatabase(verified).map(([first]) => backupKey(first)));
  const items = [...backups].map(([key, copies]) => {
    const good = copies.filter((copy) => copy.status === "VERIFIED");
    // The one to restore from: verified, in a storage that works.
    const best = good.find((copy) => copy.storage.status !== "FAILED") ?? good[0] ?? copies[0];
    return {
      id: best.id,
      jobId: best.jobId,
      database: best.database,
      createdAt: best.createdAt,
      size: Number(best.size),
      status: best.status,
      copies: copies.map((copy) => ({ id: copy.id, storage: copy.storage.name, status: copy.status })),
      latest: newest.has(key),
      expired: copies.some((copy) => expired.has(copy.id)),
      inUse: copies.some((copy) => copy.restores.length > 0),
    };
  });
  const sum = (list: typeof rows) => list.reduce((total, copy) => total + Number(copy.size), 0);
  const expiredOf = (which: (name: string | null) => boolean) => ({
    count: items.filter((item) => item.expired && which(item.database)).length,
    bytes: sum(verified.filter((copy) => expired.has(copy.id) && which(copy.database))),
  });
  const free = expiredOf((name) => !held.has(name));
  // "Each one confirmed since …": the oldest check; null while any one is unchecked.
  const checks = verified.map((row) => row.checkedAt);
  const checkedSince = checks.length > 0 && checks.every(Boolean) ? new Date(Math.min(...checks.map((d) => d!.getTime()))) : null;

  return {
    autoClean: policy.autoClean,
    /** Nothing is deleted until the owner has looked at a backup that is far too small. */
    holds: holds.map((hold) => ({
      ...hold,
      jobId: heldBy.some((job) => job.id === hold.jobId) ? hold.jobId : null,
      expired: expiredOf((name) => name === hold.database),
    })),
    items,
    /** The policy keeps every backup in more than one storage. */
    manyStorages: policy.extraStorages.length > 0,
    count: items.filter((item) => item.status === "VERIFIED").length,
    bytes: sum(verified),
    missing: rows.length - verified.length,
    /** What can go now: without those on hold. */
    expiredCount: free.count,
    expiredBytes: free.bytes,
    checkedSince,
  };
}

export type StoredBackups = NonNullable<Awaited<ReturnType<typeof storedBackups>>>;

/** What the policy form needs to preview another rule on the backups there are now. */
export async function retentionSnapshot(policyId: string, now = new Date()) {
  const [policy, rows] = await Promise.all([
    db.backupPolicy.findUnique({ where: { id: policyId }, select: { cleanHoldAt: true, cleanHoldJobId: true, databases: ruleSelect.databases } }),
    db.artifact.findMany({
      where: { policyId, status: "VERIFIED" },
      select: { id: true, jobId: true, storageId: true, database: true, createdAt: true, size: true, ...inUse },
    }),
  ]);
  const copy = asCopy(policy ? missingOf(policy) : new Set());
  return { now, held: !!policy && holdsOf(policy).length > 0, copies: rows.map((row) => ({ ...copy(row), size: Number(row.size) })) };
}

export type RetentionSnapshot = Awaited<ReturnType<typeof retentionSnapshot>>;

/** The owner has looked at that run's small backup: older ones may go again. A later one keeps its own hold. */
export async function releaseHold(policyId: string, heldAt: Date, database: string | null = null): Promise<string | null> {
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { name: true } });
  if (!policy) return null;
  const data = { cleanHoldAt: null, cleanHoldJobId: null };
  if (database === null) await db.backupPolicy.updateMany({ where: { id: policyId, cleanHoldAt: { lte: heldAt } }, data });
  else await db.policyDatabase.updateMany({ where: { policyId, name: database, cleanHoldAt: { lte: heldAt } }, data });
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
    select: fileSelect,
  });
  // Read after the backups: a hold set by the newest of them is seen.
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { ...ruleSelect, name: true } });
  if (!policy) return null;
  const held = new Set(holdsOf(policy).map((hold) => hold.database));
  const verified = settled ? rows.filter((row) => !row.verifiedAt || row.verifiedAt.getTime() <= now.getTime() - SETTLE_MS) : rows;
  const expired = expiredCopies(policy, storageIdsOf(policy), verified.map(asCopy(missingOf(policy))), now);
  const doomed = verified.filter((row) => expired.has(row.id) && !held.has(row.database));
  return { ...(await removeFiles(doomed)), held: held.size > 0 && doomed.length === 0, policyName: policy.name };
}

const fileSelect = {
  id: true,
  jobId: true,
  database: true,
  createdAt: true,
  objectKey: true,
  versionId: true,
  uploadId: true,
  size: true,
  storageId: true,
  verifiedAt: true,
  ...inUse,
} satisfies Prisma.ArtifactSelect;

/** Deletes these backups from their storages, and marks them. */
async function removeFiles(doomed: Array<Prisma.ArtifactGetPayload<{ select: typeof fileSelect }>>) {
  const result = { deleted: 0, freedBytes: 0, failed: 0, error: null as string | null };
  if (doomed.length === 0) return result;

  // Backups keep the storage they were written to, even if the policy moved on.
  const used = await db.storageConnection.findMany({ where: { id: { in: [...new Set(doomed.map((row) => row.storageId))] } } });
  const storages = new Map(used.map((storage) => [storage.id, storage]));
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

/**
 * The databases of a policy that backs up (or backed up) all of them, by name:
 * `state` says whether the next run includes it. Empty for any other policy.
 */
export async function policyDatabases(policyId: string) {
  const [policy, newest] = await Promise.all([
    db.backupPolicy.findUnique({
      where: { id: policyId },
      select: { allDatabases: true, dbExcludes: true, databases: { orderBy: { name: "asc" } } },
    }),
    newestBackups([policyId]),
  ]);
  if (!policy) return [];
  const patterns = excludesOf(policy.dbExcludes);
  return policy.databases.map((row) => {
    const last = newest.find((backup) => backup.database === row.name);
    const covered = policy.allDatabases && !isExcluded(row.name, patterns);
    return {
      name: row.name,
      state: row.missingSince && covered ? ("GONE" as const) : covered ? ("COVERED" as const) : ("LEFT_OUT" as const),
      missingSince: row.missingSince,
      held: !!row.cleanHoldAt,
      lastTestedAt: row.lastTestedAt,
      last: last ? { id: last.id, createdAt: last.createdAt, size: last.size } : null,
      count: last?.count ?? 0,
      bytes: last?.bytes ?? 0,
    };
  });
}

export type PolicyDatabaseRow = Awaited<ReturnType<typeof policyDatabases>>[number];

/**
 * The owner no longer needs a database that is gone from the server, or that
 * the policy leaves out by now: deletes all its backups, the newest too.
 * Refused (null) for one that is still backed up.
 */
export async function dropDatabase(policyId: string, name: string): Promise<CleanResult | null> {
  const known = (await policyDatabases(policyId)).find((row) => row.name === name);
  if (!known || known.state === "COVERED") return null;
  // One at work now would add a backup right after.
  if ((await db.job.count({ where: { policyId, database: name, status: { in: [...ACTIVE_STATUSES] } } })) > 0) return null;
  const policy = await db.backupPolicy.findUniqueOrThrow({ where: { id: policyId }, select: { name: true } });
  const rows = await db.artifact.findMany({ where: { policyId, database: name, status: "VERIFIED" }, select: fileSelect });
  const result = await removeFiles(rows);
  if ((await db.artifact.count({ where: { policyId, database: name, status: "VERIFIED" } })) === 0) {
    await db.policyDatabase.deleteMany({ where: { policyId, name } });
  }
  return { ...result, held: false, policyName: policy.name };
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
