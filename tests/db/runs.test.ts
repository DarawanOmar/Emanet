import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { Prisma } from "../../lib/generated/prisma/client";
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
});
type App = Awaited<ReturnType<typeof load>>;

let app: App;
let s3: Awaited<ReturnType<typeof startFakeS3>>;
let serverId = "";
let storageId = "";
let count = 0;

before(async () => {
  if (!url) return;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url } });
  s3 = await startFakeS3();
  app = await load();
});
after(async () => {
  if (!url) return;
  await app.db.$disconnect();
  await s3.close();
});
beforeEach(async () => {
  if (!url) return;
  const server = await app.db.server.create({ data: { name: `Server ${++count}`, environment: "OTHER", agentVersion: "0.5.2" } });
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
  const put = await fetch(started.parts[0].url, { method: "PUT", body, headers: { "Content-MD5": md5 } });
  assert.equal(put.status, 200);
  const finish = () => app.completeUpload(serverId, queued.jobId, { parts: [{ partNumber: 1, etag: put.headers.get("etag")! }] });
  const now = async () => ({
    job: await app.db.job.findUniqueOrThrow({ where: { id: queued.jobId } }),
    artifact: await app.db.artifact.findUnique({ where: { jobId: queued.jobId } }),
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
    await app.db.artifact.update({ where: { jobId: run.jobId }, data: { uploadId: null } });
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
