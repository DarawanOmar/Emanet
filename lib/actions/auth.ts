"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/lib/action-types";
import { clientIp, getCurrentUser } from "@/lib/auth";
import { NEXT_COOKIE } from "@/lib/cookies";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/i18n/config";
import { audit } from "@/lib/server/audit";
import { allowAttempt } from "@/lib/server/rate-limit";
import { setTimezone } from "@/lib/server/settings";
import { db } from "@/lib/server/db";
import { checkSecondFactor } from "@/lib/server/two-factor";
import { PASSWORD_MIN, checkCredentials, createOwner } from "@/lib/server/users";
import { clearPendingSignIn, createPendingSignIn, createSession, destroySession, readPendingSignIn } from "@/lib/session";

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

function localeOf(form: FormData) {
  const value = text(form, "locale");
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/**
 * Where signing in lands: the page asked for before the sign-in screen (the
 * proxy saved it, e.g. from an alert email's button), else the dashboard.
 * Only a path inside the app ("/en/…"), so it can never lead to another site.
 */
async function afterSignIn(locale: Locale) {
  const store = await cookies();
  const wanted = store.get(NEXT_COOKIE)?.value;
  if (wanted) store.delete(NEXT_COOKIE);
  return wanted?.startsWith("/") && isLocale(wanted.split(/[/?#]/)[1]) ? wanted : `/${locale}`;
}

/** First run only: creates the owner account and signs it in. */
export async function setupAction(_prev: FormState, form: FormData): Promise<FormState> {
  const locale = localeOf(form);
  const name = text(form, "name");
  const email = text(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  const values = { name, email };

  if (name.length < 2 || name.length > 60) return { error: "nameShort", field: "name", values };
  if (!z.email().safeParse(email).success) return { error: "invalidEmail", field: "email", values };
  if (password.length < PASSWORD_MIN || password.length > 200) {
    return { error: "shortPassword", field: "password", values };
  }

  const user = await createOwner({ name, email, password });
  if (!user) return { error: "setupDone", values };

  // The browser's time zone (sent by the form) becomes the app's; changeable in Settings.
  await setTimezone(text(form, "timezone"));
  await createSession(user.id, user.sessionVersion);
  await audit({
    actor: { type: "USER", id: user.id, name: user.name },
    action: "account.setup",
    target: { type: "user", id: user.id, name: user.email },
    ip: await clientIp(),
  });
  redirect(`/${locale}`);
}

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const locale = localeOf(form);
  const email = text(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  const values = { email };
  const ip = await clientIp();

  if (!allowAttempt(`login:${ip ?? "unknown"}`)) {
    return { error: "tooManyAttempts", field: "password", values };
  }

  const user = await checkCredentials(email, password);
  if (!user) {
    await audit({ actor: { type: "SYSTEM" }, action: "auth.failed", details: { email }, ip });
    return { error: "badCredentials", field: "password", values };
  }

  // With two-factor sign-in on, the password only opens the second step.
  if (user.twoFactor) {
    await createPendingSignIn(user.id, user.sessionVersion);
    redirect(`/${locale}/login/verify`);
  }

  await createSession(user.id, user.sessionVersion);
  await audit({
    actor: { type: "USER", id: user.id, name: user.name },
    action: "auth.signin",
    ip,
  });
  redirect(await afterSignIn(locale));
}

/** The second step: a code from the authenticator app, or a recovery code. */
export async function verifySignInAction(_prev: FormState, form: FormData): Promise<FormState> {
  const locale = localeOf(form);
  const pending = await readPendingSignIn();
  if (!pending) return { error: "signInExpired" };
  const ip = await clientIp();
  if (!allowAttempt(`2fa:${pending.userId}`, 5)) return { error: "tooManyAttempts", field: "code" };

  const user = await db.user.findUnique({
    where: { id: pending.userId },
    select: { id: true, name: true, sessionVersion: true },
  });
  // The password changed (or the account is gone) since the first step.
  if (!user || user.sessionVersion !== pending.version) {
    await clearPendingSignIn();
    return { error: "signInExpired" };
  }
  const actor = { type: "USER" as const, id: user.id, name: user.name };
  const result = await checkSecondFactor(user.id, text(form, "code"));
  if (!result.ok) {
    await audit({ actor, action: "auth.2fa-failed", ip });
    return { error: "wrongCode", field: "code" };
  }

  await clearPendingSignIn();
  await createSession(user.id, user.sessionVersion);
  await audit({
    actor,
    action: "auth.signin",
    details: { secondFactor: result.method, ...(result.method === "recovery" ? { recoveryLeft: result.recoveryLeft } : {}) },
    ip,
  });
  // Few recovery codes left: straight to Settings to make new ones.
  const next = await afterSignIn(locale);
  redirect(result.method === "recovery" && result.recoveryLeft <= 2 ? `/${locale}/settings#security` : next);
}

export async function logoutAction(locale: string) {
  const user = await getCurrentUser();
  await destroySession();
  if (user) {
    await audit({
      actor: { type: "USER", id: user.id, name: user.name },
      action: "auth.signout",
      ip: await clientIp(),
    });
  }
  redirect(`/${isLocale(locale) ? locale : DEFAULT_LOCALE}/login`);
}
