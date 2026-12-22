"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Play, Square } from "lucide-react";
import { cancelJobAction, runNowAction } from "@/lib/actions/jobs";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { Button } from "@/components/ui";

/** Queues a backup now and opens the run, to watch it live. */
export function RunNowButton({
  policyId,
  disabled = false,
  variant = "gold",
}: {
  policyId: string;
  disabled?: boolean;
  variant?: "gold" | "soft";
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const start = async () => {
    setPending(true);
    const result = await run(() => runNowAction(policyId));
    if (!result.ok) {
      setPending(false);
      return void toast.error(errorText(t, result));
    }
    haptic();
    toast.success(t.jobs.queuedToast);
    router.push(`/${locale}/history/${result.data.jobId}`);
  };

  return (
    <Button variant={variant} size="sm" loading={pending} disabled={disabled} onClick={start}>
      <Play aria-hidden className="size-4" />
      {t.jobs.runNow}
    </Button>
  );
}

/** Stops a waiting or running run, after a confirmation. */
export function CancelJobButton({ jobId, name, stopping }: { jobId: string; name: string; stopping: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="danger" size="sm" disabled={stopping} onClick={() => setOpen(true)}>
        <Square aria-hidden className="size-3.5" fill="currentColor" />
        {stopping ? t.jobs.stopping : t.jobs.cancel}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={t.jobs.cancelTitle}
        body={fmt(t.jobs.cancelBody, { name })}
        confirmLabel={t.jobs.cancel}
        action={() => cancelJobAction(jobId)}
        onDone={() => {
          toast.success(t.jobs.canceledToast);
          router.refresh();
        }}
      />
    </>
  );
}
