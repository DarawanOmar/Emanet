"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { deletePolicyAction, setPausedAction } from "@/lib/actions/policies";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { RunNowButton } from "@/components/job-actions";
import { RevealPassphrase } from "@/components/policy-form";
import { Button, buttonClass } from "@/components/ui";

/** Run now, edit, pause/resume, show the passphrase, delete. */
export function PolicyActions({
  policy,
  canRun,
}: {
  policy: { id: string; name: string; paused: boolean; hasPassphrase: boolean };
  /** false while a run is going, or no agent is connected. */
  canRun: boolean;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const togglePause = async () => {
    setPending(true);
    const result = await run(() => setPausedAction(policy.id, !policy.paused));
    setPending(false);
    if (!result.ok) return void toast.error(errorText(t, result));
    haptic();
    toast.success(policy.paused ? t.backups.resumedToast : t.backups.pausedToast);
    router.refresh();
  };

  return (
    <div className="flex flex-wrap gap-2">
      <RunNowButton policyId={policy.id} disabled={!canRun} />
      <Link href={`/${locale}/backups/${policy.id}/edit`} className={buttonClass({ variant: "soft", size: "sm" })}>
        <Pencil aria-hidden className="size-4" />
        {t.common.edit}
      </Link>
      <Button variant="soft" size="sm" loading={pending} onClick={togglePause}>
        {policy.paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
        {policy.paused ? t.backups.resume : t.backups.pause}
      </Button>
      {policy.hasPassphrase && <RevealPassphrase policyId={policy.id} name={policy.name} />}
      <Button variant="danger" size="sm" onClick={() => setDeleting(true)}>
        <Trash2 aria-hidden className="size-4" />
        {t.common.delete}
      </Button>
      <ConfirmSheet
        open={deleting}
        onOpenChange={setDeleting}
        title={t.backups.deleteTitle}
        body={fmt(t.backups.deleteBody, { name: policy.name })}
        confirmLabel={t.common.delete}
        action={() => deletePolicyAction(policy.id)}
        onDone={() => {
          toast.success(t.backups.deleted);
          router.push(`/${locale}/backups`);
        }}
      />
    </div>
  );
}
