import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { EOL } from "node:os";
import path from "node:path";
import { Transform, type TransformCallback } from "node:stream";
import { LineBlocks } from "./lines";
import { SetupError } from "./reporter";
import { errorDetail, setupProblem, type Tool } from "./tools";

/**
 * PostgreSQL: the programs (pg_dump, psql), the login, and running SQL.
 *
 * Backups are plain SQL from pg_dump without owners and grants
 * (--no-owner --no-privileges), so they restore under any name, on any
 * server, as any account that may create the database. A restore that
 * replaces a database gives everything back to that database's owner.
 */

export type PgLogin = { host: string; port: number; user: string; password: string; socket?: boolean };
export type PgTool = Tool & { major: number };

/** "pg_dump (PostgreSQL) 16.2 (Debian 16.2-1.pgdg120+2)" → 16; "9.6.24" → 9. */
function probe(command: string): PgTool | null {
  const result = spawnSync(command, ["--version"], { encoding: "utf8", timeout: 10_000 });
  if (result.error || result.status !== 0) return null;
  const version = `${result.stdout}${result.stderr}`.trim().split("\n")[0];
  const major = Number(/\(PostgreSQL\)\s+(\d+)/.exec(version)?.[1] ?? /(\d+)\.\d+/.exec(version)?.[1] ?? 0);
  return { command, version, major };
}

/**
 * Every copy of a program on this machine: the one on the PATH (on Debian
 * and Ubuntu a wrapper that picks the newest installed version), plus the
 * versioned folders of Debian/Ubuntu and of the PGDG packages for RHEL.
 */
function installed(name: "pg_dump" | "psql"): PgTool[] {
  const paths: string[] = [name];
  const scan = (root: string, match: RegExp, sub: string[]) => {
    try {
      for (const entry of readdirSync(root)) if (match.test(entry)) paths.push(path.join(root, entry, ...sub, name));
    } catch {
      /* not there */
    }
  };
  scan("/usr/lib/postgresql", /^\d+(\.\d+)?$/, ["bin"]);
  scan("/usr", /^pgsql-\d+$/, ["bin"]);
  const seen = new Set<string>();
  return paths.map(probe).filter((tool): tool is PgTool => {
    if (!tool || seen.has(tool.version)) return false;
    seen.add(tool.version);
    return true;
  });
}

const CLIENT_PACKAGE = (major?: number) =>
  major ? `postgresql-client-${major} (on Debian/Ubuntu from apt.postgresql.org)` : "postgresql-client";

/** psql: any version talks to any server for what the agent asks; the newest is used. */
export function psqlTool(): PgTool {
  const tools = installed("psql");
  if (tools.length === 0) throw new SetupError(`psql isn't installed on this server (apt install ${CLIENT_PACKAGE()}).`);
  return tools.reduce((a, b) => (b.major > a.major ? b : a));
}

/**
 * The pg_dump for a server of version `serverMajor`. pg_dump refuses servers
 * newer than itself, and a much newer one writes settings older servers
 * don't know (pg_dump 17 adds transaction_timeout): the closest version that
 * is the same or newer is used.
 */
export function pgDumpFor(serverMajor: number): PgTool {
  const tools = installed("pg_dump");
  if (tools.length === 0) {
    throw new SetupError(`pg_dump isn't installed on this server (apt install ${CLIENT_PACKAGE(serverMajor)}).`);
  }
  const usable = tools.filter((tool) => tool.major >= serverMajor);
  if (usable.length === 0) {
    const newest = tools.reduce((a, b) => (b.major > a.major ? b : a));
    throw new SetupError(
      `The PostgreSQL server is version ${serverMajor}, but the newest pg_dump on this machine is ${newest.major}; pg_dump must be the same version or newer. Install ${CLIENT_PACKAGE(serverMajor)}.`,
    );
  }
  return usable.reduce((a, b) => (b.major < a.major ? b : a));
}

/** server_version_num (160002, or 90624 before version 10) → 16, or 9. */
export const majorOf = (versionNum: string) => Math.floor(Number(versionNum) / 10000);

/** A .pgpass line matching any server, database and user: the file belongs to this one run. */
const passValue = (value: string) => value.replace(/\\/g, "\\\\").replace(/:/g, "\\:");

/**
 * The password in a file only root can read (libpq's PGPASSFILE), so it
 * never appears on a command line or in the environment. Null when there's
 * no password (trust or peer sign-in).
 */
