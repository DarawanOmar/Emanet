"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action-types";
import { fmt } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";

/** Short tap on devices that support it. */
export function haptic(pattern: number | number[] = 10) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* not allowed on this device */
    }
  }
}

/** Translated message for a failed action. */
export function errorText(t: Dict, result: ActionResult<unknown>) {
  if (result.ok) return "";
  return fmt(t.errors[result.error], result.vars ?? {});
}

/**
 * Runs a server action and turns a dropped connection into a normal error
 * result instead of an unhandled rejection.
 */
export async function run<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return {
      ok: false,
      error: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "generic",
    };
  }
}

/**
 * Keeps the screens current while backups run elsewhere: re-fetches when the
 * window comes back to the front, and every `seconds` while it is visible.
 */
export function AutoRefresh({ seconds = 20 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) router.refresh();
    };
    const timer = window.setInterval(refreshIfVisible, seconds * 1000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("online", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("online", refreshIfVisible);
    };
  }, [router, seconds]);
  return null;
}
