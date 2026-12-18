// Drill-down: the query behind one day. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { drillQuery, isSecretColumn, shownColumns, widenQuery } from "../src/drill.ts";

const wasm = await import("../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm.js");
await wasm.default({ module_or_path: readFileSync(new URL("../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm_bg.wasm", import.meta.url)) });
const parse = (sql: string) => wasm.parse_sql("sqlite", sql) as unknown[];
import type { Metric } from "../src/content.ts";

const metric = (o: Partial<Metric>): Metric => ({
  id: "leads", name: "Leads", description: "", kind: "events", timeColumn: "created_at", timeUnit: "ms",
  groupBy: null, sum: null, segment: null, format: { style: "number" }, sql: "SELECT * FROM lead", hash: "x", ...o,
});

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE lead (id TEXT, status TEXT, kind TEXT, created_at INTEGER, created_s INTEGER, created_text TEXT)`);
const at = (iso: string) => Date.parse(iso);
const rows: [string, string | null, string, string][] = [
  ["a", "new", "real", "2026-12-04T00:00:00Z"], // first moment of the day
  ["b", "won", "real", "2026-12-04T23:59:59Z"], // last moment
  ["c", "new", "test", "2026-12-04T12:00:00Z"],
  ["d", null, "real", "2026-12-04T13:00:00Z"],
  ["e", "new", "real", "2026-12-05T00:00:00Z"], // next day
  ["f", "new", "real", "2026-12-03T23:59:59Z"], // day before
];
for (const [id, status, kind, iso] of rows) {
  db.prepare("INSERT INTO lead VALUES (?, ?, ?, ?, ?, ?)").run(id, status, kind, at(iso), Math.floor(at(iso) / 1000), iso.replace("T", " ").slice(0, 19));
}
const run = (m: Metric, ask: { day: string; group: string | null; segment: string | null }) => {
  const q = drillQuery(m, ask);
  if ("problem" in q) throw new Error(q.problem);
  return db.prepare(q.sql).all(...(q.params as string[])).map((r) => (r as { id: string }).id).sort().join("");
};

test("a day's rows, edge to edge, in each way times are stored", () => {
  const day = { day: "2026-12-04", group: null, segment: null };
  assert.equal(run(metric({}), day), "abcd");
  assert.equal(run(metric({ timeColumn: "created_s", timeUnit: "s" }), day), "abcd");
  assert.equal(run(metric({ timeColumn: "created_text", timeUnit: "text" }), day), "abcd");
});

test("one group of a split, rows with none, and a filter's pick", () => {
  const split = metric({ groupBy: "status", segment: "kind" });
  assert.equal(run(split, { day: "2026-12-04", group: "new", segment: null }), "ac");
  assert.equal(run(split, { day: "2026-12-04", group: "", segment: null }), "d");
  assert.equal(run(split, { day: "2026-12-04", group: "new", segment: "real" }), "a");
});

test("snapshots and odd days are explained", () => {
  assert.match((drillQuery(metric({ kind: "snapshot", timeColumn: null, timeUnit: null }), { day: "2026-12-04", group: null, segment: null }) as { problem: string }).problem, /per-day/);
  assert.match((drillQuery(metric({}), { day: "Dec 4'; DROP", group: null, segment: null }) as { problem: string }).problem, /isn't a day/);
});

test("a one-table metric comes back as whole rows", () => {
  const narrow = metric({ sql: "SELECT created_at, kind\nFROM lead\nWHERE kind = 'real'", groupBy: null, segment: "kind" });
  const wide = widenQuery(parse, narrow.sql);
  assert.ok(wide);
  assert.equal(wide.name, "lead");
  const q = drillQuery(narrow, { day: "2026-12-04", group: null, segment: "real" }, wide);
  assert.ok(!("problem" in q));
  const got = db.prepare(q.sql).all(...(q.params as string[])) as Record<string, unknown>[];
  assert.deepEqual(got.map((r) => r.id).sort(), ["a", "b", "d"]);
  assert.deepEqual(Object.keys(got[0]!), ["id", "status", "kind", "created_at", "created_s", "created_text"]);
});

test("aliases, quoted names and a trailing semicolon widen too", () => {
  for (const sql of ['SELECT l.created_at FROM "lead" AS l;', "select created_at from lead l where l.status is not null"]) {
    const wide = widenQuery(parse, sql);
    assert.ok(wide, sql);
    const q = drillQuery(metric({ sql }), { day: "2026-12-04", group: null, segment: null }, wide);
    assert.ok(!("problem" in q));
    assert.ok((db.prepare(q.sql).all(...(q.params as string[])) as unknown[]).length >= 3);
  }
});

test("grouped, distinct, joined-from-subquery and WITH queries keep their own columns", () => {
  for (const sql of [
    "SELECT created_at, count(*) FROM lead GROUP BY created_at",
    "SELECT DISTINCT created_at FROM lead",
    "WITH x AS (SELECT * FROM lead) SELECT created_at FROM x",
    "SELECT created_at FROM (SELECT * FROM lead)",
    "SELECT created_at FROM lead UNION ALL SELECT created_at FROM lead",
    "SELECT a.created_at FROM lead a, lead b",
  ]) assert.equal(widenQuery(parse, sql), null, sql);
});

test("secrets are never shown, and a pick narrows the rest", () => {
  for (const c of ["password", "access_token", "id_token", "secret", "key", "api_key", "password_hash", "salt"]) assert.ok(isSecretColumn(c), c);
  for (const c of ["email", "name", "api_key_id", "token_count", "expires_at", "keyboard", "monkey", "created_at"]) assert.ok(!isSecretColumn(c), c);
  const cols = ["id", "email", "password", "name"];
  assert.deepEqual(shownColumns(cols, null), { shown: [0, 1, 3], offered: ["id", "email", "name"], secret: 1 });
  assert.deepEqual(shownColumns(cols, ["email", "password"]).shown, [1]);
  assert.deepEqual(shownColumns(cols, ["gone"]).shown, [0, 1, 3]);
});
