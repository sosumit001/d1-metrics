// The data model: declared foreign keys, guesses from names, and edits. Uses
// the real SQL parser, loaded the way Node can. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, declaredLinks, editModel, guessedLinks, linkKey, NO_MODEL_EDITS, parseModelEdits, type Table } from "../src/model.ts";

const wasm = await import("../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm.js");
await wasm.default({ module_or_path: readFileSync(new URL("../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm_bg.wasm", import.meta.url)) });
const parse = (sql: string) => wasm.parse_sql("sqlite", sql) as unknown[];

const col = (name: string, pk = false) => ({ name, type: "TEXT", pk });
const tables: Table[] = [
  { name: "organization", columns: [col("id", true), col("name")], sql: "CREATE TABLE organization (id TEXT PRIMARY KEY, name TEXT)" },
  { name: "company", columns: [col("id", true), col("name")], sql: "CREATE TABLE company (id TEXT PRIMARY KEY, name TEXT)" },
  { name: "member", columns: [col("id", true), col("organization_id")], sql: "CREATE TABLE member (id TEXT PRIMARY KEY, organization_id TEXT REFERENCES organization)" },
  {
    name: "lead",
    columns: [col("id", true), col("organization_id"), col("company_id"), col("owner_member_id"), col("api_key_id")],
    sql: `CREATE TABLE lead (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
      company_id TEXT,
      owner_member_id TEXT,
      api_key_id TEXT,
      FOREIGN KEY (company_id) REFERENCES "company" (id) ON DELETE SET NULL
    )`,
  },
  { name: "categories", columns: [col("id", true)], sql: null },
  { name: "account", columns: [col("id", true), col("account_id")], sql: null }, // a provider's id, not a self-link
  { name: "post", columns: [col("id", true), col("category_id"), col("parent_post_id")], sql: "CREATE TABLE post (id, category_id, parent_post_id)" },
];

test("declared foreign keys: inline, as constraints, and with the target's key left out", () => {
  const keys = declaredLinks(tables, parse).map(linkKey).sort();
  assert.deepEqual(keys, [
    "lead.company_id->company.id",
    "lead.organization_id->organization.id",
    "member.organization_id->organization.id", // REFERENCES organization: its primary key
  ]);
});

test("guesses from names, and none where a link is declared or nothing matches", () => {
  const keys = guessedLinks(tables, declaredLinks(tables, parse)).map(linkKey).sort();
  assert.deepEqual(keys, [
    "lead.owner_member_id->member.id", // owner_member → member
    "post.category_id->categories.id", // category → categories
    "post.parent_post_id->post.id", // a table pointing at itself
  ]);
  // api_key_id has no api_key table: no guess
});

test("the whole model: declared, confirmed, added and suggested; rejected set apart", () => {
  let edits = editModel(NO_MODEL_EDITS, { action: "confirm", key: "lead.owner_member_id->member.id" });
  edits = editModel(edits, { action: "reject", key: "post.parent_post_id->post.id" });
  edits = editModel(edits, { action: "add", link: { from: { table: "lead", column: "api_key_id" }, to: { table: "company", column: "id" } } });
  edits = editModel(edits, { action: "add", link: { from: { table: "lead", column: "nope" }, to: { table: "company", column: "id" } } });
  const { links, rejected } = buildModel(tables, parse, edits);
  const by = Object.fromEntries(links.map((l) => [linkKey(l), l.source]));
  assert.deepEqual(by, {
    "lead.api_key_id->company.id": "added",
    "lead.company_id->company.id": "declared",
    "lead.organization_id->organization.id": "declared",
    "lead.owner_member_id->member.id": "confirmed",
    "member.organization_id->organization.id": "declared",
    "post.category_id->categories.id": "suggested",
  }); // the added link to a missing column is left out
  assert.deepEqual(rejected.map(linkKey), ["post.parent_post_id->post.id"]);

  // Bring it back; remove the confirmation and the added link.
  edits = editModel(edits, { action: "restore", key: "post.parent_post_id->post.id" });
  edits = editModel(edits, { action: "remove", key: "lead.owner_member_id->member.id" });
  edits = editModel(edits, { action: "remove", key: "lead.api_key_id->company.id" });
  const after = buildModel(tables, parse, edits);
  assert.equal(after.links.find((l) => l.from.column === "owner_member_id")!.source, "suggested");
  assert.equal(after.links.some((l) => l.from.column === "api_key_id"), false);
  assert.equal(after.rejected.length, 0);
});

test("a definition the parser can't read, and stored edits, are handled calmly", () => {
  const odd: Table[] = [{ name: "x", columns: [col("id", true)], sql: "CREATE VIRTUAL TABLE x USING fts5(body)" }];
  assert.doesNotThrow(() => declaredLinks(odd, parse));
  assert.deepEqual(parseModelEdits("nope"), NO_MODEL_EDITS);
  assert.deepEqual(parseModelEdits('{"confirmed":["a",1],"added":[{"from":{"table":"a","column":"b"},"to":{"table":"c"}}]}'), { confirmed: ["a"], rejected: [], added: [] });
});
