import { JOB_GIVE_UP_MS, JOB_STALE_MS } from "@/lib/agent-protocol";
import { nextRuns } from "@/lib/schedule";
import { flagOfflineAgents } from "@/lib/server/agent";
import { closeFinishedBatches } from "@/lib/server/batches";
import { queueDueTests } from "@/lib/server/auto-test";
import { queueMissingCopies } from "@/lib/server/copies";
import { db } from "@/lib/server/db";
import { flagLowDisks } from "@/lib/server/disk";
import { enqueueBackup, finishFailed, logJob } from "@/lib/server/jobs";
import { pruneHistory } from "@/lib/server/history";
import { pruneNotifications, sendPendingNotifications } from "@/lib/server/notifications";
import { flagOverduePolicies } from "@/lib/server/overdue";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import { autoCleanAll } from "@/lib/server/retention";
import { markWorkerAlive } from "@/lib/server/settings";
import { recheckDueBackups, testDueStorage } from "@/lib/server/verify";
import { queueWeeklySummary } from "@/lib/server/weekly";

/**
 * What the worker process does on every tick (worker/worker.ts). Each step
 * is safe to run twice at once: rows are claimed with conditional updates.
 */

/** A queued run gives up when its agent has been offline this long past its start time. */
export const QUEUE_TIMEOUT_MS = 2 * 60 * 60_000;

export type TickReport = Record<string, number>;

/** Auto-clean runs this often; the other steps every tick. */
const AUTO_CLEAN_EVERY_MS = 10 * 60_000;
const HOUSEKEEPING_EVERY_MS = 60 * 60_000;

/**
 * Queues every policy whose next run is due. A run missed while the app was
 * down happens once when it's back, not once per missed slot.
 */
export async function queueDueRuns(now = new Date()) {
  const due = await db.backupPolicy.findMany({
    // A restore or a copy of the same policy goes first; the backup runs when it is done, instead of being skipped.
    where: { paused: false, nextRunAt: { lte: now }, jobs: { none: { kind: { in: ["RESTORE", "COPY"] }, status: { in: ["QUEUED", "RUNNING"] } } } },
    select: { id: true, name: true, cron: true, timezone: true, nextRunAt: true },
    take: 100,
  });
  let scheduled = 0;
  let skipped = 0;
  for (const policy of due) {
    const slot = policy.nextRunAt!;
    const next = nextRuns(policy.cron, policy.timezone, 1, now)[0] ?? null;
    // Only the process that moves nextRunAt on queues the run.
    const moved = await db.backupPolicy.updateMany({
      where: { id: policy.id, paused: false, nextRunAt: slot },
      data: { nextRunAt: next },
    });
    if (moved.count !== 1) continue;
    const result = await enqueueBackup(policy.id, { trigger: "SCHEDULE", scheduledFor: slot });
    if (result.ok) scheduled++;
    else if (result.error === "jobActive" && result.activeJobId) {
      skipped++;
      await logJob(result.activeJobId, [
        { level: "WARN", message: `Skipped the run scheduled for ${slot.toISOString()}: this one hadn't finished yet.` },
      ]);
    }
  }
  return { scheduled, skipped };
}

/**
 * Gives up on runs nobody is working on: a running job whose agent stopped
 * reporting (retried if scheduled; closed sooner if it was cancelled), and a queued one whose agent stayed
 * offline long past its start time.
 */
