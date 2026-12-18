// Who may do what. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { can, changePerson, listPeople, parseEmails, whoIs } from "../src/roles.ts";
import { fakeD1 } from "./d1-fake.ts";

const store = () => fakeD1("migrations");

test("what each role can do", () => {
  assert.equal(can("viewer", "view"), true);
  assert.equal(can("viewer", "refresh"), true);
  assert.equal(can("viewer", "explore"), false);
  assert.equal(can("editor", "explore"), true);
  assert.equal(can("editor", "manage_people"), false);
  assert.equal(can("admin", "manage_people"), true);
});

test("admin emails are read loosely and lower-cased", () => {
  assert.deepEqual(parseEmails(" A@x.com, b@Y.com;c@z.io  not-an-email "), ["a@x.com", "b@y.com", "c@z.io"]);
  assert.deepEqual(parseEmails(undefined), []);
});

test("on a fresh deploy the first person in becomes admin, the next a viewer", async () => {
  const db = store();
  const first = await whoIs(db, "Founder@Acme.com", []);
  assert.deepEqual([first.email, first.role, first.source], ["founder@acme.com", "admin", "first"]);
  const second = await whoIs(db, "teammate@acme.com", []);
  assert.equal(second.role, "viewer");
  // Coming back changes nothing.
  assert.equal((await whoIs(db, "founder@acme.com", [])).role, "admin");
});

test("with ADMIN_EMAILS set, nobody becomes admin just by being first", async () => {
  const db = store();
  assert.equal((await whoIs(db, "stranger@acme.com", ["boss@acme.com"])).role, "viewer");
  const boss = await whoIs(db, "BOSS@acme.com", ["boss@acme.com"]);
  assert.deepEqual([boss.role, boss.source], ["admin", "settings"]);
});

test("admins change roles; nobody else can", async () => {
  const db = store();
  const admin = await whoIs(db, "a@acme.com", []);
  const viewer = await whoIs(db, "v@acme.com", []);
  assert.match((await changePerson(db, viewer, [], { email: "v@acme.com", role: "admin" }))!, /only admins/i);
  assert.equal(await changePerson(db, admin, [], { email: "v@acme.com", role: "editor" }), null);
  assert.equal((await whoIs(db, "v@acme.com", [])).role, "editor");
  // Adding someone before they sign in.
  assert.equal(await changePerson(db, admin, [], { email: "New@acme.com", role: "editor" }), null);
  assert.equal((await whoIs(db, "new@acme.com", [])).role, "editor");
});

test("the last admin stays, and settings admins can't be changed on the page", async () => {
  const db = store();
  const admin = await whoIs(db, "a@acme.com", []);
  assert.match((await changePerson(db, admin, [], { email: "a@acme.com", role: "viewer" }))!, /last admin/i);
  assert.match((await changePerson(db, admin, [], { email: "a@acme.com", role: "remove" }))!, /last admin/i);
  await changePerson(db, admin, [], { email: "b@acme.com", role: "admin" });
  assert.equal(await changePerson(db, admin, [], { email: "a@acme.com", role: "viewer" }), null);

  const db2 = store();
  const boss = await whoIs(db2, "boss@acme.com", ["boss@acme.com"]);
  assert.match((await changePerson(db2, boss, ["boss@acme.com"], { email: "boss@acme.com", role: "viewer" }))!, /ADMIN_EMAILS/);
});

test("bad input is refused", async () => {
  const db = store();
  const admin = await whoIs(db, "a@acme.com", []);
  assert.match((await changePerson(db, admin, [], { email: "nope", role: "editor" }))!, /email/i);
  assert.match((await changePerson(db, admin, [], { email: "x@acme.com", role: "owner" as never }))!, /viewer, editor or admin/i);
  assert.equal((await listPeople(db)).length, 1);
});
