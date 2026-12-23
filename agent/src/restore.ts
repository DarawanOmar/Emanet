import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, chown, lstat, mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { isProtectedFolder } from "../../lib/protected-folders";
import type { RestoredRequest, RestoreJobSpec, Stage } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { Meter } from "./backup";
import { SAFETY_DIR } from "./config";
import { diskLow, feed, importMysql, openMysql, openPostgres, type RunOptions, type SpawnOptions, type Stream } from "./databases";
import { checkPassphrase, createDecryptor } from "./crypto";
import { downloadFile } from "./download";
import { bytes, errorMessage, log } from "./log";
import { CanceledError, Reporter, SetupError } from "./reporter";
import { RETRY_WINDOW_MS } from "./retry";
import { freeBytes, watchDisk } from "./system";
import * as pg from "./postgres";
import { dumpArgs, dumpTool, errorDetail, ident, literal, setupProblem, tarTool, type Tool } from "./tools";
import { describeUndo, runUndo, UndoLog } from "./undo";

/**
 * One restore, start to finish: prepare (tools, target, space), download the
 * backup file, check its SHA-256 (and the passphrase) before touching
 * anything, then restore. Replacing the original first saves a safety copy;
 * if anything fails or the owner cancels, the change is undone (undo.ts).
 * Once everything is restored it stays, even if the app can't be told.
 */

type Plan = { restore: (file: string) => Promise<Omit<RestoredRequest, "safetyCopy">> };

const MODE_TEXT: Record<RestoreJobSpec["mode"], string> = {
  NEW_TARGET: "into a new copy",
  OVERWRITE: "replacing the original, after a safety copy",
  TEST: "test restore into a temporary place, removed afterwards",
};

/** "20261209-153012" (UTC), for safety copy names. */
const stampNow = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
const count = (n: number) => n.toLocaleString("en-US");
/** "1 view", "3 views". */
const noun = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const DB_NAME = /^[A-Za-z0-9_$-]{1,64}$/;
/** What to do about a refusal from MySQL, by its error. */
function mysqlHint(message: string) {
  if (/\b1419\b|log_bin_trust_function_creators/.test(message)) {
    return " MySQL has binary logging on, so only an account with SUPER can create triggers and routines, unless log_bin_trust_function_creators is ON (SET GLOBAL log_bin_trust_function_creators = 1). Restore as root, or switch that setting on.";
  }
  if (/Access denied|command denied/i.test(message)) {
    return " The MySQL account needs CREATE, DROP, ALTER, INSERT, INDEX, CREATE VIEW, CREATE ROUTINE, ALTER ROUTINE, TRIGGER, EVENT and REFERENCES on the database; pick another account on the restore page.";
  }
  return "";
}

/** Removes what a test restored. When that fails the test has failed: the server would slowly fill up. */
async function removeTest(what: string, remove: () => Promise<unknown>) {
  try {
    await remove();
  } catch (error) {
    throw new Error(`The backup was restored without a problem, but ${what} could not be removed: ${errorMessage(error)}`);
  }
}

/** Runs a command and streams its stdout through `output` (e.g. gzip into a file). */
async function drain(tool: Tool, args: string[], output: Stream[], signal?: AbortSignal, { watch, ...options }: RunOptions = {}) {
  const child = spawn(tool.command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  const onAbort = () => child.kill("SIGTERM");
  signal?.addEventListener("abort", onAbort, { once: true });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => (stderr = (stderr + text).slice(-8000)));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code));
  });
  exited.catch(() => undefined);
  const unwatch = watch
    ? watchDisk(watch, (free) => {
        child.kill("SIGTERM");
        child.stdout.destroy(diskLow(watch, free));
      })
    : null;
  try {
    const all: Stream[] = [child.stdout, ...output];
    await pipeline(all, { signal });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw error;
  } finally {
    unwatch?.();
    signal?.removeEventListener("abort", onAbort);
  }
  const code = await exited;
  if (code !== 0) {
    const detail = errorDetail(stderr, `exit ${code ?? "?"}`);
    throw setupProblem(detail) ? new SetupError(`${tool.command} failed: ${detail}`) : new Error(`${tool.command} failed: ${detail}`);
  }
}

