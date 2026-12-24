import type { RetentionMode } from "@/lib/generated/prisma/enums";

/**
 * Which backups a policy's keep rule lets go. No database in here: the worker
 * deletes by it and the policy form previews with it, so both always agree.
 */

const DAY_MS = 24 * 60 * 60_000;

export type RetentionRule = {
  retentionMode: RetentionMode;
  retentionValue: number;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  /** Where a day begins and ends for TIERED. */
  timezone: string;
};

export const TIER_DEFAULTS = { keepDaily: 7, keepWeekly: 4, keepMonthly: 12 } as const;

type Point = { id: string; createdAt: Date };
export type Tier = "daily" | "weekly" | "monthly";

/** What the copies of one backup have in common: the run that made it. */
export const backupKey = (row: { id: string; jobId: string | null }) => row.jobId ?? row.id;

const newestFirst = <T extends { createdAt: Date }>(rows: T[]) => [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

/**
 * What TIERED keeps, and as what: the newest backup of each of the last N days,
 * weeks (from Monday) and months that have one. Days without a backup aren't
 * counted, so a policy that stood still loses nothing. One can count for all three.
 */
export function keptTiers(rule: Pick<RetentionRule, "keepDaily" | "keepWeekly" | "keepMonthly" | "timezone">, points: Point[]): Map<string, Tier[]> {
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: rule.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const limits: Record<Tier, number> = { daily: rule.keepDaily, weekly: rule.keepWeekly, monthly: rule.keepMonthly };
  const seen: Record<Tier, Set<string>> = { daily: new Set(), weekly: new Set(), monthly: new Set() };
  const kept = new Map<string, Tier[]>();
  for (const point of newestFirst(points)) {
    const day = local.format(point.createdAt);
    const date = new Date(`${day}T00:00:00Z`);
    const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
    const periods: Record<Tier, string> = { daily: day, weekly: monday, monthly: day.slice(0, 7) };
    for (const tier of ["daily", "weekly", "monthly"] as const) {
      if (seen[tier].has(periods[tier]) || seen[tier].size >= limits[tier]) continue;
      seen[tier].add(periods[tier]);
      kept.set(point.id, [...(kept.get(point.id) ?? []), tier]);
    }
  }
  return kept;
}

/** Which of a policy's verified backups its rule lets go. Never the newest. */
export function expiredIds(rule: RetentionRule, points: Point[], now = new Date()): Set<string> {
  const sorted = newestFirst(points);
  // The newest one is out of reach of every rule.
  const older = sorted.slice(1);
  switch (rule.retentionMode) {
    case "LATEST":
      return new Set(older.map((p) => p.id));
    case "COUNT":
      return new Set(sorted.slice(Math.max(1, rule.retentionValue)).map((p) => p.id));
    case "DAYS": {
      const cutoff = now.getTime() - Math.max(1, rule.retentionValue) * DAY_MS;
      return new Set(older.filter((p) => p.createdAt.getTime() < cutoff).map((p) => p.id));
    }
    case "TIERED": {
      const kept = keptTiers(rule, points);
      return new Set(older.filter((p) => !kept.has(p.id)).map((p) => p.id));
    }
  }
}

export type StoredCopy = {
  id: string;
  jobId: string | null;
  storageId: string;
  createdAt: Date;
  /** Never let go for now: a restore is reading it, or its database is gone from the server. */
  inUse: boolean;
  /** For a policy that backs up all databases: each has its own backups to count. */
  database?: string | null;
};

/** The copies of each database apart; all together for a policy with one source. */
export function byDatabase<T extends { database?: string | null }>(rows: T[]): T[][] {
  const groups = new Map<string | null, T[]>();
  for (const row of rows) {
    const key = row.database ?? null;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

/**
 * Which copies the policy's rule lets go. The rule counts backups, not files:
 * one kept in several storages is one backup, and goes from all. In each storage
 * the policy uses now, the newest verified copy stays whatever the rule says,
 * so a storage that misses the latest backup isn't emptied. Each database counts on its own.
 */
export function expiredCopies(rule: RetentionRule, storageIds: string[], verified: StoredCopy[], now = new Date()): Set<string> {
  return new Set(byDatabase(verified).flatMap((copies) => [...expiredOfOne(rule, storageIds, copies, now)]));
}

function expiredOfOne(rule: RetentionRule, storageIds: string[], verified: StoredCopy[], now: Date): Set<string> {
  const points = new Map(verified.map((copy) => [backupKey(copy), { id: backupKey(copy), createdAt: copy.createdAt }]));
  const expired = expiredIds(rule, [...points.values()], now);
  const sorted = newestFirst(verified);
  const kept = new Set(storageIds.map((id) => sorted.find((copy) => copy.storageId === id)?.id));
  return new Set(verified.filter((copy) => expired.has(backupKey(copy)) && !kept.has(copy.id) && !copy.inUse).map((copy) => copy.id));
}

export type PreviewItem = { id: string; createdAt: Date; size: number; goes: boolean; tiers: Tier[]; database: string | null };

/** What a rule would do to the backups there are now, newest first. One that stays in any storage stays. */
export function previewRule(rule: RetentionRule, storageIds: string[], copies: Array<StoredCopy & { size: number }>, now: Date) {
  const expired = expiredCopies(rule, storageIds, copies, now);
  const items = new Map<string, PreviewItem>();
  for (const copy of newestFirst(copies)) {
    const id = backupKey(copy);
    const item = items.get(id) ?? { id, createdAt: copy.createdAt, size: copy.size, goes: true, tiers: [], database: copy.database ?? null };
    if (!expired.has(copy.id)) item.goes = false;
    items.set(id, item);
  }
  if (rule.retentionMode === "TIERED") {
    for (const group of byDatabase([...items.values()])) {
      for (const [id, tiers] of keptTiers(rule, group)) items.get(id)!.tiers = tiers;
    }
  }
  const list = [...items.values()];
  return {
    items: list,
    goes: list.filter((item) => item.goes).length,
    freedBytes: copies.reduce((sum, copy) => sum + (expired.has(copy.id) ? copy.size : 0), 0),
  };
}
