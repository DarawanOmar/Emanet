import { backupCounts } from "@/lib/server/backup-count";
import { lateCopies } from "@/lib/server/copies";
import { effectiveStatus, excludesOf, withStatus } from "@/lib/server/batches";
import { isExcluded, withDatabases } from "@/lib/databases";
import { db } from "@/lib/server/db";
import { overduePolicies } from "@/lib/server/overdue";
import { getWorkerSeenAt } from "@/lib/server/settings";

/** An agent counts as online if it checked in within this window (it does every 30 s). */
export const ONLINE_WINDOW_MS = 2 * 60_000;
/** The worker ticks every 15 s; this long without one means it isn't running. */
export const WORKER_WINDOW_MS = 2 * 60_000;
/** Days in the overview's chart. */
export const CHART_DAYS = 14;

export type Overview = Awaited<ReturnType<typeof getOverview>>;

/** The numbers on the overview, straight from the database. */
export async function getOverview() {
  const now = Date.now();
  const onlineSince = new Date(now - ONLINE_WINDOW_MS);
  const dayAgo = new Date(now - 24 * 60 * 60_000);

  const [servers, online, storage, policies, paused, runs24, failed24, verified, backups] =
    await Promise.all([
      db.server.count(),
      db.server.count({ where: { lastSeenAt: { gte: onlineSince } } }),
      db.storageConnection.count(),
      db.backupPolicy.count(),
      db.backupPolicy.count({ where: { paused: true } }),
      db.job.count({ where: { createdAt: { gte: dayAgo }, parentId: null } }),
      db.job.count({ where: { createdAt: { gte: dayAgo }, ...withStatus(["FAILED"]) } }),
      db.artifact.aggregate({
        where: { status: "VERIFIED" },
        _sum: { size: true },
      }),
      backupCounts(),
    ]);

  return {
    servers: { total: servers, online },
    storage: { total: storage },
    policies: { total: policies, paused },
    runs24: { total: runs24, failed: failed24 },
    verified: { count: [...backups.values()].reduce((sum, n) => sum + n, 0), bytes: Number(verified._sum.size ?? 0) },
  };
}

/** Something on the overview that needs the owner's eye, most serious first. */
export type Alert =
  | { kind: "worker" }
  | { kind: "storageFailing"; id: string; name: string; error: string | null }
  | { kind: "serverOffline"; id: string; name: string; lastSeenAt: Date | null }
  | { kind: "diskLow"; id: string; name: string; free: number }
  | { kind: "policyFailed"; id: string; name: string; jobId: string; error: string | null }
  | { kind: "testFailed"; id: string; name: string; jobId: string }
  | { kind: "missing"; id: string; name: string; count: number }
  | { kind: "cleanHeld"; id: string; name: string }
  | { kind: "databaseGone"; id: string; name: string }
  | { kind: "copyMissing"; id: string; name: string; storage: string }
  | { kind: "policyStale"; id: string; name: string; since: Date | null };

