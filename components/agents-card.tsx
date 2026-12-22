"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { setAgentAutoUpdateAction } from "@/lib/actions/settings";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { SwitchRow } from "@/components/form";
import { Card, CardHeader } from "@/components/ui";

/** Whether agents replace themselves with the version this app hands out. Saved when switched. */
export function AgentsCard({
  autoUpdate,
  version,
  className,
}: {
  autoUpdate: boolean;
  version: string | null;
  className?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [on, setOn] = useState(autoUpdate);
  const [pending, setPending] = useState(false);

  return (
    <Card className={className}>
      <CardHeader
        icon={RefreshCw}
        title={t.settings.agents}
        hint={version ? fmt(t.settings.agentsVersion, { version }) : t.settings.agentsNotBuilt}
      />
      <div className="mt-5" aria-busy={pending || undefined}>
        <SwitchRow
          label={t.settings.autoUpdate}
          hint={t.settings.autoUpdateHint}
          checked={on}
          onChange={async (next) => {
            if (pending) return;
            setOn(next);
            setPending(true);
            const result = await run(() => setAgentAutoUpdateAction(next));
            setPending(false);
            if (!result.ok) {
              setOn(!next);
              toast.error(errorText(t, result));
              return;
            }
            haptic();
            toast.success(t.common.saved);
            router.refresh();
          }}
        />
      </div>
    </Card>
  );
}
