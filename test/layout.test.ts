// Editing a dashboard's layout in the browser. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { arrange, edit, isEdited, NO_EDITS, parseLayout } from "../src/layout.ts";

const file = ["h:0", "number:mrr", "h:1", "metric:signups", "metric:paid", "h:2", "metric:mrr"];
const blocks = (keys: string[]) => keys.map((key) => ({ key }));
const keys = (bs: { key: string }[]) => bs.map((b) => b.key);

test("no edits: the file's order", () => {
  assert.deepEqual(keys(arrange(blocks(file), NO_EDITS)), file);
  assert.equal(isEdited(NO_EDITS), false);
});

test("moving swaps with the next visible card, and crosses headings one at a time", () => {
  let l = edit(NO_EDITS, file, { action: "down", key: "metric:signups" });
  assert.deepEqual(l.order, ["h:0", "number:mrr", "h:1", "metric:paid", "metric:signups", "h:2", "metric:mrr"]);
  l = edit(l, l.order, { action: "down", key: "metric:signups" }); // past the heading: into the next section
  assert.deepEqual(l.order, ["h:0", "number:mrr", "h:1", "metric:paid", "h:2", "metric:signups", "metric:mrr"]);
  l = edit(l, l.order, { action: "up", key: "metric:signups" }); // and back
  assert.deepEqual(l.order, ["h:0", "number:mrr", "h:1", "metric:paid", "metric:signups", "h:2", "metric:mrr"]);
});

test("the edges, headings and unknown keys don't move", () => {
  const atEnd = edit(NO_EDITS, file, { action: "down", key: "metric:mrr" });
  assert.deepEqual(atEnd, NO_EDITS);
  assert.deepEqual(edit(NO_EDITS, file, { action: "up", key: "h:1" }), NO_EDITS);
  assert.deepEqual(edit(NO_EDITS, file, { action: "up", key: "metric:nope" }), NO_EDITS);
});

test("moving skips hidden cards", () => {
  let l = edit(NO_EDITS, file, { action: "hide", key: "metric:paid" });
  l = edit(l, file, { action: "down", key: "metric:signups" });
  // paid is hidden, so signups goes straight past the next heading
  assert.deepEqual(l.order.indexOf("metric:signups") > l.order.indexOf("h:2"), true);
  assert.deepEqual(l.hidden, ["metric:paid"]);
  l = edit(l, l.order, { action: "show", key: "metric:paid" });
  assert.deepEqual(l.hidden, []);
});

test("chart or number per card, and reset", () => {
  let l = edit(NO_EDITS, file, { action: "number", key: "metric:signups" });
  assert.deepEqual(l.display, { "metric:signups": "number" });
  l = edit(l, file, { action: "reset" });
  assert.deepEqual(l, NO_EDITS);
});

test("blocks the edits don't know keep their place by their file neighbour", () => {
  const edited = { ...NO_EDITS, order: ["h:0", "number:mrr", "h:1", "metric:paid", "metric:signups", "h:2", "metric:mrr"] };
  const later = [...file.slice(0, 5), "metric:new", ...file.slice(5), "h:saved", "saved:usage"];
  assert.deepEqual(keys(arrange(blocks(later), edited)), [
    // new came after paid in the file, so it stays after paid
    "h:0", "number:mrr", "h:1", "metric:paid", "metric:new", "metric:signups", "h:2", "metric:mrr", "h:saved", "saved:usage",
  ]);
  // And a removed metric simply drops out.
  assert.deepEqual(keys(arrange(blocks(file.filter((k) => k !== "metric:paid")), edited)), [
    "h:0", "number:mrr", "h:1", "metric:signups", "h:2", "metric:mrr",
  ]);
});

test("stored layouts are read defensively", () => {
  assert.deepEqual(parseLayout("not json"), NO_EDITS);
  assert.deepEqual(parseLayout('{"order":["a",3],"hidden":"x","display":{"a":"number","b":"pie"},"pages":[{"slug":"x","title":"X"},{"slug":1}]}'), {
    order: ["a"],
    hidden: [],
    display: { a: "number" },
    pages: [{ slug: "x", title: "X" }],
  });
});

test("text between cards is passed over, so one press reaches the next section", () => {
  const withText = ["t:0", "h:1", "metric:signups", "h:2", "t:3", "metric:paid"];
  const l = edit(NO_EDITS, withText, { action: "up", key: "metric:paid" });
  assert.deepEqual(l.order, ["t:0", "h:1", "metric:signups", "metric:paid", "h:2", "t:3"]);
  assert.deepEqual(edit(NO_EDITS, withText, { action: "hide", key: "t:3" }), NO_EDITS); // text isn't a card
});

test("pages: moves stop at a page's edge, and a card can be sent to another page", () => {
  const paged = ["t:0", "p:overview", "number:mrr", "metric:signups", "p:revenue", "h:1", "metric:mrr", "p:usage", "metric:credits"];
  assert.deepEqual(edit(NO_EDITS, paged, { action: "down", key: "metric:signups" }), NO_EDITS);
  assert.deepEqual(edit(NO_EDITS, paged, { action: "up", key: "metric:mrr" }).order.indexOf("metric:mrr"), 5); // only past h:1
  const sent = edit(NO_EDITS, paged, { action: "to", key: "metric:signups", page: "revenue" });
  assert.deepEqual(sent.order, ["t:0", "p:overview", "number:mrr", "p:revenue", "h:1", "metric:mrr", "metric:signups", "p:usage", "metric:credits"]);
  const last = edit(NO_EDITS, paged, { action: "to", key: "number:mrr", page: "usage" });
  assert.equal(last.order[last.order.length - 1], "number:mrr");
  assert.deepEqual(edit(NO_EDITS, paged, { action: "to", key: "metric:mrr", page: "nowhere" }), NO_EDITS);
  assert.deepEqual(edit(NO_EDITS, paged, { action: "hide", key: "p:usage" }), NO_EDITS);
});

test("pages added in the browser: add, rename, remove (cards join the page before)", () => {
  const file = ["t:0", "p:overview", "metric:signups", "p:revenue", "metric:mrr"];
  let l = edit(NO_EDITS, file, { action: "addpage", title: "  Revenue  " }); // clashes with the file's page
  assert.deepEqual(l.pages, [{ slug: "revenue-2", title: "Revenue" }]);
  assert.equal(l.order.at(-1), "p:revenue-2");
  l = edit(l, l.order, { action: "to", key: "metric:mrr", page: "revenue-2" });
  assert.deepEqual(l.order.slice(-2), ["p:revenue-2", "metric:mrr"]);
  l = edit(l, l.order, { action: "renamepage", page: "revenue-2", title: "Money" });
  assert.deepEqual(l.pages, [{ slug: "revenue-2", title: "Money" }]);
  assert.deepEqual(edit(l, l.order, { action: "renamepage", page: "revenue", title: "Nope" }), l); // a file page
  assert.deepEqual(edit(l, l.order, { action: "removepage", page: "revenue" }), l);
  l = edit(l, l.order, { action: "removepage", page: "revenue-2" });
  assert.deepEqual(l.pages, []);
  assert.deepEqual(l.order, ["t:0", "p:overview", "metric:signups", "p:revenue", "metric:mrr"]);
  assert.deepEqual(edit(NO_EDITS, file, { action: "addpage", title: "   " }), NO_EDITS);
  assert.equal(isEdited(edit(NO_EDITS, file, { action: "addpage", title: "Usage" })), true);
});
