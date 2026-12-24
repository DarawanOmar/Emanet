import assert from "node:assert/strict";
import { test } from "node:test";
import { expiredCopies, expiredIds, keptTiers, previewRule, type RetentionRule, type StoredCopy } from "../../lib/retention";

const DAY = 24 * 60 * 60_000;
const rule = (data: Partial<RetentionRule> = {}): RetentionRule => ({
  retentionMode: "TIERED", retentionValue: 1, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, timezone: "UTC", ...data,
});
const at = (iso: string) => ({ id: iso, createdAt: new Date(iso) });
const kept = (r: RetentionRule, points: Array<{ id: string; createdAt: Date }>, now?: Date) => {
  const gone = expiredIds(r, points, now);
  return points.filter((p) => !gone.has(p.id)).map((p) => p.id).sort();
};
/** The same random numbers on every run. */
function dice(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

test("tiers: a year of daily backups", () => {
  const start = Date.parse("2026-01-01T02:00:00Z");
  const points = Array.from({ length: 365 }, (_, n) => at(new Date(start + n * DAY).toISOString()));
  const days = kept(rule(), points).map((id) => id.slice(0, 10));
  // Thursday 31 December 2026 is the newest.
  assert.deepEqual(days, [
    "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31", "2026-08-31",
    "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-13", "2026-12-20", "2026-12-25", "2026-12-26", "2026-12-27",
    "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
  ]);
  const tiers = keptTiers(rule(), points);
  assert.deepEqual(tiers.get("2026-12-31T02:00:00.000Z"), ["daily", "weekly", "monthly"]);
  assert.deepEqual(tiers.get("2026-12-20T02:00:00.000Z"), ["weekly"]);
});

test("tiers: cleaning up every day ends with the same backups as cleaning up once", () => {
  for (const [r, every] of [[rule(), 1], [rule({ keepDaily: 1, keepWeekly: 1, keepMonthly: 3 }), 1], [rule({ timezone: "Asia/Baghdad" }), 0.25], [rule({ timezone: "America/New_York", keepWeekly: 0 }), 3]] as const) {
    const all: ReturnType<typeof at>[] = [];
    let left: typeof all = [];
    for (let time = Date.parse("2024-02-10T21:30:00Z"); time < Date.parse("2027-02-10T00:00:00Z"); time += every * DAY) {
      const point = at(new Date(time).toISOString());
      all.push(point);
      left.push(point);
      const gone = expiredIds(r, left);
      left = left.filter((p) => !gone.has(p.id));
    }
    assert.deepEqual(left.map((p) => p.id).sort(), kept(r, all));
    assert.equal(new Set(left.map((p) => p.id.slice(0, 7))).size >= r.keepMonthly, true);
  }
});

test("tiers: days, weeks and months are the policy's own", () => {
  // 22:30 UTC is already the next day, week (Monday 21 December) and so on in Baghdad.
  const points = [at("2026-12-20T20:30:00Z"), at("2026-12-20T21:30:00Z")];
  const one = { keepDaily: 1, keepWeekly: 0, keepMonthly: 0 };
  assert.equal(kept(rule({ ...one, keepDaily: 2 }), points).length, 1, "one UTC day");
  assert.equal(kept(rule({ ...one, keepDaily: 2, timezone: "Asia/Baghdad" }), points).length, 2, "two days in Baghdad");
  assert.equal(kept(rule({ ...one, keepWeekly: 2, timezone: "Asia/Baghdad" }), points).length, 2, "and two weeks");
  // The week over New Year is one week.
  assert.equal(kept(rule({ ...one, keepWeekly: 2 }), [at("2026-12-30T02:00:00Z"), at("2027-01-02T02:00:00Z")]).length, 1);
});

test("tiers: a policy that stood still for a year loses nothing", () => {
  const points = Array.from({ length: 7 }, (_, n) => at(new Date(Date.parse("2025-03-01T02:00:00Z") + n * DAY).toISOString()));
  assert.equal(expiredIds(rule(), points, new Date("2026-12-24T00:00:00Z")).size, 0);
});

test("whatever the rule: the newest stays, in every storage, and so does one being restored", () => {
  const random = dice(7);
  const pick = (n: number) => Math.floor(random() * n);
  const now = new Date("2026-12-24T00:00:00Z");
  for (let round = 0; round < 400; round++) {
    const copies: StoredCopy[] = [];
    for (let n = 0; n <= pick(60); n++) {
      const createdAt = new Date(now.getTime() - pick(500 * DAY));
      const places = pick(3);
      if (places !== 1) copies.push({ id: `a${n}`, jobId: `j${n}`, storageId: "one", createdAt, inUse: pick(15) === 0 });
      if (places !== 0) copies.push({ id: `b${n}`, jobId: `j${n}`, storageId: "two", createdAt, inUse: false });
    }
    if (copies.length === 0) continue;
    const r = rule({
      retentionMode: (["DAYS", "COUNT", "LATEST", "TIERED"] as const)[round % 4],
      retentionValue: pick(20), keepDaily: pick(5), keepWeekly: pick(5), keepMonthly: pick(5),
    });
    const gone = expiredCopies(r, ["one", "two"], copies, now);
    const newest = Math.max(...copies.map((c) => c.createdAt.getTime()));
    for (const copy of copies) {
      if (copy.createdAt.getTime() === newest || copy.inUse) assert.ok(!gone.has(copy.id));
    }
    for (const id of ["one", "two"]) {
      const here = copies.filter((c) => c.storageId === id);
      assert.ok(here.length === 0 || here.some((c) => !gone.has(c.id)), "no storage is emptied");
    }
    const preview = previewRule(r, ["one", "two"], copies.map((c) => ({ ...c, size: 10 })), now);
    assert.equal(preview.freedBytes, gone.size * 10);
    for (const item of preview.items) {
      assert.equal(item.goes, copies.filter((c) => c.jobId === item.id).every((c) => gone.has(c.id)));
    }
  }
});
