// The cost meter: rows read from your app's database, per day. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readsByDay, recordReads, utcDay } from "../src/reads.ts";
import { fakeD1 } from "./d1-fake.ts";

const NOW = Date.UTC(2026, 11, 17, 15, 0, 0);
const DAY = 86_400_000;

test("reads add up per day and kind", async () => {
  const store = fakeD1("migrations");
  await recordReads(store, "refresh", 1200, 7, NOW);
  await recordReads(store, "refresh", 800, 7, NOW);
  await recordReads(store, "explore", 50, 1, NOW);
  await recordReads(store, "explore", 9, 1, NOW - 2 * DAY);
  const days = await readsByDay(store, 3, NOW);
  assert.deepEqual(days, [
    { day: "2026-12-15", refresh: 0, explore: 9 },
    { day: "2026-12-16", refresh: 0, explore: 0 },
    { day: "2026-12-17", refresh: 2000, explore: 50 },
  ]);
});

test("days are UTC, as D1 counts its daily allowance", () => {
  assert.equal(utcDay(Date.UTC(2026, 11, 17, 23, 59)), "2026-12-17");
  assert.equal(utcDay(Date.UTC(2026, 11, 18, 0, 1)), "2026-12-18");
});

test("unknown counts are skipped, and a store without the table doesn't break reading", async () => {
  const store = fakeD1("migrations");
  await recordReads(store, "explore", undefined, 1, NOW);
  await recordReads(store, "explore", Number.NaN, 1, NOW);
  assert.equal((await readsByDay(store, 1, NOW))[0]!.explore, 0);

  const bare = fakeD1();
  await recordReads(bare, "refresh", 10, 1, NOW); // no throw
  assert.deepEqual(await readsByDay(bare, 1, NOW), [{ day: "2026-12-17", refresh: 0, explore: 0 }]);
});