export async function writePgPass(login: PgLogin, workDir: string, name: string) {
  if (login.socket || !login.password) return null;
  const file = path.join(workDir, `emanet-${name}.pgpass`);
  await writeFile(file, `*:*:*:*:${passValue(login.password)}\n`, { mode: 0o600 });
  return file;
}

/** The environment for pg_dump and psql: the password file, a connect timeout, and a name in pg_stat_activity. */
export function pgEnv(passFile: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PGCONNECT_TIMEOUT: "20", PGAPPNAME: "emanet-backup" };
  for (const key of ["PGPASSWORD", "PGSERVICE", "PGHOST", "PGPORT", "PGUSER", "PGDATABASE", "PGOPTIONS"]) delete env[key];
  if (passFile) env.PGPASSFILE = passFile;
  else delete env.PGPASSFILE;
  return env;
}

/**
 * Connection arguments. Through the socket, the program runs as the OS user
 * of the same name (runuser), which peer sign-in requires; the port still
 * picks the cluster.
 */
export function connArgs(login: PgLogin, database: string) {
  // libpq takes a name with "=" or "://" in it for a connection string: such a name goes in one, quoted.
  const dbname = /^[\w$-]+$/.test(database) ? database : `dbname='${database.replace(/[\\']/g, "\\$&")}'`;
  const base = ["--no-password", "--port", String(login.port), `--dbname=${dbname}`];
  return login.socket ? base : ["--host", login.host, "--username", login.user, ...base];
}

/** How to start a program: directly, or as the database's OS user for socket sign-in. */
export function command(tool: PgTool, login: PgLogin, args: string[]): { tool: Tool; args: string[] } {
  if (!login.socket) return { tool, args };
  return { tool: { command: "runuser", version: tool.version }, args: ["-u", login.user, "--", tool.command, ...args] };
}

/** pg_dump's arguments for one database: the same for backups and safety copies. */
export function dumpArgs(login: PgLogin, database: string) {
  return [
    ...connArgs(login, database),
    "--format=plain",
    // Owners and grants name roles that may not exist where it's restored.
    "--no-owner",
    "--no-privileges",
    "--encoding=UTF8",
    // Don't wait forever behind a long ALTER TABLE: fail, and the run is retried.
    "--lock-wait-timeout=120000",
  ];
}

/** `name` quoted as a PostgreSQL identifier. */
export const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** `value` as a PostgreSQL string literal (standard_conforming_strings is on since 9.1). */
export const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;

/**
 * Runs one SQL statement with psql and returns the rows (tab-separated
 * columns, no header). `database` is the one to connect to.
 */
export function pgQuery(psql: PgTool, login: PgLogin, env: NodeJS.ProcessEnv, database: string, sql: string, signal?: AbortSignal): Promise<string[][]> {
  const run = command(psql, login, [
    "-X",
    "-q",
    "-A",
    "-t",
    "-F",
    "\t",
    "-v",
    "ON_ERROR_STOP=1",
    ...connArgs(login, database),
    "-c",
    sql,
  ]);
  return new Promise((resolve, reject) => {
    const child = spawn(run.tool.command, run.args, { stdio: ["ignore", "pipe", "pipe"], env, cwd: "/", signal });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (out += text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (err = (err + text).slice(-4000)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve(out.split(EOL).filter(Boolean).map((line) => line.split("\t")));
      const detail = errorDetail(err, `exit ${code}`);
      const message = `psql: ${detail}`;
      reject(setupProblem(detail) ? new SetupError(message) : new Error(message));
    });
  });
}

/** `message`, ended with a full stop, then `hint` (which starts with a space), when there is one. */
export const withHint = (message: string, hint: string) =>
  hint && !message.includes(hint.trim()) ? `${message.replace(/[\s.]+$/, "")}.${hint}` : message;

