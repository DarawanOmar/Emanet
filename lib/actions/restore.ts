"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { browserDownload, enqueueRestore, type RestoreInput } from "@/lib/server/restore";

/** Queues a restore; the screen then opens the run to watch it. */
export async function startRestoreAction(input: RestoreInput): Promise<ActionResult<{ jobId: string }>> {
  const { actor, ip, userId } = await owner();
  const result = await enqueueRestore(input, userId);
  if (!result.ok) return fail(result.error, result.field);
  await audit({
    actor,
    ip,
    action: "restore.start",
    target: { type: "job", id: result.jobId, name: result.policyName },
    details: {
      artifact: input.artifactId,
      server: input.serverId,
      mode: input.mode,
      target: input.mode === "NEW_TARGET" ? input.target : null,
      account: input.account,
    },
  });
  refreshAll();
  return done({ jobId: result.jobId });
}

/** A link to download the backup file from storage, valid for 15 minutes. */
export async function downloadBackupAction(artifactId: string): Promise<ActionResult<{ url: string }>> {
  const { actor, ip } = await owner();
  const link = await browserDownload(artifactId);
  if (!link) return fail("backupUnavailable");
  await audit({
    actor,
    ip,
    action: "artifact.download",
    target: { type: "policy", id: link.policy.id, name: link.policy.name },
    details: { artifact: artifactId },
  });
  return done({ url: link.url });
}