export async function getAlerts(now = new Date()): Promise<Alert[]> {
  const [workerSeenAt, storages, servers, policies, missing, overdue, late, tested, full] = await Promise.all([
    getWorkerSeenAt(),
    db.storageConnection.findMany({ where: { status: "FAILED" }, select: { id: true, name: true, lastError: true } }),
    db.server.findMany({
      where: {
        enrolledAt: { not: null },
        credentials: { some: { revokedAt: null } },
        OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - ONLINE_WINDOW_MS) } }],
      },
      select: { id: true, name: true, lastSeenAt: true },
      orderBy: { name: "asc" },
    }),
    db.backupPolicy.findMany({
      select: {
        id: true,
        name: true,
        paused: true,
        cleanHoldAt: true,
        allDatabases: true,
        dbExcludes: true,
        databases: { orderBy: { name: "asc" }, select: { name: true, cleanHoldAt: true, missingSince: true } },
        jobs: {
          where: { kind: { in: ["BACKUP", "LIST"] }, ...withStatus(["SUCCEEDED", "FAILED"]) },
          orderBy: { finishedAt: "desc" },
          take: 1,
          select: { id: true, status: true, batchStatus: true, error: true },
        },
        _count: { select: { jobs: { where: { status: { in: ["QUEUED", "RUNNING"] } } } } },
      },
      orderBy: { name: "asc" },
    }),
    db.artifact.groupBy({ by: ["policyId"], where: { status: "MISSING" }, _count: { _all: true } }),
    overduePolicies(now),
    lateCopies(now),
    db.backupPolicy.findMany({
      where: { testEvery: { not: "OFF" } },
      select: {
        id: true,
        name: true,
        jobs: {
          where: { kind: "RESTORE", restoreMode: "TEST", status: { in: ["SUCCEEDED", "FAILED"] } },
          orderBy: { finishedAt: "desc" },
          // The last test of each database, or of the one source.
          distinct: ["database"],
          select: { id: true, status: true, database: true },
        },
      },
      orderBy: { name: "asc" },
    }),
    // Marked by the worker (disk.ts). One that is offline is listed as that.
    db.server.findMany({
      where: {
        diskLowNotifiedAt: { not: null },
        credentials: { some: { revokedAt: null } },
        lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WINDOW_MS) },
      },
      select: { id: true, name: true, diskFreeBytes: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const alerts: Alert[] = [];
  const active = policies.filter((policy) => !policy.paused);
  if (active.length > 0 && (!workerSeenAt || now.getTime() - workerSeenAt.getTime() > WORKER_WINDOW_MS)) {
    alerts.push({ kind: "worker" });
  }
  for (const s of storages) alerts.push({ kind: "storageFailing", id: s.id, name: s.name, error: s.lastError });
  for (const s of servers) alerts.push({ kind: "serverOffline", id: s.id, name: s.name, lastSeenAt: s.lastSeenAt });

  for (const s of full) alerts.push({ kind: "diskLow", id: s.id, name: s.name, free: Number(s.diskFreeBytes ?? 0) });

  // A failure that's being retried right now isn't news yet.
  for (const p of policies) {
    const last = p.jobs[0];
    if (last && effectiveStatus(last) === "FAILED" && p._count.jobs === 0) {
      alerts.push({ kind: "policyFailed", id: p.id, name: p.name, jobId: last.id, error: last.error });
    }
  }
  for (const p of tested) {
    const there = policies.find((policy) => policy.id === p.id)?.databases.filter((row) => !row.missingSince).map((row) => row.name) ?? [];
    const failed = p.jobs.filter((job) => job.status === "FAILED" && (job.database === null ? job === p.jobs[0] : there.includes(job.database)));
    if (failed.length > 0) {
      alerts.push({ kind: "testFailed", id: p.id, name: withDatabases(p.name, failed.map((job) => job.database)), jobId: failed[0].id });
    }
  }
  const names = new Map(policies.map((p) => [p.id, p.name]));
  for (const m of missing) {
    alerts.push({ kind: "missing", id: m.policyId, name: names.get(m.policyId) ?? "", count: m._count._all });
  }
  for (const p of policies) {
    const held = p.databases.filter((row) => row.cleanHoldAt).map((row) => row.name);
    if (p.cleanHoldAt || held.length > 0) alerts.push({ kind: "cleanHeld", id: p.id, name: withDatabases(p.name, held) });
    // One the policy leaves out by now isn't missed.
    const gone = p.allDatabases ? p.databases.filter((row) => row.missingSince && !isExcluded(row.name, excludesOf(p.dbExcludes))).map((row) => row.name) : [];
    if (gone.length > 0) alerts.push({ kind: "databaseGone", id: p.id, name: withDatabases(p.name, gone) });
  }
  for (const p of late) alerts.push({ kind: "copyMissing", ...p });
  for (const p of overdue) alerts.push({ kind: "policyStale", id: p.id, name: p.name, since: p.lastBackupAt });
  return alerts;
}

/** The next scheduled runs across all policies. */
export async function upcomingRuns(take = 5) {
  return db.backupPolicy.findMany({
    where: { paused: false, nextRunAt: { not: null } },
    orderBy: { nextRunAt: "asc" },
    take,
    select: { id: true, name: true, nextRunAt: true, sourceType: true, server: { select: { name: true } } },
  });
}

export type DayRuns = { day: string; ok: number; failed: number };

/** "2026-12-09" for a moment, in a time zone. */
const dayKey = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/**
 * Backups that ended on each of the last CHART_DAYS days (in the app's time
 * zone), oldest first: verified and failed. Cancelled runs aren't counted.
 */
export async function runsByDay(timezone: string, now = new Date()): Promise<DayRuns[]> {
  const today = dayKey(now, timezone);
  const [y, m, d] = today.split("-").map(Number);
  const days: DayRuns[] = [];
  for (let back = CHART_DAYS - 1; back >= 0; back--) {
    // Calendar arithmetic on the date alone: no time zone or DST in the way.
    const key = new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
    days.push({ day: key, ok: 0, failed: 0 });
  }
  const index = new Map(days.map((day, i) => [day.day, i]));
  const jobs = await db.job.findMany({
    where: {
      kind: { in: ["BACKUP", "LIST"] },
      ...withStatus(["SUCCEEDED", "FAILED"]),
      // A day of slack either side of the zone's midnight; the keys sort it out.
      finishedAt: { gte: new Date(now.getTime() - (CHART_DAYS + 1) * 24 * 60 * 60_000) },
    },
    select: { status: true, batchStatus: true, finishedAt: true },
  });
  for (const job of jobs) {
    const i = index.get(dayKey(job.finishedAt!, timezone));
    if (i === undefined) continue;
    if (effectiveStatus(job) === "SUCCEEDED") days[i].ok++;
    else days[i].failed++;
  }
  return days;
}
