"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { FormState } from "@/lib/action-types";
import { verifySignInAction } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/client";
import { Field } from "@/components/field";
import { OtpField } from "@/components/otp-field";
import { Button } from "@/components/ui";

/**
 * Sign-in, step two: the six-digit code from the authenticator app, which
 * sends itself when the last digit goes in, or a recovery code.
 */
export function TwoFactorForm() {
  const { locale, t } = useI18n();
  const [state, formAction, pending] = useActionState<FormState, FormData>(verifySignInAction, {});
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [failures, setFailures] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  // Each answer from the server, once: a wrong code empties the boxes and shakes them…
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.field === "code") {
      setCode("");
      setFailures((n) => n + 1);
    }
  }
  // …and puts the cursor back in the first one.
  useEffect(() => {
    if (state.field === "code") codeRef.current?.focus();
  }, [state]);

  const expired = state.error === "signInExpired";
  const codeError = state.error && state.field === "code" ? t.errors[state.error] : undefined;
  const linkClass = "text-sm font-semibold underline decoration-gold decoration-2 underline-offset-4";

  if (expired) {
    return (
      <div className="space-y-5">
        <p role="alert" className="animate-fade rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
          {t.errors.signInExpired}
        </p>
        <Link href={`/${locale}/login`} className={linkClass}>
          {t.auth.backToSignIn}
        </Link>
      </div>
    );
  }

  return (
    <form ref={formRef} action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <p className="text-ink-2">{recovery ? t.auth.recoveryHint : t.auth.verifyHint}</p>
      {recovery ? (
        <Field
          name="code"
          ltr
          autoFocus
          label={t.auth.recoveryCode}
          inputMode="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          placeholder="xxxxx-xxxxx"
          error={codeError}
          className="[&_input]:tracking-[0.2em]"
          required
        />
      ) : (
        <OtpField
          ref={codeRef}
          name="code"
          label={t.auth.code}
          value={code}
          onChange={setCode}
          onComplete={() => {
            if (!pending) formRef.current?.requestSubmit();
          }}
          // The message goes once a new code is being typed.
          error={code ? undefined : codeError}
          shake={failures}
          busy={pending}
          autoFocus
        />
      )}
      <Button type="submit" size="lg" block loading={pending} className="!mt-6">
        {t.auth.signIn}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={() => {
            setRecovery((v) => !v);
            setCode("");
          }}
          className={linkClass}
        >
          {recovery ? t.auth.useApp : t.auth.useRecovery}
        </button>
        <Link href={`/${locale}/login`} className="text-sm text-ink-2 hover:text-ink">
          {t.auth.backToSignIn}
        </Link>
      </div>
    </form>
  );
}
