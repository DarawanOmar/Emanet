"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/password";
import {
  checkPolicy,
  createPolicy,
  deletePolicy,
  readPassphrase,
  setPaused,
  updatePolicy,
  type PolicyInput,
} from "@/lib/server/policies";
import { allowAttempt } from "@/lib/server/rate-limit";

/**
 * Creates (id null) or updates a policy. `passphrase` is set only when a new
 * one was just made: the screen shows it once, to be saved.
 */
export async function savePolicyAction(
  id: string | null,
  input: PolicyInput,
): Promise<ActionResult<{ id: string; passphrase: string | null }>> {
  const { actor, ip } = await owner();
  const checked = checkPolicy(input);
  if (!checked.ok) return fail(checked.error, checked.field);

  const result = id ? await updatePolicy(id, checked.data) : await createPolicy(checked.data);
  if (!result.ok) return fail(result.error, "field" in result ? result.field : undefined);

  await audit({
    actor,
    ip,
    action: id ? "policy.update" : "policy.create",
    target: { type: "policy", id: result.policy.id, name: result.policy.name },
    details: {
      source: checked.data.sourceType,
      cron: checked.data.cron,
      timezone: checked.data.timezone,
      encrypt: checked.data.encrypt,
      storages: checked.data.extraStorageIds.length + 1,
      testRestores: checked.data.testEvery,
      retention:
        checked.data.retentionMode === "TIERED"
          ? `TIERED:${checked.data.keepDaily}/${checked.data.keepWeekly}/${checked.data.keepMonthly}`
          : `${checked.data.retentionMode}:${checked.data.retentionValue}`,
    },
  });
  refreshAll();
  return done({ id: result.policy.id, passphrase: result.passphrase });
}

export async function setPausedAction(id: string, paused: boolean): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const name = await setPaused(id, paused);
  if (name === null) return fail("notFound");
  await audit({
    actor,
    ip,
    action: paused ? "policy.pause" : "policy.resume",
    target: { type: "policy", id, name },
  });
  refreshAll();
  return done();
}

export async function deletePolicyAction(id: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const result = await deletePolicy(id);
  if (!result.ok) return fail(result.error);
  await audit({ actor, ip, action: "policy.delete", target: { type: "policy", id, name: result.name } });
  refreshAll();
  return done();
}

/** The passphrase, after the owner re-enters their password (limited like sign-in). */
export async function revealPassphraseAction(
  id: string,
  password: string,
): Promise<ActionResult<{ passphrase: string }>> {
  const { actor, ip, userId } = await owner();
  if (!allowAttempt(`reveal:${userId}`, 5)) return fail("tooManyAttempts", "password");
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) return fail("wrongPassword", "password");
  const result = await readPassphrase(id);
  if (!result) return fail("notFound");
  await audit({ actor, ip, action: "policy.reveal-passphrase", target: { type: "policy", id, name: result.name } });
  return done({ passphrase: result.passphrase });
}