/** Dumps a database into its safety copy; a copy that wasn't finished is removed (the original is still untouched). */
async function saveCopy(tool: Tool, args: string[], copy: string, signal: AbortSignal, options: SpawnOptions = {}) {
  try {
    await drain(tool, args, [createGzip({ level: 6 }), createWriteStream(copy, { mode: 0o600 })], signal, { ...options, watch: SAFETY_DIR });
  } catch (error) {
    await rm(copy, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** The backup file → (decrypt) → gunzip, with progress on the file's bytes, and the size coming out. */
function unpack(job: RestoreJobSpec, file: string, reporter: Reporter) {
  let last = 0;
  const read = new Meter((done) => {
    if (Date.now() - last > 1000) {
      last = Date.now();
      reporter.progress(done, job.artifact.size);
    }
  });
  const out = new Meter(() => undefined);
  const streams: Stream[] = [
    createReadStream(file),
    read,
    ...(job.encryption ? [createDecryptor(job.encryption.passphrase)] : []),
    createGunzip(),
    out,
  ];
  return { streams, out };
}

// ─── MySQL ───────────────────────────────────────────────────────────────────

async function prepareMysql(job: RestoreJobSpec, workDir: string, reporter: Reporter, cleanup: string[], undo: UndoLog, safety: { path: string | null }): Promise<Plan> {
  if (job.target.type !== "MYSQL") throw new Error("not a MySQL restore");
  const target = job.target;
  const mysql = await openMysql(target, job.id, workDir, cleanup);
  const { client, login, sql } = mysql;
  reporter.log("INFO", `Using ${client.version}`);

  const [[version]] = await sql("SELECT VERSION()", reporter.signal);
  const where = target.socket ? "through the local socket" : `at ${target.host}:${target.port}`;
  reporter.log("INFO", `Connected to MySQL ${version} ${where} as ${target.user}.`);

  const db = job.mode === "TEST" ? `emanet_test_${job.id.slice(-8)}` : target.database;
  if (!DB_NAME.test(db)) throw new SetupError(`"${db}" isn't a database name this agent writes to.`);
  const exists = async () => (await sql(`SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ${literal(db)}`))[0]?.[0] === "1";
  const tables = async () =>
    Number((await sql(`SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${literal(db)}`))[0]?.[0] ?? 0);
  const charset = async () => {
    const [row] = await sql(
      `SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ${literal(db)}`,
    );
    return `CHARACTER SET ${row?.[0] ?? "utf8mb4"} COLLATE ${row?.[1] ?? "utf8mb4_0900_ai_ci"}`;
  };
  const there = await exists();
  if (job.mode === "NEW_TARGET" && there && (await tables()) > 0) {
    throw new SetupError(`The database ${db} already exists and isn't empty. Choose another name, or replace the original instead.`);
  }
  const dump = job.mode === "OVERWRITE" && there ? dumpTool() : null;
  if (job.mode === "OVERWRITE") {
    reporter.log("INFO", there ? `${db} will be replaced, after a safety copy.` : `${db} doesn't exist on this server yet; it will be created.`);
  }

  /** Creates the database; when that's refused, there is nothing of ours to remove. */
  const create = async (signal: AbortSignal) => {
    await undo.plan({ type: "MYSQL", action: "drop", db });
    try {
      await sql(`CREATE DATABASE ${ident(db)} CHARACTER SET utf8mb4`, signal);
    } catch (error) {
      if (!signal.aborted) await undo.clear();
      throw error;
    }
  };

  return {
    restore: async (file) => {
      const signal = reporter.signal;
      if (job.mode === "OVERWRITE" && there && dump) {
        await mkdir(SAFETY_DIR, { recursive: true, mode: 0o700 });
        const copy = path.join(SAFETY_DIR, `${db}-before-restore-${stampNow()}.sql.gz`);
        const free = await freeBytes(SAFETY_DIR);
        reporter.log("INFO", `Saving a safety copy of ${db} first: ${copy}${free !== null ? ` (${bytes(free)} free there)` : ""}.`);
        await saveCopy(dump, dumpArgs(login, db, dump.extraArgs), copy, signal);
        safety.path = copy;
        reporter.log("INFO", `Safety copy saved: ${bytes((await stat(copy)).size)}.`);
        const settings = await charset();
        const before = await tables();
        await undo.plan({ type: "MYSQL", action: "put-back", db, copy, settings });
        try {
          await sql(`DROP DATABASE ${ident(db)}`, signal);
        } catch (error) {
          // Refused, with everything still there: nothing to put back.
          if (!signal.aborted && (await exists()) && (await tables()) === before) await undo.clear();
          throw error;
        }
        await sql(`CREATE DATABASE ${ident(db)} ${settings}`, signal);
      } else if (there && job.mode === "TEST") {
        // A test database left over from a run that was cut off: start clean.
        await sql(`DROP DATABASE ${ident(db)}`, signal);
        await create(signal);
      } else if (there) {
        // An empty database that was already there: restore into it, and empty it again on failure.
        await undo.plan({ type: "MYSQL", action: "empty", db, settings: await charset() });
      } else {
        await create(signal);
      }

      reporter.log("INFO", `Importing into ${db}…`);
      const started = Date.now();
      const { streams, out } = unpack(job, file, reporter);
      // Often the database's disk too.
      const definers = await importMysql(mysql, db, streams, signal, workDir);
      const imported = { bytes: out.bytes, definers };
      reporter.log("INFO", `Imported ${bytes(imported.bytes)} of SQL in ${Math.round((Date.now() - started) / 1000)} s.`);

      // What's there now, counted.
      const [counts] = await sql(
        `SELECT
          (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${literal(db)} AND TABLE_TYPE = 'BASE TABLE'),
          (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${literal(db)} AND TABLE_TYPE = 'VIEW'),
          (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ${literal(db)}),
          (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ${literal(db)}),
          (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ${literal(db)})`,
        signal,
      );
      const [tableCount, views, routines, triggers, events] = counts.map(Number);
      const names = (
        await sql(`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${literal(db)} AND TABLE_TYPE = 'BASE TABLE' LIMIT 300`, signal)
      ).map((row) => row[0]);
      let rows: number | null = null;
      if (names.length > 0 && tableCount <= 300) {
        const union = names.map((name) => `SELECT COUNT(*) AS n FROM ${ident(db)}.${ident(name)}`).join(" UNION ALL ");
        rows = Number((await sql(`SELECT SUM(n) FROM (${union}) AS counted`, signal))[0]?.[0] ?? 0);
      }
      const what = [
        `${noun(tableCount, "table")}${rows !== null ? ` (${noun(rows, "row")})` : ""}`,
        noun(views, "view"),
        noun(routines, "routine"),
        noun(triggers, "trigger"),
        noun(events, "event"),
      ].join(", ");
      const details = [
        job.mode === "TEST" ? `Test restore passed: ${what}.` : `Restored into the database ${db}: ${what}.`,
        `${bytes(imported.bytes)} of SQL imported.`,
      ];
      if (imported.definers > 0) {
        details.push(`${noun(imported.definers, "DEFINER clause")} removed: views, triggers and routines now run as ${target.user}.`);
      }

      if (job.mode === "TEST") {
        await removeTest(`the temporary database ${db}`, () => sql(`DROP DATABASE IF EXISTS ${ident(db)}`));
        details.push(`The temporary database ${db} was removed.`);
      }
      return { target: db, items: tableCount, bytes: imported.bytes, details };
    },
  };
}

// ─── PostgreSQL ──────────────────────────────────────────────────────────────

const PG_DB_NAME = /^[A-Za-z0-9_-]{1,63}$/;
/** The schemas a restore brings back (not the system's). */
const USER_SCHEMAS = "n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'";
/** Objects that came from the dump, not ones an extension made. */
const notFromExtension = (catalog: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${alias}.oid AND d.deptype = 'e')`;

async function preparePostgres(job: RestoreJobSpec, workDir: string, reporter: Reporter, cleanup: string[], undo: UndoLog, safety: { path: string | null }): Promise<Plan> {
  if (job.target.type !== "POSTGRES") throw new Error("not a PostgreSQL restore");
  const target = job.target;
  const postgres = await openPostgres(target, job.id, workDir, cleanup, reporter.signal);
  const { version, major, currentUser, superuser, spawnOptions, sqlIn, settingsOf, createDb, dropDb } = postgres;
  reporter.log("INFO", `Using ${postgres.psql.version}`);
  const where = target.socket ? "through the local socket" : `at ${target.host}:${target.port}`;
  reporter.log("INFO", `Connected to PostgreSQL ${version} ${where} as ${currentUser}${superuser ? " (superuser)" : ""}.`);

  const db = job.mode === "TEST" ? `emanet_test_${job.id.slice(-8).toLowerCase()}` : target.database;
  if (!PG_DB_NAME.test(db)) throw new SetupError(`"${db}" isn't a database name this agent writes to.`);

  const existing = await settingsOf(db);
  if (job.mode === "NEW_TARGET" && existing) {
    const [[objects = "0"] = []] = await sqlIn(
      db,
      `SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') AND ${USER_SCHEMAS}`,
    );
    if (Number(objects) > 0) {
      throw new SetupError(`The database ${db} already exists and isn't empty. Choose another name, or replace the original instead.`);
    }
  }
  const dump = job.mode === "OVERWRITE" && existing ? pg.pgDumpFor(major) : null;
  if (job.mode === "OVERWRITE") {
    reporter.log("INFO", existing ? `${db} will be replaced, after a safety copy.` : `${db} doesn't exist on this server yet; it will be created.`);
  }

  /** Creates the database; when that's refused, there is nothing of ours to remove. */
  const create = async (signal: AbortSignal) => {
    await undo.plan({ type: "POSTGRES", action: "drop", db });
    try {
      await createDb(db, null, signal);
    } catch (error) {
      if (!signal.aborted) await undo.clear();
      throw error;
    }
  };

  return {
    restore: async (file) => {
      const signal = reporter.signal;
      if (job.mode === "OVERWRITE" && existing && dump) {
        await mkdir(SAFETY_DIR, { recursive: true, mode: 0o700 });
        const copy = path.join(SAFETY_DIR, `${db}-before-restore-${stampNow()}.sql.gz`);
        const free = await freeBytes(SAFETY_DIR);
        reporter.log("INFO", `Saving a safety copy of ${db} first with ${dump.version}: ${copy}${free !== null ? ` (${bytes(free)} free there)` : ""}.`);
        const run = pg.command(dump, target, pg.dumpArgs(target, db));
        await saveCopy(run.tool, run.args, copy, signal, spawnOptions);
        safety.path = copy;
        reporter.log("INFO", `Safety copy saved: ${bytes((await stat(copy)).size)}.`);
        await undo.plan({ type: "POSTGRES", action: "put-back", db, copy, settings: existing });
        try {
          await dropDb(db, signal);
        } catch (error) {
          // Refused, and still there: nothing to put back.
          if (!signal.aborted && (await settingsOf(db))) await undo.clear();
          throw error;
        }
        await createDb(db, existing, signal);
      } else if (existing && job.mode === "TEST") {
        // A test database left over from a run that was cut off: start clean.
        await dropDb(db, signal);
        await create(signal);
      } else if (!existing) {
        await create(signal);
      }
      // An empty database that was already there is restored into as it is:
      // the import is one transaction, so a failure leaves it empty again.

      reporter.log("INFO", `Importing into ${db}…`);
      const started = Date.now();
      const { streams, out } = unpack(job, file, reporter);
      // Often the database's disk too.
      const owner = await postgres.importInto(db, streams, signal, workDir, (message) => reporter.log("WARN", message));
      const imported = { bytes: out.bytes, owner };
      reporter.log("INFO", `Imported ${bytes(imported.bytes)} of SQL in ${Math.round((Date.now() - started) / 1000)} s.`);

      // What's there now, counted.
      const relations = `${USER_SCHEMAS} AND ${notFromExtension("pg_class", "c")}`;
      const tablesWhere = `c.relkind IN ('r', 'p')${major >= 10 ? " AND NOT c.relispartition" : ""} AND ${relations}`;
      const countOf = (where: string) => `(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${where})`;
      const [counts = []] = await sqlIn(
        db,
        `SELECT ${countOf(tablesWhere)}, ${countOf(`c.relkind = 'v' AND ${relations}`)}, ${countOf(`c.relkind = 'm' AND ${relations}`)},
          ${countOf(`c.relkind = 'S' AND ${relations}`)},
          (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER_SCHEMAS} AND ${notFromExtension("pg_proc", "p")}),
          (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal),
          (SELECT count(*) FROM pg_extension WHERE extname <> 'plpgsql')`,
        signal,
      );
      const [tableCount = 0, views = 0, matviews = 0, sequences = 0, functions = 0, triggers = 0, extensions = 0] = counts.map(Number);
      const names = (
        await sqlIn(
          db,
          `SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${tablesWhere} ORDER BY 1 LIMIT 300`,
          signal,
        )
      ).map((row) => row[0]);
      let rows: number | null = null;
      if (names.length > 0 && tableCount <= 300) {
        const union = names.map((name) => `SELECT count(*) AS n FROM ${name}`).join(" UNION ALL ");
        rows = Number((await sqlIn(db, `SELECT coalesce(sum(n), 0) FROM (${union}) AS counted`, signal))[0]?.[0] ?? 0);
      }
      const parts = [`${noun(tableCount, "table")}${rows !== null ? ` (${noun(rows, "row")})` : ""}`];
      const extra: Array<[number, string]> = [
        [views, "view"],
        [matviews, "materialized view"],
        [sequences, "sequence"],
        [functions, "function"],
        [triggers, "trigger"],
        [extensions, "extension"],
      ];
      for (const [n, one] of extra) if (n > 0) parts.push(noun(n, one));
      const what = parts.join(", ");
      const details = [
        job.mode === "TEST" ? `Test restore passed: ${what}.` : `Restored into the database ${db}: ${what}.`,
        `${bytes(imported.bytes)} of SQL imported.`,
      ];

      if (job.mode === "TEST") {
        await removeTest(`the temporary database ${db}`, () => dropDb(db));
        details.push(`The temporary database ${db} was removed.`);
      } else {
        details.push(
          `Everything in it belongs to ${imported.owner}. Grants to other roles aren't part of PostgreSQL backups: give them again if other roles need access.`,
        );
      }
      return { target: db, items: tableCount, bytes: imported.bytes, details };
    },
  };
}

// ─── Folders ─────────────────────────────────────────────────────────────────

async function prepareDirectory(job: RestoreJobSpec, workDir: string, reporter: Reporter, cleanup: string[], undo: UndoLog, safety: { path: string | null }): Promise<Plan> {
  if (job.target.type !== "DIRECTORY") throw new Error("not a folder restore");
  const tar = tarTool();
  reporter.log("INFO", `Using ${tar.version}`);
  const target = job.mode === "TEST" ? path.join(workDir, `emanet-test-${job.id}`) : path.resolve(job.target.path);
  if (!path.isAbsolute(target) || target === "/" || target !== job.target.path.replace(/\/+$/, "") && job.mode !== "TEST") {
    throw new SetupError(`"${job.target.path}" isn't a folder this agent restores into.`);
  }
  if (job.mode === "TEST") {
    await rm(target, { recursive: true, force: true });
    cleanup.push(target);
  }
  const info = await lstat(target).catch(() => null);
  if (job.mode !== "TEST") {
    // Where it really is, too: a parent folder may be a link.
    const real = info ? await realpath(target).catch(() => target) : target;
    if ([target, real].some((folder) => isProtectedFolder(folder, job.mode === "OVERWRITE"))) {
      throw new SetupError(`${target} is a system folder: this agent never restores into it.`);
    }
  }
  if (info && !info.isDirectory()) throw new SetupError(`${target} exists and isn't a folder.`);
  if (job.mode === "NEW_TARGET" && info && (await readdir(target)).length > 0) {
    throw new SetupError(`The folder ${target} already exists and isn't empty. Choose another place, or replace the original instead.`);
  }
  const parent = path.dirname(target);
  const free = await freeBytes((await stat(parent).catch(() => null)) ? parent : "/");
  if (free !== null) reporter.log("INFO", `Free space where it goes: ${bytes(free)} (the backup is ${bytes(job.artifact.size)} compressed).`);
  if (job.mode === "OVERWRITE") {
    reporter.log("INFO", info ? `${target} will be replaced; the current folder is kept as a safety copy.` : `${target} doesn't exist on this server yet; it will be created.`);
  }

  return {
    restore: async (file) => {
      if (job.mode === "OVERWRITE" && info) {
        const copy = `${target}.emanet-before-restore-${stampNow()}`;
        await undo.plan({ type: "DIRECTORY", action: "put-back", path: target, copy });
        try {
          await rename(target, copy);
        } catch (error) {
          await undo.clear();
          throw error;
        }
        safety.path = copy;
        await mkdir(target, { mode: info.mode & 0o7777 });
        await chown(target, info.uid, info.gid).catch(() => undefined);
        await chmod(target, info.mode & 0o7777).catch(() => undefined);
        reporter.log("INFO", `Moved the current folder aside as a safety copy: ${copy}`);
      } else if (info) {
        await undo.plan({ type: "DIRECTORY", action: "empty", path: target });
      } else {
        // A test's folder is removed with the run's other files.
        if (job.mode !== "TEST") await undo.plan({ type: "DIRECTORY", action: "remove", path: target });
        await mkdir(target, { recursive: true, mode: 0o755 });
      }

      reporter.log("INFO", `Extracting into ${target}…`);
      const started = Date.now();
      const { streams, out } = unpack(job, file, reporter);
      const entries = await feed(tar, ["-x", "-v", "-f", "-", "-C", target], streams, reporter.signal, { watch: target });
      reporter.log("INFO", `Extracted ${count(entries)} entries (${bytes(out.bytes)}) in ${Math.round((Date.now() - started) / 1000)} s.`);
      if (job.mode === "TEST") await removeTest(`the temporary folder ${target}`, () => rm(target, { recursive: true, force: true }));
      const details =
        job.mode === "TEST"
          ? [`Test restore passed: ${count(entries)} files and folders (${bytes(out.bytes)}) extracted.`, "The temporary folder was removed."]
          : [`Restored into ${target}: ${count(entries)} files and folders (${bytes(out.bytes)}).`];
      return { target, items: entries, bytes: out.bytes, details };
    },
  };
}

// ─── The run ─────────────────────────────────────────────────────────────────

export async function runRestore(api: Api, job: RestoreJobSpec, workDir: string, reporter: Reporter) {
  const cleanup: string[] = [];
  const undo = new UndoLog(job.id, job.target, reporter);
  let report: Omit<RestoredRequest, "safetyCopy">;
  const safety: { path: string | null } = { path: null };
  let stage: Stage = "PREPARE";
  const enter = (next: Stage) => {
    stage = next;
    reporter.setStage(next);
  };
  const size = job.artifact.size;

  try {
    enter("PREPARE");
    const when = `${job.artifact.createdAt.slice(0, 16).replace("T", " ")} UTC`;
    reporter.log("INFO", `Restoring "${job.policy.name}" from the backup of ${when} on ${os.hostname()}: ${MODE_TEXT[job.mode]}.`);
    await mkdir(workDir, { recursive: true, mode: 0o700 });
    const free = await freeBytes(workDir);
    if (free !== null) {
      reporter.log("INFO", `Free space in ${workDir}: ${bytes(free)}; the backup file is ${bytes(size)}.`);
      if (free < size + 64 * 1024 * 1024) throw new SetupError(`Not enough free space in ${workDir} for the backup file (${bytes(size)} needed).`);
    }
    const plan =
      job.target.type === "MYSQL"
        ? await prepareMysql(job, workDir, reporter, cleanup, undo, safety)
        : job.target.type === "POSTGRES"
          ? await preparePostgres(job, workDir, reporter, cleanup, undo, safety)
          : await prepareDirectory(job, workDir, reporter, cleanup, undo, safety);

    enter("TRANSFER");
    await reporter.flush(true);
    const file = path.join(workDir, `emanet-${job.id}.${job.artifact.format}`);
    cleanup.push(file);
    const started = Date.now();
    const sha256 = await downloadFile({ api, job, file, reporter });
    reporter.log("INFO", `Downloaded ${bytes(size)} in ${Math.max(1, Math.round((Date.now() - started) / 1000))} s.`);

    enter("VERIFY");
    if (sha256 !== job.artifact.sha256) {
      throw new Error(`The downloaded file doesn't match its checksum (SHA-256 ${sha256}, expected ${job.artifact.sha256}). Nothing was changed.`);
    }
    reporter.log("INFO", `SHA-256 matches the one recorded at upload: ${sha256}.`);
    if (job.encryption) {
      await checkPassphrase(file, size, job.encryption.passphrase);
      reporter.log("INFO", "The policy's passphrase opens the file.");
    }

    enter("RESTORE");
    await reporter.flush(true);
    report = await plan.restore(file);
    // Complete: from here on nothing takes it back.
    await undo.clear();
  } catch (caught) {
    const reason = reporter.signal.aborted ? reporter.signal.reason : caught;
    const canceled = reason instanceof CanceledError;
    let message = canceled ? "Cancelled by the owner." : errorMessage(reason);
    if (!canceled && job.target.type === "MYSQL") message += mysqlHint(message);
    if (!canceled && job.target.type === "POSTGRES") message = pg.withHint(message, pg.pgHint(message));
    // The app records the error as the run's last line; here it goes to the agent's own log,
    // and the run's log says what happens next.
    if (!canceled) log("ERROR", `[job ${job.id.slice(-8)}] ${message}`);
    const { step } = undo;
    if (step) reporter.log("WARN", canceled ? "Cancelled: undoing what the restore changed." : "The restore stopped: undoing what it changed.");

    // Not tied to the job's signal: a cancelled restore must still be undone.
    let undone = true;
    if (step) {
      try {
        reporter.log("WARN", `Undoing: ${describeUndo(step)}.`);
        await runUndo(step, job.target, job.id, workDir);
        // A folder's copy was moved back into place.
        if (step.type === "DIRECTORY") safety.path = null;
        reporter.log("INFO", "Everything the restore changed was put back.");
      } catch (error) {
        undone = false;
        reporter.log("ERROR", `Could not ${describeUndo(step)}: ${errorMessage(error)}`);
      }
      if (!undone && reporter.stopping) {
        // The service is being stopped: its next start undoes the rest and tells the app.
        reporter.mustFinish = false;
        await reporter.stop();
        return;
      }
      await undo.clear().catch((error) => log("ERROR", `Could not remove the undo record: ${errorMessage(error)}`));
    }
    if (safety.path) {
      message += undone
        ? ` The original was put back; its safety copy is still at ${safety.path}.`
        : ` The original could NOT be put back automatically: it is saved at ${safety.path}.`;
    }
    if (job.mode === "TEST") {
      let left = !undone;
      if (job.target.type === "DIRECTORY") {
        for (const item of cleanup) await rm(item, { recursive: true, force: true }).catch(() => (left = true));
      }
      if (left) message += " What the test had restored is still on the server: remove it by hand.";
    }
    await reporter.stop();
    await api
      .post(`/jobs/${job.id}/fail`, { error: message, stage, canceled, retryable: false, ...(safety.path ? { safetyCopy: safety.path } : {}) })
      .catch((error) => reporter.log("ERROR", `Could not report the failure: ${errorMessage(error)}`));
    return;
  } finally {
    for (const item of cleanup) await rm(item, { recursive: true, force: true }).catch(() => undefined);
  }

  reporter.progress(size, size);
  await reporter.stop();
  await api
    .post(`/jobs/${job.id}/restored`, { ...report, safetyCopy: safety.path } satisfies RestoredRequest, { retries: 4, patienceMs: RETRY_WINDOW_MS })
    .catch((error) =>
      log("ERROR", `[job ${job.id.slice(-8)}] The restore is complete and stays, but the app could not be told: ${errorMessage(error)}`),
    );
}
