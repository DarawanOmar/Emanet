import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import type { DatabasesRequest, ListJobSpec } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { errorMessage } from "./log";
import { pgEnv, pgHint, pgQuery, psqlTool, withHint, writePgPass } from "./postgres";
import { CanceledError, type Reporter, SetupError } from "./reporter";
import { clientTool, runSql, writeLogin } from "./tools";

/** A test restore's temporary database (restore.ts): gone again in a moment. */
const TEMPORARY = /^emanet_test_/;
const MYSQL_SYSTEM = new Set(["information_schema", "performance_schema", "mysql", "sys", "ndbinfo"]);

async function mysqlDatabases(job: ListJobSpec, workDir: string, reporter: Reporter, cleanup: string[]) {
  const client = clientTool();
  const login = await writeLogin(job.source, workDir, job.id);
  cleanup.push(login);
  // As hex: a name may hold anything, line breaks included.
  const rows = await runSql(client, login, "SELECT HEX(CONVERT(schema_name USING utf8mb4)) FROM information_schema.schemata", reporter.signal);
  const names = rows.map(([hex = ""]) => Buffer.from(hex, "hex").toString("utf8")).filter((name) => !MYSQL_SYSTEM.has(name.toLowerCase()));
  // MySQL hides databases an account has no rights on: they can't be named here, only warned about.
  const grants = await runSql(client, login, "SHOW GRANTS", reporter.signal).catch(() => [] as string[][]);
  if (!grants.some(([line = ""]) => / ON \*\.\* TO /i.test(line) && /\b(?:SELECT|ALL PRIVILEGES)\b/i.test(line.split(/ ON \*\.\* TO /i)[0]))) {
    reporter.log(
      "WARN",
      `${job.source.user} may not read every database (no SELECT on *.*). MySQL doesn't list the ones it can't read, so they are not backed up.`,
    );
  }
  return names;
}

async function postgresDatabases(job: ListJobSpec, workDir: string, reporter: Reporter, cleanup: string[]) {
  const passFile = await writePgPass(job.source, workDir, job.id);
  if (passFile) cleanup.push(passFile);
  const ask = (database: string) =>
    pgQuery(
      psqlTool(),
      job.source,
      pgEnv(passFile),
      database,
      "SELECT encode(convert_to(datname::text, 'UTF8'), 'hex') FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname",
      reporter.signal,
    );
  let rows: string[][];
  // Every server has a maintenance database "postgres". It's only worth a backup if someone keeps tables in it.
  let keep = false;
  try {
    rows = await ask("postgres");
    const [[tables = "0"] = []] = await pgQuery(
      psqlTool(),
      job.source,
      pgEnv(passFile),
      "postgres",
      "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')",
      reporter.signal,
    );
    keep = Number(tables) > 0;
  } catch (error) {
    if (!/database "postgres" does not exist|permission denied for database/i.test(errorMessage(error))) {
      throw error instanceof Error ? Object.assign(error, { message: withHint(error.message, pgHint(error.message)) }) : error;
    }
    rows = await ask("template1");
  }
  return rows.map(([hex = ""]) => Buffer.from(hex, "hex").toString("utf8")).filter((name) => name !== "postgres" || keep);
}

/** The first step of a policy for all databases: which are there. The app then queues a backup of each. */
export async function runList(api: Api, job: ListJobSpec, workDir: string, reporter: Reporter) {
  const cleanup: string[] = [];
  try {
    reporter.setStage("PREPARE");
    reporter.log("INFO", `Looking up the databases for "${job.policy.name}" on ${os.hostname()} (${job.source.host}:${job.source.port}).`);
    await mkdir(workDir, { recursive: true, mode: 0o700 });
    const names = await (job.source.type === "POSTGRES" ? postgresDatabases : mysqlDatabases)(job, workDir, reporter, cleanup);
    // The log is sent first: once the list is in, this run is over.
    await reporter.stop();
    if (reporter.signal.aborted) throw reporter.signal.reason;
    const body: DatabasesRequest = { databases: names.filter((name) => !TEMPORARY.test(name)) };
    // The app may be restarting just now.
    await api.post(`/jobs/${job.id}/databases`, body, { patienceMs: 5 * 60_000 });
  } catch (caught) {
    const reason = reporter.signal.aborted ? reporter.signal.reason : caught;
    const canceled = reason instanceof CanceledError;
    const message = canceled ? "Cancelled by the owner." : errorMessage(reason);
    if (!canceled) reporter.log("ERROR", message);
    await reporter.stop();
    await api
      .post(`/jobs/${job.id}/fail`, { error: message, stage: "PREPARE", canceled, retryable: !(reason instanceof SetupError) })
      .catch((error) => reporter.log("ERROR", `Could not report the failure: ${errorMessage(error)}`));
  } finally {
    for (const item of cleanup) await rm(item, { force: true }).catch(() => undefined);
  }
}
