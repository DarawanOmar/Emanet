"use client";

import { Fragment, useEffect, useId, useRef, useState, type Ref } from "react";
import { cx } from "@/components/ui";

export const OTP_LENGTH = 6;

/**
 * Only digits, written 0-9: Kurdish and Arabic keyboards type ٠١٢… (or
 * ۰۱۲…), and the server reads Western digits. Spaces and dashes from a
 * pasted "123 456" drop out.
 */
export function toCodeDigits(text: string) {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "")
    .slice(0, OTP_LENGTH);
}

type OtpFieldProps = {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Runs once each time the last digit goes in, after the input holds it, so a form submit sends it. */
  onComplete?: () => void;
  error?: string;
  /** A new value shakes the boxes (a wrong code); 0 leaves them still. */
  shake?: number;
  busy?: boolean;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
};

/**
 * A six-digit code as six boxes. The boxes are only a picture: one real,
 * invisible input lies on top of them, so typing, backspace, pasting, the
 * phone's "code from messages" suggestion and screen readers all work as
 * with a normal field. Always left to right, also in Kurdish and Arabic.
 */
export function OtpField({ name, label, value, onChange, onComplete, error, shake = 0, busy, autoFocus, ref }: OtpFieldProps) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const completed = useRef("");

  useEffect(() => {
    if (value.length < OTP_LENGTH) {
      completed.current = "";
    } else if (completed.current !== value) {
      completed.current = value;
      onComplete?.();
    }
  }, [value, onComplete]);

  const active = Math.min(value.length, OTP_LENGTH - 1);

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block px-1 text-sm font-medium text-ink-2">
        {label}
      </label>
      <div className="relative" dir="ltr">
        {/* A new key on each wrong code replays the shake. */}
        <div key={shake} aria-hidden className={cx("flex items-center gap-2", shake > 0 && "animate-shake")}>
          {Array.from({ length: OTP_LENGTH }, (_, i) => {
            const digit = value[i];
            const current = focused && !busy && i === active;
            return (
              <Fragment key={i}>
                {/* "123 456": the gap authenticator apps show, so the code reads in two halves. */}
                {i === OTP_LENGTH / 2 && <span className="h-0.5 w-2.5 shrink-0 rounded-full bg-line" />}
                <div
                  className={cx(
                    "grid h-14 min-w-0 flex-1 place-items-center rounded-2xl border bg-surface text-2xl font-semibold text-ink tabular-nums transition-colors duration-150",
                    error ? "border-neg" : current ? "border-ink" : "border-line",
                    busy && "opacity-60",
                  )}
                >
                  {digit ?? (current ? <span className="otp-caret h-6 w-0.5 rounded-full bg-ink" /> : null)}
                </div>
              </Fragment>
            );
          })}
        </div>
        <input
          ref={ref}
          id={id}
          name={name}
          value={value}
          onChange={(e) => onChange(toCodeDigits(e.target.value))}
          onFocus={(e) => {
            setFocused(true);
            toEnd(e.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          // The caret stays after the last digit: the boxes fill and empty from the end.
          onSelect={(e) => toEnd(e.currentTarget)}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          // Not disabled: a disabled input is left out of the form it submits.
          readOnly={busy}
          aria-busy={busy || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          // 16px text, or iOS zooms the page in on focus.
          className="absolute inset-0 size-full cursor-text text-base opacity-0 caret-transparent outline-none"
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 px-1 text-sm text-neg">
          {error}
        </p>
      )}
    </div>
  );
}

function toEnd(input: HTMLInputElement) {
  const end = input.value.length;
  if (input.selectionStart !== end || input.selectionEnd !== end) input.setSelectionRange(end, end);
}
