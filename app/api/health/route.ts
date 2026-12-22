import { connection } from "next/server";
import { db } from "@/lib/server/db";
import { WORKER_WINDOW_MS } from "@/lib/server/overview";
import { getWorkerSeenAt } from "@/lib/server/settings";

/**
 * For an uptime monitor: 200 when the database answers and the worker ran a
 * tick in the last two minutes, 503 otherwise. Public, and says nothing more.
 */
export async function GET() {
  await connection();
  let database = false;
  try {
    await db.$queryRaw`SELECT 1`;
    database = true;
  } catch {
    database = false;
  }
  const seenAt = database ? await getWorkerSeenAt().catch(() => null) : null;
  const worker = !seenAt ? "never" : Date.now() - seenAt.getTime() < WORKER_WINDOW_MS ? "ok" : "stale";
  const ok = database && worker === "ok";
  return Response.json(
    { ok, database: database ? "ok" : "down", worker },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
