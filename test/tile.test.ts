// The number tile's figures and wording. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { tileChange, tileFigures } from "../src/tile.ts";

const days = (n: number, v: (i: number) => number) => Array.from({ length: n }, (_, i) => v(i));

test("per day: this range's total against the range before it", () => {
  const values = [...days(7, () => 2), ...days(7, () => 3)]; // previous 14, now 21
  const f = tileFigures("events", values, days(14, () => true), 7);
  assert.deepEqual(f, { value: 21, previous: 14 });
  assert.deepEqual(tileChange(f, "events", 7), { direction: "up", text: "Up 50% on the previous 7 days" });
});

test("per day without the previous range (90 days): just the total", () => {
  const f = tileFigures("events", days(90, () => 1), days(90, () => true), 90);
  assert.deepEqual(f, { value: 90, previous: null });
  assert.equal(tileChange(f, "events", 90), null);
});

test("snapshot: now against the start of the range, skipping days not taken", () => {
  const recorded = [true, true, true, false]; // range 3: index 0 is 3 days ago; today not taken yet
  const f = tileFigures("snapshot", [40, 38, 30, 0], recorded, 3);
  assert.deepEqual(f, { value: 30, previous: 40 });
  assert.deepEqual(tileChange(f, "snapshot", 3), { direction: "down", text: "Down 25% on 3 days ago" });
});

test("snapshot with no history yet: a value and nothing to compare", () => {
  const f = tileFigures("snapshot", [0, 0, 29], [false, false, true], 2);
  assert.deepEqual(f, { value: 29, previous: null });
  assert.equal(tileFigures("snapshot", [0, 0], [false, false], 1).value, null);
});

test("wording for no change, from zero, and small changes", () => {
  assert.deepEqual(tileChange({ value: 5, previous: 5 }, "events", 30), { direction: "same", text: "Same as the previous 30 days" });
  assert.deepEqual(tileChange({ value: 4, previous: 0 }, "events", 30), { direction: "up", text: "Up from none in the previous 30 days" });
  assert.equal(tileChange({ value: 103, previous: 100 }, "events", 30)!.text, "Up 3% on the previous 30 days");
  assert.equal(tileChange({ value: 1034, previous: 1000 }, "events", 30)!.text, "Up 3.4% on the previous 30 days");
});
