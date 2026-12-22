import { HeadObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import type { Prisma, StorageConnection } from "@/lib/generated/prisma/client";
import { db } from "@/lib/server/db";
import { logJob } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";
import { clientFor, isGone, messageOf, testStorage } from "@/lib/server/storage";

/**
 * Backups stay checked after upload. Every verified backup is looked up in
 * storage once a day: gone, or a different size, and it is marked MISSING
 * (never offered for restore) and an alert goes out. Every storage that
 * policies use is tested (write, read, delete) every few hours, and every
 * half hour while it is failing, so it is known to be back.
 */

export const RECHECK_EVERY_MS = 24 * 60 * 60_000;
export const STORAGE_TEST_EVERY_MS = 6 * 60 * 60_000;
const FAILING_RETEST_MS = 30 * 60_000;
/** A file that could never be checked after its upload is looked up this often, for this long. */
const UNCHECKED_EVERY_MS = 10 * 60_000;
const UNCHECKED_FOR_MS = 7 * 24 * 60 * 60_000;

type Row = {
  id: string;
  jobId: string | null;
  objectKey: string;
  versionId: string | null;
  size: bigint;
  status: string;
  storageId: string;
  policy: { name: string };
};

const rowSelect = {
  id: true,
  jobId: true,
  objectKey: true,
  versionId: true,
  size: true,
  status: true,
  storageId: true,
  policy: { select: { name: true } },
} as const;

type Outcome = "ok" | "missing" | { error: string };

/** Is this exact backup still in storage, at the size it was uploaded? */
async function lookUp(s3: S3Client, bucket: string, row: Row): Promise<Outcome> {
  try {
    const head = await s3.send(
      new HeadObjectCommand({ Bucket: bucket, Key: row.objectKey, VersionId: row.versionId ?? undefined }),
    );
    return head.ContentLength === Number(row.size) ? "ok" : "missing";
  } catch (error) {
    try {
      return (await isGone(s3, bucket, error)) ? "missing" : { error: messageOf(error) };
    } catch (problem) {
      return { error: messageOf(problem) };
    }
  }
}

export type CheckReport = { checked: number; ok: number; missing: number; error: string | null };

/**
 * Looks each backup up in its storage and records the answer. A storage that
 * can't be reached is marked failing (and alerted on) and its remaining
 * backups are left for later: the file isn't known to be gone.
 */
async function check(rows: Row[], now: Date): Promise<CheckReport> {
  const report: CheckReport = { checked: 0, ok: 0, missing: 0, error: null };
  const byStorage = new Map<string, Row[]>();
  for (const row of rows) byStorage.set(row.storageId, [...(byStorage.get(row.storageId) ?? []), row]);

  for (const [storageId, list] of byStorage) {
    const storage = await db.storageConnection.findUnique({ where: { id: storageId } });
    if (!storage) continue;
    const s3 = clientFor(storage);
    const lost: Row[] = [];
    try {
      for (const row of list) {
        const outcome = await lookUp(s3, storage.bucket, row);
        if (typeof outcome === "object") {
          report.error = outcome.error;
          await storageFailed(storage, outcome.error);
          break;
        }
        report.checked++;
        if (outcome === "ok") {
          report.ok++;
          // A backup reported missing earlier that is back (a passing glitch) is a restore point again.
          await db.artifact.updateMany({
            where: { id: row.id, status: { in: ["VERIFIED", "MISSING"] } },
            data: { status: "VERIFIED", checkedAt: now },
          });
          // Its first check ever, when storage didn't answer right after the upload.
          await db.artifact.updateMany({ where: { id: row.id, verifiedAt: null }, data: { verifiedAt: now, uploadId: null } });
          if (row.status === "MISSING" && row.jobId) {
            await logJob(row.jobId, [{ level: "INFO", message: "Checked again: the backup file is in storage after all." }]);
          }
          continue;
        }
        report.missing++;
        const marked = await db.artifact.updateMany({
          where: { id: row.id, status: "VERIFIED" },
          data: { status: "MISSING", checkedAt: now },
        });
        if (marked.count === 1) {
          lost.push(row);
          if (row.jobId) {
            await logJob(row.jobId, [
              { level: "ERROR", message: `Checked in storage: the backup file is gone (or changed size): ${storage.bucket}/${row.objectKey}` },
            ]);
          }
        }
      }
    } finally {
      s3.destroy();
    }
    if (lost.length > 0) {
      await notify(
        "STORAGE_ERROR",
        {
          storageId: storage.id,
          storageName: storage.name,
          bucket: storage.bucket,
          problem: "missing",
          count: lost.length,
          policies: [...new Set(lost.map((row) => row.policy.name))],
          at: now.toISOString(),
        },
        `storage:${storage.id}:missing`,
      );
    }
  }
  return report;
}

/** Marks a storage failing after a check couldn't reach it; alerts on the change from working. */
async function storageFailed(storage: StorageConnection, error: string) {
  const changed = await db.storageConnection.updateMany({
    where: { id: storage.id, status: { not: "FAILED" } },
    data: { status: "FAILED", lastCheckedAt: new Date(), lastError: `check: ${error}` },
  });
  if (changed.count === 1) {
    await notify(
      "STORAGE_ERROR",
      { storageId: storage.id, storageName: storage.name, bucket: storage.bucket, problem: "test", error, at: new Date().toISOString() },
      `storage:${storage.id}`,
    );
  }
}

/**
 * The worker's daily look-up, a few backups per tick: the ones checked
 * longest ago first. So are files storage couldn't confirm right after their
 * upload. Storage marked failing is skipped until its test passes.
 */
export async function recheckDueBackups(now = new Date(), limit = 25) {
  const where: Prisma.ArtifactWhereInput = {
    storage: { status: { not: "FAILED" } },
    OR: [
      { status: "VERIFIED", checkedAt: null },
      { status: "VERIFIED", checkedAt: { lt: new Date(now.getTime() - RECHECK_EVERY_MS) } },
      {
        status: "MISSING",
        verifiedAt: null,
        createdAt: { gt: new Date(now.getTime() - UNCHECKED_FOR_MS) },
        checkedAt: { lt: new Date(now.getTime() - UNCHECKED_EVERY_MS) },
      },
    ],
  };
  const rows = await db.artifact.findMany({ where, orderBy: { checkedAt: "asc" }, take: limit, select: rowSelect });
  if (rows.length === 0) return { checked: 0, missing: 0 };
  const report = await check(rows, now);
  return { checked: report.checked, missing: report.missing };
}

/** "Check storage" on a policy's page: all its backups, now, including ones marked missing. */
export async function checkPolicyBackups(policyId: string, now = new Date()): Promise<CheckReport> {
  const rows = await db.artifact.findMany({
    where: { policyId, status: { in: ["VERIFIED", "MISSING"] } },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: rowSelect,
  });
  return check(rows, now);
}

/**
 * Tests each storage that a policy uses: every 6 hours, or every 30 minutes
 * while it's failing. An alert goes out when one stops working.
 */
export async function testDueStorage(now = new Date()) {
  const due = await db.storageConnection.findMany({
    where: {
      policies: { some: {} },
      OR: [
        { lastCheckedAt: null },
        { lastCheckedAt: { lt: new Date(now.getTime() - STORAGE_TEST_EVERY_MS) } },
        { status: "FAILED", lastCheckedAt: { lt: new Date(now.getTime() - FAILING_RETEST_MS) } },
      ],
    },
    select: { id: true, name: true, bucket: true, status: true },
    take: 5,
  });
  let failed = 0;
  for (const storage of due) {
    const result = await testStorage(storage.id);
    if (!result || result.ok) continue;
    failed++;
    if (storage.status !== "FAILED") {
      await notify(
        "STORAGE_ERROR",
        {
          storageId: storage.id,
          storageName: storage.name,
          bucket: storage.bucket,
          problem: "test",
          error: `${result.step}: ${result.message}`,
          at: now.toISOString(),
        },
        `storage:${storage.id}`,
      );
    }
  }
  return { tested: due.length, failed };
}
