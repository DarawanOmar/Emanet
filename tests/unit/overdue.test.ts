import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_URL = "mysql://nobody@127.0.0.1:1/none_test";

test("overdue: two scheduled runs and an hour without a backup", async () => {
  const { isOverdue } = await import("../../lib/server/overdue");
  const at = (iso: string) => new Date(`${iso}Z`);
  const daily = { cron: "0 2 * * *", timezone: "UTC" };
  // Friday's backup, 11 December 2026.
  const friday = at("2026-12-11T02:05:00");
  assert.equal(isOverdue(daily, friday, at("2026-12-13T02:59:00")), false);
  assert.equal(isOverdue(daily, friday, at("2026-12-13T03:01:00")), true);

  // Monday to Friday: a weekend isn't late, two missed weekdays are.
  const weekdays = { cron: "0 2 * * 1-5", timezone: "UTC" };
  assert.equal(isOverdue(weekdays, friday, at("2026-12-14T01:00:00")), false);
  assert.equal(isOverdue(weekdays, friday, at("2026-12-15T02:30:00")), false);
  assert.equal(isOverdue(weekdays, friday, at("2026-12-15T03:01:00")), true);
});
