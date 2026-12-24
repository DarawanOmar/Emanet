import assert from "node:assert/strict";
import { test } from "node:test";
import { isExcluded, usableName, withDatabases } from "../../lib/databases";
import { expiredCopies, previewRule } from "../../lib/retention";

test("which databases a policy leaves out", () => {
  assert.ok(isExcluded("test_shop", ["blog", "test_*"]));
  assert.ok(isExcluded("shop_old", ["*_old"]));
  assert.ok(isExcluded("a.b", ["a.b"]));
  for (const name of ["shop", "mytest_shop", "TEST_shop"]) assert.equal(isExcluded(name, ["test_*"]), false, name);
  assert.equal(isExcluded("aXb", ["a.b"]), false, "a dot is a dot");
  assert.equal(isExcluded("shop", []), false);
});

test("names: anything a database can be called but control characters and backslashes", () => {
  for (const name of ["shop", "my crm", "فرۆشگا", "a`b'c", "x".repeat(64)]) assert.ok(usableName(name), name);
  for (const name of ["", "a\nb", "a\\b", "x".repeat(65)]) assert.equal(usableName(name), false);
});

test("alerts name the databases, a few at most", () => {
  assert.equal(withDatabases("Nightly", [null]), "Nightly");
  assert.equal(withDatabases("Nightly", ["a"]), "Nightly (a)");
  assert.equal(withDatabases("Nightly", ["a", "b", "c", "d", "e"]), "Nightly (a, b, c, +2)");
});

test("the keep rule counts each database on its own", () => {
  const rule = { retentionMode: "COUNT", retentionValue: 2, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, timezone: "UTC" } as const;
  const copies = ["a", "b", null].flatMap((database, d) =>
    Array.from({ length: d + 1 }, (_, n) => ({
      id: `${database}${n}`, jobId: null, storageId: "one", createdAt: new Date(Date.UTC(2026, 11, 20 - n, d)), inUse: false, database, size: 1,
    })),
  );
  assert.deepEqual([...expiredCopies(rule, ["one"], copies)], ["null2"]);
  const tiers = previewRule({ ...rule, retentionMode: "TIERED", keepDaily: 1, keepWeekly: 0, keepMonthly: 0 }, ["one"], copies, new Date());
  assert.deepEqual(tiers.items.filter((item) => !item.goes).map((item) => item.id).sort(), ["a0", "b0", "null0"]);
});
