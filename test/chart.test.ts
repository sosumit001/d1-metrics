// The three chart styles share one frame and differ only in their marks. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { columnChart } from "../src/chart.ts";

const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];
const stacks = [
  { name: "free", color: "var(--series-1)", values: [3, 1, 4, 1] },
  { name: "paid", color: "var(--series-2)", values: [1, 5, 0, 2] },
];
const totals = days.map((day, i) => ({ day, value: stacks[0]!.values[i]! + stacks[1]!.values[i]! }));
const count = (svg: string, re: RegExp) => (svg.match(re) ?? []).length;

test("stacked bars: one segment per non-zero group per day", () => {
  const svg = columnChart(totals, "Signups", stacks);
  assert.equal(count(svg, /<path fill="var\(--series-[12]\)"/g), 7); // 8 values, one is 0
  assert.equal(count(svg, /class="line"/g), 0);
});

test("side by side: the same bars, scaled to the largest group, not the total", () => {
  const even = [
    { name: "free", color: "var(--series-1)", values: [5, 5, 5, 5] },
    { name: "paid", color: "var(--series-2)", values: [5, 5, 5, 5] },
  ];
  const tens = days.map((day) => ({ day, value: 10 }));
  const stacked = columnChart(tens, "Signups", even);
  const side = columnChart(tens, "Signups", even, undefined, undefined, undefined, "side");
  assert.equal(count(side, /<path fill="var\(--series-[12]\)"/g), 8);
  assert.match(stacked, />10<\/text>/); // stacked reaches the total
  assert.doesNotMatch(side, />10<\/text>/); // side by side reaches the largest group
  assert.match(side, />6<\/text>/);
});

test("lines: one per group with a marker, crosshairs to hover, same tooltips", () => {
  const svg = columnChart(totals, "Signups", stacks, undefined, undefined, undefined, "lines");
  assert.equal(count(svg, /class="line"/g), 2);
  assert.equal(count(svg, /class="dot"/g), 2);
  assert.equal(count(svg, /class="cross"/g), 4);
  assert.equal(count(svg, /data-tip=/g), 4);
});

test("a line breaks over days that weren't recorded", () => {
  const svg = columnChart(totals, "MRR", [], [true, false, true, true], undefined, undefined, "lines");
  const d = svg.match(/class="line" stroke="[^"]+" d="([^"]+)"/)![1]!;
  assert.equal(count(d, /M/g), 2); // starts again after the gap
  assert.equal(count(d, /L/g), 1);
});
