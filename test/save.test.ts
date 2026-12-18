// "Save as metric" must only ever hand back files the build accepts.
// Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDraft, metricFile, slug, suggestDraft, type Draft } from "../src/metric-file.ts";

const base: Draft = {
  name: "Leads by source",
  id: "leads_by_source",
  description: "",
  kind: "events",
  timeColumn: "received_at",
  timeUnit: "ms",
  groupBy: "source",
  sum: "",
  segment: "",
  format: "number",
};
const columns = ["received_at", "source", "amount", "range"];
const sql = "SELECT received_at, source, amount FROM lead_event";

test("guesses the time column and how it's stored", () => {
  assert.deepEqual(
    [suggestDraft(["id", "created_at"], [["a", 1765900000000], ["b", 1765990000000]]).timeColumn, "ms"],
    ["created_at", suggestDraft(["id", "created_at"], [["a", 1765900000000]]).timeUnit],
  );
  assert.equal(suggestDraft(["at"], [[1765900000]]).timeUnit, "s");
  assert.equal(suggestDraft(["day"], [["2026-12-17 10:00:00"]]).timeUnit, "text");
  const none = suggestDraft(["plan"], [["free"], ["starter"]]);
  assert.equal(none.kind, "snapshot");
  assert.equal(none.timeColumn, "");
});

test("IDs come from the name", () => {
  assert.equal(slug("Leads by Source (real)"), "leads_by_source_real");
});

test("a good draft has no problems and makes the expected file", () => {
  assert.deepEqual(checkDraft(base, sql, columns), []);
  assert.equal(
    metricFile({ ...base, description: "Inbound events.", format: "currency USD", sum: "amount" }, sql),
    `-- name: Leads by source
-- description: Inbound events.
-- time_column: received_at
-- time_unit: ms
-- group_by: source
-- sum: amount
-- format: currency USD
${sql}
`,
  );
  assert.equal(metricFile({ ...base, kind: "snapshot", groupBy: "" }, sql), `-- name: Leads by source\n-- kind: snapshot\n${sql}\n`);
});

test("mistakes are explained", () => {
  const problems = (d: Partial<Draft>, q = sql) => checkDraft({ ...base, ...d }, q, columns).join(" ");
  assert.match(problems({ name: "" }), /name/i);
  assert.match(problems({ id: "1bad-name" }), /the ID must/i);
  assert.match(problems({ timeColumn: "" }), /time/i);
  assert.match(problems({ groupBy: "missing" }), /doesn't return a "missing"/);
  assert.match(problems({ sum: "source" }), /different column/i);
  assert.match(problems({ segment: "range" }), /address/i);
  assert.match(problems({ format: "percent" }), /snapshot/i);
  assert.match(problems({}, "VALUES (1)"), /SELECT or WITH/);
  assert.match(problems({}, "SELECT ';' AS x, received_at, source FROM t"), /semicolons/i);
  assert.match(problems({}, "-- note: hi\nSELECT received_at, source FROM t"), /comment/i);
});

test("a list needs only a name and a plain query, and at most 8 columns", async () => {
  const { checkDraft, metricFromDraft } = await import("../src/metric-file.ts");
  const list = { name: "Latest", id: "latest", description: "", kind: "list" as const, timeColumn: "", timeUnit: "ms" as const, groupBy: "", sum: "", segment: "", format: "number", limit: 10 };
  assert.deepEqual(checkDraft(list, "SELECT a, b FROM t", ["a", "b"]), []);
  assert.match(checkDraft(list, "SELECT * FROM t", ["a", "b", "c", "d", "e", "f", "g", "h", "i"]).join(" "), /up to 8 columns/);
  assert.match(checkDraft(list, "DELETE FROM t", []).join(" "), /SELECT or WITH/);
  const m = await metricFromDraft(list, "SELECT a FROM t");
  assert.equal(m.kind, "list");
  assert.equal(m.limit, 10);
  assert.equal(m.timeColumn, null);
});
