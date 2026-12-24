import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import {
  partSizeFor,
  type BackupJobSpec,
  type BackupSource,
  type Stage,
  type UploadRequest,
} from "../../lib/agent-protocol";
import type { Api } from "./api";
import { createEncryptor } from "./crypto";
import { bytes, errorMessage } from "./log";
import { CanceledError, Reporter, SetupError } from "./reporter";
import { sendFile } from "./send";
import { freeBytes, watchDisk } from "./system";
import { dumpArgs as pgDumpArgs, majorOf, pgDumpFor, pgEnv, pgHint, pgQuery, psqlTool, withHint, writePgPass } from "./postgres";
import { dumpArgs, dumpTool, setupProblem, tarTool, writeLogin } from "./tools";

/** The agent is shutting down (service stop or restart) in the middle of a run. */
export class StoppedError extends Error {
  constructor() {
    super("The agent was stopped (service restart or shutdown) during this run.");
  }
}

/** Counts (and optionally hashes) the bytes flowing through. */
export class Meter extends Transform {
  bytes = 0;
  constructor(
    private readonly onBytes: (total: number) => void,
    private readonly hash?: ReturnType<typeof createHash>,
  ) {
    super();
  }
  _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    this.bytes += chunk.length;
    this.hash?.update(chunk);
    this.onBytes(this.bytes);
    callback(null, chunk);
  }
}

type Source = {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** Advice to add when the command fails with this error. */
  hint?: (detail: string) => string;
  warnExit?: number[];
  describe: string;
  cleanup: string[];
};

async function sourceCommand(source: BackupSource, workDir: string, jobId: string, reporter: Reporter): Promise<Source> {
  if (source.type === "POSTGRES") {
    // The password goes in a file only root can read (PGPASSFILE), never on the command line.
    const passFile = await writePgPass(source, workDir, jobId);
    const cleanup = passFile ? [passFile] : [];
    const env = pgEnv(passFile);
    try {
      // Which server it is decides which pg_dump can dump it; this also checks the sign-in early.
      const [[num, version] = []] = await pgQuery(
        psqlTool(),
        source,
        env,
        source.database,
        "SELECT current_setting('server_version_num'), current_setting('server_version')",
        reporter.signal,
      );
      const major = majorOf(num ?? "0");
      const dump = pgDumpFor(major);
      reporter.log("INFO", `Connected to PostgreSQL ${version} at ${source.host}:${source.port} as ${source.user}. Using ${dump.version}.`);
      return {
        command: dump.command,
        args: pgDumpArgs(source, source.database),
        env,
        hint: (detail) =>
          /permission denied/i.test(detail)
            ? " The backup account must be able to read everything in the database: use its owner, or grant pg_read_all_data (PostgreSQL 14+)."
            : pgHint(detail),
        describe: `database ${source.database} on ${source.host}:${source.port}`,
        cleanup,
      };
    } catch (error) {
      for (const item of cleanup) await rm(item, { force: true });
      throw error instanceof Error ? Object.assign(error, { message: withHint(error.message, pgHint(error.message)) }) : error;
    }
  }

  if (source.type === "MYSQL") {
    const tool = dumpTool();
    reporter.log("INFO", `Using ${tool.version}`);
    // The password goes in a file only root can read, never on the command line.
    const optionsFile = await writeLogin(source, workDir, jobId);
    return {
      command: tool.command,
      args: dumpArgs(optionsFile, source.database, tool.extraArgs),
      describe: `database ${source.database} on ${source.host}:${source.port}`,
      cleanup: [optionsFile],
    };
  }

  const info = await stat(source.path).catch(() => null);
  if (!info?.isDirectory()) throw new SetupError(`The folder ${source.path} doesn't exist on this server.`);
  const tar = tarTool();
  reporter.log("INFO", `Using ${tar.version}`);
  const gnu = tar.gnu;
  // GNU tar doesn't match patterns with a trailing slash; "cache/" means the folder "cache".
  const excludes = source.excludes.map((pattern) => pattern.replace(/\/+$/, "")).filter(Boolean);
  return {
    command: tar.command,
    args: ["-c", "-f", "-", "-C", source.path, ...excludes.map((pattern) => `--exclude=${pattern}`), "."],
    // GNU tar exits 1 when a file changed while it was read: still a usable archive.
    warnExit: gnu ? [1] : [],
    describe: `folder ${source.path}${excludes.length ? ` (leaving out ${excludes.join(", ")})` : ""}`,
    cleanup: [],
  };
}

