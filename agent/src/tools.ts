import { spawn, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { EOL } from "node:os";
import path from "node:path";
import { SetupError } from "./reporter";

/** The programs backups and restores run: mysqldump, mysql, tar (PostgreSQL's are in postgres.ts). */

export type Tool = { command: string; version: string };

export function probe(command: string): Tool | null {
  const result = spawnSync(command, ["--version"], { encoding: "utf8", timeout: 10_000 });
  if (result.error || result.status !== 0) return null;
  return { command, version: `${result.stdout}${result.stderr}`.trim().split("\n")[0] };
}

/** The dump program: MySQL's mysqldump, or MariaDB's (renamed mariadb-dump in 11). */
export function dumpTool(): Tool & { extraArgs: string[] } {
  const tool = probe("mysqldump") ?? probe("mariadb-dump");
  if (!tool) throw new SetupError("mysqldump isn't installed on this server (apt install mysql-client or mariadb-client).");
  const mysql8 = !/mariadb/i.test(tool.version) && Number(/Ver (\d+)\./.exec(tool.version)?.[1] ?? 0) >= 8;
  // MySQL 8's client: no GTID statements (they break restores into another server),
  // and no column statistics (servers other than MySQL 8 don't have that table).
  return { ...tool, extraArgs: mysql8 ? ["--set-gtid-purged=OFF", "--column-statistics=0"] : [] };
}

/** The client that runs SQL: mysql, or MariaDB's mariadb. */
export function clientTool(): Tool {
  const tool = probe("mysql") ?? probe("mariadb");
  if (!tool) throw new SetupError("The mysql client isn't installed on this server (apt install mysql-client or mariadb-client).");
  return tool;
}

export function tarTool(): Tool & { gnu: boolean } {
  const tool = probe("tar");
  if (!tool) throw new SetupError("tar isn't installed on this server.");
  return { ...tool, gnu: /GNU tar/i.test(tool.version) };
}

/** A value for a MySQL option file, quoted so any password survives. */
const optionValue = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export type MysqlLogin = { host: string; port: number; user: string; password: string; socket?: boolean };

/**
 * Writes the login to a file only root can read, for --defaults-extra-file:
 * the password never appears on a command line. With `socket`, the client
 * signs in through the local socket instead (no password, no TCP).
 */
export async function writeLogin(login: MysqlLogin, workDir: string, name: string) {
  const file = path.join(workDir, `emanet-${name}.cnf`);
  const lines = login.socket
    ? ["[client]", `user=${optionValue(login.user)}`, "host=localhost"]
    : [
        "[client]",
        `user=${optionValue(login.user)}`,
        `password=${optionValue(login.password)}`,
        `host=${optionValue(login.host)}`,
        `port=${login.port}`,
      ];
  await writeFile(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  return file;
}

/** mysqldump's arguments for one database: the same for backups and safety copies. */
export function dumpArgs(loginFile: string, database: string, extraArgs: string[]) {
  return [
    `--defaults-extra-file=${loginFile}`, // must come first
    "--single-transaction",
    "--quick",
    // Rows can be as large as the server allows (files kept in a BLOB).
    "--max-allowed-packet=1G",
    "--routines",
    "--events",
    "--triggers",
    "--hex-blob",
    "--no-tablespaces",
    "--default-character-set=utf8mb4",
    ...extraArgs,
    // No --databases: the dump has no CREATE DATABASE / USE, so it restores under any name.
    "--",
    database,
  ];
}

/** `name` quoted as a MySQL identifier. */
export const ident = (name: string) => `\`${name.replace(/`/g, "``")}\``;
/** `value` as a MySQL string literal. */
export const literal = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/**
 * The useful part of a client's stderr: its error lines when there are any
 * (MySQL's "ERROR 1234 …"; PostgreSQL's "ERROR:", "FATAL:" or "psql: error:"),
 * not the statement the MariaDB client echoes or PostgreSQL's NOTICE lines.
 */
export function errorDetail(stderr: string, fallback: string) {
  const lines = stderr.split("\n").map((line) => line.trim()).filter((line) => line && !/^-+$/.test(line));
  const errors = lines.filter((line) => /^ERROR \d+|\b(?:ERROR|FATAL|PANIC):|^(?:psql|pg_dump|pg_restore|runuser): /.test(line));
  return (errors.length > 0 ? errors : lines).slice(-6).join(" | ") || fallback;
}

/** Problems a retry won't fix, from a client's error text. */
export const setupProblem = (text: string) =>
  /Access denied|Unknown database|doesn't exist|does not exist|Permission denied|command denied|privilege|password authentication failed|no pg_hba\.conf entry|must be (?:owner|superuser|member|able to SET ROLE)|version mismatch/i.test(
    text,
  );

/** Runs SQL and returns the result rows (tab-separated columns). */
export function runSql(tool: Tool, loginFile: string, sql: string, signal?: AbortSignal): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    // Names and values in any language: some clients (MariaDB's) would read them as latin1.
    const child = spawn(tool.command, [`--defaults-extra-file=${loginFile}`, "--default-character-set=utf8mb4", "-N", "-B", "-e", sql], {
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (out += text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (err = (err + text).slice(-4000)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve(out.split(EOL).filter(Boolean).map((line) => line.split("\t")));
      const detail = errorDetail(err, `exit ${code}`);
      const message = `${tool.command}: ${detail}`;
      reject(setupProblem(detail) ? new SetupError(message) : new Error(message));
    });
  });
}
