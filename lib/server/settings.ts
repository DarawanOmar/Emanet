import { db } from "@/lib/server/db";
import { isValidTimezone } from "@/lib/schedule";

/** The time zone dates are shown in, and new policies start with. Set at setup from the browser. */
export async function getTimezone(): Promise<string> {
  const row = await db.setting.findUnique({ where: { key: "timezone" } });
  const value = typeof row?.value === "string" ? row.value : null;
  return value && isValidTimezone(value) ? value : "UTC";
}

export async function setTimezone(value: string) {
  if (!isValidTimezone(value)) return false;
  await db.setting.upsert({
    where: { key: "timezone" },
    create: { key: "timezone", value },
    update: { value },
  });
  return true;
}

const WORKER_KEY = "worker.heartbeat";

/** The worker stamps this on every tick, so the overview can tell when it isn't running. */
export async function markWorkerAlive(now = new Date()) {
  const value = now.toISOString();
  await db.setting.upsert({
    where: { key: WORKER_KEY },
    create: { key: WORKER_KEY, value },
    update: { value },
  });
}

/** When the worker last ran a tick, or null if it never has. */
export async function getWorkerSeenAt(): Promise<Date | null> {
  const row = await db.setting.findUnique({ where: { key: WORKER_KEY } });
  if (typeof row?.value !== "string") return null;
  const at = new Date(row.value);
  return Number.isNaN(at.getTime()) ? null : at;
}

const AUTO_UPDATE_KEY = "agents.autoUpdate";

/** Whether agents update themselves to the version this app hands out (on unless switched off). */
export async function getAgentAutoUpdate(): Promise<boolean> {
  const row = await db.setting.findUnique({ where: { key: AUTO_UPDATE_KEY } });
  return typeof row?.value === "boolean" ? row.value : true;
}

export async function setAgentAutoUpdate(value: boolean) {
  await db.setting.upsert({
    where: { key: AUTO_UPDATE_KEY },
    create: { key: AUTO_UPDATE_KEY, value },
    update: { value },
  });
}
