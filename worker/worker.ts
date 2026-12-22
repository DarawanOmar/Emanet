/**
 * The background process next to the web app: queues scheduled backups and
 * gives up on runs whose agent went quiet. Run it alongside the app
 * (`pnpm worker` in development, PM2 in production). Logic lives in
 * lib/server/scheduler.ts; this file only keeps the loop going.
 */
import { db } from "@/lib/server/db";
import { tick } from "@/lib/server/scheduler";

const INTERVAL_MS = 15_000;

let stopping = false;
let timer: NodeJS.Timeout | null = null;

function log(message: string) {
  console.log(`${new Date().toISOString()} [worker] ${message}`);
}

async function loop() {
  if (stopping) return;
  try {
    const report = await tick();
    const parts = Object.entries(report).filter(([, n]) => n > 0);
    if (parts.length > 0) log(parts.map(([key, n]) => `${key} ${n}`).join(", "));
  } catch (error) {
    console.error(`${new Date().toISOString()} [worker] tick failed`, error);
  }
  if (!stopping) timer = setTimeout(loop, INTERVAL_MS);
}

async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  log(`${signal}: stopping`);
  await db.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));

log(`started, every ${INTERVAL_MS / 1000} s`);
void loop();
