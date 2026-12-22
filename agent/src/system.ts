import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import type { AgentInfo } from "../../lib/agent-protocol";
import { AGENT_VERSION } from "./version";

async function osName(): Promise<string> {
  try {
    const release = await readFile("/etc/os-release", "utf8");
    const pretty = /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(release)?.[1];
    if (pretty) return pretty;
  } catch {
    /* not Linux, or no os-release */
  }
  return `${os.type()} ${os.release()}`;
}

/** Room always left on a disk the agent writes to: the server's own databases and logs live there too. */
const DISK_RESERVE = 512 * 1024 * 1024;

/**
 * Watches the free space in `dir` while something large is written there, and
 * calls `onLow` once, before the disk is full. On a disk that starts out
 * nearly full, half of what's free may be used. Returns a function that
 * stops watching.
 */
export function watchDisk(dir: string, onLow: (free: number) => void): () => void {
  let reserve: number | null = null;
  let checking = false;
  let stopped = false;
  const check = async () => {
    if (checking || stopped) return;
    checking = true;
    const free = await freeBytes(dir);
    checking = false;
    if (free === null || stopped) return;
    reserve ??= Math.min(DISK_RESERVE, free / 2);
    if (free < reserve) {
      stop();
      onLow(free);
    }
  };
  const timer = setInterval(() => void check(), 1000);
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  void check();
  return stop;
}

/** Free space where backups are written before upload. */
export async function freeBytes(dir: string): Promise<number | null> {
  try {
    const stats = await statfs(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export async function systemInfo(workDir: string): Promise<AgentInfo> {
  return {
    hostname: os.hostname(),
    os: await osName(),
    arch: os.arch(),
    agentVersion: AGENT_VERSION,
    diskFreeBytes: await freeBytes(workDir),
  };
}
