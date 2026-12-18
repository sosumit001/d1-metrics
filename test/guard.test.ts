// The query guard decides what may run against your app's database.
// Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { init, parse } from "@guanmingchiu/sqlparser-ts";
import { checkQuery, MAX_ROWS } from "../src/guard.ts";

await init();
const check = (sql: string) => checkQuery((s) => parse(s, "sqlite") as unknown[], sql);
const allowed = (sql: string) => assert.equal(check(sql).ok, true, `should run: ${sql}`);
const refused = (sql: string, reason: RegExp) => {
  const result = check(sql);
  assert.equal(result.ok, false, `should be refused: ${sql}`);
  if (!result.ok) assert.match(result.reason, reason);
};

test("plain reads run", () => {
  allowed("SELECT 1");
  allowed("select date(created_at/1000,'unixepoch') d, count(*) from lead group by 1");
  allowed("WITH a AS (SELECT 1) SELECT * FROM a");
  allowed("SELECT 1 UNION SELECT 2");
  allowed("SELECT * FROM (SELECT 1) AS t");
  allowed("SELECT json_extract(payload, '$.a') FROM lead_event");
  allowed("SELECT * FROM lead WHERE email GLOB '*@x.com'");
  allowed("SELECT 1;");
  allowed('SELECT "delete", "update" FROM t'); // columns named like writes are fine
  allowed("SELECT * FROM pragma_table_info('lead')");
});

test("anything that writes is refused", () => {
  refused("DELETE FROM lead", /only queries/i);
  refused("INSERT INTO lead SELECT * FROM lead", /only queries/i);
  refused("REPLACE INTO lead VALUES (1)", /only queries/i);
  refused("UPDATE lead SET email = 'x'", /only queries/i);
  refused("DROP TABLE lead", /only queries/i);
  refused("CREATE TABLE x (a)", /only queries/i);
  refused("ATTACH DATABASE 'x' AS y", /only queries/i);
});

test("writes hidden inside a query are refused", () => {
  refused("WITH x AS (DELETE FROM lead RETURNING *) SELECT * FROM x", /DELETE/);
  refused("WITH x AS (UPDATE lead SET a = 1 RETURNING *) SELECT 1", /UPDATE/);
  refused("WITH x AS (INSERT INTO lead VALUES (1) RETURNING *) SELECT 1", /INSERT/);
});

test("more than one statement is refused", () => {
  refused("SELECT 1; DROP TABLE lead", /one statement/i);
  refused("SELECT 1; SELECT 2", /one statement/i);
});

test("comments can't hide a second statement", () => {
  allowed("SELECT * FROM lead /* ; DROP TABLE lead */");
  allowed("SELECT * FROM lead -- ; DROP TABLE lead");
  const result = check("SELECT 1 -- trailing comment");
  assert.ok(result.ok && result.sql.includes("\n) LIMIT"), "the wrapper must start on its own line, after any comment");
});

test("unreadable, empty and oversized SQL is refused", () => {
  refused("SELEC 1", /couldn't read/i);
  refused("PRAGMA table_info(lead)", /couldn't read/i);
  refused("   ", /type a query/i);
  refused(`SELECT '${"x".repeat(10_001)}'`, /up to 10,000/i);
});

test("what runs is wrapped with a row limit", () => {
  const result = check("SELECT * FROM lead;");
  assert.ok(result.ok);
  assert.equal(result.sql, `SELECT * FROM (\nSELECT * FROM lead\n) LIMIT ${MAX_ROWS + 1}`);
});
