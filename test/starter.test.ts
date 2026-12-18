// Starter dashboards: which tables get a chart, split by what. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { asDashboard, freeSlug, parseStored, planStarter, sampleQuery, starterTitle } from "../src/starter.ts";
import type { Link, Table } from "../src/model.ts";

const t = (name: string, cols: string[]): Table => ({
  name,
  sql: "",
  columns: cols.map((c) => ({ name: c, type: /_at$/.test(c) ? "INTEGER" : "TEXT", pk: c === "id" })),
});
const tables: Table[] = [
  t("user", ["id", "email", "createdAt", "updatedAt"]),
  t("organization", ["id", "name", "plan", "created_at"]),
  t("member", ["id", "user_id", "organization_id", "role", "created_at"]),
  t("lead", ["id", "organization_id", "lead_status", "updated_at", "first_seen_at"]),
  t("session", ["id", "token", "created_at"]),
  t("account", ["id", "password", "created_at"]),
  t("d1_migrations", ["id", "name", "applied_at"]),
  t("tag", ["id", "name"]),
  t("audit_log", ["id", "action", "updated_at"]),
];
const links: Link[] = [
  { from: { table: "member", column: "user_id" }, to: { table: "user", column: "id" } },
  { from: { table: "member", column: "organization_id" }, to: { table: "organization", column: "id" } },
  { from: { table: "lead", column: "organization_id" }, to: { table: "organization", column: "id" } },
];

test("tables that record when things happen, most-linked first", () => {
  const plan = planStarter(tables, links, []);
  assert.deepEqual(plan.map((p) => p.table), ["organization", "member", "user", "lead"]);
  assert.deepEqual(plan.map((p) => p.time), ["created_at", "created_at", "createdAt", "first_seen_at"]);
});

test("split by a column like plan, role or status", () => {
  const plan = Object.fromEntries(planStarter(tables, links, []).map((p) => [p.table, p]));
  assert.equal(plan.organization!.split, "plan");
  assert.equal(plan.member!.split, "role");
  assert.equal(plan.lead!.split, "lead_status");
  assert.equal(plan.user!.split, "");
  assert.equal(plan.organization!.name, "Organizations by plan");
  assert.match(plan.organization!.sql, /^SELECT t\.\*\nFROM "organization" AS t$/);
});

test("IDs never clash with metrics that exist", () => {
  const ids = planStarter(tables, links, ["organizations_by_plan", "users"]).map((p) => p.id);
  assert.ok(ids.includes("organizations_by_plan_2"));
  assert.ok(ids.includes("users_2"));
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z][a-z0-9_]*$/);
});

test("the time sample reads a few non-empty values", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "user" (id TEXT, createdAt INTEGER); INSERT INTO "user" VALUES ('a', NULL), ('b', 1765000000000)`);
  assert.deepEqual(db.prepare(sampleQuery({ table: "user", time: "createdAt" })).all().map((r) => (r as { v: number }).v), [1765000000000]);
});

test("dashboards kept in settings, read safely", () => {
  assert.deepEqual(parseStored("nope"), []);
  const list = parseStored(JSON.stringify([{ slug: "acme-db", title: "Acme db", intro: "<b>x</b>" }, { slug: "../evil", title: "x" }, { title: "no slug" }]));
  assert.equal(list.length, 1);
  const d = asDashboard(list[0]!, (s) => s.replace(/</g, "&lt;"));
  assert.equal(d.stored, true);
  assert.deepEqual(d.blocks, [{ type: "html", html: "<p>&lt;b>x&lt;/b></p>" }]);
  assert.equal(freeSlug("Acme db", ["acme-db"]), "acme-db-2");
  assert.equal(freeSlug("Main", []), "main-2");
  assert.equal(freeSlug("!!!", []), "dashboard");
  assert.equal(starterTitle("acme-db"), "Acme db");
  assert.equal(starterTitle(null), "Starter");
});
