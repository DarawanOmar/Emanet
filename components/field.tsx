"use client";

import { useId, useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { cx } from "@/components/ui";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  error?: string;
  /** Phone numbers, emails and amounts are typed left-to-right in every language. */
  ltr?: boolean;
};

export function Field({ label, hint, error, ltr, className, type, ...props }: FieldProps) {
  const id = useId();
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block px-1 text-sm font-medium text-ink-2">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={isPassword && revealed ? "text" : type}
          dir={ltr ? "ltr" : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(
            "h-14 w-full rounded-2xl border bg-surface px-4 text-ink transition-colors duration-150 outline-none placeholder:text-ink-3",
            "focus:border-ink focus-visible:outline-none",
            ltr && "text-left rtl:text-right",
            // The eye sits at the page's end side: in right-to-left that is the left of a left-to-right input.
            isPassword && (ltr ? "pe-14 rtl:ps-14 rtl:pe-4" : "pe-14"),
            error ? "border-neg" : "border-line",
          )}
          {...props}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? t.auth.hidePassword : t.auth.showPassword}
            aria-pressed={revealed}
            className="press absolute inset-y-0 end-0 grid w-14 place-items-center text-ink-3"
          >
            {revealed ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        )}
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 px-1 text-sm text-neg">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 px-1 text-sm text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
