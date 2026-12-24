import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { Prisma } from "../../lib/generated/prisma/client";
import { previewRule } from "../../lib/retention";
import { startFakeChat } from "../fake-chat";
import { startFakeDrive } from "../fake-drive";
import { startFakeS3 } from "../fake-s3";

/**
 * The app's side of backups and restores, on a real MySQL database. Runs when
 * TEST_DATABASE_URL is set, e.g. mysql://root@127.0.0.1:3306/emanet_test. The
 * name must end in "_test"; the database is created if needed.
 */
const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL is not set";
if (url) {
  if (!/_test$/.test(new URL(url).pathname)) throw new Error('TEST_DATABASE_URL must name a database that ends in "_test".');
  process.env.DATABASE_URL = url;
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.SESSION_SECRET = "x".repeat(40);
  for (const name of ["RESEND_API_KEY", "SMTP_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) process.env[name] = "";
}

const load = async () => ({
  ...(await import("../../lib/server/db")),
  ...(await import("../../lib/server/jobs")),
  ...(await import("../../lib/server/claim")),
  restore: await import("../../lib/server/restore"),
  ...(await import("../../lib/server/policies")),
  ...(await import("../../lib/server/retention")),
  ...(await import("../../lib/server/verify")),
  ...(await import("../../lib/server/storage")),
  ...(await import("../../lib/server/crypto")),
  ...(await import("../../lib/server/users")),
  ...(await import("../../lib/server/drive")),
  ...(await import("../../lib/server/file-links")),
  ...(await import("../../lib/server/overdue")),
  ...(await import("../../lib/server/auto-test")),
  ...(await import("../../lib/server/scheduler")),
  ...(await import("../../lib/server/overview")),
  ...(await import("../../lib/server/worker-watch")),
  ...(await import("../../lib/server/history")),
  ...(await import("../../lib/server/settings")),
  ...(await import("../../lib/server/notifications")),
  ...(await import("../../lib/server/chat")),
  ...(await import("../../lib/server/copies")),
  ...(await import("../../lib/server/agent")),
  ...(await import("../../lib/server/disk")),
  ...(await import("../../lib/server/weekly")),
  ...(await import("../../lib/server/batches")),
  uploadResumable: (await import("../../agent/src/upload")).uploadResumable,
});
type App = Awaited<ReturnType<typeof load>>;

let app: App;
let s3: Awaited<ReturnType<typeof startFakeS3>>;
let google: Awaited<ReturnType<typeof startFakeDrive>>;
let chat: Awaited<ReturnType<typeof startFakeChat>>;
/** Second buckets: closed at the end even if their test failed, or the process never exits. */
const others: Array<Awaited<ReturnType<typeof startFakeS3>>> = [];
let serverId = "";
let storageId = "";
let count = 0;

before(async () => {
  if (!url) return;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url } });
  s3 = await startFakeS3();
  google = await startFakeDrive();
  process.env.GOOGLE_TEST_URL = google.url;
  chat = await startFakeChat();
  process.env.CHAT_TEST_URL = chat.url;
  app = await load();
});
after(async () => {
  if (!url) return;
  await app.db.$disconnect();
  await Promise.all([s3, ...others].map((server) => server.close()));
  await google.close();
  await chat.close();
});
beforeEach(async () => {
  if (!url) return;
  const server = await app.db.server.create({ data: { name: `Server ${++count}`, environment: "OTHER", agentVersion: "0.6.0" } });
  serverId = server.id;
  await app.db.agentCredential.create({ data: { serverId, tokenHash: createHash("sha256").update(server.id).digest("hex") } as Prisma.AgentCredentialUncheckedCreateInput });
  const storage = await app.db.storageConnection.create({
    data: { name: "S3", provider: "OTHER", endpoint: s3.url, region: "us-east-1", bucket: "good", prefix: `${server.id}/`, forcePathStyle: true, accessKeyId: "k", secretKeyEnc: app.sealSecret("s"), status: "OK" },
  });
  storageId = storage.id;
});

const policy = (data: Partial<Prisma.BackupPolicyUncheckedCreateInput> = {}) =>
  app.db.backupPolicy.create({
    data: { name: "Shop", serverId, storageId, sourceType: "MYSQL", dbHost: "127.0.0.1", dbPort: 3306, dbUser: "shop", dbName: "shop", cron: "0 2 * * *", timezone: "UTC", encrypt: false, ...data },
  });

/** Runs a backup up to its last step, as an agent would. */
async function upload(policyId: string, format: "sql.gz" | "tar.gz" = "sql.gz") {
  const queued = await app.enqueueBackup(policyId, { trigger: "MANUAL" });
  assert.ok(queued.ok);
  const spec = await app.claimJob(serverId);
  assert.equal(spec?.id, queued.jobId);
  return carry(queued.jobId, format);
}

/** Uploads the file of a backup the agent has claimed. */
async function carry(jobId: string, format: "sql.gz" | "tar.gz" = "sql.gz") {
  const queued = { jobId };
  const body = Buffer.from(`backup ${queued.jobId}`);
  const md5 = createHash("md5").update(body).digest("base64");
  const started = await app.startUpload(serverId, queued.jobId, {
    size: body.length,
    sha256: createHash("sha256").update(body).digest("hex"),
    partSize: 5 * 1024 * 1024,
    partMd5s: [md5],
    format,
    encrypted: false,
  });
  assert.ok(started.ok, JSON.stringify(started));
  const put = await fetch(started.parts[0].url, { method: "PUT", body: new Uint8Array(body), headers: { "Content-MD5": md5 } });
  assert.equal(put.status, 200);
  const finish = () => app.completeUpload(serverId, queued.jobId, { parts: [{ partNumber: 1, etag: put.headers.get("etag")! }] });
  const now = async () => ({
    job: await app.db.job.findUniqueOrThrow({ where: { id: queued.jobId } }),
    artifact: await app.db.artifact.findFirst({ where: { jobId: queued.jobId } }),
  });
  return { jobId: queued.jobId, finish, now, objectKey: started.objectKey };
}

async function backup(policyId: string, format?: "sql.gz" | "tar.gz") {
  const run = await upload(policyId, format);
  assert.ok((await run.finish()).ok);
  return (await run.now()).artifact!;
}

const restore = (artifactId: string, input: Partial<Parameters<App["restore"]["enqueueRestore"]>[0]>) =>
  app.restore.enqueueRestore({ artifactId, serverId, mode: "OVERWRITE", target: "", confirm: "", account: "policy", dbUser: "", dbPassword: "", ...input }, "owner");
const refused = (result: Awaited<ReturnType<typeof restore>>) => (result.ok ? "accepted" : result.error);

test("a backup restores over its own original after the policy was pointed elsewhere", { skip }, async () => {
  const { id } = await policy();
  const artifact = await backup(id);
  await app.db.backupPolicy.update({ where: { id }, data: { dbName: "blog" } });

  assert.equal(refused(await restore(artifact.id, { confirm: "blog" })), "confirmMismatch");
  const point = await app.restore.getRestorePoint(artifact.id);
  assert.equal(point?.source.name, "shop");
  assert.match(point!.defaultTarget, /^shop_restored_/);
  assert.ok((await restore(artifact.id, { confirm: "shop" })).ok);
  const spec = await app.claimJob(serverId);
  assert.ok(spec?.kind === "RESTORE" && spec.target.type === "MYSQL");
  assert.equal(spec.target.database, "shop");
});

test("a policy edited while its backup runs doesn't change what the backup is of", { skip }, async () => {
  const { id } = await policy();
  const run = await upload(id);
  await app.db.backupPolicy.update({ where: { id }, data: { dbName: "blog" } });
  assert.ok((await run.finish()).ok);
  assert.equal((await app.restore.getRestorePoint((await run.now()).artifact!.id))?.source.name, "shop");
});

test("a policy that became a folder can't lend its account to a database backup", { skip }, async () => {
  const { id } = await policy();
  const artifact = await backup(id);
  await app.db.backupPolicy.update({ where: { id }, data: { sourceType: "DIRECTORY", sourcePath: "/srv/files", dbName: null, dbUser: null, dbHost: null, dbPort: null } });
  assert.equal(refused(await restore(artifact.id, { mode: "TEST" })), "dbUserRequired");
  assert.ok((await restore(artifact.id, { confirm: "shop", account: "other", dbUser: "root" })).ok);
  const spec = await app.claimJob(serverId);
  assert.ok(spec?.kind === "RESTORE" && spec.target.type === "MYSQL");
  assert.deepEqual([spec.target.database, spec.target.host, spec.target.port, spec.target.user], ["shop", "127.0.0.1", 3306, "root"]);
});

test("a backup from before sources were recorded: replaced only if its policy was never edited", { skip }, async () => {
  const { id } = await policy();
  const artifact = await backup(id);
  await app.db.artifact.update({ where: { id: artifact.id }, data: { source: "" } });
  await app.db.$executeRaw`UPDATE Artifact SET source = NULL WHERE id = ${artifact.id}`;
  assert.equal((await app.restore.getRestorePoint(artifact.id))?.sourceKnown, true);

  await app.db.auditEvent.create({ data: { actorType: "SYSTEM", action: "policy.update", targetType: "policy", targetId: id } });
  assert.equal((await app.restore.getRestorePoint(artifact.id))?.sourceKnown, false);
  assert.equal(refused(await restore(artifact.id, { confirm: "shop" })), "sourceUnknown");
  assert.ok((await restore(artifact.id, { mode: "NEW_TARGET", target: "shop_copy" })).ok);
});

test("replacing /etc is refused, replacing a site's folder isn't", { skip }, async () => {
  const etc = await backup((await policy({ sourceType: "DIRECTORY", sourcePath: "/etc" })).id, "tar.gz");
  assert.equal(refused(await restore(etc.id, { confirm: "/etc" })), "targetProtected");
  const site = await backup((await policy({ sourceType: "DIRECTORY", sourcePath: "/var/www/shop" })).id, "tar.gz");
  assert.ok((await restore(site.id, { confirm: "/var/www/shop" })).ok);
});

test("a restore's report can be sent twice, or late", { skip }, async () => {
  const artifact = await backup((await policy()).id);
  const report = { target: "shop", items: 1, bytes: 1, details: ["Done."], safetyCopy: null };
  const queued = await restore(artifact.id, { confirm: "shop" });
  assert.ok(queued.ok);
  await app.claimJob(serverId);
  assert.ok((await app.restore.finishRestore(serverId, queued.jobId, report)).ok);
  assert.ok((await app.restore.finishRestore(serverId, queued.jobId, report)).ok);
  assert.equal(await app.db.jobEvent.count({ where: { jobId: queued.jobId, message: "Restore finished." } }), 1);

  const other = await restore(artifact.id, { confirm: "shop" });
  assert.ok(other.ok);
  await app.claimJob(serverId);
  await app.finishFailed(other.jobId, { error: "The agent stopped reporting." });
  await app.failJobFromAgent(serverId, other.jobId, { error: "Could not put shop back.", stage: "RESTORE", safetyCopy: "/safe/shop.sql.gz" });
  const failed = await app.db.job.findUniqueOrThrow({ where: { id: other.jobId } });
  assert.deepEqual([failed.status, failed.error, failed.safetyCopy], ["FAILED", "Could not put shop back.", "/safe/shop.sql.gz"]);
  assert.ok((await app.restore.finishRestore(serverId, other.jobId, report)).ok);
  assert.equal((await app.db.job.findUniqueOrThrow({ where: { id: other.jobId } })).status, "SUCCEEDED");
});

