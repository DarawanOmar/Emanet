import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  HEARTBEAT_MS,
  type AgentUpdate,
  type ClaimResponse,
  type EnrollResponse,
  type HeartbeatRequest,
  type HeartbeatResponse,
} from "../../lib/agent-protocol";
import { Api, AppError } from "./api";
import { runBackup, StoppedError } from "./backup";
import { runCopy } from "./copy";
import { runList } from "./list";
import { runRestore } from "./restore";
import { DEFAULT_CONFIG_PATH, WORK_DIR, loadConfig, saveConfig, setting } from "./config";
import { createDecryptor } from "./crypto";
import { errorMessage, log, sleep } from "./log";
import { Reporter } from "./reporter";
import { systemInfo } from "./system";
import { resumeUndo } from "./undo";
import { EXIT_UPDATED, installUpdate, underSystemd, updatesAllowed } from "./update";
import { AGENT_VERSION } from "./version";

/**
 * Emanet agent. Runs on each server as a systemd service,
 * polls the app for work, and uploads backups straight to storage.
 *
 *   agent.js enroll --url <app> --token <one-time token>
 *   agent.js run
 *   agent.js decrypt <file.enc> [output] [--gunzip]
 *   agent.js version
 */

const POLL_MS = 5_000;
/** Exit code for "the token was revoked": systemd is told not to restart on it. */
const EXIT_REVOKED = 78;

const args = process.argv.slice(2);
const command = args[0];

function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index >= 0) return args[index + 1];
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

const positional = () => args.slice(1).filter((arg, i, all) => !arg.startsWith("--") && !all[i - 1]?.match(/^--(config|url|token)$/));
const configPath = () => flag("config") ?? DEFAULT_CONFIG_PATH;

function usage(): never {
  console.log(`Emanet agent ${AGENT_VERSION}

  agent.js enroll --url <app address> --token <install token> [--config <file>]
  agent.js run [--config <file>]
  agent.js decrypt <backup.enc> [output] [--gunzip]
  agent.js version

decrypt asks for the policy's passphrase (or reads EMANET_PASSPHRASE).`);
  process.exit(command ? 64 : 0);
}

async function enroll() {
  const url = (flag("url") ?? "").trim().replace(/\/+$/, "");
  const token = (flag("token") ?? "").trim();
  if (!/^https?:\/\/[^\s/]+/.test(url) || !token) usage();
  await mkdir(WORK_DIR, { recursive: true, mode: 0o700 });
  const api = new Api(url);
  const reply = await api.post<EnrollResponse>("/enroll", { token, info: await systemInfo(WORK_DIR) }, { retries: 2 });
  await saveConfig({ url, token: reply.agentToken, serverId: reply.server.id, serverName: reply.server.name }, configPath());
  log("INFO", `Connected as server "${reply.server.name}". Settings saved to ${configPath()}.`);
}

