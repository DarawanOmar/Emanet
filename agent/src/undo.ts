import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { createGunzip } from "node:zlib";
import type { RestoreTarget } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { SAFETY_DIR } from "./config";
import { importMysql, openMysql, openPostgres, type PgSettings } from "./databases";
import { errorMessage, log } from "./log";
import { Reporter } from "./reporter";
import { RETRY_WINDOW_MS } from "./retry";
import { ident } from "./tools";

/**
 * How a restore is undone. The step is written to disk before the restore
 * changes anything, so when the agent is killed halfway (a reboot, a crash)
 * its next start still puts the original back. The record holds the restore's
 * database login: readable by root only, and removed when the restore ends.
 */

export type UndoStep =
  | { type: "MYSQL"; action: "put-back"; db: string; copy: string; settings: string }
  | { type: "MYSQL"; action: "empty"; db: string; settings: string }
  | { type: "POSTGRES"; action: "put-back"; db: string; copy: string; settings: PgSettings }
  | { type: "MYSQL" | "POSTGRES"; action: "drop"; db: string }
  | { type: "DIRECTORY"; action: "put-back"; path: string; copy: string }
  | { type: "DIRECTORY"; action: "empty" | "remove"; path: string };

type UndoRecord = { jobId: string; at: string; target: RestoreTarget; step: UndoStep };

const RECORD = /^undo-[A-Za-z0-9_-]+\.json$/;
/** An older record is left alone: by then someone may have repaired things by hand. */
const MAX_AGE_MS = 24 * 60 * 60_000;
/** After a reboot the database may start later than the agent. */
const RESUME_TRIES = 20;
const RESUME_PAUSE_MS = 30_000;

export function describeUndo(step: UndoStep) {
  const what = step.type === "DIRECTORY" ? step.path : step.db;
  if (step.action === "put-back") return `put ${what} back from ${step.copy}`;
  if (step.action === "empty") return `empty ${what} again`;
  return `remove the partly restored ${what}`;
}

/** The one change a running restore may have to take back. */
export class UndoLog {
  step: UndoStep | null = null;
  private readonly file: string;

  constructor(
    private readonly jobId: string,
    private readonly target: RestoreTarget,
    private readonly reporter: Reporter,
  ) {
    this.file = path.join(SAFETY_DIR, `undo-${jobId}.json`);
  }

  /** Call before the change is made. */
  async plan(step: UndoStep) {
    await mkdir(SAFETY_DIR, { recursive: true, mode: 0o700 });
    const record: UndoRecord = { jobId: this.jobId, at: new Date().toISOString(), target: this.target, step };
    const temp = `${this.file}.tmp`;
    const handle = await open(temp, "w", 0o600);
    try {
      await handle.writeFile(JSON.stringify(record));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, this.file);
    this.step = step;
    this.reporter.mustFinish = true;
  }

  /** Nothing to undo any more: the restore is complete, was undone, or never changed anything. */
  async clear() {
    // First the record: were it left behind, the next start would undo a good restore.
    await rm(this.file, { force: true });
    this.step = null;
    this.reporter.mustFinish = false;
  }
}

