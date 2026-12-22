"use client";

import { useActionState, useEffect, useRef } from "react";

/** The browser's time zone, filled in after hydration (the server can't know it). */
function BrowserTimezone() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }, []);
  return <input ref={ref} type="hidden" name="timezone" defaultValue="" />;
}
import type { FormState } from "@/lib/action-types";
import { loginAction, setupAction } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/client";
import { Field } from "@/components/field";
import { Button } from "@/components/ui";

/**
 * Sign-in, and the first-run form that creates the owner account. `mode`
 * picks the fields.
 */
export function AuthForm({ mode }: { mode: "login" | "setup" }) {
  const { locale, t } = useI18n();
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    mode === "login" ? loginAction : setupAction,
    {},
  );

  const errorFor = (field: string) =>
    state.error && state.field === field ? t.errors[state.error] : undefined;
  // An error with no field (e.g. the account was created meanwhile) shows above the form.
  const formError = state.error && !state.field ? t.errors[state.error] : null;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      {mode === "setup" && <BrowserTimezone />}

      {formError && (
        <p role="alert" className="animate-fade rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
          {formError}
        </p>
      )}

      {mode === "setup" && (
        <Field
          name="name"
          label={t.auth.name}
          placeholder={t.auth.namePlaceholder}
          autoComplete="name"
          autoCapitalize="words"
          defaultValue={state.values?.name}
          error={errorFor("name")}
          required
        />
      )}
      <Field
        name="email"
        type="email"
        inputMode="email"
        ltr
        label={t.auth.email}
        placeholder="name@example.com"
        autoComplete={mode === "setup" ? "email" : "username"}
        autoCapitalize="none"
        defaultValue={state.values?.email}
        error={errorFor("email")}
        required
      />
      <Field
        name="password"
        type="password"
        ltr
        label={t.auth.password}
        hint={mode === "setup" ? t.auth.passwordHint : undefined}
        autoComplete={mode === "setup" ? "new-password" : "current-password"}
        error={errorFor("password")}
        required
      />

      <Button type="submit" size="lg" block loading={pending} className="!mt-6">
        {mode === "login" ? t.auth.signIn : t.auth.createAccount}
      </Button>
    </form>
  );
}
