import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AGENT_API_PREFIX, type AgentUpdate } from "../../lib/agent-protocol";
import { setting } from "./config";
import { errorMessage, log } from "./log";
import { AGENT_VERSION } from "./version";

/**
 * Self-update. The app's heartbeat reply names a newer version and its
 * SHA-256 (over the agent's authenticated HTTPS connection); the agent
 * downloads the public /agent.js, checks it against that hash, runs it once
 * (`version`) to make sure it starts and is the version promised, keeps the
 * current file as agent.js.prev, and swaps the new one in. The caller then
 * restarts (systemd brings the service back up).
 */

/** Exit code after an update: systemd restarts the service on it (Restart=on-failure). */
export const EXIT_UPDATED = 75;

/** Agents can be kept as they are: `"autoUpdate": false` in the config, or EMANET_AUTO_UPDATE=0. */
export const updatesAllowed = (config: { autoUpdate?: boolean }) =>
  config.autoUpdate !== false && setting("AUTO_UPDATE") !== "0";

/** Running as a systemd service (it sets INVOCATION_ID), which restarts us after an update. */
export const underSystemd = () => !!process.env.INVOCATION_ID;

export async function installUpdate(appUrl: string, update: AgentUpdate): Promise<boolean> {
  const file = path.resolve(process.argv[1] ?? "");
  const fresh = `${file}.new`;
  if (!file.endsWith(".js")) {
    log("WARN", `Not updating: the agent isn't running from its bundled file (${file}).`);
    return false;
  }
  try {
    log("INFO", `Updating the agent from ${AGENT_VERSION} to ${update.version}.`);
    const response = await fetch(`${appUrl}${AGENT_API_PREFIX}/agent.js`, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`download failed (HTTP ${response.status})`);
    const code = Buffer.from(await response.arrayBuffer());
    const sha256 = createHash("sha256").update(code).digest("hex");
    if (sha256 !== update.sha256) {
      throw new Error(`the download doesn't match its checksum (${sha256.slice(0, 12)}…, expected ${update.sha256.slice(0, 12)}…)`);
    }
    await writeFile(fresh, code, { mode: 0o644 });
    const probe = spawnSync(process.execPath, [fresh, "version"], { encoding: "utf8", timeout: 20_000 });
    const said = `${probe.stdout ?? ""}`.trim();
    if (probe.status !== 0 || said !== update.version) {
      throw new Error(`the new agent didn't start as expected (${(probe.stderr || said || `exit ${probe.status}`).trim().slice(0, 200)})`);
    }
    await copyFile(file, `${file}.prev`).catch(() => undefined);
    await rename(fresh, file);
    log("INFO", `Agent ${update.version} is in place (the previous one is kept as ${path.basename(file)}.prev).`);
    return true;
  } catch (error) {
    log("WARN", `Agent update to ${update.version} failed, staying on ${AGENT_VERSION}: ${errorMessage(error)}`);
    await rm(fresh, { force: true }).catch(() => undefined);
    return false;
  }
}
