import { nextRuns } from "@/lib/schedule";
import { effectiveStatus, withStatus } from "@/lib/server/batches";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { notify } from "@/lib/server/notifications";

/** Time a run gets to finish before its slot counts as missed. */
const GRACE_MS = 60 * 60_000;

/**
 * Whether two scheduled runs have gone by since `since` without a new
 * verified backup. Real slots are counted, not an average interval, so a
 * Monday-to-Friday schedule isn't overdue every weekend.
 */
export function isOverdue(policy: { cron: string; timezone: string }, since: Date, now = new Date()) {
  const second = nextRuns(policy.cron, policy.timezone, 2, since)[1];
  return !!second && now.getTime() > second.getTime() + GRACE_MS;
}

/**
 * Active policies without a new verified backup for too long. One whose last
 * run failed is left out (that has its own alert), and so is one at work now.
 */
export async function overduePolicies(now = new Date()) {
  const policies = await db.backupPolicy.findMany({
    where: { paused: false, jobs: { none: { kind: { in: ["BACKUP", "LIST"] }, status: { in: [...ACTIVE_STATUSES] } } } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      cron: true,
      timezone: true,
      watchedSince: true,
      overdueNotifiedAt: true,
      server: { select: { name: true } },
      jobs: {
        where: { kind: { in: ["BACKUP", "LIST"] }, ...withStatus(["SUCCEEDED", "FAILED"]) },
        orderBy: { finishedAt: "desc" },
        take: 1,
        select: { status: true, batchStatus: true },
      },
      artifacts: { where: { status: "VERIFIED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
    },
  });
  return policies.flatMap(({ jobs, artifacts, ...policy }) => {
    if (jobs[0] && effectiveStatus(jobs[0]) === "FAILED") return [];
    const lastBackupAt = artifacts[0]?.createdAt ?? null;
    const since = lastBackupAt && lastBackupAt > policy.watchedSince ? lastBackupAt : policy.watchedSince;
    return isOverdue(policy, since, now) ? [{ ...policy, lastBackupAt }] : [];
  });
}

/** The worker's look for overdue policies: one alert each, until a new backup is made. */
export async function flagOverduePolicies(now = new Date()) {
  const overdue = await overduePolicies(now);
  let flagged = 0;
  for (const policy of overdue) {
    if (policy.overdueNotifiedAt) continue;
    const marked = await db.backupPolicy.updateMany({
      where: { id: policy.id, overdueNotifiedAt: null },
      data: { overdueNotifiedAt: now },
    });
    if (marked.count !== 1) continue;
    flagged++;
    await notify("BACKUP_OVERDUE", {
      policyId: policy.id,
      policyName: policy.name,
      serverName: policy.server.name,
      lastBackupAt: policy.lastBackupAt?.toISOString() ?? null,
    });
  }
  // A new backup since the alert: the next time it's late is news again.
  const alerted = await db.backupPolicy.findMany({
    where: { overdueNotifiedAt: { not: null } },
    select: { id: true, overdueNotifiedAt: true },
  });
  for (const policy of alerted) {
    const renewed = await db.artifact.count({
      where: { policyId: policy.id, status: "VERIFIED", createdAt: { gt: policy.overdueNotifiedAt! } },
    });
    if (renewed > 0) await db.backupPolicy.update({ where: { id: policy.id }, data: { overdueNotifiedAt: null } });
  }
  return flagged;
}
