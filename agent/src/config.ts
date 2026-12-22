import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * The agent's settings, written by `agent.js enroll`. Holds the agent token,
 * so the file is readable by root only.
 */
export type AgentConfig = {
  /** The app, e.g. https://backup.example.com */
  url: string;
  token: string;
  serverId: string;
  serverName: string;
  /** false: never replace this agent with a newer one from the app (default: it does). */
  autoUpdate?: boolean;
};

const linux = process.platform === "linux";

/** An agent setting from the environment: EMANET_<name>, or RBB_<name> as it was called before 0.5.1. */
export const setting = (name: string) => process.env[`EMANET_${name}`] ?? process.env[`RBB_${name}`];

/**
 * Agents installed before the app was renamed keep their old folders until the
 * install command is run again: a self-update only replaces the program.
 */
const OLD_NAME = "rossel-bridge";
const old = linux && !setting("CONFIG") && !existsSync("/etc/emanet/agent.json") && existsSync(`/etc/${OLD_NAME}/agent.json`);
const folder = old ? OLD_NAME : "emanet";

export const DEFAULT_CONFIG_PATH =
  setting("CONFIG") || (linux ? `/etc/${folder}/agent.json` : path.join(os.homedir(), ".emanet", "agent.json"));

/** Backups are written here before upload; it needs room for the largest compressed backup. */
export const WORK_DIR =
  setting("WORK_DIR") || (linux ? `/var/lib/${folder}/tmp` : path.join(os.tmpdir(), "emanet"));

/** Safety copies made before a restore replaces something (database dumps). Kept until the owner deletes them. */
export const SAFETY_DIR =
  setting("SAFETY_DIR") || (linux ? `/var/lib/${folder}/safety` : path.join(os.tmpdir(), "emanet-safety"));

export async function loadConfig(file = DEFAULT_CONFIG_PATH): Promise<AgentConfig> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new Error(`No agent config at ${file}. Enroll first: agent.js enroll --url <app> --token <token>`);
  }
  const config = JSON.parse(text) as Partial<AgentConfig>;
  if (!config.url || !config.token || !config.serverId) throw new Error(`The agent config at ${file} is incomplete.`);
  return config as AgentConfig;
}

export async function saveConfig(config: AgentConfig, file = DEFAULT_CONFIG_PATH) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp`;
  await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, file);
  await chmod(file, 0o600).catch(() => undefined);
}