/** Runs the source command into gzip (and encryption) and a file, hashing as it goes. */
export async function createBackupFile(job: BackupJobSpec, source: Source, file: string, reporter: Reporter) {
  // Before the program starts: deriving the key takes a moment, and Node throws
  // away the output of a program that has ended by the time anyone reads it.
  const encryptor = job.encryption ? await createEncryptor(job.encryption.passphrase) : null;
  if (reporter.signal.aborted) throw reporter.signal.reason;
  const child = spawn(source.command, source.args, { stdio: ["ignore", "pipe", "pipe"], env: source.env });
  const onAbort = () => child.kill("SIGTERM");
  reporter.signal.addEventListener("abort", onAbort, { once: true });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text: string) => {
    stderr = (stderr + text).slice(-8000);
  });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  exited.catch(() => undefined); // awaited below; don't let an early spawn error go unhandled

  const sha256 = createHash("sha256");
  let lastReport = 0;
  const raw = new Meter(() => undefined);
  const out = new Meter((total) => {
    if (Date.now() - lastReport > 1000) {
      lastReport = Date.now();
      reporter.progress(total, null);
    }
  }, sha256);

  const streams: Array<NodeJS.ReadableStream | NodeJS.WritableStream | NodeJS.ReadWriteStream> = [
    child.stdout,
    raw,
    createGzip({ level: job.compressionLevel }),
    ...(encryptor ? [encryptor] : []),
    out,
    createWriteStream(file, { mode: 0o600 }),
  ];
  const dir = path.dirname(file);
  const unwatch = watchDisk(dir, (free) => {
    child.kill("SIGTERM");
    child.stdout.destroy(
      new SetupError(
        `Stopped before the disk filled up: only ${bytes(free)} free in ${dir}, with ${bytes(out.bytes)} of the backup written. Free some space, or put EMANET_WORK_DIR on a larger disk.`,
      ),
    );
  });
  try {
    await pipeline(streams, { signal: reporter.signal });
  } catch (error) {
    if (reporter.signal.aborted) throw reporter.signal.reason;
    throw error;
  } finally {
    unwatch();
    reporter.signal.removeEventListener("abort", onAbort);
  }

  let result: { code: number | null; signal: NodeJS.Signals | null };
  try {
    result = await exited;
  } catch (error) {
    throw new SetupError(`Could not start ${source.command}: ${errorMessage(error)}`);
  }
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/Deprecated program name/i.test(line));
  if (result.code !== 0) {
    if (result.code !== null && source.warnExit?.includes(result.code)) {
      reporter.log("WARN", `${source.command} finished with warnings: ${lines.slice(-5).join(" | ") || `exit ${result.code}`}`);
    } else {
      const detail = lines.slice(-6).join(" | ") || `signal ${result.signal ?? "?"}`;
      const message = withHint(`${path.basename(source.command)} failed (exit ${result.code ?? "?"}): ${detail}`, source.hint?.(detail) ?? "");
      throw setupProblem(detail) ? new SetupError(message) : new Error(message);
    }
  } else if (lines.length > 0) {
    for (const line of lines.slice(-5)) reporter.log("WARN", line);
  }
  // Even an empty database or folder dumps to something: this is no backup, whatever the program says.
  if (raw.bytes === 0) throw new Error(`${path.basename(source.command)} finished without an error but wrote nothing.`);
  return { rawBytes: raw.bytes, size: out.bytes, sha256: sha256.digest("hex") };
}

/** Base64 MD5 of each part of the file, as S3 checks them on arrival. */
async function partChecksums(file: string, size: number, partSize: number, reporter: Reporter): Promise<string[]> {
  const md5s: string[] = [];
  let hash = createHash("md5");
  let inPart = 0;
  let done = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024, signal: reporter.signal })) {
    let buffer = chunk as Buffer;
    while (buffer.length > 0) {
      const take = Math.min(buffer.length, partSize - inPart);
      hash.update(buffer.subarray(0, take));
      inPart += take;
      buffer = buffer.subarray(take);
      if (inPart === partSize) {
        md5s.push(hash.digest("base64"));
        hash = createHash("md5");
        inPart = 0;
      }
    }
    done += (chunk as Buffer).length;
    reporter.progress(done, size);
  }
  if (inPart > 0) md5s.push(hash.digest("base64"));
  return md5s;
}

