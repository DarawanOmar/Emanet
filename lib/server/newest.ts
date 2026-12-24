import { Prisma } from "@/lib/generated/prisma/client";
import { db } from "@/lib/server/db";

/** The newest verified backup of each policy; of each database, for a policy that backs up all of them. */
export type NewestBackup = {
  id: string;
  policyId: string;
  /** Null for a policy with one source. */
  database: string | null;
  jobId: string | null;
  createdAt: Date;
  size: number;
  /** Verified backups there are of it, and their size with every copy. */
  count: number;
  bytes: number;
};

export async function newestBackups(policyIds: string[]): Promise<NewestBackup[]> {
  if (policyIds.length === 0) return [];
  const rows = await db.$queryRaw<Array<Omit<NewestBackup, "size" | "count" | "bytes"> & { size: bigint; n: bigint; bytes: unknown }>>`
    SELECT a.id, a.policyId, a.\`database\`, a.jobId, a.createdAt, a.size, g.n, g.bytes
    FROM Artifact a
    JOIN (
      SELECT policyId, \`database\` AS name, MAX(createdAt) AS at, COUNT(DISTINCT COALESCE(jobId, id)) AS n, SUM(size) AS bytes
      FROM Artifact WHERE status = 'VERIFIED' AND policyId IN (${Prisma.join(policyIds)})
      GROUP BY policyId, \`database\`
    ) g ON g.policyId = a.policyId AND g.name <=> a.\`database\` AND g.at = a.createdAt
    WHERE a.status = 'VERIFIED'
    ORDER BY a.\`database\``;
  // Two rows with the same time to the millisecond: either will do.
  const one = new Map(rows.map((row) => [`${row.policyId} ${row.database ?? ""}`, row]));
  return [...one.values()].map(({ n, bytes, size, ...row }) => ({ ...row, size: Number(size), count: Number(n), bytes: Number(bytes) }));
}
