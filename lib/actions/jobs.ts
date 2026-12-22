"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { cancelJob, enqueueBackup } from "@/lib/server/jobs";

/** Queues a backup of the policy now; the agent picks it up within seconds. */
export async function runNowAction(policyId: string): Promise<ActionResult<{ jobId: string }>> {
  const { actor, ip, userId } = await owner();
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { name: true } });
  if (!policy) return fail("notFound");
  const result = await enqueueBackup(policyId, { trigger: "MANUAL", requestedById: userId, requireAgent: true });
  if (!result.ok) return fail(result.error);
  await audit({
    actor,
    ip,
    action: "policy.run",
    target: { type: "policy", id: policyId, name: policy.name },
    details: { job: result.jobId },
  });
  refreshAll();
  return done({ jobId: result.jobId });
}

export async function cancelJobAction(jobId: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const result = await cancelJob(jobId);
  if (!result.ok) return fail(result.error);
  await audit({ actor, ip, action: "job.cancel", target: { type: "job", id: jobId, name: result.policyName } });
  refreshAll();
  return done();
}