/**
 * One backup run, start to finish: prepare, create (dump → gzip → encrypt →
 * file), checksums, then for each storage the upload and the app's verification. Any failure is
 * reported to the app, which decides whether to try again later.
 */
export async function runBackup(api: Api, job: BackupJobSpec, workDir: string, reporter: Reporter) {
  const cleanup: string[] = [];
  let stage: Stage = "PREPARE";
  const enter = (next: Stage) => {
    stage = next;
    reporter.setStage(next);
  };

  try {
    enter("PREPARE");
    reporter.log("INFO", `Starting backup "${job.policy.name}" on ${os.hostname()} (attempt ${job.attempt}).`);
    await mkdir(workDir, { recursive: true, mode: 0o700 });
    const free = await freeBytes(workDir);
    if (free !== null) {
      reporter.log(free < 512 * 1024 * 1024 ? "WARN" : "INFO", `Free space in ${workDir}: ${bytes(free)}.`);
    }
    const source = await sourceCommand(job.source, workDir, job.id, reporter);
    cleanup.push(...source.cleanup);

    enter("CREATE");
    const format = `${job.source.type === "DIRECTORY" ? "tar" : "sql"}.gz${job.encryption ? ".enc" : ""}`;
    const file = path.join(workDir, `emanet-${job.id}.${format}`);
    cleanup.push(file);
    reporter.log(
      "INFO",
      `Backing up ${source.describe}: gzip level ${job.compressionLevel}${job.encryption ? ", AES-256-GCM encryption" : ", not encrypted"}.`,
    );
    const started = Date.now();
    const created = await createBackupFile(job, source, file, reporter);
    reporter.log(
      "INFO",
      `Backup file ready in ${Math.round((Date.now() - started) / 1000)} s: ${bytes(created.rawBytes)} of data → ${bytes(created.size)}.`,
    );
    for (const item of source.cleanup) await rm(item, { force: true });

    enter("PROTECT");
    const partSize = partSizeFor(created.size);
    const md5s = await partChecksums(file, created.size, partSize, reporter);
    reporter.log("INFO", `SHA-256 ${created.sha256}; ${md5s.length} part(s) of up to ${bytes(partSize)}.`);

    const request: UploadRequest = {
      size: created.size,
      sha256: created.sha256,
      partSize,
      partMd5s: md5s,
      format,
      encrypted: !!job.encryption,
    };
    // An app from before 0.3.0 names no storages: one upload, to wherever it says.
    const storages: Array<{ id?: string; name: string }> = job.storages?.length ? job.storages : [{ name: "storage" }];
    const failures: Array<{ name: string; error: unknown }> = [];
    let lastFailed = false;
    for (const [index, storage] of storages.entries()) {
      const more = index < storages.length - 1;
      if (storages.length > 1) reporter.log("INFO", `Storage ${index + 1} of ${storages.length}: ${storage.name}.`);
      try {
        const verified = await sendFile({ api, jobId: job.id, file, request: { ...request, storageId: storage.id }, more, reporter, enter });
        lastFailed = false;
        reporter.log("INFO", `Verified by the app: ${verified.checks.join(" ")}`);
      } catch (error) {
        if (reporter.signal.aborted) throw error;
        lastFailed = true;
        failures.push({ name: storage.name, error });
        if (more) reporter.log("ERROR", `${storage.name}: ${errorMessage(error)} Going on with the next storage.`);
      }
    }
    // The app counts the run as a backup if any storage has it, and has it copied to the other later.
    if (lastFailed) {
      if (failures.length === 1) throw failures[0].error;
      const message = failures.map(({ name, error }) => `${name}: ${errorMessage(error)}`).join(" | ");
      throw failures.every(({ error }) => error instanceof SetupError) ? new SetupError(message) : new Error(message);
    }
    await reporter.stop();
  } catch (caught) {
    const reason = reporter.signal.aborted ? reporter.signal.reason : caught;
    const canceled = reason instanceof CanceledError;
    const message = canceled ? "Cancelled by the owner." : errorMessage(reason);
    if (!canceled) reporter.log("ERROR", message);
    await reporter.stop();
    await api
      .post(`/jobs/${job.id}/fail`, {
        error: message,
        stage,
        canceled,
        retryable: !(reason instanceof SetupError),
      })
      .catch((error) => reporter.log("ERROR", `Could not report the failure: ${errorMessage(error)}`));
  } finally {
    for (const item of cleanup) await rm(item, { force: true }).catch(() => undefined);
  }
}
