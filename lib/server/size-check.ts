import { withDatabases } from "@/lib/databases";
import { formatBytes } from "@/lib/format";
import { db } from "@/lib/server/db";
import { notify } from "@/lib/server/notifications";
import { savedSource } from "@/lib/server/source";

/** A new backup is compared with the middle size of up to this many before it. */
const COMPARE_WITH = 7;
/** With fewer there is no "usual" yet. */
const COMPARE_MIN = 3;
/** Rows looked at to find them: a backup has one per storage. */
const LOOK_BACK = COMPARE_WITH * 6;

const SHRANK = 0.5;
const GREW = 3;
/** Changes smaller than this are normal for tiny databases. */
const SHRANK_MIN_BYTES = 10 * 1024;
const GREW_MIN_BYTES = 10 * 1024 * 1024;

export type SizeChange = { change: "SHRANK" | "GREW"; usual: number };

function median(sizes: number[]) {
  const sorted = [...sizes].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function compare(size: number, usual: number): SizeChange["change"] | null {
  if (size < usual * SHRANK && usual - size >= SHRANK_MIN_BYTES) return "SHRANK";
  if (size > usual * GREW && size - usual >= GREW_MIN_BYTES) return "GREW";
  return null;
}

/**
 * Whether a backup is far smaller or larger than those before it (newest
 * first). Null when it isn't, and when the one before it had already changed
 * the same way: that was reported then.
 */
export function sizeChange(size: number, previous: number[]): SizeChange | null {
  const sizes = previous.slice(0, COMPARE_WITH);
  if (sizes.length < COMPARE_MIN) return null;
  const usual = median(sizes);
  const change = compare(size, usual);
  return change && compare(sizes[0], usual) !== change ? { change, usual } : null;
}

/**
 * Compares a finished backup with the earlier ones of the same source, and
 * says so in its log and an alert when its size is unusual. A far smaller one
 * also puts the policy's deletes on hold. Deleted backups
 * count too, so it works when a policy keeps only the latest. Never throws:
 * the backup itself is fine either way.
 */
export async function checkBackupSize(jobId: string) {
  try {
    const made = await db.artifact.findFirst({
      where: { jobId, status: "VERIFIED" },
      select: {
        size: true,
        source: true,
        format: true,
        createdAt: true,
        policyId: true,
        database: true,
        policy: { select: { name: true, server: { select: { name: true } } } },
      },
    });
    if (!made || !savedSource(made.source)) return;
    const source = JSON.stringify(made.source);
    const rows = await db.artifact.findMany({
      where: { policyId: made.policyId, database: made.database, format: made.format, verifiedAt: { not: null }, createdAt: { lt: made.createdAt }, NOT: { jobId } },
      orderBy: { createdAt: "desc" },
      take: LOOK_BACK,
      select: { id: true, jobId: true, size: true, source: true },
    });
    const previous = new Map<string, number>();
    for (const row of rows) {
      if (JSON.stringify(row.source) === source) previous.set(row.jobId ?? row.id, Number(row.size));
    }

    const size = Number(made.size);
    const found = sizeChange(size, [...previous.values()]);
    if (!found) return;
    // First of all: from here on nothing older is deleted (retention.ts).
    if (found.change === "SHRANK") {
      const hold = { cleanHoldAt: new Date(), cleanHoldJobId: jobId };
      if (made.database === null) await db.backupPolicy.update({ where: { id: made.policyId }, data: hold });
      else {
        await db.policyDatabase.upsert({
          where: { policyId_name: { policyId: made.policyId, name: made.database } },
          create: { policyId: made.policyId, name: made.database, lastSeenAt: new Date(), ...hold },
          update: hold,
        });
      }
    }
    await db.jobEvent.create({
      data: {
        jobId,
        level: "WARN",
        stage: "VERIFY",
        message: `Unusual size: ${formatBytes(size)}. The backups before it were around ${formatBytes(found.usual)}.${
          found.change === "SHRANK" ? " No older backup of it is deleted until you confirm this one is fine." : ""
        }`,
      },
    });
    await notify("BACKUP_SIZE", {
      jobId,
      policyName: withDatabases(made.policy.name, [made.database]),
      serverName: made.policy.server.name,
      change: found.change,
      size,
      usual: found.usual,
    });
  } catch (error) {
    console.error("[size-check] could not compare", jobId, error);
  }
}
