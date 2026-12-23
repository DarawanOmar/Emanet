import { db } from "@/lib/server/db";

/** Verified backups per policy. One kept in several storages is one backup. */
export async function backupCounts(): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<Array<{ policyId: string; n: bigint | number }>>`
    SELECT policyId, COUNT(DISTINCT COALESCE(jobId, id)) AS n FROM Artifact WHERE status = 'VERIFIED' GROUP BY policyId`;
  return new Map(rows.map((row) => [row.policyId, Number(row.n)]));
}

/** What the copies of one backup have in common: the run that made it. */
export const backupKey = (row: { id: string; jobId: string | null }) => row.jobId ?? row.id;
