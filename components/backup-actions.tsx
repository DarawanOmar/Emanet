"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ScanSearch, Trash2 } from "lucide-react";
import { checkBackupsAction, deleteExpiredAction, releaseHoldAction } from "@/lib/actions/backups";
import { formatBytes } from "@/lib/format";
import { fmt, isolate } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { Button } from "@/components/ui";

/** Looks every backup of the policy up in storage now, and says what it found. */
export function CheckStorageButton({ policyId }: { policyId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  return (
    <Button
      variant="soft"
      size="sm"
      loading={pending}
      onClick={async () => {
        setPending(true);
        const result = await run(() => checkBackupsAction(policyId));
        setPending(false);
        router.refresh();
        if (!result.ok) return void toast.error(errorText(t, result));
        haptic();
        const { checked, missing } = result.data;
        if (checked === 0) toast(t.backups.checkedNone);
        else if (missing > 0) toast.error(fmt(t.backups.checkedMissing, isolate({ missing, n: checked })));
        else toast.success(fmt(t.backups.checkedAll, isolate({ n: checked })));
      }}
    >
      <ScanSearch aria-hidden className="size-4" />
      {t.backups.checkNow}
    </Button>
  );
}

/** The owner looked at the backup that is far too small, and it's fine: deleting may go on. */
export function ReleaseHoldButton({
  policyId,
  name,
  heldAt,
  count,
  bytes,
}: {
  policyId: string;
  name: string;
  heldAt: number;
  count: number;
  bytes: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="soft" size="sm" onClick={() => setOpen(true)}>
        <Check aria-hidden className="size-4" />
        {t.backups.holdRelease}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={t.backups.holdReleaseTitle}
        body={fmt(t.backups.holdReleaseBody, isolate({ name, n: count, size: formatBytes(bytes) }))}
        confirmLabel={t.backups.holdRelease}
        action={() => releaseHoldAction(policyId, heldAt)}
        onDone={() => router.refresh()}
      />
    </>
  );
}

/** Deletes the expired backups after a confirmation that names what goes and what stays. */
export function DeleteExpiredButton({
  policyId,
  name,
  storage,
  count,
  bytes,
}: {
  policyId: string;
  name: string;
  storage: string;
  count: number;
  bytes: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden className="size-4" />
        {t.backups.deleteExpired}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={t.backups.deleteExpiredTitle}
        body={fmt(t.backups.deleteExpiredBody, isolate({ n: count, name, size: formatBytes(bytes), storage }))}
        confirmLabel={t.backups.deleteExpired}
        action={async () => {
          const result = await deleteExpiredAction(policyId);
          if (result.ok) {
            const { deleted, freedBytes, failed, error } = result.data;
            if (failed > 0) {
              toast.error(fmt(t.backups.deletedPartly, isolate({ n: deleted, failed, message: error ?? "" })));
            } else {
              toast.success(fmt(t.backups.deletedExpired, isolate({ n: deleted, size: formatBytes(freedBytes) })));
            }
          }
          return result;
        }}
        onDone={() => router.refresh()}
      />
    </>
  );
}
