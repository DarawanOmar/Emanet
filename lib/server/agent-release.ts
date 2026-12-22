import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * The agent this app hands out: agent/dist/agent.json, written by
 * `pnpm agent:build` next to the bundle. Re-read only when the file changes.
 */
export type AgentRelease = { version: string; sha256: string; size: number };

let cached: { mtime: number; value: AgentRelease | null } | null = null;

export async function agentRelease(): Promise<AgentRelease | null> {
  const file = path.join(process.cwd(), "agent", "dist", "agent.json");
  try {
    const info = await stat(file);
    if (cached?.mtime === info.mtimeMs) return cached.value;
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<AgentRelease>;
    const value =
      typeof parsed.version === "string" && typeof parsed.sha256 === "string"
        ? { version: parsed.version, sha256: parsed.sha256, size: Number(parsed.size) || 0 }
        : null;
    cached = { mtime: info.mtimeMs, value };
    return value;
  } catch {
    return null;
  }
}