test("a short storage hiccup after the upload doesn't matter", { skip }, async () => {
  const run = await upload((await policy()).id);
  s3.failHeads = 4;
  assert.ok((await run.finish()).ok);
  assert.ok((await run.finish()).ok, "asking again is fine");
  const { job, artifact } = await run.now();
  assert.deepEqual([job.status, artifact?.status], ["SUCCEEDED", "VERIFIED"]);
});

test("an upload that storage finished but reported as failed counts", { skip }, async () => {
  const run = await upload((await policy()).id);
  s3.loseCompletes = 1;
  assert.ok((await run.finish()).ok);
  assert.equal((await run.now()).artifact?.status, "VERIFIED");
});

test("a file storage can't confirm stays on record, and is found again", { skip }, async () => {
  const run = await upload((await policy()).id);
  s3.failHeads = 1000;
  assert.equal((await run.finish()).ok, false);
  s3.failHeads = 0;
  const { job, artifact } = await run.now();
  assert.deepEqual([job.status, artifact?.status], ["FAILED", "MISSING"]);
  assert.ok(s3.objects.has(run.objectKey));
  await app.recheckDueBackups(new Date(Date.now() + 11 * 60_000), 1000);
  assert.equal((await run.now()).artifact?.status, "VERIFIED");
});

test("cancelling after the upload finished removes the file, or remembers it", { skip }, async () => {
  for (const failDeletes of [0, 10]) {
    const run = await upload((await policy()).id);
    await app.db.artifact.updateMany({ where: { jobId: run.jobId }, data: { uploadId: null } });
    s3.objects.set(run.objectKey, { body: Buffer.from("x"), etag: "x" });
    s3.failDeletes = failDeletes;
    await app.finishFailed(run.jobId, { error: "Cancelled.", canceled: true });
    s3.failDeletes = 0;
    assert.equal(s3.objects.has(run.objectKey), failDeletes > 0);
    assert.equal((await run.now()).artifact?.status, failDeletes > 0 ? "MISSING" : undefined);
  }
});

test("with a mistyped bucket, no backup is marked deleted or missing", { skip }, async () => {
  const { id } = await policy({ retentionMode: "COUNT", retentionValue: 1 });
  const old = await backup(id);
  await backup(id);
  await app.db.storageConnection.update({ where: { id: storageId }, data: { bucket: "typo" } });
  const cleaned = await app.applyRetention(id);
  assert.equal(cleaned?.deleted, 0);
  assert.match(cleaned?.error ?? "", /NoSuchBucket/);
  const checked = await app.checkPolicyBackups(id);
  assert.equal(checked.missing, 0);
  assert.match(checked.error ?? "", /bucket typo can't be opened/);
  assert.equal((await app.db.artifact.findUniqueOrThrow({ where: { id: old.id } })).status, "VERIFIED");

  await app.db.storageConnection.update({ where: { id: storageId }, data: { bucket: "good", status: "OK" } });
  assert.equal((await app.applyRetention(id))?.deleted, 1);
  s3.objects.clear();
  assert.equal((await app.checkPolicyBackups(id)).missing, 1, "a file that really is gone is noticed");
});

test("of several setup forms sent at once, one makes the owner", { skip }, async () => {
  for (let round = 0; round < 5; round++) {
    await app.db.user.deleteMany();
    const made = await Promise.all(
      Array.from({ length: 6 }, (_, i) => app.createOwner({ name: `Person ${i}`, email: `p${i}@example.com`, password: "a long password" })),
    );
    assert.equal(made.filter(Boolean).length, 1);
    assert.equal(await app.db.user.count(), 1);
  }
  // An owner from before owners had a fixed id closes setup too.
  await app.db.user.deleteMany();
  await app.db.user.create({ data: { name: "Old", email: "old@example.com", passwordHash: "x" } });
  assert.equal(await app.createOwner({ name: "New", email: "new@example.com", password: "a long password" }), null);
});

// ─── Google Drive ────────────────────────────────────────────────────────────

const MiB = 1024 * 1024;
const sha256 = (body: Buffer) => createHash("sha256").update(body).digest("hex");

/** A connected Drive, as the owner sets it up. */
async function driveStorage() {
  Object.assign(google, { account: "person-1", revoked: false, full: false, corrupt: false, breakPieces: 0, dropSessions: false });
  const { id } = await app.createStorage({
    name: "Drive", provider: "GDRIVE", endpoint: "", region: "", bucket: "Emanet backups", prefix: "", forcePathStyle: false,
    accessKeyId: "1-a.apps.googleusercontent.com", secretKey: "secret",
  });
  assert.deepEqual(await app.connectDrive(id, "code"), { ok: true, name: "Drive" });
  return id;
}

/** A backup to Drive, sent by the agent's own upload code; `beforeComplete` can meddle. */
async function driveBackup(policyId: string, size = MiB + 5) {
  const queued = await app.enqueueBackup(policyId, { trigger: "MANUAL", requireAgent: true });
  assert.ok(queued.ok, JSON.stringify(queued));
  assert.equal((await app.claimJob(serverId))?.id, queued.jobId);
  const body = randomBytes(size);
  const request = {
    size,
    sha256: sha256(body),
    partSize: 16 * MiB,
    partMd5s: [createHash("md5").update(body).digest("base64")],
    format: "sql.gz",
    encrypted: false,
  };
  const ask = async () => {
    const answer = await app.startUpload(serverId, queued.jobId, request);
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer;
  };
  const started = await ask();
  assert.deepEqual(started.parts, []);
  const dir = await mkdtemp(path.join(os.tmpdir(), "emanet-drive-"));
  const file = path.join(dir, "backup");
  await writeFile(file, body);
  const progress: number[] = [];
  const reporter = { signal: new AbortController().signal, progress: (done: number) => progress.push(done), log: () => undefined };
  const send = () =>
    app
      .uploadResumable({ file, size, pieceSize: MiB / 4, url: started.resumable!.url, renew: ask, reporter: reporter as never })
      .finally(() => rm(dir, { recursive: true, force: true }));
  const finish = () => app.completeUpload(serverId, queued.jobId, { parts: [] });
  const now = async () => ({
    job: await app.db.job.findUniqueOrThrow({ where: { id: queued.jobId } }),
    artifact: await app.db.artifact.findFirst({ where: { jobId: queued.jobId } }),
  });
  return { jobId: queued.jobId, body, send, finish, now, progress };
}

test("Google Drive: connected, tested, backed up to, and read back through the app", { skip }, async () => {
  const drive = await driveStorage();
  assert.deepEqual(await app.testStorage(drive), { ok: true });
  assert.deepEqual([...google.files.values()].filter((file) => !file.folder), [], "the test leaves nothing behind");

  const run = await driveBackup((await policy({ storageId: drive })).id);
  await run.send();
  assert.ok((await run.finish()).ok);
  assert.ok((await run.finish()).ok, "asking again is fine");
  const { job, artifact } = await run.now();
  assert.deepEqual([job.status, artifact?.status, artifact?.uploadId], ["SUCCEEDED", "VERIFIED", null]);
  const stored = google.files.get(artifact!.versionId!)!;
  assert.ok(stored.body.equals(run.body));
  assert.equal(google.files.get(stored.parents[0])?.name, "Emanet backups");
  assert.deepEqual(google.tokensOnSessions, [], "the agent's requests carry no Google token");

  // What a restore on an agent downloads, dropped halfway and picked up again.
  const queued = await restore(artifact!.id, { mode: "TEST" });
  assert.ok(queued.ok);
  const spec = await app.claimJob(serverId);
  assert.ok(spec?.kind === "RESTORE");
  assert.match(spec.download.url, /\/api\/files\//);
  assert.ok(!spec.download.url.includes(google.url));
  const token = spec.download.url.split("/").pop()!;
  const get = (headers = {}) => app.serveFile(token, new Request("http://app/", { headers }));
  const whole = await get();
  assert.equal(whole.status, 200);
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(run.body));
  const rest = await get({ range: "bytes=1000-" });
  assert.equal(rest.status, 206);
  assert.ok(Buffer.from(await rest.arrayBuffer()).equals(run.body.subarray(1000)));
});

test("Google Drive: download links run out, and can't be made up", { skip }, async () => {
  const request = new Request("http://app/");
  const old = (await app.fileLink("x", -1)).split("/").pop()!;
  const expired = await app.serveFile(old, request);
  assert.equal(expired.status, 403);
  assert.match(await expired.text(), /expired/, "what the agent looks for to ask again");
  assert.equal((await app.serveFile("nonsense", request)).status, 404);
  // A sign-in cookie is signed with the same key, and is still no link.
  const { SignJWT } = await import("jose");
  const session = await new SignJWT({ ver: 0 }).setProtectedHeader({ alg: "HS256" }).setSubject("x").setExpirationTime("1h").sign(new TextEncoder().encode(process.env.SESSION_SECRET));
  assert.equal((await app.serveFile(session, request)).status, 404);
  // An S3 backup isn't served this way.
  const artifact = await backup((await policy()).id);
  assert.equal((await app.serveFile((await app.fileLink(artifact.id, 60)).split("/").pop()!, request)).status, 404);
});

test("Google Drive: an upload goes on after broken pieces and a lost session", { skip, timeout: 60_000 }, async () => {
  const run = await driveBackup((await policy({ storageId: await driveStorage() })).id);
  google.breakPieces = 2;
  await run.send();
  assert.ok((await run.finish()).ok);

  const second = await driveBackup((await policy({ storageId: await driveStorage() })).id);
  google.dropSessions = true;
  await second.send();
  assert.ok((await second.finish()).ok);
  const { artifact } = await second.now();
  assert.ok(google.files.get(artifact!.versionId!)!.body.equals(second.body));
});

test("Google Drive: a damaged or unfinished upload is never a restore point", { skip, timeout: 60_000 }, async () => {
  const storage = await driveStorage();
  const damaged = await driveBackup((await policy({ storageId: storage })).id);
  google.corrupt = true;
  await damaged.send();
  const answer = await damaged.finish();
  assert.ok(!answer.ok && /SHA-256 differs/.test(answer.message));
  const { job, artifact } = await damaged.now();
  assert.deepEqual([job.status, artifact?.status], ["FAILED", "MISMATCH"]);
  assert.ok(!google.files.has(artifact!.versionId!), "removed from the Drive");

  const half = await driveBackup((await policy({ storageId: storage })).id);
  assert.equal((await half.finish()).ok, false);
  assert.deepEqual([(await half.now()).job.status, (await half.now()).artifact], ["FAILED", null]);
});

test("Google Drive: cancelling after the last byte leaves no file behind", { skip }, async () => {
  const run = await driveBackup((await policy({ storageId: await driveStorage() })).id);
  await run.send();
  const { artifact } = await run.now();
  assert.ok(google.files.has(artifact!.versionId!));
  await app.finishFailed(run.jobId, { error: "Cancelled.", canceled: true });
  assert.ok(!google.files.has(artifact!.versionId!));
  assert.equal((await run.now()).artifact, null);
});

test("Google Drive: old backups are deleted, lost ones noticed, and a lost sign-in blames no backup", { skip, timeout: 60_000 }, async () => {
  const storage = await driveStorage();
  const { id } = await policy({ storageId: storage, retentionMode: "COUNT", retentionValue: 1 });
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const run = await driveBackup(id, 1000);
    await run.send();
    assert.ok((await run.finish()).ok);
    ids.push((await run.now()).artifact!.versionId!);
  }

  // Signed out by Google: nothing may be marked deleted or missing.
  google.revoked = true;
  await app.db.storageConnection.update({ where: { id: storage }, data: { accessKeyId: "2-b.apps.googleusercontent.com", driveTokenEnc: app.sealSecret("gone") } });
  assert.equal((await app.applyRetention(id))?.deleted, 0);
  const checked = await app.checkPolicyBackups(id);
  assert.equal(checked.missing, 0);
  assert.match(checked.error ?? "", /Reconnect/);

  // Another account is refused while backups are stored; the first one is welcome back.
  google.revoked = false;
  google.account = "person-2";
  assert.deepEqual(await app.connectDrive(storage, "code"), { ok: false, error: "driveOtherAccount" });
  google.account = "person-1";
  assert.ok((await app.connectDrive(storage, "code")).ok);

  assert.equal((await app.applyRetention(id))?.deleted, 1);
  assert.deepEqual(ids.map((file) => google.files.has(file)), [false, true]);
  google.files.get(ids[1])!.trashed = true;
  assert.equal((await app.checkPolicyBackups(id)).missing, 1, "in the bin counts as gone");
  google.files.get(ids[1])!.trashed = false;
  assert.equal((await app.checkPolicyBackups(id)).ok, 1, "and is found again when it's put back");
});

