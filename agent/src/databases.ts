import { spawn } from "node:child_process";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { RestoreTarget } from "../../lib/agent-protocol";
import { LineBlocks } from "./lines";
import { bytes, errorMessage } from "./log";
import * as pg from "./postgres";
import { SetupError } from "./reporter";
import { watchDisk } from "./system";
import { clientTool, errorDetail, runSql, setupProblem, writeLogin, type Tool } from "./tools";

/** Signing in to a database server and importing dumps: what a restore does, and what undoing it needs. */

export type Stream = NodeJS.ReadableStream | NodeJS.WritableStream | NodeJS.ReadWriteStream;

/**
 * Removes DEFINER=`user`@`host` from a dump's CREATE statements, so views,
 * triggers and routines belong to whoever restores them: restoring someone
 * else's definer needs SUPER (or SET_USER_ID), which most accounts lack.
 * Works on bytes, line by line, and only on lines that start a statement
 * mysqldump writes definers into ("CREATE …" or a "/*!…" version comment).
 * Data never starts a line that way: rows follow "INSERT INTO … VALUES" on
 * lines of their own starting with "(" (MariaDB) or on the INSERT line itself.
 */
export class StripDefiners extends Transform {
  removed = 0;
  private readonly lines = new LineBlocks();
  private static readonly pattern = /DEFINER\s*=\s*`(?:[^`]|``)*`(?:\s*@\s*`(?:[^`]|``)*`)?/g;
  private static readonly ddl = /^\s*(?:\/\*!|CREATE\b)/;

  _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    const block = this.lines.push(chunk);
    if (block) callback(null, this.fix(block));
    else callback();
  }

  _flush(callback: TransformCallback) {
    callback(null, this.fix(this.lines.rest()));
  }

  private fix(block: Buffer): Buffer {
    if (block.indexOf("DEFINER") < 0) return block;
    // latin1 maps every byte to one character and back: the data stays byte for byte.
    const lines = block.toString("latin1").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes("DEFINER") || !StripDefiners.ddl.test(lines[i])) continue;
      lines[i] = lines[i].replace(StripDefiners.pattern, () => {
        this.removed++;
        return "";
      });
    }
    return Buffer.from(lines.join("\n"), "latin1");
  }
}

/**
 * Runs a command with `input` streamed into its stdin. Rejects with the
 * command's own error when it fails (rather than the broken pipe it leaves).
 * Counts stdout lines (tar -v prints one per entry).
 */
export type SpawnOptions = { env?: NodeJS.ProcessEnv; cwd?: string };
/** `watch`: a folder on the disk being written to; the command is stopped before that disk is full. */
export type RunOptions = SpawnOptions & { watch?: string };

export const diskLow = (dir: string, free: number) =>
  new SetupError(`Stopped before the disk filled up: only ${bytes(free)} free in ${dir}. Free some space and start the restore again.`);

export async function feed(tool: Tool, args: string[], input: Stream[], signal?: AbortSignal, { watch, ...options }: RunOptions = {}) {
  const child = spawn(tool.command, args, { stdio: ["pipe", "pipe", "pipe"], ...options });
  const onAbort = () => child.kill("SIGTERM");
  signal?.addEventListener("abort", onAbort, { once: true });
  let stderr = "";
  let lines = 0;
  child.stderr.setEncoding("utf8").on("data", (text: string) => (stderr = (stderr + text).slice(-8000)));
  child.stdout.on("data", (chunk: Buffer) => {
    for (const byte of chunk) if (byte === 10) lines++;
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code));
  });
  exited.catch(() => undefined);
  const failure = (code: number | null) => {
    const detail = errorDetail(stderr, `exit ${code ?? "?"}`);
    const message = `${tool.command} failed: ${detail}`;
    return setupProblem(detail) ? new SetupError(message) : new Error(message);
  };
  let low: SetupError | null = null;
  const unwatch = watch
    ? watchDisk(watch, (free) => {
        low = diskLow(watch, free);
        child.kill("SIGTERM");
        child.stdin.destroy(low);
      })
    : null;
  try {
    const all: Stream[] = [...input, child.stdin];
    await pipeline(all, { signal });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (low) {
      await exited.catch(() => null); // nothing may still be writing when the undo starts
      throw low;
    }
    const code = await exited.catch(() => null);
    throw code !== 0 ? failure(code) : error;
  } finally {
    unwatch?.();
    signal?.removeEventListener("abort", onAbort);
  }
  const code = await exited;
  if (code !== 0) throw failure(code);
  return lines;
}

// ─── MySQL ───────────────────────────────────────────────────────────────────

export async function openMysql(target: Extract<RestoreTarget, { type: "MYSQL" }>, name: string, workDir: string, cleanup: string[]) {
  const client = clientTool();
  const login = await writeLogin(target, workDir, name);
  cleanup.push(login);
  return { client, login, sql: (text: string, signal?: AbortSignal) => runSql(client, login, text, signal) };
}

export type Mysql = Awaited<ReturnType<typeof openMysql>>;

