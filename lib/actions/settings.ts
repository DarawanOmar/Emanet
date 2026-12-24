"use server";

import { done, fail, type ActionResult, type Failure } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { isLocale } from "@/lib/i18n/config";
import { audit } from "@/lib/server/audit";
import { parseRecipients, saveNotificationSettings, sendTestEmail } from "@/lib/server/notifications";
import { allowAttempt } from "@/lib/server/rate-limit";
import { setAgentAutoUpdate, setTimezone } from "@/lib/server/settings";

export async function setTimezoneAction(timezone: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  if (!(await setTimezone(timezone))) return fail("timezoneInvalid", "timezone");
  await audit({ actor, ip, action: "settings.timezone", details: { timezone } });
  refreshAll();
  return done();
}

/** What the email alerts card sends. */
export type AlertsInput = {
  to: string;
  onFailure: boolean;
  onSuccess: boolean;
  onOffline: boolean;
  onStorage: boolean;
  onSize: boolean;
  onDisk: boolean;
  weekly: boolean;
  locale: string;
};

export async function saveAlertsAction(input: AlertsInput): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const to = parseRecipients(input.to ?? "");
  if (!to) return fail("emailsInvalid", "to");
  if (!isLocale(input.locale)) return fail("generic", "locale");
  const settings = {
    to,
    onFailure: input.onFailure === true,
    onSuccess: input.onSuccess === true,
    onOffline: input.onOffline === true,
    onStorage: input.onStorage === true,
    onSize: input.onSize === true,
    onDisk: input.onDisk === true,
    weekly: input.weekly === true,
    locale: input.locale,
  };
  await saveNotificationSettings(settings);
  await audit({ actor, ip, action: "settings.notifications", details: settings });
  refreshAll();
  return done();
}

/** Sends a test email to the addresses typed in (saved or not), at most a few a minute. */
export async function sendTestEmailAction(toText: string, locale: string): Promise<ActionResult<{ to: string }>> {
  const { actor, ip, userId } = await owner();
  const to = parseRecipients(toText ?? "");
  if (!to || to.length === 0) return fail("emailsInvalid", "to");
  if (!allowAttempt(`test-email:${userId}`, 5)) return fail("tooManyAttempts");
  const result = await sendTestEmail(to, isLocale(locale) ? locale : "en");
  await audit({ actor, ip, action: "notifications.test", details: { to, ok: result.ok } });
  if (!result.ok) {
    if (result.error === "mailNotConfigured") return fail("mailNotConfigured");
    const failure: Failure = { ok: false, error: "mailFailed", vars: { message: result.message } };
    return failure;
  }
  return done({ to: to.join(", ") });
}

export async function setAgentAutoUpdateAction(value: boolean): Promise<ActionResult> {
  const { actor, ip } = await owner();
  await setAgentAutoUpdate(value === true);
  await audit({ actor, ip, action: "settings.agents", details: { autoUpdate: value === true } });
  refreshAll();
  return done();
}
