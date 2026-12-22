import { Cron } from "croner";

/**
 * Backup schedules. A policy's simple choice (every day / week / month at a
 * time) is stored as a 5-field cron expression with its time zone, and the
 * same code runs in the browser (live "next runs" preview) and on the server
 * (validation, nextRunAt). No server-only imports here.
 */

export const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "CUSTOM"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** Runs closer together than this are refused: a backup every minute is a mistake. */
export const MIN_INTERVAL_MS = 15 * 60_000;

export type ScheduleInput = {
  frequency: Frequency;
  /** "HH:mm" */
  time: string;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
  /** 1–28 */
  monthDay: number;
  /** CUSTOM only */
  cron: string;
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(value: string) {
  return TIME.test(value);
}

export function isValidTimezone(value: string) {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The cron expression for a schedule, or null if it isn't valid. */
export function cronFor(input: ScheduleInput): string | null {
  if (input.frequency === "CUSTOM") {
    const expr = input.cron.trim().replace(/\s+/g, " ");
    return expr.split(" ").length === 5 ? expr : null;
  }
  const match = TIME.exec(input.time);
  if (!match) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  if (input.frequency === "DAILY") return `${minute} ${hour} * * *`;
  if (input.frequency === "WEEKLY") {
    return Number.isInteger(input.weekday) && input.weekday >= 0 && input.weekday <= 6
      ? `${minute} ${hour} * * ${input.weekday}`
      : null;
  }
  return Number.isInteger(input.monthDay) && input.monthDay >= 1 && input.monthDay <= 28
    ? `${minute} ${hour} ${input.monthDay} * *`
    : null;
}

/** The next `count` run times after `from`; empty if the expression or zone is invalid. */
export function nextRuns(cron: string, timezone: string, count = 3, from = new Date()): Date[] {
  if (!isValidTimezone(timezone)) return [];
  try {
    return new Cron(cron, { timezone, mode: "5-part", paused: true }).nextRuns(count, from);
  } catch {
    return [];
  }
}

export type ScheduleCheck =
  | { ok: true; cron: string }
  | { ok: false; error: "cronInvalid" | "cronTooOften" | "timeInvalid" | "timezoneInvalid" };

/** Validates a schedule as the policy form sends it. */
export function checkSchedule(input: ScheduleInput, timezone: string): ScheduleCheck {
  if (!isValidTimezone(timezone)) return { ok: false, error: "timezoneInvalid" };
  if (input.frequency !== "CUSTOM" && !isValidTime(input.time)) {
    return { ok: false, error: "timeInvalid" };
  }
  const cron = cronFor(input);
  if (!cron) return { ok: false, error: "cronInvalid" };
  const runs = nextRuns(cron, timezone, 3);
  if (runs.length < 2) return { ok: false, error: "cronInvalid" };
  for (let i = 1; i < runs.length; i++) {
    if (runs[i].getTime() - runs[i - 1].getTime() < MIN_INTERVAL_MS) {
      return { ok: false, error: "cronTooOften" };
    }
  }
  return { ok: true, cron };
}
