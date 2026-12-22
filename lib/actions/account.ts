"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { allowAttempt } from "@/lib/server/rate-limit";
import {
  beginTwoFactor,
  checkSecondFactor,
  confirmTwoFactor,
  disableTwoFactor,
  replaceRecoveryCodes,
  twoFactorStatus,
} from "@/lib/server/two-factor";
import { PASSWORD_MIN, changePassword, passwordMatches } from "@/lib/server/users";
import { createSession } from "@/lib/session";

/**
 * The owner's own account: password and two-factor sign-in. Each change asks
 * for the password again (and a code, when two-factor is on), so a session
 * left open somewhere can't lock the owner out.
 */

async function confirmIdentity(userId: string, password: string, code: string | null) {
  if (!allowAttempt(`account:${userId}`, 5)) return fail("tooManyAttempts", "password");
  if (!(await passwordMatches(userId, password))) return fail("wrongPassword", "password");
  if (code !== null) {
    const second = await checkSecondFactor(userId, code);
    if (!second.ok) return fail("wrongCode", "code");
  }
  return null;
}

export async function changePasswordAction(input: { current: string; next: string; code: string }): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  const { enabled } = await twoFactorStatus(userId);
  const refused = await confirmIdentity(userId, input.current, enabled ? input.code : null);
  if (refused) return refused;
  if (input.next.length < PASSWORD_MIN || input.next.length > 200) return fail("shortPassword", "next");
  if (input.next === input.current) return fail("samePassword", "next");
  const version = await changePassword(userId, input.next);
  // Every other session is now signed out; this one carries on.
  await createSession(userId, version);
  await audit({ actor, ip, action: "account.password" });
  return done();
}

/** Step 1 of turning two-factor on: the QR code and key, after the password. */
export async function startTwoFactorAction(password: string): Promise<ActionResult<{ qr: string; secret: string }>> {
  const { actor, ip, userId } = await owner();
  const refused = await confirmIdentity(userId, password, null);
  if (refused) return refused;
  const started = await beginTwoFactor(userId);
  if (!started.ok) return fail(started.error);
  await audit({ actor, ip, action: "auth.2fa-start" });
  return done({ qr: started.qr, secret: started.secret });
}

/** Step 2: the first code turns it on; the recovery codes come back once. */
export async function confirmTwoFactorAction(code: string): Promise<ActionResult<{ codes: string[] }>> {
  const { actor, ip, userId } = await owner();
  if (!allowAttempt(`account:${userId}`, 5)) return fail("tooManyAttempts", "code");
  const result = await confirmTwoFactor(userId, code);
  if (!result.ok) return fail(result.error, "code");
  // Other sessions were signed in without a code: they're signed out.
  await createSession(userId, result.sessionVersion);
  await audit({ actor, ip, action: "auth.2fa-on" });
  refreshAll();
  return done({ codes: result.codes });
}

export async function disableTwoFactorAction(input: { password: string; code: string }): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  const refused = await confirmIdentity(userId, input.password, input.code);
  if (refused) return refused;
  await disableTwoFactor(userId);
  await audit({ actor, ip, action: "auth.2fa-off" });
  refreshAll();
  return done();
}

export async function newRecoveryCodesAction(input: { password: string; code: string }): Promise<ActionResult<{ codes: string[] }>> {
  const { actor, ip, userId } = await owner();
  const refused = await confirmIdentity(userId, input.password, input.code);
  if (refused) return refused;
  const codes = await replaceRecoveryCodes(userId);
  await audit({ actor, ip, action: "auth.2fa-codes" });
  refreshAll();
  return done({ codes });
}
