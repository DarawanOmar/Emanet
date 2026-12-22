"use client";

import { useId, useState, useSyncExternalStore, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { haptic } from "@/components/app-events";
import { Switch, cx } from "@/components/ui";

/** Form controls in the same voice as Field (components/field.tsx). */

function Label({ htmlFor, children }: { htmlFor?: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block px-1 text-sm font-medium text-ink-2">
      {children}
    </label>
  );
}

export function Message({ id, error, hint }: { id: string; error?: string; hint?: ReactNode }) {
  if (error) {
    return (
      <p id={`${id}-error`} role="alert" className="mt-1.5 px-1 text-sm text-neg">
        {error}
      </p>
    );
  }
  return hint ? (
    <p id={`${id}-hint`} className="mt-1.5 px-1 text-sm text-ink-3">
      {hint}
    </p>
  ) : null;
}

const controlClass = (error?: string) =>
  cx(
    "w-full rounded-2xl border bg-surface px-4 text-ink transition-colors duration-150 outline-none placeholder:text-ink-3 focus:border-ink focus-visible:outline-none",
    error ? "border-neg" : "border-line",
  );

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
};

export function SelectField({ label, hint, error, options, placeholder, className, ...props }: SelectProps) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={cx(controlClass(error), "h-14 appearance-none pe-11")}
          {...props}
        >
          {placeholder !== undefined && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute end-4 top-1/2 size-5 -translate-y-1/2 text-ink-3" />
      </div>
      <Message id={id} error={error} hint={hint} />
    </div>
  );
}

type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  ltr?: boolean;
};

export function TextAreaField({ label, hint, error, ltr, className, ...props }: TextAreaProps) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        dir={ltr ? "ltr" : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cx(controlClass(error), "min-h-28 py-3.5", ltr && "text-left rtl:text-right")}
        {...props}
      />
      <Message id={id} error={error} hint={hint} />
    </div>
  );
}

/** A choice of a few options, as a row of buttons (like Appearance → Mode). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  columns,
  error,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  /** Buttons per row; all in one row by default. */
  columns?: number;
  error?: string;
}) {
  const id = useId();
  return (
    <div>
      <p id={id} className="mb-1.5 px-1 text-sm font-medium text-ink-2">
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                if (active) return;
                haptic();
                onChange(option.value);
              }}
              className={cx(
                "press min-h-12 truncate rounded-2xl px-2 text-sm font-semibold",
                active ? "bg-btn text-btn-ink" : "bg-surface-2 text-ink-2 hover:text-ink",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <Message id={id} error={error} />
    </div>
  );
}

/** A labelled on/off switch, with an optional explanation under it. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl bg-surface-2 px-4 py-3.5">
      <div className="min-w-0">
        <p className="font-semibold">{label}</p>
        {hint && <p className="mt-0.5 text-sm text-ink-2">{hint}</p>}
      </div>
      <Switch checked={checked} label={label} onChange={onChange} />
    </div>
  );
}

/** A command, path or passphrase: monospace, left-to-right, with a copy button. */
export function CodeBlock({
  value,
  label,
  multiline = false,
}: {
  value: string;
  label?: string;
  /** Keep line breaks and indentation (JSON, config files). */
  multiline?: boolean;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-surface-2 p-2 ps-4">
      <code
        aria-label={label}
        className={cx("code min-w-0 flex-1 py-2 leading-relaxed select-all", multiline && "whitespace-pre-wrap")}
      >
        {value}
      </code>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            haptic();
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          } catch {
            /* clipboard blocked: the text is selectable */
          }
        }}
        className="press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-surface px-3 text-sm font-semibold shadow-card"
      >
        {copied ? <Check aria-hidden className="size-4 text-pos" /> : <Copy aria-hidden className="size-4" />}
        <span aria-live="polite">{copied ? t.common.copied : t.common.copy}</span>
      </button>
    </div>
  );
}

const noop = () => () => {};
/** False on the server and during hydration, true after: for anything that depends on "now". */
export function useMounted() {
  return useSyncExternalStore(noop, () => true, () => false);
}