/** The long-running service: heartbeat every 30 s, look for work every 5 s, one job at a time. */
async function run() {
  const config = await loadConfig(configPath());
  await mkdir(WORK_DIR, { recursive: true, mode: 0o700 });
  // Files (and test-restore folders) left behind by a run that was cut off (power loss, kill -9).
  for (const name of await readdir(WORK_DIR).catch(() => [] as string[])) {
    if (/^(emanet|rbb)-/.test(name)) await rm(path.join(WORK_DIR, name), { recursive: true, force: true }).catch(() => undefined);
  }

  const api = new Api(config.url, config.token);
  let busy = false;
  let stopping = false;
  let current: Reporter | null = null;
  let quietUntil = 0;
  // Self-update: no new work while one is being installed; a version that failed isn't tried again.
  let updating = false;
  let restartWhenIdle = false;
  let skipVersion: string | null = null;

  const revoked = () => {
    log("ERROR", "This agent's access was revoked in the app. Run the install command again to reconnect it.");
    process.exit(EXIT_REVOKED);
  };
  const problem = (what: string, error: unknown) => {
    if (error instanceof AppError && error.status === 401) revoked();
    // One line a minute while the app is unreachable, not one every poll.
    if (Date.now() > quietUntil) {
      log("WARN", `${what}: ${errorMessage(error)}`);
      quietUntil = Date.now() + 60_000;
    }
  };

  const restart = () => {
    log("INFO", "Restarting to run the new agent.");
    stopping = true;
    process.exit(EXIT_UPDATED);
  };

  const update = async (offer: AgentUpdate) => {
    if (updating || busy || stopping || offer.version === skipVersion || !updatesAllowed(config)) return;
    updating = true;
    try {
      const installed = await installUpdate(config.url, offer);
      skipVersion = offer.version;
      if (!installed) return;
      if (!underSystemd()) {
        log("WARN", "Restart the agent to run the new version (it isn't a systemd service, so it can't restart itself).");
        return;
      }
      // A job claimed while the update downloaded finishes first.
      if (busy) restartWhenIdle = true;
      else restart();
    } finally {
      updating = false;
    }
  };

  const beat = async () => {
    try {
      const body: HeartbeatRequest = { ...(await systemInfo(WORK_DIR)), busy };
      const reply = await api.post<HeartbeatResponse>("/heartbeat", body, { retries: 0, timeoutMs: 20_000 });
      if (reply.update) await update(reply.update);
    } catch (error) {
      problem("Heartbeat failed", error);
    }
  };

  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("INFO", `${signal}: stopping${current ? " after reporting the running job" : ""}.`);
    if (current) {
      const job = current;
      job.stopping = true;
      job.abort.abort(new StoppedError());
      // Give the job a moment to tell the app, so it's retried instead of left hanging. A restore
      // that changed something is undone first, however long that takes; if systemd loses patience,
      // the next start finishes it (undo.ts).
      for (let waited = 0; busy && (job.mustFinish || waited < 15_000); waited += 250) await sleep(250);
    }
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));

  log("INFO", `Emanet agent ${AGENT_VERSION} for server "${config.serverName}", app ${config.url}`);
  await beat();
  setInterval(() => void beat(), HEARTBEAT_MS);

  // Before any new work: a restore that was cut off is undone.
  busy = true;
  await resumeUndo(api, WORK_DIR, (reporter) => (current = reporter)).catch((error) =>
    log("ERROR", `Could not finish an undo: ${errorMessage(error)}`),
  );
  current = null;
  busy = false;

  while (!stopping) {
    if (updating) {
      await sleep(1000);
      continue;
    }
    let claimed: ClaimResponse["job"] = null;
    try {
      claimed = (await api.post<ClaimResponse>("/jobs/claim", {}, { retries: 0, timeoutMs: 30_000 })).job;
    } catch (error) {
      problem("Could not ask for work", error);
    }
    if (claimed && !stopping) {
      busy = true;
      const reporter = new Reporter(api, claimed.id);
      current = reporter;
      reporter.start();
      try {
        if (claimed.kind === "BACKUP") await runBackup(api, claimed, WORK_DIR, reporter);
        else if (claimed.kind === "RESTORE") await runRestore(api, claimed, WORK_DIR, reporter);
        else if (claimed.kind === "COPY") await runCopy(api, claimed, WORK_DIR, reporter);
        else if (claimed.kind === "LIST") await runList(api, claimed, WORK_DIR, reporter);
        else {
          await reporter.stop();
          await api.post(`/jobs/${(claimed as { id: string }).id}/fail`, {
            error: "This agent version can't run this kind of job. Update the agent.",
            retryable: false,
          });
        }
      } catch (error) {
        log("ERROR", `Job ${claimed.id} ended unexpectedly: ${errorMessage(error)}`);
      } finally {
        current = null;
        busy = false;
      }
      if (restartWhenIdle) restart();
      continue;
    }
    await sleep(POLL_MS);
  }
}

/** Reads a passphrase from the terminal without echoing it. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    return new Promise((resolve) => {
      let text = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => (text += chunk));
      stdin.on("end", () => resolve(text.split(/\r?\n/)[0] ?? ""));
    });
  }
  process.stdout.write(question);
  return new Promise((resolve) => {
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (key: string) => {
      for (const char of key) {
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (char === "\u0003") process.exit(130);
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.on("data", onData);
  });
}

/** Opens an encrypted backup offline with its policy's passphrase. Needs nothing but this file and Node. */
async function decrypt() {
  const [input, given] = positional();
  if (!input) usage();
  const gunzip = args.includes("--gunzip");
  let output = given ?? input.replace(/\.enc$/, "");
  if (!given && gunzip) output = output.replace(/\.gz$/, "");
  if (output === input) output = `${input}.decrypted`;

  let passphrase = setting("PASSPHRASE") ?? (await askHidden("Passphrase: "));
  passphrase = passphrase.trim();
  // Generated passphrases are upper case; accept them typed in lower case too.
  if (/^[0-9a-z]{4}(-[0-9a-z]{4}){5}$/i.test(passphrase)) passphrase = passphrase.toUpperCase();

  const partial = `${output}.part`;
  try {
    await pipeline([
      createReadStream(input),
      createDecryptor(passphrase),
      ...(gunzip ? [createGunzip()] : []),
      createWriteStream(partial, { mode: 0o600 }),
    ]);
    await rename(partial, output);
    log("INFO", `Decrypted and checked: ${output}`);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

async function main() {
  switch (command) {
    case "enroll":
      return enroll();
    case "run":
      return run();
    case "decrypt":
      return decrypt();
    case "version":
    case "--version":
      return console.log(AGENT_VERSION);
    default:
      usage();
  }
}

main().catch((error) => {
  if (error instanceof AppError && error.status === 401 && command === "run") process.exit(EXIT_REVOKED);
  log("ERROR", errorMessage(error));
  process.exit(1);
});
