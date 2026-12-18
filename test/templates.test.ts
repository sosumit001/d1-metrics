// Templates: matched to your tables, offering only what fits. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { planTemplate, templateById, TEMPLATES } from "../src/templates.ts";
import type { Table } from "../src/model.ts";

const t = (name: string, cols: [string, string][]): Table => ({ name, sql: "", columns: cols.map(([n, type]) => ({ name: n, type, pk: n === "id" })) });
const text = (n: string): [string, string] => [n, "TEXT"];
const int = (n: string): [string, string] => [n, "INTEGER"];

const betterAuth: Table[] = [
  t("user", [text("id"), text("email"), int("createdAt")]),
  t("session", [text("id"), text("token"), text("userId"), int("createdAt")]),
  t("organization", [text("id"), text("name"), int("createdAt")]),
  t("member", [text("id"), text("role"), int("createdAt")]),
  t("account", [text("id"), text("password"), int("createdAt")]),
];

test("Better Auth tables fill the sign-ups template, and say what's missing", () => {
  const plan = planTemplate(templateById("auth")!, betterAuth, [], []);
  assert.deepEqual(plan.proposals.map((p) => [p.name, p.table, p.time, p.split]), [
    ["Sign-ups", "user", "createdAt", ""],
    ["Sign-ins", "session", "createdAt", ""],
    ["Organizations", "organization", "createdAt", ""],
    ["Members by role", "member", "createdAt", "role"],
  ]);
  assert.deepEqual(plan.missing, [{ name: "Invitations by status", hint: "a table like invitation" }]);
});

test("a store: revenue adds up the total, items add up quantity", () => {
  const store = [
    t("orders", [int("id"), text("status"), ["total", "REAL"], int("created_at")]),
    t("order_items", [int("id"), int("order_id"), int("quantity"), int("created_at")]),
    t("customers", [int("id"), text("email"), int("created_at")]),
  ];
  const plan = planTemplate(templateById("store")!, store, [], []);
  const by = Object.fromEntries(plan.proposals.map((p) => [p.name, p]));
  assert.equal(by["Orders by status"]!.split, "status");
  assert.equal(by["Revenue"]!.sum, "total");
  assert.equal(by["Items sold"]!.sum, "quantity");
  assert.deepEqual(plan.missing.map((m) => m.name), ["Refunds"]);
  // The SQL runs, reserved-word table names and all.
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE orders (id INTEGER, status TEXT, total REAL, created_at INTEGER)`);
  db.prepare(by["Revenue"]!.sql).all();
});

test("cancellations need a cancellation time, not when the row was made", () => {
  const withCancel = [t("subscription", [text("id"), text("status"), int("created_at"), int("canceled_at")])];
  const without = [t("subscription", [text("id"), text("status"), int("created_at")])];
  const has = planTemplate(templateById("saas")!, withCancel, [], []).proposals.find((p) => p.name === "Cancellations");
  assert.equal(has?.time, "canceled_at");
  assert.ok(planTemplate(templateById("saas")!, without, [], []).missing.some((m) => m.name === "Cancellations"));
});

test("accounts by plan needs a plan column; activity takes up to four tables", () => {
  const saas = planTemplate(templateById("saas")!, [t("workspaces", [text("id"), text("name"), int("created_at")])], [], []);
  assert.ok(saas.missing.some((m) => m.name === "New accounts by plan"));
  const logs = ["event", "lead_event", "usage", "audit_log", "webhook_event"].map((n) => t(n, [int("id"), text("type"), int("created_at")]));
  const activity = planTemplate(templateById("activity")!, [...logs, t("user", [int("id"), int("created_at")])], [], []);
  assert.equal(activity.proposals.length, 4);
  assert.ok(activity.proposals.every((p) => p.split === "type" && p.table !== "user"));
});

test("IDs stay free across templates and metrics that exist", () => {
  const ids = planTemplate(templateById("auth")!, betterAuth, [], ["sign_ups"]).proposals.map((p) => p.id);
  assert.equal(ids[0], "sign_ups_2");
  assert.equal(new Set(ids).size, ids.length);
});

test("every template draws its picture", () => {
  for (const tpl of TEMPLATES) {
    const svg = tpl.picture();
    assert.match(svg, /^<svg class="il" viewBox="0 0 320 150" aria-hidden="true"/, tpl.id);
    assert.doesNotMatch(svg, /NaN|undefined/, tpl.id);
  }
});