test("Google Drive: what the form refuses", { skip }, async () => {
  const id = await driveStorage();
  const form = {
    name: "Drive", provider: "GDRIVE" as const, endpoint: "", region: "", bucket: "Emanet backups", prefix: "", forcePathStyle: false,
    accessKeyId: "2-b.apps.googleusercontent.com", secretKey: "secret",
  };
  const why = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? "accepted" : result.error);
  assert.equal(why(app.checkStorage({ ...form, accessKeyId: "nope" }, false)), "clientIdInvalid");
  assert.equal(why(app.checkStorage({ ...form, bucket: "a/b" }, false)), "folderInvalid");
  assert.equal(why(await app.updateStorage(id, { ...form, provider: "S3" })), "providerFixed");
  assert.equal(why(await app.updateStorage(id, { ...form, secretKey: "" })), "clientSecretRequired");
  const run = await driveBackup((await policy({ storageId: id })).id, 1000);
  await run.send();
  assert.ok((await run.finish()).ok);
  assert.equal(why(await app.updateStorage(id, form)), "clientInUse");
  // The permission left unticked on Google's page.
  google.scope = "openid";
  assert.deepEqual(await app.connectDrive(id, "code"), { ok: false, error: "driveDenied" });
  google.scope = "https://www.googleapis.com/auth/drive.file";

  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.5.2" } });
  const old = await app.enqueueBackup((await policy({ storageId: id })).id, { trigger: "MANUAL", requireAgent: true });
  assert.equal(why(old), "agentTooOldDrive");
  const scheduled = await app.enqueueBackup((await policy({ storageId: id })).id, { trigger: "SCHEDULE" });
  assert.ok(scheduled.ok);
  assert.equal(await app.claimJob(serverId), null);
  assert.match((await app.db.job.findUniqueOrThrow({ where: { id: scheduled.jobId } })).error ?? "", /can't upload to Google Drive; it needs 0\.6\.0/);
});

test("Google Drive: a full Drive says so", { skip, timeout: 60_000 }, async () => {
  const run = await driveBackup((await policy({ storageId: await driveStorage() })).id);
  google.full = true;
  await assert.rejects(run.send(), /Google Drive is full/);
  google.full = false;
  await app.finishFailed(run.jobId, { error: "full", retryable: false });
});

// ─── 0.1.1 ───────────────────────────────────────────────────────────────────

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const alertsOf = (kind: Prisma.NotificationWhereInput["kind"]) => app.db.notification.findMany({ where: { kind }, orderBy: { id: "asc" } });
/** Alerts are only queued when someone receives them. */
const withRecipient = () =>
  app.saveNotificationSettings({ to: ["owner@example.com"], onFailure: true, onSuccess: false, onOffline: true, onStorage: true, onSize: true, onDisk: true, weekly: true, locale: "en" });

test("an overdue policy is reported once, and again after a new backup", { skip }, async () => {
  await withRecipient();
  await app.db.backupPolicy.updateMany({ data: { paused: true } });
  const { id } = await policy({ watchedSince: new Date(Date.now() - 10 * DAY) });
  const mine = async () => (await alertsOf("BACKUP_OVERDUE")).filter((row) => (row.data as { policyId: string }).policyId === id).length;

  await app.flagOverduePolicies();
  await app.flagOverduePolicies();
  assert.equal(await mine(), 1);
  assert.ok((await app.getAlerts()).some((alert) => alert.kind === "policyStale" && alert.id === id));

  await backup(id);
  await app.flagOverduePolicies();
  assert.equal((await app.db.backupPolicy.findUniqueOrThrow({ where: { id } })).overdueNotifiedAt, null);
  assert.equal((await app.getAlerts()).some((alert) => alert.kind === "policyStale" && alert.id === id), false);
  await app.flagOverduePolicies(new Date(Date.now() + 5 * DAY));
  assert.equal(await mine(), 2);
});

test("a resumed policy isn't overdue for the time it was paused", { skip }, async () => {
  const { id } = await policy({ watchedSince: new Date(Date.now() - 90 * DAY) });
  const overdue = async () => (await app.overduePolicies()).some((row) => row.id === id);
  assert.equal(await overdue(), true);
  await app.setPaused(id, true);
  assert.equal(await overdue(), false);
  await app.setPaused(id, false);
  assert.equal(await overdue(), false);
});

test("the web app reports a stopped worker once, and that it's back", { skip }, async () => {
  await withRecipient();
  await policy();
  await app.db.notification.deleteMany();
  const now = new Date();
  const long = new Date(now.getTime() - HOUR);
  await app.markWorkerAlive(now);
  assert.equal(await app.checkWorker(long, now), "up");

  await app.markWorkerAlive(long);
  assert.equal(await app.checkWorker(new Date(now.getTime() - 60_000), now), "waiting", "just started looking, e.g. after a reboot");
  assert.deepEqual(await Promise.all([app.checkWorker(long, now), app.checkWorker(long, now)]), ["down", "down"]);
  assert.equal(await app.checkWorker(long, now), "down");
  const [alert, ...more] = await alertsOf("WORKER_DOWN");
  assert.equal(more.length, 0);
  // Handled by the web app itself (no mail server here, so it gave up).
  assert.equal(alert.status, "FAILED");

  await app.markWorkerAlive(now);
  assert.equal(await app.checkWorker(long, now), "up");
  assert.equal(await app.checkWorker(long, now), "up");
  assert.equal((await alertsOf("WORKER_UP")).length, 1);
});

test("history older than a year goes, except what stored backups need", { skip }, async () => {
  const old = new Date(Date.now() - 400 * DAY);
  const { id } = await policy();
  const kept = await backup(id);
  const deleted = await backup(id);
  const recent = await backup(id);
  for (const { jobId } of [kept, deleted]) await app.db.job.update({ where: { id: jobId! }, data: { createdAt: old, finishedAt: old } });
  await app.db.artifact.update({ where: { id: deleted.id }, data: { status: "DELETED", createdAt: old, deletedAt: old } });
  const entry = (action: string, at: Date) => app.db.auditEvent.create({ data: { actorType: "SYSTEM", action, at } });
  const [signin, edit, fresh] = [await entry("auth.signin", old), await entry("policy.update", old), await entry("auth.signin", new Date())];

  await app.pruneHistory();
  const jobs = await app.db.job.findMany({ where: { policyId: id }, select: { id: true } });
  assert.deepEqual(new Set(jobs.map((job) => job.id)), new Set([kept.jobId, recent.jobId]));
  assert.equal(await app.db.jobEvent.count({ where: { jobId: deleted.jobId! } }), 0);
  assert.ok(await app.db.artifact.findUnique({ where: { id: kept.id } }));
  const audit = await app.db.auditEvent.findMany({ where: { id: { in: [signin.id, edit.id, fresh.id] } }, select: { id: true } });
  assert.deepEqual(new Set(audit.map((row) => row.id)), new Set([edit.id, fresh.id]));
});

test("switching encryption during a backup doesn't fail it", { skip }, async () => {
  const { id } = await policy({ encrypt: false });
  const queued = await app.enqueueBackup(id, { trigger: "MANUAL" });
  assert.ok(queued.ok);
  assert.ok(await app.claimJob(serverId));
  await app.db.backupPolicy.update({ where: { id }, data: { encrypt: true, passphraseEnc: app.sealSecret("p") } });
  const send = (format: "sql.gz" | "sql.gz.enc") =>
    app.startUpload(serverId, queued.jobId, {
      size: 3,
      sha256: "a".repeat(64),
      partSize: 5 * 1024 * 1024,
      partMd5s: [createHash("md5").update("abc").digest("base64")],
      format,
      encrypted: format.endsWith(".enc"),
    });
  assert.equal((await send("sql.gz.enc")).ok, false, "not what the run was started with");
  assert.ok((await send("sql.gz")).ok);
});

// ─── Automatic test restores ─────────────────────────────────────────────────

test("a test restore runs by itself when the server is idle, and passes quietly", { skip }, async () => {
  await withRecipient();
  await app.db.backupPolicy.updateMany({ data: { paused: true } });
  const now = new Date();
  const { id } = await policy({ testEvery: "WEEKLY", nextTestAt: now, testDbUser: "tester", testDbPasswordEnc: app.sealSecret("pw"), nextRunAt: new Date(now.getTime() + 5 * HOUR) });
  const online = () => app.db.server.update({ where: { id: serverId }, data: { lastSeenAt: new Date() } });
  const state = () => app.db.backupPolicy.findUniqueOrThrow({ where: { id } });

  await online();
  assert.equal(await app.queueDueTests(), 0, "no backup yet");
  await backup(id);
  const newest = await backup(id);
  await app.db.server.update({ where: { id: serverId }, data: { lastSeenAt: new Date(now.getTime() - HOUR) } });
  assert.equal(await app.queueDueTests(), 0, "offline");
  await online();
  const soon = await policy({ nextRunAt: new Date(now.getTime() + 10 * 60_000) });
  assert.equal(await app.queueDueTests(), 0, "a backup is due soon");
  await app.db.backupPolicy.delete({ where: { id: soon.id } });

  assert.deepEqual(await Promise.all([app.queueDueTests(), app.queueDueTests()]).then((n) => n[0] + n[1]), 1, "queued once");
  assert.ok((await state()).nextTestAt!.getTime() > now.getTime() + 6 * DAY);
  const spec = await app.claimJob(serverId);
  assert.ok(spec?.kind === "RESTORE" && spec.target.type === "MYSQL");
  assert.deepEqual([spec.mode, spec.artifact.id, spec.target.user, spec.target.password, spec.target.database], ["TEST", newest.id, "tester", "pw", ""]);

  // A backup that comes due meanwhile waits for it instead of being skipped.
  const slot = new Date(Date.now() - 1000);
  await app.db.backupPolicy.update({ where: { id }, data: { nextRunAt: slot } });
  assert.deepEqual(await app.queueDueRuns(), { scheduled: 0, skipped: 0 });
  assert.equal((await state()).nextRunAt?.getTime(), slot.getTime());

  const mails = await app.db.notification.count();
  assert.ok((await app.restore.finishRestore(serverId, spec.id, { target: "emanet_test_x", items: 3, bytes: 9, details: ["Test restore passed: 3 tables."], safetyCopy: null })).ok);
  assert.equal(await app.db.notification.count(), mails, "no alert when it passes");
  assert.ok((await state()).lastTestedAt);
  assert.equal((await app.queueDueRuns()).scheduled, 1);
});