/** Takes the change back. Safe to run again when it was cut off itself. */
export async function runUndo(step: UndoStep, target: RestoreTarget, name: string, workDir: string) {
  if (step.type === "DIRECTORY") {
    if (step.action === "put-back") {
      // No copy: the folder was never moved, or is already back.
      if (!(await lstat(step.copy).catch(() => null))) return;
      await rm(step.path, { recursive: true, force: true });
      await rename(step.copy, step.path);
    } else if (step.action === "empty") {
      for (const entry of await readdir(step.path).catch(() => [] as string[])) {
        await rm(path.join(step.path, entry), { recursive: true, force: true });
      }
    } else {
      await rm(step.path, { recursive: true, force: true });
    }
    return;
  }

  const cleanup: string[] = [];
  try {
    if (step.type === "MYSQL" && target.type === "MYSQL") {
      const mysql = await openMysql(target, `${name}-undo`, workDir, cleanup);
      await mysql.sql(`DROP DATABASE IF EXISTS ${ident(step.db)}`);
      if (step.action === "drop") return;
      await mysql.sql(`CREATE DATABASE ${ident(step.db)} ${step.settings}`);
      if (step.action === "put-back") await importMysql(mysql, step.db, [createReadStream(step.copy), createGunzip()]);
    } else if (step.type === "POSTGRES" && target.type === "POSTGRES") {
      const postgres = await openPostgres(target, `${name}-undo`, workDir, cleanup);
      await postgres.dropDb(step.db);
      if (step.action === "drop") return;
      await postgres.createDb(step.db, step.settings);
      await postgres.importInto(step.db, [createReadStream(step.copy), createGunzip()]);
    } else {
      throw new Error("The undo record doesn't match its restore.");
    }
  } finally {
    for (const item of cleanup) await rm(item, { force: true }).catch(() => undefined);
  }
}

/**
 * At start: finishes undoing restores that were cut off, and tells the app how
 * each one ended. `track` hears which one is running, so a service stop waits.
 */
export async function resumeUndo(
  api: Api,
  workDir: string,
  track: (reporter: Reporter | null) => void,
  { tries = RESUME_TRIES, pauseMs = RESUME_PAUSE_MS } = {},
) {
  for (const name of await readdir(SAFETY_DIR).catch(() => [] as string[])) {
    if (!RECORD.test(name)) continue;
    const file = path.join(SAFETY_DIR, name);
    let record: UndoRecord;
    try {
      record = JSON.parse(await readFile(file, "utf8")) as UndoRecord;
    } catch (error) {
      log("ERROR", `Could not read ${file}: ${errorMessage(error)}`);
      continue;
    }
    const { step } = record;
    const copy = step.action === "put-back" ? step.copy : null;
    const reporter = new Reporter(api, record.jobId);
    reporter.mustFinish = true;
    track(reporter);
    reporter.start();

    const tooOld = !(Date.now() - Date.parse(record.at) < MAX_AGE_MS);
    let problem: string | null = tooOld ? "it was cut off more than a day ago, so nothing was changed now" : null;
    if (!tooOld) {
      reporter.log("WARN", `The agent stopped during this restore. Undoing: ${describeUndo(step)}.`);
      for (let attempt = 1; attempt <= tries; attempt++) {
        try {
          await runUndo(step, record.target, record.jobId, workDir);
          problem = null;
          break;
        } catch (error) {
          problem = errorMessage(error);
          reporter.log("WARN", `Could not ${describeUndo(step)} (try ${attempt}): ${problem}`);
        }
        if (attempt < tries) await reporter.sleepUnlessStopping(pauseMs);
        if (reporter.stopping) break;
      }
    }
    // Stopped again: the record stays, and the next start carries on.
    if (problem && reporter.stopping) {
      reporter.mustFinish = false;
      await reporter.stop();
      return;
    }
    await rm(file, { force: true });
    reporter.mustFinish = false;

    // A folder's copy was moved back into place; a database's dump is kept.
    const kept = copy && (problem || step.type !== "DIRECTORY") ? copy : null;
    const outcome = problem
      ? `Could not ${describeUndo(step)}: ${problem.replace(/[\s.]+$/, "")}.${kept ? ` The original is saved at ${kept}.` : ""}`
      : `Everything the restore changed was put back.${kept ? ` The safety copy is still at ${kept}.` : ""}`;
    reporter.log(problem ? "ERROR" : "INFO", outcome);
    await reporter.stop();
    await api
      .post(
        `/jobs/${record.jobId}/fail`,
        { error: `The agent was stopped during this restore. ${outcome}`, stage: "RESTORE", retryable: false, ...(kept ? { safetyCopy: kept } : {}) },
        { patienceMs: RETRY_WINDOW_MS },
      )
      .catch((error) => log("ERROR", `Could not report the failure: ${errorMessage(error)}`));
    track(null);
  }
}
