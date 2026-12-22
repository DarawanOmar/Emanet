import { readFile } from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";
import { apiError } from "@/lib/agent-http";

/**
 * The agent, one file built by `pnpm agent:build` (part of `pnpm build`).
 * Public: it holds no secret; each agent gets its token when it enrolls.
 */
export async function GET() {
  await connection();
  const dist = path.join(process.cwd(), "agent", "dist");
  try {
    const [code, meta] = await Promise.all([
      readFile(path.join(dist, "agent.js")),
      readFile(path.join(dist, "agent.json"), "utf8").then((text) => JSON.parse(text) as { version: string; sha256: string }),
    ]);
    return new Response(code, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Agent-Version": meta.version,
        "X-Agent-Sha256": meta.sha256,
      },
    });
  } catch {
    return apiError(503, "agentNotBuilt", "The agent isn't built on this app yet. Run `pnpm agent:build`.");
  }
}
