import { Prisma } from "@/lib/generated/prisma/client";
import { db } from "@/lib/server/db";
import { notify, sendPendingNotifications } from "@/lib/server/notifications";
import { getWorkerSeenAt } from "@/lib/server/settings";

/**
 * The worker sends every alert, so it can't say that it stopped itself. The
 * web app watches it (instrumentation.ts), and sends that alert on its own.
 * If the whole server is down nobody here can: that takes an uptime monitor
 * on /api/health (README.md).
 */

/** The worker is reported down after this long without a tick. */
export const WORKER_ALERT_MS = 5 * 60_000;
const WATCH_EVERY_MS = 60_000;
/** While this row exists, the alert is out: only one process can add it, or remove it. */
const DOWN_KEY = "worker.down";

/** One look. `watchingSince`: since when this process has been looking without a break. */
export async function checkWorker(watchingSince: Date, now = new Date()): Promise<"up" | "down" | "waiting"> {
  const seenAt = await getWorkerSeenAt();
  const quietSince = Math.max(seenAt?.getTime() ?? 0, watchingSince.getTime());

  if (seenAt && now.getTime() - seenAt.getTime() < WORKER_ALERT_MS) {
    const cleared = await db.setting.deleteMany({ where: { key: DOWN_KEY } });
    if (cleared.count === 1) await notify("WORKER_UP", { at: seenAt.toISOString() });
    return "up";
  }
  // Right after a reboot (or a sleep) the last tick is old, and the worker is only just starting too.
  if (now.getTime() - quietSince < WORKER_ALERT_MS) return "waiting";

  if ((await db.backupPolicy.count({ where: { paused: false } })) > 0) {
    try {
      await db.setting.create({ data: { key: DOWN_KEY, value: now.toISOString() } });
      await notify("WORKER_DOWN", { lastSeenAt: seenAt?.toISOString() ?? null });
    } catch (error) {
      // The row is there already: the alert went out before.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }
  // Nobody else empties the outbox now: this alert, its retries, and whatever was still waiting.
  // As of now, not the start of this look: the alert was queued a moment ago.
  await sendPendingNotifications(new Date());
  return "down";
}

let watching = false;

/** Starts looking, once per process. */
export function watchWorker() {
  if (watching) return;
  watching = true;
  let since = new Date();
  let last = since;
  const look = async () => {
    const now = new Date();
    // The machine slept: start counting again.
    if (now.getTime() - last.getTime() > 3 * WATCH_EVERY_MS) since = now;
    last = now;
    try {
      await checkWorker(since, now);
    } catch (error) {
      console.error("[worker-watch] could not check the worker", error);
    }
    setTimeout(look, WATCH_EVERY_MS).unref();
  };
  setTimeout(look, WATCH_EVERY_MS).unref();
}