test("a failed test restore is alerted on, tried once more a day later, then at its usual time", { skip }, async () => {
  await withRecipient();
  await app.db.backupPolicy.updateMany({ data: { paused: true } });
  const { id } = await policy({ testEvery: "MONTHLY", nextTestAt: new Date() });
  await backup(id);
  await app.db.server.update({ where: { id: serverId }, data: { lastSeenAt: new Date() } });
  const fail = async () => {
    await app.db.backupPolicy.update({ where: { id }, data: { nextTestAt: new Date() } });
    assert.equal(await app.queueDueTests(), 1);
    const spec = await app.claimJob(serverId);
    assert.ok(spec?.kind === "RESTORE");
    await app.failJobFromAgent(serverId, spec.id, { error: "Access denied", stage: "RESTORE", retryable: false });
    const next = (await app.db.backupPolicy.findUniqueOrThrow({ where: { id } })).nextTestAt!;
    return { jobId: spec.id, days: Math.round((next.getTime() - Date.now()) / DAY) };
  };
  const first = await fail();
  const second = await fail();
  assert.deepEqual([first.days, second.days, (await fail()).days], [1, 30, 1]);

  const alert = (await alertsOf("RESTORE_FAILED")).find((row) => (row.data as { jobId: string }).jobId === first.jobId);
  assert.ok(alert);
  const { renderEmail } = await import("../../lib/server/emails");
  for (const locale of ["en", "ckb", "ar"] as const) {
    const email = renderEmail("RESTORE_FAILED", alert.data as never, { locale, timezone: "UTC", appUrl: "https://x.test" });
    assert.match(email.text, /Access denied/);
    assert.doesNotMatch(email.text, /\{\w+\}/);
  }
  assert.ok((await app.getAlerts()).some((row) => row.kind === "testFailed" && row.id === id));
});

test("the policy form: test restores and their account", { skip }, async () => {
  const input = {
    name: "Shop", serverId, storageId, extraStorageIds: [], sourceType: "MYSQL" as const, dbHost: "", dbPort: "", dbUser: "shop", dbPassword: "", dbName: "shop", allDatabases: false, dbExcludes: "", sourcePath: "", excludes: "",
    frequency: "DAILY" as const, time: "02:00", weekday: 0, monthDay: 1, cron: "", timezone: "UTC", compressionLevel: 6, encrypt: false,
    retentionMode: "DAYS" as const, retentionValue: 30, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, autoClean: false, testEvery: "WEEKLY" as const, testDbUser: "tester", testDbPassword: "pw",
  };
  const save = async (id: string | null, change: Partial<Parameters<App["checkPolicy"]>[0]> = {}) => {
    const checked = app.checkPolicy({ ...input, ...change });
    assert.ok(checked.ok);
    const saved = id ? await app.updatePolicy(id, checked.data) : await app.createPolicy(checked.data);
    assert.ok(saved.ok);
    return app.db.backupPolicy.findUniqueOrThrow({ where: { id: saved.policy.id } });
  };
  const made = await save(null);
  assert.ok(made.nextTestAt && made.testDbPasswordEnc);
  assert.ok(!("testDbPasswordEnc" in (await app.getPolicy(made.id))!), "the password never reaches a screen");
  assert.equal((await save(made.id, { testDbPassword: "" })).testDbPasswordEnc, made.testDbPasswordEnc, "kept");
  assert.equal((await save(made.id, { testDbUser: "root", testDbPassword: "" })).testDbPasswordEnc, null, "another user doesn't get the old password");
  await app.db.backupPolicy.update({ where: { id: made.id }, data: { lastTestedAt: new Date() } });
  assert.equal((await save(made.id, { testEvery: "OFF" })).nextTestAt, null);
  assert.ok((await save(made.id, { testEvery: "MONTHLY" })).nextTestAt!.getTime() > Date.now() + 29 * DAY, "tested lately");
});

test("alerts reach Slack and Telegram, and only the one that failed is retried", { skip }, async () => {
  const hello = { subject: "Hello", lines: ["Connected"], link: "http://localhost/en" };
  const token = `123456789:${"A".repeat(35)}`;
  await app.saveNotificationSettings({ to: [], onFailure: true, onSuccess: false, onOffline: true, onStorage: true, onSize: true, onDisk: true, weekly: true, locale: "en" });
  await app.db.notification.deleteMany();
  const stopped = { since: new Date().toISOString() } as never;
  await app.notify("WORKER_DOWN", stopped);
  assert.equal(await app.db.notification.count(), 0, "nobody receives it yet");

  await assert.rejects(app.connectSlack("https://hooks.slack.com/services/T0/B0/gone", hello, "Open"), /Slack 404: no_service/);
  assert.equal((await app.chatStatus()).slack, false, "a refused address isn't saved");
  chat.updates = [
    { message: { chat: { id: 1, first_name: "Stranger", username: "x" } } },
    { my_chat_member: { chat: { id: -100, title: "Ops" } } },
    { message: { chat: { id: 42, first_name: "Owner" } } },
    { message: { chat: { id: 42, first_name: "Owner" } } },
  ];
  assert.deepEqual(await app.findTelegramChats(token), {
    bot: "my_bot",
    chats: [{ id: "42", name: "Owner" }, { id: "-100", name: "Ops" }, { id: "1", name: "Stranger @x" }],
  });
  await Promise.all([
    app.connectSlack("https://hooks.slack.com/services/T0/B0/ok", hello, "Open"),
    app.connectTelegram(token, "42", hello, "Open"),
  ]);
  assert.deepEqual(await app.chatStatus(), { slack: true, telegram: { bot: "my_bot", chat: "Owner" } });
  const saved = JSON.stringify(await app.db.setting.findUnique({ where: { key: "chats" } }));
  assert.ok(!saved.includes("hooks.slack.com") && !saved.includes("AAAA"), "secrets are sealed");

  chat.slack.length = chat.telegram.length = 0;
  chat.refuse = "Forbidden: bot was blocked by the user";
  await app.notify("WORKER_DOWN", stopped);
  assert.deepEqual(await app.sendPendingNotifications(), { sent: 0, failed: 0, pushed: 0 });
  let [row] = await alertsOf("WORKER_DOWN");
  assert.equal(row.status, "PENDING");
  assert.deepEqual(row.delivered, ["slack"]);
  assert.match(row.lastError!, /^Telegram 403: Forbidden/);
  chat.refuse = "";
  assert.equal((await app.sendPendingNotifications(new Date(Date.now() + 2 * 60_000))).sent, 1);
  [row] = await alertsOf("WORKER_DOWN");
  assert.equal(row.status, "SENT");
  assert.equal(chat.slack.length, 1, "Slack got it once");
  assert.equal(chat.telegram.length, 1);
  assert.match(chat.slack[0].text, /worker has stopped/);

  await app.disconnectChat("slack");
  assert.deepEqual(await app.connectedChats(), ["telegram"]);
  await app.disconnectChat("telegram");
});

// ─── Early warnings ──────────────────────────────────────────────────────────

test("a backup much smaller than the ones before it is reported, once", { skip }, async () => {
  await withRecipient();
  const { id } = await policy();
  const mine = async () => (await alertsOf("BACKUP_SIZE")).filter((row) => jobIds.includes((row.data as { jobId: string }).jobId));
  const jobIds: string[] = [];
  /** A backup that weighs `size` by the time it is checked. */
  const sized = async (size: number) => {
    const run = await upload(id);
    jobIds.push(run.jobId);
    await run.finish();
    await app.db.artifact.updateMany({ where: { jobId: run.jobId }, data: { size: BigInt(size) } });
    return run.jobId;
  };
  // The real files are a few bytes: far smaller than these.
  for (let n = 0; n < 3; n++) await sized(50 * MiB);
  assert.equal((await mine()).length, 0, "nothing usual to compare with yet");
  // Deleted by the keep rule: still a size to compare with.
  await app.db.artifact.updateMany({ where: { policyId: id }, data: { status: "DELETED", deletedAt: new Date() } });

  const small = await upload(id);
  jobIds.push(small.jobId);
  assert.ok((await small.finish()).ok);
  assert.equal((await small.now()).job.status, "SUCCEEDED");
  let rows = await mine();
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...(rows[0].data as object), size: 0 }, { jobId: small.jobId, policyName: "Shop", serverName: `Server ${count}`, change: "SHRANK", size: 0, usual: 50 * MiB });
  assert.equal(await app.db.jobEvent.count({ where: { jobId: small.jobId, level: "WARN", message: { startsWith: "Unusual size" } } }), 1);

  await backup(id);
  rows = await mine();
  assert.equal(rows.length, 1, "the next one is just as small: no news");

  // Another database under the same policy has its own usual size.
  await app.db.artifact.updateMany({ where: { policyId: id }, data: { size: BigInt(50 * MiB) } });
  await app.db.backupPolicy.update({ where: { id }, data: { dbName: "blog" } });
  const other = await backup(id);
  assert.equal((await alertsOf("BACKUP_SIZE")).some((row) => (row.data as { jobId: string }).jobId === other.jobId), false);
});

