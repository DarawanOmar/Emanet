"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Copy, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import type { ActionResult } from "@/lib/action-types";
import {
  changePasswordAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  newRecoveryCodesAction,
  startTwoFactorAction,
} from "@/lib/actions/account";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { Field } from "@/components/field";
import { CodeBlock } from "@/components/form";
import { Sheet } from "@/components/sheet";
import { Button, Card, CardHeader, cx } from "@/components/ui";

type Errors = { field?: string; message: string } | null;

/** The ten recovery codes, shown once, with a copy-all button. */
function RecoveryCodes({ codes }: { codes: string[] }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <ol className="code grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-2xl bg-surface-2 px-4 py-3 text-[0.95rem]" dir="ltr">
        {codes.map((code) => (
          <li key={code} className="select-all">
            {code}
          </li>
        ))}
      </ol>
      <Button
        variant="soft"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(codes.join("\n"));
            haptic();
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          } catch {
            /* the codes are selectable */
          }
        }}
      >
        {copied ? <Check aria-hidden className="size-4 text-pos" /> : <Copy aria-hidden className="size-4" />}
        {copied ? t.common.copied : t.settings.copyAll}
      </Button>
    </div>
  );
}

/**
 * Two-factor sign-in: off → password → QR code and key → first code → the
 * recovery codes. When on: new recovery codes, or turning it off (password
 * and a code either way).
 */
