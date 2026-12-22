import { AppError } from "./api";
import { setting } from "./config";

/**
 * How long a transfer keeps trying while nothing gets through. A backup can
 * take hours to create, so a network outage shouldn't throw it away; one that
 * never sent a byte gives up sooner, so a blocked address doesn't hold the
 * server's queue. The app waits longer than this (JOB_GIVE_UP_MS).
 */
const minutes = Number(setting("RETRY_MINUTES"));
export const RETRY_WINDOW_MS = (minutes > 0 ? Math.min(60, minutes) : 60) * 60_000;
export const FIRST_TRY_WINDOW_MS = Math.min(RETRY_WINDOW_MS, 15 * 60_000);
/** Tries for an answer that waiting rarely changes (a refusal, a damaged part). */
export const REFUSED_ATTEMPTS = 5;

/** Storage or the app said no: trying again for an hour won't help. */
export class RefusedError extends Error {}

/** HTTP statuses that pass with time: timeouts, rate limits and server trouble. */
export const passing = (status: number) => status === 408 || status === 429 || status >= 500;

/** The app itself refused (the job is over, the request is wrong). */
export const appRefused = (error: unknown) => error instanceof AppError && error.status >= 400 && error.status < 500 && error.status !== 429;

/** 1 s, 3 s, 9 s, 27 s, then every 30 s. */
export const pauseFor = (attempt: number) => Math.min(30_000, 1000 * 3 ** Math.min(attempt - 1, 4));

/** An hour of retries shouldn't fill the run's log: the first few, then one in ten. */
export const worthLogging = (attempt: number) => attempt <= 4 || attempt % 10 === 0;

/** Sleeps, or rejects with the signal's reason as soon as it aborts. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
