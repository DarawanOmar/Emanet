import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { gunzipSync } from "node:zlib";
import type { BackupJobSpec } from "../../lib/agent-protocol";

/** How the agent turns a program's output into a backup file. */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "emanet-backup-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const windows = process.platform === "win32";
/** A program that is done at once, like the dump of a small database. */
const quick = (text: string) => (windows ? { command: "cmd.exe", args: ["/c", `echo ${text}`] } : { command: "/bin/echo", args: [text] });
const silent = windows ? { command: "cmd.exe", args: ["/c", "exit 0"] } : { command: "true", args: [] };

async function create(program: { command: string; args: string[] }, passphrase: string | null) {
  const { createBackupFile } = await import("../../agent/src/backup");
  const { createDecryptor } = await import("../../agent/src/crypto");
  const { Reporter } = await import("../../agent/src/reporter");
  const { Api } = await import("../../agent/src/api");
  const file = path.join(root, "backup");
  const job = { id: "job12345", compressionLevel: 6, encryption: passphrase ? { passphrase } : null } as unknown as BackupJobSpec;
  const made = await createBackupFile(job, { ...program, describe: "a test", cleanup: [] }, file, new Reporter(new Api("http://127.0.0.1:1"), job.id));
  let body = fs.readFileSync(file);
  if (passphrase) body = Buffer.concat(await fs.createReadStream(file).pipe(createDecryptor(passphrase)).toArray());
  return { made, text: gunzipSync(body).toString().trim() };
}

test("a dump that ends at once is in the backup, encrypted or not", async () => {
  for (const passphrase of ["AAAA-BBBB", null, "CCCC-DDDD"]) {
    const { made, text } = await create(quick("all-of-it"), passphrase);
    assert.equal(text, "all-of-it");
    assert.ok(made.rawBytes > 0);
  }
});

test("a dump that wrote nothing is a failure, not a backup", async () => {
  await assert.rejects(create(silent, null), /wrote nothing/);
  await assert.rejects(create(silent, "AAAA-BBBB"), /wrote nothing/);
});
