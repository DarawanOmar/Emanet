import { db } from "@/lib/server/db";

/** Runs with their logs, and audit log entries, are kept this long. */
export const HISTORY_DAYS = 365;
const DAY_MS = 24 * 60 * 60_000;
const BATCH = 200;
/** Batches per pass: the first clean-up of a big history is spread over several hours. */
const MAX_BATCHES = 20;

/**
 * Deletes history older than HISTORY_DAYS. A run stays as long as its backup
 * is on record in storage. Edits of policies stay in the audit log: they tell
 * whether an old backup still matches its policy (lib/server/source.ts).
 */
export async function pruneHistory(now = new Date()) {
  const cutoff = new Date(now.getTime() - HISTORY_DAYS * DAY_MS);

  // Records of files that are no longer in storage; what's left of their runs goes below.
  await db.artifact.deleteMany({
    where: { status: { in: ["DELETED", "MISMATCH"] }, createdAt: { lt: cutoff }, deletedAt: { lt: cutoff } },
  });
  let jobs = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const old = await db.job.findMany({
      where: { createdAt: { lt: cutoff }, finishedAt: { lt: cutoff }, artifacts: { none: {} }, children: { none: {} } },
      orderBy: { createdAt: "asc" },
      take: BATCH,
      select: { id: true },
    });
    if (old.length === 0) break;
    jobs += (await db.job.deleteMany({ where: { id: { in: old.map((job) => job.id) } } })).count;
    if (old.length < BATCH) break;
  }
  const audit = await db.auditEvent.deleteMany({ where: { at: { lt: cutoff }, action: { not: "policy.update" } } });
  return { jobs, audit: audit.count };
}
