import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import type { RestoreJobSpec } from "../../lib/agent-protocol";

/** The agent's restores of folders, against a stand-in for the app. */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "emanet-tests-"));
const safety = path.join(root, "safety");
process.env.EMANET_SAFETY_DIR = safety;
process.env.EMANET_RETRY_MINUTES = "0.001";
// Git for Windows' tar reads "C:" as a host name; Windows' own doesn't.
if (process.platform === "win32") process.env.PATH = `C:\\Windows\\System32;${process.env.PATH}`;

type Call = { path: string; body: Record<string, unknown> };
let calls: Call[] = [];
let broken: RegExp | null = null;
let url = "";
let file = Buffer.alloc(0);
const server = http.createServer(async (request, response) => {
  if (request.url === "/file") return void response.writeHead(200, { "content-length": file.length }).end(file);
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  calls.push({ path: request.url!, body: JSON.parse(Buffer.concat(chunks).toString() || "{}") });
  // As when the first report arrived but its answer got lost: the second try is refused.
  if (broken?.test(request.url!)) return void response.writeHead(409).end(JSON.stringify({ error: "jobNotRunning", message: "This job is no longer running." }));
  response.writeHead(200).end(JSON.stringify({ ok: true, cancel: false }));
});

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const source = path.join(root, "source");
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, "new.txt"), "from the backup");
  const tar = spawnSync("tar", ["-c", "-f", "-", "-C", source, "."], { maxBuffer: 1e7 });
  assert.equal(tar.status, 0);
  file = gzipSync(tar.stdout);
});
after(() => {
  server.close();
  server.closeAllConnections();
  fs.rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  calls = [];
  broken = null;
});

const load = async () => ({
  ...(await import("../../agent/src/api")),
  ...(await import("../../agent/src/reporter")),
  ...(await import("../../agent/src/restore")),
  ...(await import("../../agent/src/undo")),
});

const jobFor = (id: string, target: string, mode: RestoreJobSpec["mode"], sha256 = createHash("sha256").update(file).digest("hex")): RestoreJobSpec => ({
  id,
  kind: "RESTORE",
  policy: { id: "p", name: "Files" },
  mode,
  target: { type: "DIRECTORY", path: target },
  artifact: { id: "a", size: file.length, sha256, format: "tar.gz", encrypted: false, createdAt: "2026-12-01T00:00:00.000Z" },
  download: { url: `${url}/file`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
  encryption: null,
});

/** A folder with something in it, to be replaced. */
function folder(name: string) {
  const target = path.join(root, name);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "old.txt"), "what was there");
  return target;
}

const records = () => (fs.existsSync(safety) ? fs.readdirSync(safety).filter((name) => name.startsWith("undo-")) : []);
const run = async (job: RestoreJobSpec) => {
  const { Api, Reporter, runRestore } = await load();
  const api = new Api(url, "token");
  await runRestore(api, job, path.join(root, "work"), new Reporter(api, job.id));
};

test("a finished restore stays when the app refuses the report", async () => {
  for (const mode of ["OVERWRITE", "NEW_TARGET"] as const) {
    calls = [];
    broken = /restored$/;
    const target = mode === "OVERWRITE" ? folder("lost-answer") : path.join(root, "lost-answer-new");
    await run(jobFor(`lost${mode}`, target, mode));
    assert.deepEqual(fs.readdirSync(target), ["new.txt"]);
    assert.ok(!calls.some((call) => call.path.endsWith("/fail")), "it isn't reported as failed");
    assert.deepEqual(records(), []);
  }
});

test("a restore that breaks halfway puts the folder back", async () => {
  const target = folder("breaks");
  const good = file;
  try {
    file = gzipSync(Buffer.from("not a tar file, but long enough to look at. ".repeat(100)));
    await run(jobFor("breaks", target, "OVERWRITE"));
  } finally {
    file = good;
  }
  assert.deepEqual(fs.readdirSync(target), ["old.txt"]);
  assert.ok(calls.some((call) => call.path.endsWith("/fail")));
  assert.deepEqual(records(), []);
});