test("after a far smaller backup nothing is deleted until the owner says it is fine", { skip }, async () => {
  const { id } = await policy({ retentionMode: "LATEST", autoClean: true });
  const good: string[] = [];
  for (let n = 0; n < 3; n++) {
    const { id: artifactId, jobId } = await backup(id);
    good.push(artifactId);
    await app.db.artifact.updateMany({ where: { jobId }, data: { size: BigInt(50 * MiB), createdAt: new Date(Date.now() - (5 - n) * HOUR), verifiedAt: new Date(Date.now() - (5 - n) * HOUR) } });
  }
  const standing = async () => (await app.db.artifact.findMany({ where: { policyId: id, status: "VERIFIED" }, orderBy: { createdAt: "asc" } })).map((row) => row.id);

  // Verified, but its size not looked at yet: auto-clean works as if it weren't there.
  const small = await backup(id);
  const holding = await app.db.backupPolicy.findUniqueOrThrow({ where: { id } });
  assert.equal(holding.cleanHoldJobId, small.jobId);
  await app.db.backupPolicy.update({ where: { id }, data: { cleanHoldAt: null } });
  await app.autoCleanAll();
  assert.deepEqual(await standing(), [good[2], small.id], "the last good one is still there");

  // On hold: neither auto-clean nor the button deletes, however long it takes.
  await app.db.backupPolicy.update({ where: { id }, data: { cleanHoldAt: holding.cleanHoldAt } });
  await app.autoCleanAll(new Date(Date.now() + 30 * 24 * HOUR));
  const refusedClean = await app.applyRetention(id);
  assert.deepEqual([refusedClean?.held, refusedClean?.deleted], [true, 0]);
  assert.deepEqual(await standing(), [good[2], small.id]);
  const stored = await app.storedBackups(id);
  assert.deepEqual([stored?.holds.map((hold) => [hold.jobId, hold.expired.count]), stored?.expiredCount], [[[small.jobId, 1]], 0]);
  assert.ok((await app.getAlerts()).some((alert) => alert.kind === "cleanHeld" && alert.id === id));
  assert.equal((await app.retentionSnapshot(id)).held, true);

  // An answer about an earlier backup doesn't lift this hold.
  await app.releaseHold(id, new Date(holding.cleanHoldAt!.getTime() - 1));
  assert.equal((await app.applyRetention(id))?.held, true);
  assert.equal(await app.releaseHold(id, holding.cleanHoldAt!), "Shop");
  assert.equal((await app.applyRetention(id))?.deleted, 1);
  assert.deepEqual(await standing(), [small.id]);
  assert.deepEqual((await app.storedBackups(id))?.holds, []);
});

