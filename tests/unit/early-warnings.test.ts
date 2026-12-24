import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_URL = "mysql://nobody@127.0.0.1:1/none_test";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

test("unusual sizes: far from the usual one, and said once", async () => {
  const { sizeChange } = await import("../../lib/server/size-check");
  const usual = [500, 510, 490, 505].map((n) => n * MB);
  assert.deepEqual(sizeChange(20 * MB, usual), { change: "SHRANK", usual: 502.5 * MB });
  assert.equal(sizeChange(2000 * MB, usual)?.change, "GREW");
  assert.equal(sizeChange(300 * MB, usual), null);
  assert.equal(sizeChange(1400 * MB, usual), null);
  assert.equal(sizeChange(20 * MB, usual.slice(0, 2)), null, "too few to know what is usual");

  assert.equal(sizeChange(20 * MB, [21 * MB, ...usual]), null, "the one before was reported");
  assert.equal(sizeChange(20 * MB, [2000 * MB, ...usual])?.change, "SHRANK", "the other way is news");
  assert.equal(sizeChange(500 * MB, [20 * MB, ...usual]), null, "back to normal");

  // Tiny databases double and halve all the time; an emptied one still shows.
  assert.equal(sizeChange(2_000, [6_000, 6_000, 6_000]), null);
  assert.equal(sizeChange(900, [40_000, 40_000, 40_000])?.change, "SHRANK");
  assert.equal(sizeChange(400_000, [40_000, 40_000, 40_000]), null);
});

test("low disk: a tenth, between 1 and 10 GB", async () => {
  const { lowDiskLimit } = await import("../../lib/server/disk");
  assert.equal(lowDiskLimit(50 * GB), 5 * GB);
  assert.equal(lowDiskLimit(4 * GB), GB);
  assert.equal(lowDiskLimit(4000 * GB), 10 * GB);
  assert.equal(lowDiskLimit(null), 2 * GB, "an agent that doesn't say how big the disk is");
});

test("the weekly summary is due on Monday at 08:00 in the app's time zone", async () => {
  const { lastSummaryTime } = await import("../../lib/server/weekly");
  const last = (zone: string, now: string) => lastSummaryTime(zone, new Date(now))?.toISOString();
  // 21 December 2026 is a Monday; Baghdad is three hours ahead.
  assert.equal(last("Asia/Baghdad", "2026-12-21T04:59:00Z"), "2026-12-14T05:00:00.000Z");
  assert.equal(last("Asia/Baghdad", "2026-12-21T05:00:00Z"), "2026-12-21T05:00:00.000Z");
  assert.equal(last("Asia/Baghdad", "2026-12-27T23:00:00Z"), "2026-12-21T05:00:00.000Z");
  // Clocks in Berlin went forward on Sunday 28 March 2027.
  assert.equal(last("Europe/Berlin", "2027-03-29T06:00:00Z"), "2027-03-29T06:00:00.000Z");
  assert.equal(last("Europe/Berlin", "2027-03-29T05:59:00Z"), "2027-03-22T07:00:00.000Z");
});

test("the new alerts read well in every language", async () => {
  const { renderChat, renderPush } = await import("../../lib/server/emails");
  const quiet = { succeeded: 42, failed: 0, failedPolicies: [], testsPassed: 0, testsFailed: 0, stored: 120, storedBytes: 18 * GB, attention: 0 };
  for (const locale of ["en", "ckb", "ar"] as const) {
    const context = { locale, timezone: "UTC", appUrl: "https://e.example" };
    const all = [
      renderChat("BACKUP_SIZE", { jobId: "j", policyName: "Shop", serverName: "web-1", change: "SHRANK", size: 20 * MB, usual: 500 * MB }, context),
      renderChat("BACKUP_SIZE", { jobId: "j", policyName: "Shop", serverName: "web-1", change: "GREW", size: 2000 * MB, usual: 500 * MB }, context),
      renderChat("DISK_LOW", { serverId: "s", serverName: "web-1", free: 2 * GB, total: 50 * GB }, context),
      renderChat("DISK_LOW", { serverId: "s", serverName: "web-1", free: 1 * GB, total: null }, context),
      renderChat("WEEKLY_SUMMARY", quiet, context),
      renderChat("WEEKLY_SUMMARY", { ...quiet, attention: 1 }, context),
      renderChat("WEEKLY_SUMMARY", { ...quiet, succeeded: 0 }, context),
      renderChat("WEEKLY_SUMMARY", { ...quiet, failed: 2, failedPolicies: ["Blog", "Shop"], testsPassed: 3, testsFailed: 1, attention: 2 }, context),
    ];
    for (const { content } of all) {
      const text = [content.subject, ...content.lines].join("\n");
      assert.doesNotMatch(text, /[{}]|undefined|NaN/, text);
      assert.ok(content.link?.startsWith(`https://e.example/${locale}`));
    }
    assert.equal(new Set(all.map(({ content }) => content.subject)).size, 7, "only the two disk alerts share a title");
  }
  const push = renderPush("WEEKLY_SUMMARY", { ...quiet, testsPassed: 3 }, { locale: "en", timezone: "UTC" });
  assert.equal(push.title, "Weekly summary: every backup succeeded");
  assert.equal(push.body, "Backups in the last 7 days: 42 succeeded, 0 failed. Test restores: 3 passed, 0 failed. In storage now: 120 verified backups, 18.0 GB. Nothing needs a look right now.");
});
