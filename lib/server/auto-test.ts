import type { TestFrequency } from "@/lib/generated/prisma/client";
import { openSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { newestBackups } from "@/lib/server/newest";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import { enqueueRestore } from "@/lib/server/restore";

/**
 * Automatic test restores: now and then, a policy's newest backup is restored
 * into a temporary place, checked and removed (the "Test only" restore). They
 * run while the server has nothing else to do. A passed test only shows on
 * the policy; a failed one is alerted on, and tried once more a day later.
 * With all databases in one policy, each has its own date, and the policy's is
 * when the first of them is due: they are tested one after the other.
 */

const DAY_MS = 24 * 60 * 60_000;
const EVERY_MS: Record<Exclude<TestFrequency, "OFF">, number> = { WEEKLY: 7 * DAY_MS, MONTHLY: 30 * DAY_MS };
/** No test starts when a backup of the same server is due this soon… */
const QUIET_MS = 60 * 60_000;
/** …unless the test has waited this long (a server with backups every hour is never quiet). */
const PATIENCE_MS = DAY_MS;
/** A test that couldn't even be queued (an agent too old for it) is tried again after this. */
const REFUSED_MS = 60 * 60_000;

/** When the next test is due after this setting is chosen: at once, unless one passed lately. */
export function nextTestAfter(every: TestFrequency, lastTestedAt: Date | null, now = new Date()): Date | null {
  if (every === "OFF") return null;
  return lastTestedAt ? new Date(Math.max(now.getTime(), lastTestedAt.getTime() + EVERY_MS[every])) : now;
}

/** The worker's step: queues the tests that are due, one per idle server. */
export async function queueDueTests(now = new Date()) {
  const due = await db.backupPolicy.findMany({
    where: {
      paused: false,
      testEvery: { not: "OFF" },
      nextTestAt: { lte: now },
      artifacts: { some: { status: "VERIFIED" } },
      server: {
        lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WINDOW_MS) },
        credentials: { some: { revokedAt: null } },
        jobs: { none: { status: { in: [...ACTIVE_STATUSES] } } },
      },
    },
    orderBy: { nextTestAt: "asc" },
    select: {
      id: true,
      name: true,
      serverId: true,
      testEvery: true,
      nextTestAt: true,
      testDbUser: true,
      testDbPasswordEnc: true,
      databases: { select: { id: true, name: true, nextTestAt: true, missingSince: true } },
    },
  });
  const newest = await newestBackups(due.map((policy) => policy.id));

  const taken = new Set<string>();
  let queued = 0;
  for (const policy of due) {
    if (policy.testEvery === "OFF" || taken.has(policy.serverId)) continue;
    // The database that has waited longest, among those that are due.
    const there = policy.databases.filter((row) => !row.missingSince && newest.some((b) => b.policyId === policy.id && b.database === row.name));
    const [row] = there
      .filter((one) => !one.nextTestAt || one.nextTestAt <= now)
      .sort((a, b) => (a.nextTestAt?.getTime() ?? 0) - (b.nextTestAt?.getTime() ?? 0) || (a.name < b.name ? -1 : 1));
    /** When the policy is due again, once this test (or none) has been queued. */
    const nextOf = (tested: string | null, at: Date) => {
      const dates = there.map((one) => (one.id === tested ? at : one.nextTestAt));
      return dates.length === 0 ? at : new Date(Math.min(...dates.map((date) => (date ?? policy.nextTestAt!).getTime())));
    };
    const later = new Date(now.getTime() + EVERY_MS[policy.testEvery]);
    if (there.length > 0 && !row) {
      await db.backupPolicy.updateMany({ where: { id: policy.id, nextTestAt: policy.nextTestAt }, data: { nextTestAt: nextOf(null, later) } });
      continue;
    }
    const backup = newest.find((b) => b.policyId === policy.id && b.database === (row?.name ?? null));
    if (!backup) continue;
    const copies = await db.artifact.findMany({
      where: { status: "VERIFIED", OR: [{ id: backup.id }, ...(backup.jobId ? [{ jobId: backup.jobId }] : [])] },
      orderBy: { createdAt: "desc" },
      select: { id: true, storage: { select: { status: true } } },
    });
    // A storage that's failing has its own alert, and would only fail the test: another copy is used, if there is one.
    const artifact = copies.find((copy) => copy.storage.status !== "FAILED");
    if (!artifact) continue;
    const since = Math.max(policy.nextTestAt!.getTime(), row?.nextTestAt?.getTime() ?? 0);
    if (now.getTime() - since < PATIENCE_MS) {
      const soon = await db.backupPolicy.count({
        where: { serverId: policy.serverId, paused: false, nextRunAt: { lte: new Date(now.getTime() + QUIET_MS) } },
      });
      if (soon > 0) continue;
    }

    // Only the process that moves nextTestAt on queues the test.
    if (row) {
      const mine = await db.policyDatabase.updateMany({ where: { id: row.id, nextTestAt: row.nextTestAt }, data: { nextTestAt: later } });
      if (mine.count !== 1) continue;
    }
    const moved = await db.backupPolicy.updateMany({
      where: { id: policy.id, paused: false, nextTestAt: policy.nextTestAt },
      data: { nextTestAt: nextOf(row?.id ?? null, later) },
    });
    if (moved.count !== 1) continue;
    const last = await db.job.findFirst({
      where: { policyId: policy.id, kind: "RESTORE", trigger: "SCHEDULE", database: row?.name ?? null },
      orderBy: { createdAt: "desc" },
      select: { status: true, attempt: true, maxAttempts: true },
    });
    const again = last?.status === "FAILED" && last.attempt < last.maxAttempts;
    const result = await enqueueRestore(
      {
        artifactId: artifact.id,
        serverId: policy.serverId,
        mode: "TEST",
        target: "",
        confirm: "",
        account: policy.testDbUser ? "other" : "policy",
        dbUser: policy.testDbUser ?? "",
        dbPassword: policy.testDbPasswordEnc ? openSecret(policy.testDbPasswordEnc) : "",
      },
      null,
      { attempt: again ? last.attempt + 1 : 1 },
    );
    if (result.ok) {
      queued++;
      taken.add(policy.serverId);
    } else {
      console.warn(`[auto-test] ${policy.name}: ${result.error}`);
      const again = new Date(now.getTime() + REFUSED_MS);
      if (row) await db.policyDatabase.updateMany({ where: { id: row.id }, data: { nextTestAt: again } });
      await db.backupPolicy.updateMany({ where: { id: policy.id, testEvery: { not: "OFF" } }, data: { nextTestAt: again } });
    }
  }
  return queued;
}
