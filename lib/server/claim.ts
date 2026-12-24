import { ALL_DATABASES_MIN_AGENT, DRIVE_MIN_AGENT, POSTGRES_MIN_AGENT, versionAtLeast, type JobSpec } from "@/lib/agent-protocol";
import { listSpecFor } from "@/lib/server/batches";
import { copySpecFor } from "@/lib/server/copies";
import { db } from "@/lib/server/db";
import { backupSpecFor, finishFailed, logJob } from "@/lib/server/jobs";
import { restoreSpecFor } from "@/lib/server/restore";
import { savedSource } from "@/lib/server/source";

/**
 * The next queued run for this server, now marked running: a backup, a
 * restore, or a copy to the second storage. The agent asks only when it's idle, so a run still marked
 * running here was cut off by an agent restart: it is failed first (and
 * retried if it was a scheduled backup).
 */
export async function claimJob(serverId: string): Promise<JobSpec | null> {
  const orphans = await db.job.findMany({ where: { serverId, status: "RUNNING" }, select: { id: true } });
  const server = await db.server.findUnique({ where: { id: serverId }, select: { agentVersion: true } });
  for (const orphan of orphans) {
    await finishFailed(orphan.id, { error: "The agent restarted while this was running.", retryable: true });
  }

  for (let tries = 0; tries < 3; tries++) {
    const now = new Date();
    const next = await db.job.findFirst({
      where: { serverId, status: "QUEUED", runAfter: { lte: now } },
      // The many backups of a policy for all databases (those with a parent; empty sorts first) let every other run go ahead.
      orderBy: [{ parentId: "asc" }, { runAfter: "asc" }, { createdAt: "asc" }],
      select: { id: true, kind: true, policy: { select: { sourceType: true, storage: { select: { provider: true } } } }, sourceArtifact: { select: { source: true } } },
    });
    if (!next) return null;
    const won = await db.job.updateMany({
      where: { id: next.id, status: "QUEUED" },
      data: { status: "RUNNING", stage: "PREPARE", claimedAt: now, heartbeatAt: now },
    });
    if (won.count !== 1) continue;
    // An agent from before PostgreSQL support would take it for a folder: it's never handed one.
    const sourceType = savedSource(next.sourceArtifact?.source)?.type ?? next.policy.sourceType;
    const tooOldFor =
      sourceType === "POSTGRES" && !versionAtLeast(server?.agentVersion, POSTGRES_MIN_AGENT)
        ? { what: "handle PostgreSQL", min: POSTGRES_MIN_AGENT }
        : // Only uploads differ: a restore from Drive is a plain download.
          next.kind === "BACKUP" && next.policy.storage.provider === "GDRIVE" && !versionAtLeast(server?.agentVersion, DRIVE_MIN_AGENT)
          ? { what: "upload to Google Drive", min: DRIVE_MIN_AGENT }
          : next.kind === "LIST" && !versionAtLeast(server?.agentVersion, ALL_DATABASES_MIN_AGENT)
            ? { what: "back up all databases", min: ALL_DATABASES_MIN_AGENT }
            : null;
    if (tooOldFor) {
      await finishFailed(next.id, {
        error: `This server's agent (${server?.agentVersion ?? "unknown version"}) can't ${tooOldFor.what}; it needs ${tooOldFor.min} or newer. With automatic updates on it updates itself within minutes when idle; otherwise run the install command again from the server's page.`,
        // A scheduled backup is tried again later, by when the agent has usually updated.
        retryable: next.kind === "BACKUP" || next.kind === "LIST",
      });
      continue;
    }
    try {
      const spec =
        next.kind === "LIST" ? await listSpecFor(next.id) : next.kind === "RESTORE" ? await restoreSpecFor(next.id) : next.kind === "COPY" ? await copySpecFor(next.id) : await backupSpecFor(next.id);
      await logJob(next.id, [{ level: "INFO", stage: "PREPARE", message: "The agent picked it up." }]);
      return spec;
    } catch (error) {
      await finishFailed(next.id, {
        error: `Could not prepare the run: ${error instanceof Error ? error.message : String(error)}`,
        retryable: false,
      });
    }
  }
  return null;
}
