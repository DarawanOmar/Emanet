import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { isProtectedFolder } from "../../lib/protected-folders";
import { startFakeS3 } from "../fake-s3";

// Nothing here opens the database; the modules only want an address and a key.
process.env.DATABASE_URL = "mysql://nobody@127.0.0.1:1/none_test";
process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

let s3: Awaited<ReturnType<typeof startFakeS3>>;
before(async () => {
  s3 = await startFakeS3();
});
after(() => s3.close());

const connect = async (timeoutMs?: number) => {
  const { clientFor } = await import("../../lib/server/storage");
  const { sealSecret } = await import("../../lib/server/crypto");
  return clientFor(
    { provider: "OTHER", endpoint: s3.url, region: "us-east-1", forcePathStyle: true, accessKeyId: "k", secretKeyEnc: sealSecret("s") },
    timeoutMs ? { timeoutMs } : undefined,
  );
};

test("system folders are off limits, also as an original", () => {
  for (const folder of ["/", "/etc", "/usr", "/usr/lib", "/var", "/var/lib", "/opt", "/home", "/var/lib/mysql/shop", "/etc/emanet"]) {
    assert.ok(isProtectedFolder(folder), folder);
    assert.ok(isProtectedFolder(folder, true), `${folder} as the original`);
  }
  for (const folder of ["/srv", "/var/www"]) {
    assert.ok(isProtectedFolder(folder), folder);
    assert.ok(!isProtectedFolder(folder, true), `${folder} as the original`);
  }
  for (const folder of ["/var/www/shop", "/home/web/site", "/etc/nginx", "/opt/shop"]) assert.ok(!isProtectedFolder(folder), folder);
});

test("storage that never answers fails instead of hanging", { timeout: 20_000 }, async () => {
  const client = await connect(300);
  s3.hang = true;
  try {
    await assert.rejects(client.send(new HeadObjectCommand({ Bucket: "good", Key: "x" })), { name: "TimeoutError" });
  } finally {
    s3.hang = false;
    client.destroy();
  }
});

test("a file counts as gone only when its bucket is there", async () => {
  const { isGone } = await import("../../lib/server/storage");
  const client = await connect();
  const problem = (command: Promise<unknown>) => command.then(() => assert.fail("expected an error"), (error: unknown) => error);
  assert.equal(await isGone(client, "good", await problem(client.send(new HeadObjectCommand({ Bucket: "good", Key: "x" })))), true);
  // A HEAD's 404 says nothing about why.
  await assert.rejects(isGone(client, "typo", await problem(client.send(new HeadObjectCommand({ Bucket: "typo", Key: "x" })))), /bucket typo can't be opened/);
  assert.equal(await isGone(client, "typo", await problem(client.send(new DeleteObjectCommand({ Bucket: "typo", Key: "x" })))), false);
  client.destroy();
});

test("the systemd unit lets a stopped restore finish undoing", async () => {
  const { installScript } = await import("../../lib/server/install-script");
  const script = installScript("https://backup.example.com");
  assert.match(script, /KillMode=mixed\nTimeoutStopSec=15min\n/);
});
