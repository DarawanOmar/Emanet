"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-types";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { Sheet } from "@/components/sheet";
import { Button } from "@/components/ui";

/**
 * Asks before something that can't be undone (delete, disconnect). The sheet
 * stays open with the error if the action fails.
 */
export function ConfirmSheet({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  action,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  confirmLabel: string;
  action: () => Promise<ActionResult<unknown>>;
  onDone?: () => void;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
      title={title}
      description={body}
      footer={
        <div className="grid grid-cols-2 gap-3">
          <Button variant="soft" size="lg" onClick={() => onOpenChange(false)}>
            {t.common.cancel}
          </Button>
          <Button
            variant="danger"
            size="lg"
            loading={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              const result = await run(action);
              setPending(false);
              if (!result.ok) {
                setError(errorText(t, result));
                return;
              }
              haptic([10, 40, 10]);
              onOpenChange(false);
              onDone?.();
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {error ? (
        <p role="alert" className="animate-fade rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
          {error}
        </p>
      ) : (
        <span />
      )}
    </Sheet>
  );
}

/** Shows a failed action's message as a toast. */
export function toastError(t: Parameters<typeof errorText>[0], result: ActionResult<unknown>) {
  toast.error(errorText(t, result));
}
