"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setTimezoneAction } from "@/lib/actions/settings";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { SelectField } from "@/components/form";

/** The app's time zone: saved as soon as it's picked. */
export function TimezoneField({ value, timezones }: { value: string; timezones: string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  const [pending, setPending] = useState(false);

  return (
    <SelectField
      label={t.settings.timezone}
      hint={t.settings.timezoneHint}
      value={current}
      disabled={pending}
      options={timezones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
      onChange={async (e) => {
        const next = e.target.value;
        const previous = current;
        setCurrent(next);
        setPending(true);
        const result = await run(() => setTimezoneAction(next));
        setPending(false);
        if (!result.ok) {
          setCurrent(previous);
          toast.error(errorText(t, result));
          return;
        }
        haptic();
        toast.success(t.common.saved);
        router.refresh();
      }}
    />
  );
}