test("daily, weekly and monthly: saved, previewed and deleted alike", { skip }, async () => {
  const { id } = await policy({ retentionMode: "TIERED", keepDaily: 2, keepWeekly: 2, keepMonthly: 2 });
  const days = ["2026-10-30", "2026-10-31", "2026-11-29", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"];
  for (const day of days) {
    const made = await backup(id);
    await app.db.artifact.update({ where: { id: made.id }, data: { createdAt: new Date(`${day}T02:00:00Z`) } });
  }
  const { copies, now } = await app.retentionSnapshot(id);
  const saved = await app.db.backupPolicy.findUniqueOrThrow({ where: { id } });
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const stay = previewRule(saved, [storageId], copies, now).items.filter((item) => !item.goes).map((item) => day(item.createdAt)).sort();
  assert.deepEqual(stay, ["2026-11-29", "2026-12-13", "2026-12-14", "2026-12-15"]);
  assert.equal((await app.storedBackups(id))?.expiredCount, 3);
  const before = s3.objects.size;
  assert.equal((await app.applyRetention(id))?.deleted, 3);
  assert.equal(s3.objects.size, before - 3, "gone from storage too");
  const left = await app.db.artifact.findMany({ where: { policyId: id, status: "VERIFIED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(left.map((row) => day(row.createdAt)), stay);

  const input = {
    name: "Shop", serverId, storageId, extraStorageIds: [], sourceType: "MYSQL" as const, dbHost: "", dbPort: "", dbUser: "shop", dbPassword: "", dbName: "shop", allDatabases: false, dbExcludes: "", sourcePath: "", excludes: "",
    frequency: "DAILY" as const, time: "02:00", weekday: 0, monthDay: 1, cron: "", timezone: "UTC", compressionLevel: 6, encrypt: false,
    retentionMode: "TIERED" as const, retentionValue: 30, keepDaily: 5, keepWeekly: 0, keepMonthly: 24, autoClean: false, testEvery: "OFF" as const, testDbUser: "", testDbPassword: "",
  };
  const ok = app.checkPolicy(input);
  assert.ok(ok.ok);
  await app.updatePolicy(id, ok.data);
  const { keepDaily, keepWeekly, keepMonthly } = (await app.getPolicy(id))!;
  assert.deepEqual([keepDaily, keepWeekly, keepMonthly], [5, 0, 24]);
  const none = app.checkPolicy({ ...input, keepDaily: 0 });
  assert.deepEqual(none, { ok: false, error: "retentionInvalid", field: "keepDaily" });
  const other = app.checkPolicy({ ...input, retentionMode: "DAYS", keepDaily: 0 });
  assert.ok(other.ok && other.data.keepDaily === 7, "not shown under another rule, so never an error there");
});

/** A policy for all databases, on a server whose agent is new enough. */
async function everything(data: Partial<Prisma.BackupPolicyUncheckedCreateInput> = {}) {
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.9.0", lastSeenAt: new Date() } });
  return policy({ name: "Everything", allDatabases: true, dbName: null, dbExcludes: ["test_*"], ...data });
}
/** One run: the agent lists `names`, then backs each of them up, but for those that `fail`. */
async function runAll(policyId: string, names: string[], fail: string[] = []) {
  const queued = await app.enqueueBackup(policyId, { trigger: "MANUAL", requireAgent: true });
  assert.ok(queued.ok);
  const list = await app.claimJob(serverId);
  assert.ok(list?.kind === "LIST" && list.id === queued.jobId && list.source.database === "");
  assert.ok((await app.finishList(serverId, list.id, { databases: names })).ok);
  const jobs = new Map<string, string>();
  for (let spec = await app.claimJob(serverId); spec; spec = await app.claimJob(serverId)) {
    assert.ok(spec.kind === "BACKUP" && spec.source.type === "MYSQL");
    jobs.set(spec.source.database, spec.id);
    if (fail.includes(spec.source.database)) await app.failJobFromAgent(serverId, spec.id, { error: "Table is broken", stage: "CREATE" });
    else assert.ok((await (await carry(spec.id)).finish()).ok);
  }
  return { listId: queued.jobId, jobs, list: await app.db.job.findUniqueOrThrow({ where: { id: queued.jobId } }) };
}
const about = async (kind: Parameters<typeof alertsOf>[0], name: string) =>
  (await alertsOf(kind)).map((row) => row.data as Record<string, unknown>).filter((data) => String(data.policyName).startsWith(name));

test("all databases: each gets its own backup, and one that fails doesn't stop the others", { skip }, async () => {
  await withRecipient();
  const { id, name } = await everything({ name: `Everything ${count}` });
  const run = await runAll(id, ["shop", "blog", "test_shop", "Shop", "my crm"], ["blog"]);
  assert.deepEqual([...run.jobs.keys()], ["shop", "blog", "Shop", "my crm"], "test_* is left out, upper and lower case differ");
  assert.deepEqual([run.list.status, run.list.batchStatus, run.list.error], ["SUCCEEDED", "FAILED", "1 of 4 databases failed: blog."]);
  assert.ok(run.list.finishedAt);

  const made = await app.db.artifact.findMany({ where: { policyId: id, status: "VERIFIED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(made.map((row) => row.database), ["shop", "Shop", "my crm"]);
  assert.match(made[2].objectKey, /\/my-crm\//);
  assert.equal(new Set(made.map((row) => row.objectKey)).size, 3);
  const point = await app.restore.getRestorePoint(made[0].id);
  assert.deepEqual([point?.source.name, point?.latest], ["shop", true]);
  assert.match((await app.restore.getRestorePoint(made[2].id))!.defaultTarget, /^my_crm_restored_/);
  assert.ok((await restore(made[0].id, { confirm: "shop" })).ok);
  const back = await app.claimJob(serverId);
  assert.ok(back?.kind === "RESTORE" && back.target.type === "MYSQL" && back.target.database === "shop");
  await app.finishFailed(back.id, { error: "stop", canceled: true });

  const [alert, ...more] = await about("BACKUP_FAILED", name);
  assert.equal(more.length, 0, "one alert for the whole run");
  assert.equal(alert.policyName, `${name} (blog)`);
  assert.match(String(alert.error), /blog: Table is broken/);
  const row = (await app.listJobs({ policyId: id, filter: "failed" })).jobs.find((job) => job.id === run.listId);
  assert.deepEqual([row?.status, row?.batch?.total, row?.batch?.succeeded, row?.batch?.failed], ["FAILED", 4, 3, 1]);
  assert.equal((await app.listJobs({ policyId: id, filter: "all" })).jobs.filter((job) => job.kind === "BACKUP").length, 0);
  assert.ok((await app.getAlerts()).some((one) => one.kind === "policyFailed" && one.id === id && one.jobId === run.listId));
});

test("all databases: a failed one is tried again alone, while the others go on", { skip }, async () => {
  const { id } = await everything();
  const queued = await app.enqueueBackup(id, { trigger: "SCHEDULE", scheduledFor: new Date() });
  assert.ok(queued.ok);
  await app.claimJob(serverId);
  await app.finishList(serverId, queued.jobId, { databases: ["a", "b"] });
  assert.ok((await app.finishList(serverId, queued.jobId, { databases: ["a", "b"] })).ok, "the same list again changes nothing");
  assert.equal(await app.db.job.count({ where: { parentId: queued.jobId } }), 2);
  const first = await app.claimJob(serverId);
  await app.failJobFromAgent(serverId, first!.id, { error: "Lost connection", stage: "CREATE" });
  const retry = await app.db.job.findFirstOrThrow({ where: { parentId: queued.jobId, trigger: "RETRY" } });
  assert.deepEqual([retry.database, retry.status, retry.attempt], ["a", "QUEUED", 2]);
  assert.deepEqual(await app.enqueueBackup(id, { trigger: "MANUAL" }).then((again) => again.ok), false, "no second run at the same time");
  const second = await app.claimJob(serverId);
  assert.ok((await (await carry(second!.id)).finish()).ok);
  const parent = () => app.db.job.findUniqueOrThrow({ where: { id: queued.jobId } });
  assert.equal((await parent()).batchStatus, "RUNNING", "waits for the retry");
  await app.db.job.update({ where: { id: retry.id }, data: { runAfter: new Date(0) } });
  await app.claimJob(serverId);
  assert.ok((await (await carry(retry.id)).finish()).ok);
  assert.equal((await parent()).batchStatus, "SUCCEEDED");
  assert.equal((await app.getJob(queued.jobId))?.batch?.items.length, 2, "an attempt isn't a database");

  // Stopping the run stops all of it.
  const next = await app.enqueueBackup(id, { trigger: "MANUAL" });
  assert.ok(next.ok);
  await app.claimJob(serverId);
  await app.finishList(serverId, next.jobId, { databases: ["a", "b"] });
  assert.ok((await app.cancelJob(next.jobId)).ok);
  assert.equal(await app.claimJob(serverId), null);
  assert.equal((await app.db.job.findUniqueOrThrow({ where: { id: next.jobId } })).batchStatus, "CANCELED");
  assert.ok((await app.enqueueBackup(id, { trigger: "MANUAL" })).ok, "and the next can start");
});

test("all databases: the keep rule, the size check and its hold are per database", { skip }, async () => {
  const { id } = await everything({ retentionMode: "LATEST" });
  for (let n = 0; n < 3; n++) {
    await runAll(id, ["big", "tiny"]);
    const age = new Date(Date.now() - (5 - n) * HOUR);
    for (const [database, size] of [["big", 50 * MiB], ["tiny", 100]] as const) {
      const newest = await app.db.artifact.findFirstOrThrow({ where: { policyId: id, database }, orderBy: { createdAt: "desc" } });
      await app.db.artifact.update({ where: { id: newest.id }, data: { size: BigInt(size), createdAt: age, verifiedAt: age } });
    }
  }
  const small = await runAll(id, ["big", "tiny"]);
  const held = await app.db.policyDatabase.findMany({ where: { policyId: id }, orderBy: { name: "asc" } });
  assert.deepEqual(held.map((row) => [row.name, row.cleanHoldJobId]), [["big", small.jobs.get("big")], ["tiny", null]]);
  assert.equal((await app.db.backupPolicy.findUniqueOrThrow({ where: { id } })).cleanHoldAt, null);
  const { copies, now } = await app.retentionSnapshot(id);
  const saved = await app.db.backupPolicy.findUniqueOrThrow({ where: { id } });
  assert.equal(previewRule(saved, [storageId], copies, now).goes, 6);
  const stored = await app.storedBackups(id);
  assert.deepEqual([stored?.expiredCount, stored?.holds.map((hold) => [hold.database, hold.expired.count])], [3, [["big", 3]]]);
  assert.equal(stored?.items.filter((item) => item.latest).length, 2);

  assert.equal((await app.applyRetention(id))?.deleted, 3, "only tiny's");
  const left = async (database: string) => app.db.artifact.count({ where: { policyId: id, database, status: "VERIFIED" } });
  assert.deepEqual([await left("big"), await left("tiny")], [4, 1]);
  await app.releaseHold(id, new Date(), "big");
  assert.equal((await app.applyRetention(id))?.deleted, 3);
  assert.deepEqual([await left("big"), await left("tiny")], [1, 1]);
});

test("all databases: one that disappears is reported once, and keeps its backups until the owner decides", { skip }, async () => {
  await withRecipient();
  const { id, name } = await everything({ name: `Vanish ${count}`, retentionMode: "LATEST" });
  await runAll(id, ["shop", "blog"]);
  await runAll(id, ["shop", "blog"]);
  await runAll(id, ["shop"]);
  await runAll(id, ["shop"]);
  const alerts = await about("DATABASE_GONE", name);
  assert.deepEqual(alerts.map((data) => data.databases), [["blog"]]);
  const { renderEmail } = await import("../../lib/server/emails");
  for (const locale of ["en", "ckb", "ar"] as const) {
    const email = renderEmail("DATABASE_GONE", alerts[0] as never, { locale, timezone: "UTC", appUrl: "https://x.test" });
    assert.match(email.text, /blog/);
    assert.doesNotMatch(email.text, /\{\w+\}/);
  }
  assert.ok((await app.getAlerts()).some((one) => one.kind === "databaseGone" && one.id === id));
  await app.applyRetention(id);
  const left = (database: string) => app.db.artifact.count({ where: { policyId: id, database, status: "VERIFIED" } });
  assert.deepEqual([await left("shop"), await left("blog")], [1, 2], "the rule leaves the missing one alone");

  assert.equal(await app.dropDatabase(id, "shop"), null, "still backed up");
  const before = s3.objects.size;
  assert.equal((await app.dropDatabase(id, "blog"))?.deleted, 2);
  assert.equal(s3.objects.size, before - 2);
  assert.deepEqual((await app.policyDatabases(id)).map((row) => row.name), ["shop"]);
  assert.equal((await app.getAlerts()).some((one) => one.kind === "databaseGone" && one.id === id), false);

  // Nothing listed at all is a failure, not a server without databases.
  const empty = await app.enqueueBackup(id, { trigger: "MANUAL" });
  assert.ok(empty.ok);
  await app.claimJob(serverId);
  await app.finishList(serverId, empty.jobId, { databases: [] });
  assert.equal((await app.db.job.findUniqueOrThrow({ where: { id: empty.jobId } })).status, "FAILED");
  assert.equal((await app.policyDatabases(id))[0].state, "COVERED");
});

test("all databases: test restores go through them one after the other", { skip }, async () => {
  const { id } = await everything({ testEvery: "WEEKLY", nextTestAt: new Date(Date.now() - 2 * DAY) });
  await runAll(id, ["a", "b"]);
  const tested: Array<string | null> = [];
  for (let n = 0; n < 3; n++) {
    await app.queueDueTests();
    const job = await app.db.job.findFirst({ where: { policyId: id, kind: "RESTORE", status: "QUEUED" } });
    if (!job) break;
    tested.push(job.database);
    await app.claimJob(serverId);
    assert.ok((await app.restore.finishRestore(serverId, job.id, { target: "x", items: 1, bytes: 1, details: [], safetyCopy: null })).ok);
  }
  assert.deepEqual(tested, ["a", "b"]);
  const rows = await app.policyDatabases(id);
  assert.ok(rows.every((row) => row.lastTestedAt));
  assert.ok((await app.db.backupPolicy.findUniqueOrThrow({ where: { id } })).nextTestAt!.getTime() > Date.now() + 6 * DAY);
});

test("all databases: switched on for a policy that had one, and back", { skip }, async () => {
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.9.0" } });
  const input = {
    name: "Switch", serverId, storageId, extraStorageIds: [], sourceType: "MYSQL" as const, dbHost: "", dbPort: "", dbUser: "shop", dbPassword: "", dbName: "shop", allDatabases: false, dbExcludes: "", sourcePath: "", excludes: "",
    frequency: "DAILY" as const, time: "02:00", weekday: 0, monthDay: 1, cron: "", timezone: "UTC", compressionLevel: 6, encrypt: false,
    retentionMode: "COUNT" as const, retentionValue: 2, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, autoClean: false, testEvery: "OFF" as const, testDbUser: "", testDbPassword: "",
  };
  const save = async (id: string | null, change: Partial<typeof input>) => {
    const checked = app.checkPolicy({ ...input, ...change });
    assert.ok(checked.ok);
    const saved = id ? await app.updatePolicy(id, checked.data) : await app.createPolicy(checked.data);
    assert.ok(saved.ok);
    return saved.policy.id;
  };
  const id = await save(null, {});
  await backup(id);
  await save(id, { allDatabases: true, dbExcludes: "test_*\n\n test_* " });
  assert.deepEqual((await app.getPolicy(id))?.dbExcludes, ["test_*"]);
  await runAll(id, ["shop", "blog"]);
  assert.deepEqual((await app.policyDatabases(id)).map((row) => [row.name, row.count, row.state]), [["blog", 1, "COVERED"], ["shop", 2, "COVERED"]]);
  const [point] = await app.restore.restorePoints({ policyId: id, database: "shop" });
  assert.deepEqual([point.count, point.artifacts.length, point.databases.length], [2, 2, 2]);
  assert.equal((await app.restore.restorePoints({ policyId: id }))[0].artifacts.length, 0);

  await save(id, {});
  await backup(id);
  assert.deepEqual((await app.policyDatabases(id)).map((row) => [row.name, row.count, row.state]), [["blog", 1, "LEFT_OUT"]]);
  assert.equal((await app.applyRetention(id))?.deleted, 1, "shop's three count together again");
  assert.deepEqual(app.checkPolicy({ ...input, allDatabases: true, dbExcludes: "x".repeat(65) }), { ok: false, error: "dbExcludesInvalid", field: "dbExcludes" });
  assert.ok(app.checkPolicy({ ...input, sourceType: "DIRECTORY", sourcePath: "/srv", allDatabases: true } as never).ok);
});

test("all databases: an old agent says so, and the policy can be deleted with its runs", { skip }, async () => {
  const { id } = await everything();
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.8.0" } });
  assert.deepEqual(await app.enqueueBackup(id, { trigger: "MANUAL", requireAgent: true }), { ok: false, error: "agentTooOldAll" });
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.9.0" } });
  await runAll(id, ["a", "b"]);
  await app.db.artifact.updateMany({ where: { policyId: id }, data: { status: "DELETED" } });
  assert.ok((await app.deletePolicy(id)).ok);
  assert.equal(await app.db.job.count({ where: { policyId: id } }), 0);
});

test("an almost full disk is reported once, and again after there was room", { skip }, async () => {
  await withRecipient();
  const mine = async () => (await alertsOf("DISK_LOW")).filter((row) => (row.data as { serverId: string }).serverId === serverId).length;
  const credential = await app.db.agentCredential.findFirstOrThrow({ where: { serverId } });
  const beat = (free: unknown, total: unknown = 50 * 1024 * MiB) =>
    app.recordHeartbeat({ serverId, serverName: "x", credentialId: credential.id }, { hostname: "h", os: "o", arch: "a", agentVersion: "0.8.0", diskFreeBytes: free, diskTotalBytes: total } as never, null);
  const listed = async () => (await app.getAlerts()).some((alert) => alert.kind === "diskLow" && alert.id === serverId);

  await beat(6 * 1024 * MiB);
  await app.flagLowDisks();
  assert.equal(await mine(), 0);

  // While a backup runs its own file takes the room, and it is given back after.
  await beat(4 * 1024 * MiB);
  const run = await upload((await policy()).id);
  await app.flagLowDisks();
  assert.equal(await mine(), 0, "running");
  await run.finish();
  await app.flagLowDisks();
  assert.equal(await mine(), 0, "just finished");
  await app.db.job.updateMany({ where: { serverId }, data: { finishedAt: new Date(Date.now() - HOUR) } });

  await Promise.all([app.flagLowDisks(), app.flagLowDisks()]);
  await app.flagLowDisks();
  assert.equal(await mine(), 1);
  assert.equal(await listed(), true);

  await beat(5.5 * 1024 * MiB);
  await app.flagLowDisks();
  assert.equal(await listed(), true, "barely over the limit isn't room yet");
  await beat(20 * 1024 * MiB);
  await app.flagLowDisks();
  assert.equal(await listed(), false);
  await beat(1024 * MiB);
  await app.flagLowDisks();
  assert.equal(await mine(), 2);

  // An older agent says how much is free, not of how much; nonsense is dropped.
  await beat(30 * 1024 * MiB, null);
  assert.equal((await app.db.server.findUniqueOrThrow({ where: { id: serverId } })).diskTotalBytes, null);
  await beat("a lot", -5);
  const { diskFreeBytes, diskTotalBytes } = await app.db.server.findUniqueOrThrow({ where: { id: serverId } });
  assert.deepEqual([diskFreeBytes, diskTotalBytes], [null, null]);
});

test("the weekly summary goes out once a week, with the week's numbers", { skip }, async () => {
  await withRecipient();
  await app.setTimezone("UTC");
  await app.db.setting.deleteMany({ where: { key: "summary.weekly" } });
  // From an earlier run on the same database.
  await app.db.job.deleteMany({ where: { finishedAt: { gte: new Date("2031-01-01T00:00:00Z") } } });
  await app.db.notification.deleteMany({ where: { kind: "WEEKLY_SUMMARY" } });
  const sent = () => alertsOf("WEEKLY_SUMMARY");
  const wednesday = new Date("2031-01-08T12:00:00Z");
  const monday = new Date("2031-01-13T08:00:10Z");
  assert.equal(await app.queueWeeklySummary(wednesday), 0, "nothing right after an update");
  assert.equal(await app.queueWeeklySummary(new Date("2031-01-13T07:59:00Z")), 0);

  const { id } = await policy({ name: "Weekly" });
  const at = (iso: string) => new Date(iso);
  const run = (status: "SUCCEEDED" | "FAILED" | "CANCELED", finishedAt: Date, scheduledFor: Date | null = null, more: object = {}) =>
    app.db.job.create({ data: { kind: "BACKUP", trigger: "SCHEDULE", status, policyId: id, serverId, finishedAt, scheduledFor, ...more } });
  const slot = at("2031-01-09T02:00:00Z");
  await run("FAILED", at("2031-01-09T02:01:00Z"), slot);
  await run("SUCCEEDED", at("2031-01-09T02:10:00Z"), slot); // the retry
  await run("FAILED", at("2031-01-10T02:01:00Z"), at("2031-01-10T02:00:00Z"));
  await run("FAILED", at("2031-01-10T02:10:00Z"), at("2031-01-10T02:00:00Z"));
  await run("SUCCEEDED", at("2031-01-11T10:00:00Z"));
  await run("CANCELED", at("2031-01-11T11:00:00Z"));
  await run("SUCCEEDED", at("2031-01-13T08:00:05Z")); // next week's
  await run("SUCCEEDED", at("2031-01-12T03:00:00Z"), null, { kind: "RESTORE", restoreMode: "TEST" });
  await run("SUCCEEDED", at("2031-01-12T04:00:00Z"), null, { kind: "RESTORE", restoreMode: "NEW_TARGET" });

  const queued = await Promise.all([app.queueWeeklySummary(monday), app.queueWeeklySummary(monday)]);
  assert.equal(queued[0] + queued[1], 1, "two workers, one summary");
  assert.equal(await app.queueWeeklySummary(new Date(monday.getTime() + HOUR)), 0);
  const [row, ...more] = await sent();
  assert.equal(more.length, 0);
  const data = row.data as Record<string, unknown>;
  assert.deepEqual([data.succeeded, data.failed, data.failedPolicies, data.testsPassed, data.testsFailed], [2, 1, ["Weekly"], 1, 0]);

  // A new time zone moves Monday 08:00 by hours: that isn't a new week.
  await app.setTimezone("America/New_York");
  assert.equal(await app.queueWeeklySummary(at("2031-01-13T20:00:00Z")), 0);
  assert.equal(await app.queueWeeklySummary(at("2031-01-20T14:00:00Z")), 1);
  await app.setTimezone("UTC");

  // Switched off, a week passes without one, and none is saved up.
  await app.saveNotificationSettings({ ...(await app.getNotificationSettings()), weekly: false });
  await app.queueWeeklySummary(at("2031-01-27T09:00:00Z"));
  await withRecipient();
  assert.equal(await app.queueWeeklySummary(at("2031-01-28T09:00:00Z")), 0);
  assert.equal((await sent()).length, 2);
});

// ─── Two storages ────────────────────────────────────────────────────────────

/** A second bucket on its own "provider", and a policy that uses both; its agent is up to date and online. */
async function twoStorages(data: Partial<Prisma.BackupPolicyUncheckedCreateInput> = {}) {
  await app.db.backupPolicy.updateMany({ data: { paused: true } });
  const other = await startFakeS3();
  others.push(other);
  const { id: second } = await app.db.storageConnection.create({
    data: { name: "Second", provider: "OTHER", endpoint: other.url, region: "us-east-1", bucket: "good", prefix: "copies/", forcePathStyle: true, accessKeyId: "k", secretKeyEnc: app.sealSecret("s"), status: "OK" },
  });
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.7.0", lastSeenAt: new Date() } });
  const { id } = await policy({ extraStorages: { create: { storageId: second, position: 1 } }, ...data });
  return { id, second, other };
}

/** What an agent does with one storage of a run: ask, send, complete. */
async function sendTo(jobId: string, target: string | undefined, body: Buffer, more?: boolean) {
  const md5 = createHash("md5").update(body).digest("base64");
  const started = await app.startUpload(serverId, jobId, { size: body.length, sha256: sha256(body), partSize: 5 * MiB, partMd5s: [md5], format: "sql.gz", encrypted: false, storageId: target });
  if (!started.ok) return started;
  const put = await fetch(started.parts[0].url, { method: "PUT", body: new Uint8Array(body), headers: { "Content-MD5": md5 } });
  return app.completeUpload(serverId, jobId, { parts: [{ partNumber: 1, etag: put.headers.get("etag")! }], storageId: target, more });
}
const start = async (policyId: string) => {
  const queued = await app.enqueueBackup(policyId, { trigger: "MANUAL" });
  assert.ok(queued.ok, JSON.stringify(queued));
  const spec = await app.claimJob(serverId);
  assert.ok(spec?.kind === "BACKUP" && spec.id === queued.jobId);
  return spec;
};
const jobOf = (id: string) => app.db.job.findUniqueOrThrow({ where: { id } });
const copiesOf = (jobId: string) => app.db.artifact.findMany({ where: { jobId }, orderBy: { storageId: "asc" } });

test("two storages: one run fills both, and they count as one backup", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const spec = await start(id);
  assert.deepEqual(spec.storages?.map((s) => s.id), [storageId, second]);
  const body = randomBytes(1000);
  assert.ok((await sendTo(spec.id, storageId, body, true)).ok);
  assert.equal((await jobOf(spec.id)).status, "RUNNING", "the second is still to come");
  assert.equal((await sendTo(spec.id, "elsewhere", body)).ok, false, "only the storages of this run");
  assert.ok((await sendTo(spec.id, second, body)).ok);
  assert.equal((await jobOf(spec.id)).status, "SUCCEEDED");
  const copies = await copiesOf(spec.id);
  assert.deepEqual(copies.map((copy) => copy.status), ["VERIFIED", "VERIFIED"]);
  assert.equal(copies[0].createdAt.getTime(), copies[1].createdAt.getTime());
  assert.deepEqual([...other.objects.values()].map((object) => sha256(object.body)), [sha256(body)]);

  const stored = await app.storedBackups(id);
  assert.deepEqual([stored?.count, stored?.items.length, stored?.items[0].copies.length, stored?.bytes], [1, 1, 2, 2000]);
  const [points] = await app.restore.restorePoints({ policyId: id });
  assert.deepEqual([points.count, points.artifacts.length], [1, 1]);
  assert.equal((await app.restore.getRestorePoint(copies[0].id))?.otherCopies[0].id, copies[1].id);
  assert.equal(await app.queueMissingCopies(), 0, "nothing to copy");
  assert.deepEqual(await app.deleteStorage(second), { ok: false, error: "storageInUse" });
  await other.close();
});

test("two storages: when one refuses, the backup counts and only the copy is made again", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const spec = await start(id);
  const body = randomBytes(1000);
  await app.db.storageConnection.update({ where: { id: second }, data: { bucket: "typo" } });
  assert.ok((await sendTo(spec.id, storageId, body, true)).ok);
  assert.equal((await sendTo(spec.id, second, body)).ok, false);
  await app.failJobFromAgent(serverId, spec.id, { error: "Second: NoSuchBucket", stage: "TRANSFER" });
  assert.equal((await jobOf(spec.id)).status, "SUCCEEDED");
  assert.equal(await app.db.job.count({ where: { policyId: id } }), 1, "the backup itself isn't repeated");
  assert.equal((await app.getAlerts()).some((alert) => alert.kind === "copyMissing" && alert.id === id), false, "too soon");
  assert.ok((await app.getAlerts(new Date(Date.now() + 7 * HOUR))).some((alert) => alert.kind === "copyMissing" && alert.id === id));

  await app.db.storageConnection.update({ where: { id: second }, data: { status: "FAILED" } });
  assert.equal(await app.queueMissingCopies(), 0, "not to a storage that's failing");
  await app.db.storageConnection.update({ where: { id: second }, data: { status: "OK", bucket: "good" } });
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.6.1" } });
  assert.equal(await app.queueMissingCopies(), 0, "the agent is too old");
  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.7.0" } });

  // Three tries, further and further apart, then one alert.
  await withRecipient();
  await app.db.notification.deleteMany({ where: { kind: "COPY_FAILED" } });
  let now = Date.now();
  for (const wait of [0, 16 * 60_000, 3 * HOUR]) {
    if (wait) assert.equal(await app.queueMissingCopies(new Date(now + 60_000)), 0, "it waits first");
    now += wait;
    await app.db.server.update({ where: { id: serverId }, data: { lastSeenAt: new Date(now) } });
    const both = await Promise.all([app.queueMissingCopies(new Date(now)), app.queueMissingCopies(new Date(now))]);
    assert.equal(both[0] + both[1], 1);
    const copy = await app.claimJob(serverId);
    assert.ok(copy?.kind === "COPY" && copy.to.id === second && copy.artifact.sha256 === sha256(body));
    assert.equal((await alertsOf("COPY_FAILED")).length, 0);
    assert.equal((await sendTo(copy.id, second, randomBytes(1000))).ok, false, "another file isn't a copy");
    await app.failJobFromAgent(serverId, copy.id, { error: "HTTP 503", stage: "TRANSFER" });
  }
  assert.equal(await app.queueMissingCopies(new Date(now + 60_000)), 0, "enough tries");
  const [alert] = await alertsOf("COPY_FAILED");
  const { renderEmail } = await import("../../lib/server/emails");
  for (const locale of ["en", "ckb", "ar"] as const) {
    const email = renderEmail("COPY_FAILED", alert.data as never, { locale, timezone: "UTC", appUrl: "https://x.test" });
    assert.match(email.text, /Second/);
    assert.doesNotMatch(email.text, /\{\w+\}/);
  }
  await other.close();
});

test("two storages: the first one failing doesn't stop the second, and a cancel keeps what is safe", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const spec = await start(id);
  const body = randomBytes(1000);
  // The first upload starts, and never finishes.
  const md5 = createHash("md5").update(body).digest("base64");
  assert.ok((await app.startUpload(serverId, spec.id, { size: 1000, sha256: sha256(body), partSize: 5 * MiB, partMd5s: [md5], format: "sql.gz", encrypted: false, storageId })).ok);
  assert.ok((await sendTo(spec.id, second, body)).ok);
  assert.deepEqual((await copiesOf(spec.id)).map((copy) => copy.storageId), [second], "the unfinished one is dropped");
  assert.equal(await app.queueMissingCopies(), 1, "and copied from the second");
  const copy = await app.claimJob(serverId);
  assert.ok(copy?.kind === "COPY" && copy.to.id === storageId);
  await app.failJobFromAgent(serverId, copy.id, { error: "x" });

  const next = await start(id);
  assert.ok((await sendTo(next.id, storageId, body, true)).ok);
  await app.cancelJob(next.id);
  await app.failJobFromAgent(serverId, next.id, { error: "Cancelled by the owner.", canceled: true });
  assert.equal((await jobOf(next.id)).status, "SUCCEEDED");
  assert.deepEqual((await copiesOf(next.id)).map((row) => row.status), ["VERIFIED"]);
  assert.equal(await app.queueMissingCopies(), 0, "the owner didn't want it");

  const both = await start(id);
  await app.failJobFromAgent(serverId, both.id, { error: "disk full" });
  assert.equal((await jobOf(both.id)).status, "FAILED", "no copy at all is a failed backup");
  await other.close();
});

test("two storages: the keep rule counts backups, and never empties a storage", { skip }, async () => {
  const { id, second, other } = await twoStorages({ retentionMode: "COUNT", retentionValue: 2 });
  const runs: string[] = [];
  for (let n = 0; n < 4; n++) {
    const spec = await start(id);
    const last = n === 3;
    const body = randomBytes(100);
    assert.ok((await sendTo(spec.id, storageId, body, !last)).ok);
    if (!last) assert.ok((await sendTo(spec.id, second, body)).ok);
    runs.push(spec.id);
    await app.db.artifact.updateMany({ where: { jobId: spec.id }, data: { createdAt: new Date(Date.now() - (10 - n) * HOUR) } });
  }
  const stored = await app.storedBackups(id);
  assert.deepEqual([stored?.count, stored?.expiredCount, stored?.expiredBytes], [4, 2, 400]);
  // The second storage is out of order: the first is cleaned all the same.
  other.failDeletes = 100;
  const partly = await app.applyRetention(id);
  assert.deepEqual([partly?.deleted, partly?.failed, partly?.freedBytes], [0, 2, 200]);
  other.failDeletes = 0;
  assert.deepEqual([(await app.applyRetention(id))?.freedBytes, other.objects.size], [200, 1]);
  assert.deepEqual((await Promise.all(runs.map(copiesOf))).map((copies) => copies.filter((copy) => copy.status === "VERIFIED").length), [0, 0, 2, 1]);

  // "Only the latest": the second storage keeps its own newest until it has the latest.
  await app.db.backupPolicy.update({ where: { id }, data: { retentionMode: "LATEST" } });
  await app.applyRetention(id);
  assert.deepEqual((await copiesOf(runs[2])).filter((copy) => copy.status === "VERIFIED").map((copy) => copy.storageId), [second]);
  await other.close();
});

test("two storages: the form refuses the same place twice, and an old agent fills the first", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const same = await app.db.storageConnection.create({
    data: { name: "Same", provider: "OTHER", endpoint: `${s3.url}/`, region: "x", bucket: "good", accessKeyId: "k", secretKeyEnc: app.sealSecret("s") },
  });
  const input = {
    name: "Shop", serverId, storageId, extraStorageIds: [same.id], sourceType: "MYSQL" as const, dbHost: "", dbPort: "", dbUser: "shop", dbPassword: "", dbName: "shop", allDatabases: false, dbExcludes: "", sourcePath: "", excludes: "",
    frequency: "DAILY" as const, time: "02:00", weekday: 0, monthDay: 1, cron: "", timezone: "UTC", compressionLevel: 6, encrypt: false,
    retentionMode: "DAYS" as const, retentionValue: 30, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, autoClean: false, testEvery: "OFF" as const, testDbUser: "", testDbPassword: "",
  };
  assert.deepEqual(app.checkPolicy({ ...input, extraStorageIds: [second, storageId] }), { ok: false, error: "sameStorage", field: "extraStorageIds.1" });
  const checked = app.checkPolicy(input);
  assert.ok(checked.ok);
  assert.deepEqual(await app.createPolicy(checked.data), { ok: false, error: "sameStorage", field: "extraStorageIds.0" });
  assert.deepEqual(app.checkPolicy({ ...input, extraStorageIds: [second, second] }), { ok: false, error: "sameStorage", field: "extraStorageIds.1" });
  assert.equal(app.checkPolicy({ ...input, extraStorageIds: ["a", "b", "c", "d", "e"] }).ok, false, "five at most, the main one included");
  const third = await app.db.storageConnection.create({
    data: { name: "Third", provider: "OTHER", endpoint: "https://third.test", region: "x", bucket: "good", accessKeyId: "k", secretKeyEnc: app.sealSecret("s"), status: "OK" },
  });
  const saved = async (extraStorageIds: string[]) => {
    assert.ok((await app.updatePolicy(id, { ...checked.data, extraStorageIds })).ok);
    return (await app.getPolicy(id))!.storages.map((storage) => storage.id);
  };
  assert.deepEqual(await saved([third.id, second]), [storageId, third.id, second], "in the order chosen");
  assert.deepEqual(await app.deleteStorage(third.id), { ok: false, error: "storageInUse" });
  assert.deepEqual(await saved([second]), [storageId, second]);
  assert.ok((await app.deleteStorage(third.id)).ok, "free again");

  await app.db.server.update({ where: { id: serverId }, data: { agentVersion: "0.6.1" } });
  await backup(id);
  assert.equal((await app.storedBackups(id))?.items[0].copies.length, 1);
  await other.close();
});

test("two storages, with the real agent: a run with one storage down, then the copy", { skip }, async () => {
  const { id, second, other } = await twoStorages({ sourceType: "DIRECTORY", sourcePath: "x" });
  const dir = await mkdtemp(path.join(os.tmpdir(), "emanet-two-"));
  await writeFile(path.join(dir, "hello.txt"), "hello");
  await app.db.backupPolicy.update({ where: { id }, data: { sourcePath: dir } });
  // The app's agent API, as the routes serve it.
  const http = await import("node:http");
  const api = http.createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const [, jobId, call] = /jobs\/([^/]+)\/(\w+)$/.exec(request.url!)!;
    const body = JSON.parse(text || "{}");
    const calls = { events: app.recordJobEvents, upload: app.startUpload, complete: app.completeUpload, fail: app.failJobFromAgent, download: app.restore.freshDownload } as Record<string, (...args: never[]) => Promise<{ ok: boolean; status?: unknown }>>;
    const reply = await calls[call](serverId as never, jobId as never, body as never);
    response.writeHead(reply.ok ? 200 : (reply.status as number)).end(JSON.stringify(reply));
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const { Api } = await import("../../agent/src/api");
  const { Reporter } = await import("../../agent/src/reporter");
  const agent = new Api(`http://127.0.0.1:${(api.address() as { port: number }).port}`, "token");
  const PATH = process.env.PATH;
  // Git for Windows' tar reads "C:" as a host name; Windows' own doesn't.
  if (process.platform === "win32") process.env.PATH = `C:\\Windows\\System32;${PATH}`;
  try {
    const work = path.join(dir, "..", `${path.basename(dir)}-work`);
    await app.db.storageConnection.update({ where: { id: storageId }, data: { bucket: "typo" } });
    const spec = await start(id);
    await (await import("../../agent/src/backup")).runBackup(agent, spec, work, new Reporter(agent, spec.id));
    assert.equal((await jobOf(spec.id)).status, "SUCCEEDED");
    const [only, ...none] = await copiesOf(spec.id);
    assert.deepEqual([only.storageId, only.status, none.length], [second, "VERIFIED", 0]);

    await app.db.storageConnection.update({ where: { id: storageId }, data: { bucket: "good" } });
    assert.equal(await app.queueMissingCopies(), 1);
    const copy = await app.claimJob(serverId);
    assert.ok(copy?.kind === "COPY");
    await (await import("../../agent/src/copy")).runCopy(agent, copy, work, new Reporter(agent, copy.id));
    const done = await jobOf(copy.id);
    assert.deepEqual([done.status, done.error], ["SUCCEEDED", null]);
    assert.deepEqual((await copiesOf(spec.id)).map((row) => [row.status, row.sha256]), [["VERIFIED", only.sha256], ["VERIFIED", only.sha256]]);
    assert.equal(await app.queueMissingCopies(), 0);
    const { readdir } = await import("node:fs/promises");
    assert.deepEqual(await readdir(work), [], "nothing is left on the server");
    await rm(work, { recursive: true, force: true });
  } finally {
    process.env.PATH = PATH;
    api.close();
    api.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
    await other.close();
  }
});

test("three storages: one that keeps refusing doesn't hold up the others", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const last = await startFakeS3();
  const { id: third } = await app.db.storageConnection.create({
    data: { name: "Third", provider: "OTHER", endpoint: last.url, region: "us-east-1", bucket: "good", forcePathStyle: true, accessKeyId: "k", secretKeyEnc: app.sealSecret("s"), status: "OK" },
  });
  await app.db.policyStorage.create({ data: { policyId: id, storageId: third, position: 2 } });
  const body = randomBytes(1000);

  const full = await start(id);
  assert.deepEqual(full.storages?.map((s) => s.id), [storageId, second, third]);
  assert.ok((await sendTo(full.id, storageId, body, true)).ok);
  assert.ok((await sendTo(full.id, second, body, true)).ok);
  assert.ok((await sendTo(full.id, third, body)).ok);
  const stored = await app.storedBackups(id);
  assert.deepEqual([stored?.count, stored?.items[0].copies.length, stored?.bytes], [1, 3, 3000]);
  assert.equal((await app.restore.getRestorePoint((await copiesOf(full.id))[0].id))?.otherCopies.length, 2);

  // The next run reaches the first storage only; the log names the others.
  const partly = await start(id);
  assert.ok((await sendTo(partly.id, storageId, body, true)).ok);
  await app.failJobFromAgent(serverId, partly.id, { error: "network down" });
  assert.equal((await jobOf(partly.id)).status, "SUCCEEDED");
  assert.ok(await app.db.jobEvent.findFirst({ where: { jobId: partly.id, level: "WARN", message: { contains: "not in " }, AND: { message: { contains: "Third" } } } }));
  const late = (await app.getAlerts(new Date(Date.now() + 7 * HOUR))).find((alert) => alert.kind === "copyMissing" && alert.id === id);
  assert.ok(late?.kind === "copyMissing" && late.storage === "Second, Third");

  // Second fails: Third is next at once, not after Second's waiting time.
  const copyTo = async () => {
    assert.equal(await app.queueMissingCopies(), 1);
    const copy = await app.claimJob(serverId);
    assert.ok(copy?.kind === "COPY");
    return copy;
  };
  const first = await copyTo();
  assert.equal(first.to.id, second);
  await app.failJobFromAgent(serverId, first.id, { error: "HTTP 503" });
  const next = await copyTo();
  assert.equal(next.to.id, third);
  assert.ok((await sendTo(next.id, third, body)).ok);
  assert.equal(await app.queueMissingCopies(), 0, "Second waits its turn");

  // One that's failing goes last in a run.
  await app.db.storageConnection.update({ where: { id: storageId }, data: { status: "FAILED" } });
  assert.deepEqual((await start(id)).storages?.map((s) => s.id), [second, third, storageId]);
  await other.close();
  await last.close();
});

test("a copy that is gone from storage, or was never confirmed, is made again", { skip }, async () => {
  const { id, second, other } = await twoStorages();
  const spec = await start(id);
  const body = randomBytes(1000);
  assert.ok((await sendTo(spec.id, storageId, body, true)).ok);
  assert.ok((await sendTo(spec.id, second, body)).ok);
  for (const verifiedAt of [null, new Date()]) {
    other.objects.clear();
    await app.db.artifact.updateMany({ where: { jobId: spec.id, storageId: second }, data: { status: "MISSING", verifiedAt } });
    assert.equal(await app.queueMissingCopies(), 1);
    const copy = await app.claimJob(serverId);
    assert.ok(copy?.kind === "COPY" && copy.to.id === second);
    assert.ok((await sendTo(copy.id, second, body)).ok);
    assert.deepEqual((await copiesOf(spec.id)).map((row) => row.status), ["VERIFIED", "VERIFIED"]);
    assert.deepEqual([...other.objects.values()].map((object) => sha256(object.body)), [sha256(body)]);
  }
  // Gone everywhere: nothing to copy from.
  await app.db.artifact.updateMany({ where: { jobId: spec.id }, data: { status: "MISSING" } });
  assert.equal(await app.queueMissingCopies(), 0);
  await other.close();
});
