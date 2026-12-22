import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { PgImportFilter } from "../../agent/src/postgres";

async function filter(text: string, role: string | null, major: number, chunkSize = 1 << 16) {
  const input = Buffer.from(text);
  const chunks: Buffer[] = [];
  for (let at = 0; at < input.length; at += chunkSize) chunks.push(input.subarray(at, at + chunkSize));
  const out: Buffer[] = [];
  for await (const chunk of Readable.from(chunks).pipe(new PgImportFilter(role, major))) out.push(chunk as Buffer);
  return Buffer.concat(out).toString();
}

const EXTENSION = "CREATE EXTENSION IF NOT EXISTS hstore WITH SCHEMA public;\n";
const DATA = [
  "COPY public.snippets (body) FROM stdin;",
  "سڵاو",
  "CREATE EXTENSION hstore;",
  "COMMENT ON EXTENSION hstore IS 'x';",
  "SET transaction_timeout = 0;",
  "COPY public.other (a) FROM stdin;",
  "\\\\.",
  "\\N",
  "\\.",
  "",
].join("\n");

for (const chunkSize of [7, 64, 1 << 16]) {
  test(`table data is never changed, statements are (chunks of ${chunkSize} bytes)`, async () => {
    const dump = `SET transaction_timeout = 0;\n${EXTENSION}${DATA}\n${EXTENSION}${DATA}`;
    const result = await filter(dump, "app", 14, chunkSize);
    assert.equal(result.split(DATA).length, 3, "both tables' data come through byte for byte");
    const statements = result.split(DATA).join("");
    assert.equal(statements.match(/RESET ROLE;/g)?.length, 2, "each real CREATE EXTENSION runs as the signed-in account");
    assert.ok(!statements.includes("SET transaction_timeout"), "a setting an old server doesn't know is left out");
  });
}

test("data longer than one block stays data", async () => {
  const row = "CREATE EXTENSION hstore;\n";
  const data = `COPY public.t (a) FROM stdin;\n${row.repeat(100_000)}\\.\n`;
  assert.ok((await filter(`${data}${EXTENSION}`, "app", 17)).includes(data));
});

test("a function body that mentions COPY doesn't hide what follows", async () => {
  const body = "CREATE FUNCTION f() RETURNS text AS $$\nCOPY that, over\n$$;\n";
  assert.match(await filter(body + EXTENSION, "app", 17), /RESET ROLE;/);
});
