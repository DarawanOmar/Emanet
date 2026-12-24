"use server";

import { done, fail, type ActionResult, type Failure } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { applyRetention, dropDatabase, releaseHold } from "@/lib/server/retention";
import { checkPolicyBackups } from "@/lib/server/verify";

/** Deletes a policy's expired backups now (the policy page's "Delete expired"). */
export async function deleteExpiredAction(
  policyId: string,
): Promise<ActionResult<{ deleted: number; freedBytes: number; failed: number; error: string | null }>> {
  const { actor, ip } = await owner();
  const result = await applyRetention(policyId);
  if (!result) return fail("notFound");
  if (result.held) return fail("cleanHeld");
  if (result.deleted > 0 || result.failed > 0) {
    await audit({
      actor,
      ip,
      action: "retention.apply",
      target: { type: "policy", id: policyId, name: result.policyName },
      details: { deleted: result.deleted, freedBytes: result.freedBytes, failed: result.failed, error: result.error },
    });
  }
  refreshAll();
  const { deleted, freedBytes, failed, error } = result;
  return done({ deleted, freedBytes, failed, error });
}

/** A backup far smaller than usual is fine after all: expired backups may be deleted again. */
export async function releaseHoldAction(policyId: string, heldAt: number, database: string | null = null): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const at = new Date(heldAt);
  if (Number.isNaN(at.getTime())) return fail("generic");
  const name = await releaseHold(policyId, at, database);
  if (name === null) return fail("notFound");
  await audit({ actor, ip, action: "retention.release", target: { type: "policy", id: policyId, name }, details: database === null ? undefined : { database } });
  refreshAll();
  return done();
}

/** Deletes every backup of a database that is gone from the server, or left out by now. */
export async function dropDatabaseAction(
  policyId: string,
  database: string,
): Promise<ActionResult<{ deleted: number; freedBytes: number; failed: number; error: string | null }>> {
  const { actor, ip } = await owner();
  const result = await dropDatabase(policyId, database);
  if (!result) return fail("databaseInUse");
  const { deleted, freedBytes, failed, error } = result;
  await audit({
    actor,
    ip,
    action: "retention.drop",
    target: { type: "policy", id: policyId, name: result.policyName },
    details: { database, deleted, freedBytes, failed, error },
  });
  refreshAll();
  return done({ deleted, freedBytes, failed, error });
}

/** Looks every backup of a policy up in storage now (the policy page's "Check storage"). */
export async function checkBackupsAction(
  policyId: string,
): Promise<ActionResult<{ checked: number; missing: number }>> {
  const { actor, ip } = await owner();
  const policy = await db.backupPolicy.findUnique({ where: { id: policyId }, select: { name: true } });
  if (!policy) return fail("notFound");
  const report = await checkPolicyBackups(policyId);
  await audit({
    actor,
    ip,
    action: "backups.check",
    target: { type: "policy", id: policyId, name: policy.name },
    details: { checked: report.checked, missing: report.missing, error: report.error },
  });
  refreshAll();
  if (report.error) {
    const failure: Failure = { ok: false, error: "storageUnreachable", vars: { message: report.error } };
    return failure;
  }
  return done({ checked: report.checked, missing: report.missing });
}