test("a restore cut off by a kill is undone at the next start", async () => {
  const { Api, Reporter, UndoLog, resumeUndo } = await load();
  const target = folder("killed");
  const copy = `${target}.copy`;
  const api = new Api(url, "token");
  await new UndoLog("killed", { type: "DIRECTORY", path: target }, new Reporter(api, "killed")).plan({ type: "DIRECTORY", action: "put-back", path: target, copy });
  assert.equal(records().length, 1, "written down before anything changes");
  // The kill: the original is moved aside, and the new one is half there.
  fs.renameSync(target, copy);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "half.txt"), "");

  await resumeUndo(api, path.join(root, "work"), () => undefined, { tries: 1, pauseMs: 1 });
  assert.deepEqual(fs.readdirSync(target), ["old.txt"]);
  assert.ok(!fs.existsSync(copy));
  assert.deepEqual(records(), []);
  const failed = calls.find((call) => call.path.endsWith("/jobs/killed/fail"));
  assert.match(String(failed?.body.error), /was stopped during this restore\. Everything the restore changed was put back\./);

  // Starting once more changes nothing.
  await resumeUndo(api, path.join(root, "work"), () => undefined, { tries: 1, pauseMs: 1 });
  assert.deepEqual(fs.readdirSync(target), ["old.txt"]);
});

test("killed before the folder was moved: it is left alone", async () => {
  const { runUndo } = await load();
  const target = folder("not-moved");
  await runUndo({ type: "DIRECTORY", action: "put-back", path: target, copy: `${target}.copy` }, { type: "DIRECTORY", path: target }, "x", root);
  assert.deepEqual(fs.readdirSync(target), ["old.txt"]);
});

test("an undo that can't be done says where the original is", async () => {
  const { Api, Reporter, UndoLog, resumeUndo } = await load();
  const api = new Api(url, "token");
  const target = { type: "MYSQL" as const, host: "127.0.0.1", port: 1, user: "nobody", password: "", database: "shop", socket: false };
  await new UndoLog("stuck", target, new Reporter(api, "stuck")).plan({ type: "MYSQL", action: "put-back", db: "shop", copy: "/safe/shop.sql.gz", settings: "" });
  await resumeUndo(api, path.join(root, "work"), () => undefined, { tries: 2, pauseMs: 1 });
  const failed = calls.find((call) => call.path.endsWith("/jobs/stuck/fail"));
  assert.equal(failed?.body.safetyCopy, "/safe/shop.sql.gz");
  assert.match(String(failed?.body.error), /The original is saved at \/safe\/shop\.sql\.gz/);
});

test("a system folder is refused by the agent too", { skip: process.platform === "win32" }, async () => {
  await run(jobFor("etc", "/etc", "OVERWRITE"));
  assert.match(String(calls.find((call) => call.path.endsWith("/fail"))?.body.error), /system folder/);
});

test("a test restore leaves nothing behind, and says so when it can't", async () => {
  const left = path.join(root, "work", "emanet-test-tested");
  await run(jobFor("tested", "", "TEST"));
  assert.ok(!fs.existsSync(left));
  assert.match(JSON.stringify(calls.find((call) => call.path.endsWith("/restored"))?.body.details), /Test restore passed.*temporary folder was removed/);

  calls = [];
  const { rm } = fsp;
  let extracted = false;
  fsp.rm = async (target, options) => {
    if (String(target) !== left || !(extracted ||= fs.existsSync(left))) return rm(target, options);
    throw new Error("EBUSY: resource busy");
  };
  syncBuiltinESMExports();
  try {
    await run(jobFor("tested", "", "TEST"));
  } finally {
    fsp.rm = rm;
    syncBuiltinESMExports();
  }
  assert.ok(!calls.some((call) => call.path.endsWith("/restored")));
  assert.match(String(calls.find((call) => call.path.endsWith("/fail"))?.body.error), /restored without a problem, but the temporary folder .* could not be removed: EBUSY.*still on the server/);
});
