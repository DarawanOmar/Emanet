"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellRing, MailCheck, TriangleAlert } from "lucide-react";
import { saveAlertsAction, sendTestEmailAction } from "@/lib/actions/settings";
import { LOCALES, LOCALE_NAMES, fmt, type Locale } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { Field } from "@/components/field";
import { Segmented, SwitchRow } from "@/components/form";
import { Button, Card, CardHeader, cx } from "@/components/ui";

type Values = {
  to: string;
  onFailure: boolean;
  onSuccess: boolean;
  onOffline: boolean;
  onStorage: boolean;
  locale: Locale;
};

/** Who gets alert emails, about what, and in which language; plus a test send. */
export function AlertsCard({
  initial,
  mailReady,
  className,
}: {
  initial: Values;
  mailReady: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));
  const changed = JSON.stringify(values) !== JSON.stringify(initial);

  const save = async () => {
    setSaving(true);
    setError(undefined);
    const result = await run(() => saveAlertsAction(values));
    setSaving(false);
    if (!result.ok) {
      if (result.field === "to") setError(errorText(t, result));
      else toast.error(errorText(t, result));
      return;
    }
    haptic();
    toast.success(t.common.saved);
    router.refresh();
  };

  const test = async () => {
    setTesting(true);
    setError(undefined);
    const result = await run(() => sendTestEmailAction(values.to, values.locale));
    setTesting(false);
    if (!result.ok) {
      if (result.field === "to") setError(errorText(t, result));
      else toast.error(errorText(t, result));
      return;
    }
    haptic();
    toast.success(fmt(t.settings.testSent, { to: result.data.to }));
  };

  return (
    // A container: the switches go two by two once the card is wide enough.
    <Card className={cx("@container flex flex-col", className)}>
      <CardHeader
        icon={BellRing}
        id="alerts"
        title={t.settings.alerts}
        hint={`${t.settings.alertsHint} ${t.settings.restoreNote}`}
      />

      {!mailReady && (
        <p className="mt-4 flex gap-2.5 rounded-2xl bg-warn-soft px-4 py-3 text-sm">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>{t.settings.mailNotConfigured}</span>
        </p>
      )}

      <form
        className="mt-5 flex flex-1 flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @xl:gap-4">
          <Field
            label={t.settings.recipients}
            hint={t.settings.recipientsHint}
            error={error}
            type="text"
            inputMode="email"
            autoComplete="email"
            ltr
            value={values.to}
            onChange={(e) => {
              set("to", e.target.value);
              setError(undefined);
            }}
          />
          <Segmented
            label={t.settings.emailLanguage}
            value={values.locale}
            options={LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))}
            onChange={(value) => set("locale", value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
          <SwitchRow
            label={t.settings.onFailure}
            hint={t.settings.onFailureHint}
            checked={values.onFailure}
            onChange={(v) => set("onFailure", v)}
          />
          <SwitchRow
            label={t.settings.onOffline}
            hint={t.settings.onOfflineHint}
            checked={values.onOffline}
            onChange={(v) => set("onOffline", v)}
          />
          <SwitchRow
            label={t.settings.onStorage}
            hint={t.settings.onStorageHint}
            checked={values.onStorage}
            onChange={(v) => set("onStorage", v)}
          />
          <SwitchRow
            label={t.settings.onSuccess}
            hint={t.settings.onSuccessHint}
            checked={values.onSuccess}
            onChange={(v) => set("onSuccess", v)}
          />
        </div>
        {/* Pinned to the bottom when the card is stretched to its row. */}
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          <Button type="submit" size="sm" loading={saving} disabled={!changed}>
            {t.common.save}
          </Button>
          <Button variant="soft" size="sm" loading={testing} disabled={!mailReady} onClick={test}>
            <MailCheck aria-hidden className="size-4" />
            {t.settings.sendTest}
          </Button>
        </div>
      </form>
    </Card>
  );
}
