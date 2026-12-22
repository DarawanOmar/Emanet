import type { SourceType } from "@/lib/generated/prisma/client";
import { db } from "@/lib/server/db";

/**
 * What a backup was made from. A policy can be pointed at another database or
 * folder later, so each run writes down its source when it starts, and its
 * backup keeps it: "replace the original" must mean the original of that
 * backup, not whatever the policy says today.
 */
export type BackupSource = {
  type: SourceType;
  /** The database's name, or the folder's path. */
  name: string;
  host: string | null;
  port: number | null;
  excludes: string[];
  serverId: string;
};

type PolicySource = {
  sourceType: SourceType;
  dbName: string | null;
  dbHost: string | null;
  dbPort: number | null;
  sourcePath: string | null;
  excludes: unknown;
  serverId: string;
};

export const policySourceSelect = {
  sourceType: true,
  dbName: true,
  dbHost: true,
  dbPort: true,
  sourcePath: true,
  excludes: true,
  serverId: true,
} as const;

/** What a policy backs up right now. */
export function sourceOf(policy: PolicySource): BackupSource {
  const folder = policy.sourceType === "DIRECTORY";
  return {
    type: policy.sourceType,
    name: (folder ? policy.sourcePath : policy.dbName) ?? "",
    host: folder ? null : policy.dbHost,
    port: folder ? null : policy.dbPort,
    excludes: folder && Array.isArray(policy.excludes) ? (policy.excludes as string[]) : [],
    serverId: policy.serverId,
  };
}

/** The source written down on a run or a backup; null on ones from before this was recorded. */
export function savedSource(value: unknown): BackupSource | null {
  const source = value as BackupSource | null;
  return source && typeof source === "object" && typeof source.name === "string" && source.name ? source : null;
}

export const artifactSourceSelect = {
  source: true,
  format: true,
  createdAt: true,
  job: { select: { claimedAt: true } },
  policy: { select: { id: true, ...policySourceSelect } },
} as const;

/**
 * A backup's source, and whether it is `known`. One from before sources were
 * recorded has its policy's, as long as the policy wasn't edited since the run
 * began; after an edit nobody can tell, so its original is never replaced.
 */
export async function sourceOfArtifact(artifact: {
  source: unknown;
  format: string;
  createdAt: Date;
  job: { claimedAt: Date | null } | null;
  policy: PolicySource & { id: string };
}): Promise<{ source: BackupSource; known: boolean }> {
  const saved = savedSource(artifact.source);
  if (saved) return { source: saved, known: true };

  const source = sourceOf(artifact.policy);
  const folder = artifact.format.startsWith("tar");
  if (folder !== (source.type === "DIRECTORY")) {
    return { source: { ...source, type: folder ? "DIRECTORY" : "MYSQL", name: "", host: null, port: null, excludes: [] }, known: false };
  }
  const edits = await db.auditEvent.count({
    where: {
      targetType: "policy",
      targetId: artifact.policy.id,
      action: "policy.update",
      at: { gte: artifact.job?.claimedAt ?? artifact.createdAt },
    },
  });
  return { source, known: edits === 0 && source.name !== "" };
}