/** Feeds a dump to the mysql client. Returns how many DEFINER clauses were removed. */
export async function importMysql({ client, login }: Mysql, db: string, input: Stream[], signal?: AbortSignal, watch?: string) {
  const strip = new StripDefiners();
  await feed(
    client,
    [`--defaults-extra-file=${login}`, "--default-character-set=utf8mb4", "--max-allowed-packet=1G", "--", db],
    [...input, strip],
    signal,
    { watch },
  );
  return strip.removed;
}

// ─── PostgreSQL ──────────────────────────────────────────────────────────────

export type PgSettings = { encoding: string; collate: string; ctype: string; owner: string };

export async function openPostgres(
  target: Extract<RestoreTarget, { type: "POSTGRES" }>,
  name: string,
  workDir: string,
  cleanup: string[],
  connectSignal?: AbortSignal,
) {
  const psql = pg.psqlTool();
  // The password goes in a file only root can read (PGPASSFILE), never on the command line.
  const passFile = await pg.writePgPass(target, workDir, name);
  if (passFile) cleanup.push(passFile);
  const env = pg.pgEnv(passFile);
  const spawnOptions: SpawnOptions = { env, cwd: "/" };
  const sqlIn = (database: string, text: string, signal?: AbortSignal) => pg.pgQuery(psql, target, env, database, text, signal);

  // CREATE and DROP DATABASE run from the maintenance database.
  const who =
    "SELECT current_setting('server_version_num'), current_setting('server_version'), current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)";
  let admin = "postgres";
  let info: string[] | undefined;
  try {
    [info] = await sqlIn(admin, who, connectSignal);
  } catch (error) {
    if (!/database "postgres" does not exist|permission denied for database/i.test(errorMessage(error))) throw error;
    admin = "template1";
    [info] = await sqlIn(admin, who, connectSignal);
  }
  const [versionNum = "0", version = "?", currentUser = target.user, superuser = "f"] = info ?? [];
  const major = pg.majorOf(versionNum);
  const sql = (text: string, signal?: AbortSignal) => sqlIn(admin, text, signal);

  const settingsOf = async (db: string): Promise<PgSettings | null> => {
    const [row] = await sql(
      `SELECT pg_encoding_to_char(encoding), datcollate, datctype, pg_get_userbyid(datdba) FROM pg_database WHERE datname = ${pg.literal(db)}`,
    );
    return row ? { encoding: row[0], collate: row[1], ctype: row[2], owner: row[3] } : null;
  };
  /** May the signed-in account act as `role` (SET ROLE, OWNER)? */
  const canBe = async (role: string) =>
    role === currentUser || superuser === "t" || (await sql(`SELECT pg_has_role(current_user, ${pg.literal(role)}, 'MEMBER')`))[0]?.[0] === "t";
  /** Fresh from template0: nothing from template1 can clash with the dump. Same encoding, collation and owner as `settings`. */
  const createDb = async (db: string, settings: PgSettings | null, signal?: AbortSignal) => {
    const locale = settings
      ? ` ENCODING ${pg.literal(settings.encoding)} LC_COLLATE ${pg.literal(settings.collate)} LC_CTYPE ${pg.literal(settings.ctype)}`
      : "";
    const owner = settings && settings.owner !== currentUser && (await canBe(settings.owner)) ? ` OWNER ${pg.ident(settings.owner)}` : "";
    await sql(`CREATE DATABASE ${pg.ident(db)} TEMPLATE template0${locale}${owner}`, signal);
  };
  /** Sessions still connected (the app) are ended first. */
  const dropDb = async (db: string, signal?: AbortSignal) => {
    if (major >= 13) return void (await sql(`DROP DATABASE IF EXISTS ${pg.ident(db)} WITH (FORCE)`, signal));
    await sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${pg.literal(db)} AND pid <> pg_backend_pid()`, signal);
    await sql(`DROP DATABASE IF EXISTS ${pg.ident(db)}`, signal);
  };
  /**
   * Feeds a dump to psql in one transaction (all or nothing), as the
   * database's owner when the account may act as it, so the app that owns
   * the database still owns its tables after a restore. Returns the owner.
   */
  const importInto = async (db: string, input: Stream[], signal?: AbortSignal, watch?: string, warn?: (message: string) => void) => {
    const [[owner = currentUser] = []] = await sql(`SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = ${pg.literal(db)}`);
    const role = owner !== currentUser && (await canBe(owner)) ? owner : null;
    if (owner !== currentUser && !role) warn?.(`${currentUser} can't act as ${owner}, the owner of ${db}: what's restored belongs to ${currentUser}.`);
    const run = pg.command(psql, target, ["-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", ...pg.connArgs(target, db)]);
    await feed(run.tool, run.args, [...input, new pg.PgImportFilter(role, major)], signal, { ...spawnOptions, watch });
    return role ?? currentUser;
  };

  return { psql, version, major, currentUser, superuser: superuser === "t", spawnOptions, sqlIn, settingsOf, createDb, dropDb, importInto };
}