export async function failAbandonedRuns(now = new Date()) {
  const stale = await db.job.findMany({
    where: {
      status: "RUNNING",
      OR: [
        { heartbeatAt: { lt: new Date(now.getTime() - JOB_GIVE_UP_MS) } },
        { cancelRequested: true, heartbeatAt: { lt: new Date(now.getTime() - JOB_STALE_MS) } },
      ],
    },
    select: { id: true, cancelRequested: true },
  });
  for (const job of stale) {
    await finishFailed(job.id, {
      error: job.cancelRequested
        ? "Cancelled while the agent was out of touch."
        : `The agent stopped reporting for more than ${Math.round(JOB_GIVE_UP_MS / 60_000)} minutes.`,
      canceled: job.cancelRequested,
      retryable: true,
    });
  }

  const waiting = await db.job.findMany({
    where: {
      status: "QUEUED",
      runAfter: { lt: new Date(now.getTime() - QUEUE_TIMEOUT_MS) },
      OR: [
        { parentId: null, server: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - ONLINE_WINDOW_MS) } }] } },
        // One of many may wait for hours while the others run: only an agent that is away as long ends it.
        { server: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - QUEUE_TIMEOUT_MS) } }] } },
      ],
    },
    select: { id: true },
  });
  for (const job of waiting) {
    await finishFailed(job.id, {
      error: "The server's agent was offline, so this run never started.",
      retryable: false,
    });
  }
  return { stale: stale.length, expired: waiting.length };
}

/** Install tokens that expired more than a day ago. */
export async function dropOldEnrollments(now = new Date()) {
  await db.enrollmentToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } } });
}

/** When each slower step last ran, in this process. */
const lastRan = new Map<string, number>();
function due(key: string, everyMs: number, now: Date) {
  const last = lastRan.get(key);
  if (last !== undefined && now.getTime() - last < everyMs) return false;
  lastRan.set(key, now.getTime());
  return true;
}

const ALIVE_EVERY_MS = 15_000;
let aliveAt = 0;
async function stampAlive(now: Date) {
  aliveAt = Date.now();
  await markWorkerAlive(now);
}

/**
 * One step of the tick. A step that throws (a bucket that hangs up, a mail
 * server that's down) is logged and the others still run.
 */
async function step<T>(name: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    console.error(`${new Date().toISOString()} [worker] ${name} failed`, error);
    return null;
  } finally {
    // A tick with a lot to delete or check can take minutes: it's alive all the same.
    if (Date.now() - aliveAt > ALIVE_EVERY_MS) await stampAlive(new Date()).catch(() => undefined);
  }
}

export async function tick(now = new Date()): Promise<TickReport> {
  await step("heartbeat", () => stampAlive(now));
  const runs = await step("schedule", () => queueDueRuns(now));
  const abandoned = await step("timeouts", () => failAbandonedRuns(now));
  await step("batches", () => closeFinishedBatches(now));
  const copying = await step("extra copies", () => queueMissingCopies(now));
  const testing = await step("test restores", () => queueDueTests(now));
  const offline = await step("offline agents", () => flagOfflineAgents(now));
  const lowDisk = await step("disk space", () => flagLowDisks(now));
  const overdue = await step("overdue backups", () => flagOverduePolicies(now));
  const checks = await step("backup checks", () => recheckDueBackups(now));
  const tests = await step("storage tests", () => testDueStorage(now));
  const cleaned = due("auto-clean", AUTO_CLEAN_EVERY_MS, now) ? await step("auto-clean", () => autoCleanAll(now)) : 0;
  if (due("housekeeping", HOUSEKEEPING_EVERY_MS, now)) {
    await step("housekeeping", async () => {
      await dropOldEnrollments(now);
      await pruneNotifications(now);
    });
    await step("history", () => pruneHistory(now));
  }
  const weekly = await step("weekly summary", () => queueWeeklySummary(now));
  // Last, and as of now (not the tick's start), so alerts raised by the steps above go out in this same tick.
  const mail = await step("email", () => sendPendingNotifications(new Date()));
  return {
    ...runs,
    ...abandoned,
    copying: copying ?? 0,
    testing: testing ?? 0,
    offline: offline ?? 0,
    "low disk": lowDisk ?? 0,
    overdue: overdue ?? 0,
    checked: checks?.checked ?? 0,
    missing: checks?.missing ?? 0,
    "storage failing": tests?.failed ?? 0,
    deleted: cleaned ?? 0,
    "weekly summary": weekly ?? 0,
    emailed: mail?.sent ?? 0,
    "email failed": mail?.failed ?? 0,
    pushed: mail?.pushed ?? 0,
  };
}
