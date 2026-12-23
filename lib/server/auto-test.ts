import type { TestFrequency } from "@/lib/generated/prisma/client";
import { openSecret } from "@/lib/server/crypto";
import { MAX_STORAGES } from "@/lib/storages";
import { db } from "@/lib/server/db";
import { ACTIVE_STATUSES } from "@/lib/server/jobs";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import { enqueueRestore } from "@/lib/server/restore";

/**
 * Automatic test restores: now and then, a policy's newest backup is restored
 * into a temporary place, checked and removed (the "Test only" restore). They
 * run while the server has nothing else to do. A passed test only shows on
 * the policy; a failed one is alerted on, and tried once more a day later.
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
      artifacts: {
        where: { status: "VERIFIED" },
        orderBy: { createdAt: "desc" },
        // The newest backup, and its copies in the other storages.
        take: MAX_STORAGES,
        select: { id: true, jobId: true, storage: { select: { status: true } } },
      },
      jobs: {
        where: { kind: "RESTORE", trigger: "SCHEDULE" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { status: true, attempt: true, maxAttempts: true },
      },
    },
  });

  const taken = new Set<string>();
  let queued = 0;
  for (const policy of due) {
    const [newest] = policy.artifacts;
    // A storage that's failing has its own alert, and would only fail the test: another copy is used, if there is one.
    const artifact = policy.artifacts.find((copy) => (copy === newest || (copy.jobId && copy.jobId === newest.jobId)) && copy.storage.status !== "FAILED");
    if (policy.testEvery === "OFF" || taken.has(policy.serverId) || !artifact) continue;
    if (now.getTime() - policy.nextTestAt!.getTime() < PATIENCE_MS) {
      const soon = await db.backupPolicy.count({
        where: { serverId: policy.serverId, paused: false, nextRunAt: { lte: new Date(now.getTime() + QUIET_MS) } },
      });
      if (soon > 0) continue;
    }

    // Only the process that moves nextTestAt on queues the test.
    const moved = await db.backupPolicy.updateMany({
      where: { id: policy.id, paused: false, nextTestAt: policy.nextTestAt },
      data: { nextTestAt: new Date(now.getTime() + EVERY_MS[policy.testEvery]) },
    });
    if (moved.count !== 1) continue;
    const [last] = policy.jobs;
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
      await db.backupPolicy.updateMany({ where: { id: policy.id, testEvery: { not: "OFF" } }, data: { nextTestAt: new Date(now.getTime() + REFUSED_MS) } });
    }
  }
  return queued;
}
