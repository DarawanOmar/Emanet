/** Next.js runs this once when the web app starts. */
export async function register() {
  // Not in development, where the worker is often not running, nor during a build.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { watchWorker } = await import("@/lib/server/worker-watch");
  watchWorker();
}
