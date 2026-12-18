// The visual builder: menus in, SQL out. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQuery, optionsFor, suggestName, type Choice } from "../src/builder.ts";
import type { Link, Table } from "../src/model.ts";

const c = (name: string, type = "TEXT", pk = false) => ({ name, type, pk });
const tables: Table[] = [
  { name: "lead", sql: null, columns: [c("id", "TEXT", true), c("company_id"), c("status"), c("score", "INTEGER"), c("created_at", "INTEGER"), c("is_test", "INTEGER")] },
  { name: "company", sql: null, columns: [c("id", "TEXT", true), c("name"), c("plan"), c("created_at", "INTEGER")] },
];
const links: Link[] = [{ from: { table: "lead", column: "company_id" }, to: { table: "company", column: "id" } }];
const choice = (o: Partial<Choice>): Choice => ({ table: "lead", measure: "", time: "", split: "", filters: [], ...o });

test("what can be picked: time, number and split columns, including through links", () => {
  const o = optionsFor(tables, links, "lead");
  assert.deepEqual(o.times, ["created_at"]);
  assert.deepEqual(o.numbers, ["score"]); // is_test is a yes/no flag, not an amount
  assert.deepEqual(o.splits.map((s) => s.value), ["status", "is_test", "company_id>company.name", "company_id>company.plan"]);
  assert.equal(o.splits.find((s) => s.value.endsWith("plan"))!.label, "company → plan");
});

test("counting rows per day", () => {
  const b = buildQuery(tables, links, choice({ time: "created_at" }));
  assert.ok("sql" in b);
  assert.equal(b.sql, 'SELECT t.*\nFROM "lead" AS t');
  assert.equal(b.kind, "events");
});

test("split through a link, a sum, and filters, quoted safely", () => {
  const b = buildQuery(
    tables,
    links,
    choice({
      time: "created_at",
      measure: "score",
      split: "company_id>company.plan",
      filters: [
        { column: "status", op: "is", value: "it's new" },
        { column: "is_test", op: "is", value: "0" },
        { column: "company_id", op: "not_empty", value: "" },
      ],
    }),
  );
  assert.ok("sql" in b);
  assert.equal(
    b.sql,
    [
      'SELECT t.*, u."plan" AS "company_plan"',
      'FROM "lead" AS t',
      'LEFT JOIN "company" AS u ON u."id" = t."company_id"',
      `WHERE t."status" = 'it''s new'`,
      '  AND t."is_test" = 0',
      `  AND (t."company_id" IS NOT NULL AND t."company_id" != '')`,
    ].join("\n"),
  );
  assert.deepEqual([b.groupBy, b.sum], ["company_plan", "score"]);
});

test("a snapshot: no time column, and still a column to count", () => {
  const plain = buildQuery(tables, links, choice({}));
  assert.ok("sql" in plain);
  assert.equal(plain.sql, 'SELECT t.*\nFROM "lead" AS t');
  assert.equal(plain.kind, "snapshot");
});

test("choices that don't fit are explained, not built", () => {
  assert.match((buildQuery(tables, links, choice({ table: "nope" })) as { problem: string }).problem, /Pick a table/);
  assert.match((buildQuery(tables, links, choice({ time: "status" })) as { problem: string }).problem, /isn't a time column/);
  assert.match((buildQuery(tables, links, choice({ split: "company_id>company.secret" })) as { problem: string }).problem, /link/);
  assert.match((buildQuery(tables, links, choice({ filters: [{ column: "status", op: "is", value: " " }] })) as { problem: string }).problem, /Give a value/);
  assert.match((buildQuery(tables, links, choice({ filters: [{ column: "x; DROP", op: "is", value: "1" }] })) as { problem: string }).problem, /isn't a column/);
});

test("a name to start from", () => {
  assert.equal(suggestName(choice({}), null), "Leads");
  assert.equal(suggestName(choice({ measure: "score" }), "company → plan"), "Score of leads by company plan");
  assert.equal(suggestName(choice({ table: "usage" }), null), "Usage");
  assert.equal(suggestName(choice({ table: "company" }), null), "Companies");
  assert.equal(suggestName(choice({ table: "lead_event" }), "source"), "Lead events by source");
});
