import type { RetentionMode, ScheduleFrequency } from "@/lib/generated/prisma/enums";
import { fmt } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";

/** "Every Monday at 02:00", "Cron 30 3 * * 1-5"… */
export function scheduleText(
  t: Dict,
  p: { frequency: ScheduleFrequency; scheduleTime: string; weekday: number | null; monthDay: number | null; cron: string },
) {
  switch (p.frequency) {
    case "DAILY":
      return fmt(t.backups.scheduleDaily, { time: p.scheduleTime });
    case "WEEKLY":
      return fmt(t.backups.scheduleWeekly, { day: t.backups.weekdays[p.weekday ?? 0], time: p.scheduleTime });
    case "MONTHLY":
      return fmt(t.backups.scheduleMonthly, { day: p.monthDay ?? 1, time: p.scheduleTime });
    default:
      return fmt(t.backups.scheduleCustom, { cron: p.cron });
  }
}

export function retentionText(t: Dict, p: { retentionMode: RetentionMode; retentionValue: number }) {
  if (p.retentionMode === "DAYS") return fmt(t.backups.keepDays, { n: p.retentionValue });
  if (p.retentionMode === "COUNT") return fmt(t.backups.keepCount, { n: p.retentionValue });
  return t.backups.keepLatest;
}
