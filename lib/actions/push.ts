"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner } from "@/lib/actions/guard";
import { DEFAULT_LOCALE, isLocale } from "@/lib/i18n/config";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { sendTestPush } from "@/lib/server/notifications";
import { isPushEndpoint } from "@/lib/server/push";
import { allowAttempt } from "@/lib/server/rate-limit";

export type PushSubscriptionInput = { endpoint: string; p256dh: string; auth: string; locale: string };

const key = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 255;

/**
 * Remembers this device for push notifications (again, on every app start,
 * so a new language or renewed keys reach the server). `known` is false when
 * the server didn't have it: new, or dropped because the push service said
 * it expired.
 */
export async function savePushSubscriptionAction(
  input: PushSubscriptionInput,
): Promise<ActionResult<{ known: boolean }>> {
  const { actor, ip, userId } = await owner();
  if (typeof input?.endpoint !== "string" || !isPushEndpoint(input.endpoint) || !key(input.p256dh) || !key(input.auth)) {
    return fail("pushFailed");
  }
  const { endpoint, p256dh, auth } = input;
  const locale = isLocale(input.locale) ? input.locale : DEFAULT_LOCALE;
  const known = await db.pushSubscription.findUnique({ where: { endpoint }, select: { id: true } });
  await db.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, p256dh, auth, locale, userId },
    update: { p256dh, auth, locale, userId },
  });
  if (!known) await audit({ actor, ip, action: "push.on", details: { host: new URL(endpoint).hostname } });
  return done({ known: known !== null });
}

/** Turning notifications off on this device, or signing out of it. */
export async function deletePushSubscriptionAction(endpoint: string): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  if (typeof endpoint !== "string") return fail("generic");
  const removed = await db.pushSubscription.deleteMany({ where: { endpoint, userId } });
  if (removed.count > 0) await audit({ actor, ip, action: "push.off", details: {} });
  return done();
}

/** A test notification to this device, at most a few a minute. */
export async function sendTestPushAction(endpoint: string): Promise<ActionResult> {
  const { userId } = await owner();
  if (typeof endpoint !== "string") return fail("generic");
  if (!allowAttempt(`test-push:${userId}`, 5)) return fail("tooManyAttempts");
  const result = await sendTestPush(userId, endpoint);
  return result.ok ? done() : fail(result.error);
}
