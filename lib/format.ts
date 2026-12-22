import { fmt } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** 1536 → "1.5 KB". Western digits in every language; render inside `.num`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const exponent = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const digits = value >= 100 || exponent === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${UNITS[exponent]}`;
}

/** Counts with grouping, Western digits. */
export const formatCount = (value: number) => value.toLocaleString("en-US");

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A moment's calendar parts in a time zone. Intl does the zone maths; names
 * come from the dictionaries, because browsers have no Sorani month names
 * (they fall back to English) and Iraq uses the Syriac month names.
 */
function partsIn(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: get("year"),
    month: Number(get("month")) - 1,
    day: get("day"),
    weekday: WEEKDAYS.indexOf(get("weekday")),
    time: `${get("hour")}:${get("minute")}`,
  };
}

/** "9 Dec 2026, 14:05" in the owner's time zone. Western digits; render inside `.num` where it stands alone. */
export function formatDateTime(t: Dict, date: Date, timeZone: string) {
  const p = partsIn(date, timeZone);
  return fmt(t.time.dateTime, { day: p.day, month: t.time.months[p.month], year: p.year, time: p.time });
}

/** "Thursday 10 Dec, 02:00" — for upcoming runs. */
export function formatRun(t: Dict, date: Date, timeZone: string) {
  const p = partsIn(date, timeZone);
  return fmt(t.time.runAt, {
    weekday: t.backups.weekdays[p.weekday] ?? "",
    day: p.day,
    month: t.time.months[p.month],
    time: p.time,
  });
}

/** Whether a moment is still ahead (a retry waiting for its turn). */
export const isFuture = (date: Date, now = Date.now()) => date.getTime() > now;

/** "5 min ago" / "in 3 h": compact, for lists. */
export function formatRelative(t: Dict, date: Date, now = Date.now()) {
  const diff = date.getTime() - now;
  const minutes = Math.round(Math.abs(diff) / 60_000);
  if (minutes < 1) return t.common.justNow;
  const past = diff < 0;
  if (minutes < 60) return fmt(past ? t.time.minutesAgo : t.time.inMinutes, { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return fmt(past ? t.time.hoursAgo : t.time.inHours, { n: hours });
  return fmt(past ? t.time.daysAgo : t.time.inDays, { n: Math.round(hours / 24) });
}

/** "14:05:09" in the owner's time zone, for log lines. */
export function formatClock(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** 75 000 ms → "1 min 15 s"; hours drop the seconds. */
export function formatDuration(t: Dict, ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return fmt(t.jobs.durationH, { h, m });
  if (m > 0) return fmt(t.jobs.durationM, { m, s });
  return fmt(t.jobs.durationS, { s });
}

/** "2026-12-09" → "9 Dec": a calendar day, for chart axes. */
export function formatDayKey(t: Dict, key: string) {
  const [, month, day] = key.split("-").map(Number);
  return `${day} ${t.time.months[month - 1] ?? ""}`;
}
