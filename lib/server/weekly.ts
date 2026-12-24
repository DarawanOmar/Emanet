import { nextRuns } from "@/lib/schedule";
import { backupCounts } from "@/lib/server/backup-count";
import { effectiveStatus, withStatus } from "@/lib/server/batches";
import { db } from "@/lib/server/db";
import type { NotificationData } from "@/lib/server/emails";
import { notify } from "@/lib/server/notifications";
import { getAlerts } from "@/lib/server/overview";
import { getTimezone } from "@/lib/server/settings";

/** Mondays at 08:00, in the app's time zone. */
const WHEN = "0 8 * * 1";
const KEY = "summary.weekly";
const DAY_MS = 24 * 60 * 60_000;
/** Less than this since the last one: the time zone was changed, not a new week. */
const MIN_GAP_MS = 6 * DAY_MS;
const MAX_NAMES = 10;

/** The latest Monday morning that has passed. */
export function lastSummaryTime(timezone: string, now = new Date()): Date | null {
  return nextRuns(WHEN, timezone, 2, new Date(now.getTime() - 8 * DAY_MS)).filter((slot) => slot <= now).at(-1) ?? null;
}

/** The numbers of the 7 days before `to`, and how things stand now. */
export async function weeklySummary(to: Date, now = new Date()): Promise<NotificationData["WEEKLY_SUMMARY"]> {
  const finishedAt = { gte: new Date(to.getTime() - 7 * DAY_MS), lt: to };
  const [jobs, tests, stored, counts, alerts] = await Promise.all([
    db.job.findMany({
      where: { kind: { in: ["BACKUP", "LIST"] }, ...withStatus(["SUCCEEDED", "FAILED"]), finishedAt },
      select: { id: true, status: true, batchStatus: true, scheduledFor: true, policyId: true, policy: { select: { name: true } } },
    }),
    db.job.groupBy({
      by: ["status"],
      where: { kind: "RESTORE", restoreMode: "TEST", status: { in: ["SUCCEEDED", "FAILED"] }, finishedAt },
      _count: { _all: true },
    }),
    db.artifact.aggregate({ where: { status: "VERIFIED" }, _sum: { size: true } }),
    backupCounts(),
    getAlerts(now),
  ]);

  // The attempts of one scheduled run count once: a retry that worked makes it good.
  const runs = new Map<string, { ok: boolean; name: string }>();
  for (const job of jobs) {
    const key = job.scheduledFor ? `${job.policyId} ${job.scheduledFor.toISOString()}` : job.id;
    runs.set(key, { ok: effectiveStatus(job) === "SUCCEEDED" || runs.get(key)?.ok === true, name: job.policy.name });
  }
  const failed = [...runs.values()].filter((run) => !run.ok);
  const testsThat = (status: "SUCCEEDED" | "FAILED") => tests.find((row) => row.status === status)?._count._all ?? 0;
  return {
    succeeded: runs.size - failed.length,
    failed: failed.length,
    failedPolicies: [...new Set(failed.map((run) => run.name))].sort().slice(0, MAX_NAMES),
    testsPassed: testsThat("SUCCEEDED"),
    testsFailed: testsThat("FAILED"),
    stored: [...counts.values()].reduce((sum, n) => sum + n, 0),
    storedBytes: Number(stored._sum.size ?? 0),
    attention: alerts.length,
  };
}

/**
 * Queues the summary once a week. One missed while the worker was down goes
 * out when it's back. The first starts counting from the coming Monday, so
 * nothing is sent right after an install or update.
 */
export async function queueWeeklySummary(now = new Date()) {
  const slot = lastSummaryTime(await getTimezone(), now);
  if (!slot) return 0;
  const value = slot.toISOString();
  const last = (await db.setting.findUnique({ where: { key: KEY } }))?.value;
  if (typeof last !== "string") {
    await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
    return 0;
  }
  if (slot.getTime() - new Date(last).getTime() < MIN_GAP_MS) return 0;
  // Put together first: if that fails, the next tick tries again.
  const summary = (await db.backupPolicy.count()) > 0 ? await weeklySummary(slot, now) : null;
  // Only the process that moves the date on sends it.
  const moved = await db.setting.updateMany({ where: { key: KEY, value: { equals: last } }, data: { value } });
  if (moved.count !== 1 || !summary) return 0;
  await notify("WEEKLY_SUMMARY", summary);
  return 1;
}