export function TwoFactorCard({
  enabled,
  since,
  recoveryLeft,
  className,
}: {
  enabled: boolean;
  since: string | null;
  recoveryLeft: number;
  className?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [sheet, setSheet] = useState<"on" | "off" | "codes" | null>(null);
  const [step, setStep] = useState<"password" | "scan" | "codes">("password");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<Errors>(null);
  const [pending, setPending] = useState(false);
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);

  const reset = () => {
    setStep("password");
    setPassword("");
    setCode("");
    setSetup(null);
    setCodes(null);
    setError(null);
  };
  const close = () => {
    setSheet(null);
    reset();
    router.refresh();
  };

  const act = async <T,>(action: () => Promise<ActionResult<T>>, then: (data: T) => void) => {
    setPending(true);
    setError(null);
    const result = await run(action);
    setPending(false);
    if (!result.ok) {
      const message = errorText(t, result);
      if (result.field) setError({ field: result.field, message });
      else toast.error(message);
      return;
    }
    haptic();
    then(result.data);
  };

  const submit = () => {
    if (sheet === "on" && step === "password") {
      return act(() => startTwoFactorAction(password), (data) => {
        setSetup(data);
        setPassword("");
        setStep("scan");
      });
    }
    if (sheet === "on" && step === "scan") {
      return act(() => confirmTwoFactorAction(code), (data) => {
        setCodes(data.codes);
        setStep("codes");
        toast.success(t.settings.turnedOn);
      });
    }
    if (sheet === "off") {
      return act(() => disableTwoFactorAction({ password, code }), () => {
        toast.success(t.settings.turnedOff);
        close();
      });
    }
    if (sheet === "codes" && !codes) {
      return act(() => newRecoveryCodesAction({ password, code }), (data) => {
        setCodes(data.codes);
        setPassword("");
        setCode("");
      });
    }
  };

  const showingCodes = !!codes;
  const title =
    sheet === "on" ? (showingCodes ? t.settings.codesTitle : t.settings.turnOnTitle) : sheet === "off" ? t.settings.turnOffTitle : t.settings.newCodesTitle;
  const description =
    showingCodes
      ? t.settings.codesBody
      : sheet === "on"
        ? step === "password"
          ? t.settings.stepPassword
          : t.settings.stepScan
        : sheet === "off"
          ? t.settings.turnOffBody
          : t.settings.newCodesBody;

  const passwordField = (
    <Field
      label={t.auth.password}
      type="password"
      ltr
      autoComplete="current-password"
      value={password}
      onChange={(e) => setPassword(e.target.value)}
      error={errorFor("password")}
    />
  );
  const codeField = (label: string) => (
    <Field
      label={label}
      ltr
      inputMode={sheet === "on" ? "numeric" : "text"}
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={20}
      placeholder={sheet === "on" ? "123456" : "123456 / xxxxx-xxxxx"}
      value={code}
      onChange={(e) => setCode(e.target.value)}
      error={errorFor("code")}
    />
  );

  return (
    <Card className={cx("flex flex-col", className)}>
      <CardHeader
        icon={enabled ? ShieldCheck : ShieldOff}
        tone={enabled ? "pos" : undefined}
        id="security"
        title={t.settings.security}
        hint={enabled && since ? fmt(t.settings.securityOn, { time: since }) : t.settings.securityOff}
      />
      {enabled && (
        <p
          className={cx(
            "mt-3 rounded-2xl px-4 py-2.5 text-sm",
            recoveryLeft <= 2 ? "bg-warn-soft font-semibold text-warn" : "bg-surface-2 text-ink-2",
          )}
        >
          {recoveryLeft <= 2 ? fmt(t.settings.recoveryLow, { n: recoveryLeft }) : fmt(t.settings.recoveryLeft, { n: recoveryLeft })}
        </p>
      )}
      <p className="mt-3 text-xs text-ink-3">{t.settings.lostPhone}</p>
      {/* Pinned to the bottom, level with the cards beside it. */}
      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        {enabled ? (
          <>
            <Button variant="soft" size="sm" onClick={() => setSheet("codes")}>
              <KeyRound aria-hidden className="size-4" />
              {t.settings.newCodes}
            </Button>
            <Button variant="danger" size="sm" onClick={() => setSheet("off")}>
              {t.settings.turnOff}
            </Button>
          </>
        ) : (
          <Button size="sm" onClick={() => setSheet("on")}>
            <ShieldCheck aria-hidden className="size-4" />
            {t.settings.turnOn}
          </Button>
        )}
      </div>

      <Sheet
        open={sheet !== null}
        onOpenChange={(next) => {
          // The recovery codes must be acknowledged: only the button closes that step.
          if (!next && !showingCodes) close();
        }}
        title={title}
        description={description}
        footer={
          showingCodes ? (
            <Button size="lg" block onClick={close}>
              {t.settings.codesDone}
            </Button>
          ) : (
            <Button size="lg" block variant={sheet === "off" ? "danger" : "primary"} loading={pending} onClick={() => void submit()}>
              {sheet === "off" ? t.settings.turnOff : sheet === "codes" ? t.settings.newCodes : step === "password" ? t.common.next : t.settings.turnOn}
            </Button>
          )
        }
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {showingCodes ? (
            <RecoveryCodes codes={codes!} />
          ) : sheet === "on" && step === "scan" && setup ? (
            <>
              <div className="flex justify-center">
                {/* A QR code needs dark on light, in both themes. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={setup.qr} alt="" width={200} height={200} className="rounded-2xl bg-white p-2" />
              </div>
              <CodeBlock value={setup.secret.match(/.{1,4}/g)?.join(" ") ?? setup.secret} label={t.settings.key} />
              {codeField(t.settings.codeLabel)}
            </>
          ) : sheet === "on" ? (
            passwordField
          ) : (
            <>
              {passwordField}
              {codeField(t.settings.codeOrRecovery)}
            </>
          )}
        </form>
      </Sheet>
    </Card>
  );
}

/** Current password (and a code with two-factor on), then the new one. Other devices are signed out. */
export function ChangePasswordButton({ twoFactor }: { twoFactor: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ current: "", next: "", code: "" });
  const [error, setError] = useState<Errors>(null);
  const [pending, setPending] = useState(false);
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);
  const set = (key: keyof typeof values, value: string) => setValues((v) => ({ ...v, [key]: value }));

  const save = async () => {
    setPending(true);
    setError(null);
    const result = await run(() => changePasswordAction(values));
    setPending(false);
    if (!result.ok) {
      const message = errorText(t, result);
      if (result.field) setError({ field: result.field, message });
      else toast.error(message);
      return;
    }
    haptic();
    toast.success(t.settings.passwordChanged);
    setOpen(false);
    setValues({ current: "", next: "", code: "" });
  };

  return (
    <>
      <Button variant="soft" size="sm" onClick={() => setOpen(true)}>
        <KeyRound aria-hidden className="size-4" />
        {t.settings.changePassword}
      </Button>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setValues({ current: "", next: "", code: "" });
            setError(null);
          }
        }}
        title={t.settings.changePassword}
        description={t.settings.changePasswordBody}
        footer={
          <Button size="lg" block loading={pending} onClick={() => void save()}>
            {t.common.save}
          </Button>
        }
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field
            label={t.settings.currentPassword}
            type="password"
            ltr
            autoComplete="current-password"
            value={values.current}
            onChange={(e) => set("current", e.target.value)}
            error={errorFor("password")}
          />
          {twoFactor && (
            <Field
              label={t.settings.codeOrRecovery}
              ltr
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={20}
              value={values.code}
              onChange={(e) => set("code", e.target.value)}
              error={errorFor("code")}
            />
          )}
          <Field
            label={t.settings.newPassword}
            hint={t.auth.passwordHint}
            type="password"
            ltr
            autoComplete="new-password"
            value={values.next}
            onChange={(e) => set("next", e.target.value)}
            error={errorFor("next")}
          />
        </form>
      </Sheet>
    </>
  );
}
