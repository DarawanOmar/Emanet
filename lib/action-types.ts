import type { Dict } from "@/lib/i18n/dictionaries/en";

export type ErrorKey = keyof Dict["errors"];

export type Failure = {
  ok: false;
  error: ErrorKey;
  vars?: Record<string, string | number>;
  /** The form field the error belongs to, so it shows under that input. */
  field?: string;
};

export type ActionResult<T = undefined> = { ok: true; data: T } | Failure;

export const fail = (error: ErrorKey, field?: string): Failure => ({ ok: false, error, field });

export const done = <T = undefined>(data?: T): ActionResult<T> => ({
  ok: true,
  data: data as T,
});

/** State for forms driven by useActionState. */
export type FormState = {
  error?: ErrorKey;
  /** Which input the error belongs to, so it shows under that field. */
  field?: string;
  values?: Record<string, string>;
};