/** What to do about a refusal from PostgreSQL, by its error. */
export function pgHint(message: string) {
  if (/password authentication failed|no pg_hba\.conf entry/i.test(message)) {
    return " Check the user and password, and that pg_hba.conf lets this account in from the agent's machine.";
  }
  if (/permission denied to create database|must have CREATEDB/i.test(message)) {
    return " The account needs CREATEDB to create the database; restore as postgres (another account) or grant it CREATEDB.";
  }
  if (/extension "[^"]+" is not available|could not open extension control file/i.test(message)) {
    return " The backup uses an extension that isn't installed on this PostgreSQL server: install its package first (for example postgresql-16-postgis-3).";
  }
  if (/permission denied|must be owner|must be superuser|must be able to SET ROLE|must be member/i.test(message)) {
    return " Restore as a superuser (postgres, as another account), or as the database's owner with CREATEDB.";
  }
  if (/runuser: user .* does not exist/i.test(message)) {
    return " Without a password the agent signs in through the local socket as the OS user of that name; use postgres, or give a password.";
  }
  return "";
}

/** Just after the "\." line that ends a COPY's data, or null when it goes on. Inside the data a backslash is always doubled. */
function dataEnd(block: Buffer, from: number): number | null {
  for (let at = block.indexOf("\\.", from); at >= 0; at = block.indexOf("\\.", at + 2)) {
    if (at > from && block[at - 1] !== 10) continue;
    const after = block[at + 2] === 13 ? at + 3 : at + 2;
    if (after >= block.length) return block.length;
    if (block[after] === 10) return after + 1;
  }
  return null;
}

/**
 * Prepares a plain pg_dump for psql. With `role`, everything the dump
 * creates belongs to that role (SET ROLE at the start), except extensions,
 * which only the signed-in account (often a superuser) may create. Drops
 * settings an older target server doesn't know. Table data (between
 * "COPY … FROM stdin;" and "\.") passes through untouched, whatever it says.
 */
export class PgImportFilter extends Transform {
  private readonly lines = new LineBlocks();
  private started = false;
  private inData = false;
  private static readonly extension = /^(?:CREATE|COMMENT ON) EXTENSION\b/;
  private static readonly copy = /^COPY .+ FROM stdin;\r?\n?$/;

  constructor(
    private readonly role: string | null,
    private readonly serverMajor: number,
  ) {
    super();
  }

  _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    const head = this.start();
    const lines = this.lines.push(chunk);
    if (!lines) return callback(null, head);
    const block = this.fix(lines);
    callback(null, head.length ? Buffer.concat([head, block]) : block);
  }

  _flush(callback: TransformCallback) {
    const head = this.start();
    const block = this.fix(this.lines.rest());
    callback(null, head.length ? Buffer.concat([head, block]) : block);
  }

  private start(): Buffer {
    if (this.started) return Buffer.alloc(0);
    this.started = true;
    return Buffer.from(this.role ? `SET ROLE ${ident(this.role)};\n` : "");
  }

  /** `block` holds whole lines. */
  private fix(block: Buffer): Buffer {
    const out: Buffer[] = [];
    for (let at = 0; at < block.length; ) {
      const end = this.inData ? dataEnd(block, at) : this.dataStart(block, at);
      const part = block.subarray(at, end ?? block.length);
      out.push(this.inData ? part : this.fixSql(part));
      if (end === null) break;
      this.inData = !this.inData;
      at = end;
    }
    return out.length === 1 ? out[0] : Buffer.concat(out);
  }

  /** Just after the next "COPY … FROM stdin;" line, or null when there is none. */
  private dataStart(block: Buffer, from: number): number | null {
    for (let at = block.indexOf("COPY ", from); at >= 0; at = block.indexOf("COPY ", at + 5)) {
      if (at > from && block[at - 1] !== 10) continue;
      const newline = block.indexOf(10, at);
      const end = newline < 0 ? block.length : newline + 1;
      if (PgImportFilter.copy.test(block.toString("latin1", at, end))) return end;
    }
    return null;
  }

  private fixSql(block: Buffer): Buffer {
    const wrap = this.role !== null && block.indexOf("EXTENSION") >= 0;
    const timeout = this.serverMajor < 17 && block.indexOf("transaction_timeout") >= 0;
    if (!wrap && !timeout) return block;
    // latin1 maps every byte to one character and back: the data stays byte for byte.
    const lines = block.toString("latin1").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (timeout && /^SET transaction_timeout = /.test(lines[i])) lines[i] = "";
      else if (wrap && PgImportFilter.extension.test(lines[i])) {
        lines[i] = `RESET ROLE;\n${lines[i]}\nSET ROLE ${ident(this.role!)};`;
      }
    }
    return Buffer.from(lines.join("\n"), "latin1");
  }
}
