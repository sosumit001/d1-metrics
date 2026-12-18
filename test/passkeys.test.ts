// Built-in sign-in: which mode, sessions, invite links, the first admin, and
// keeping at least one passkey. Against real SQLite. Run with `npm test`.
// (The WebAuthn checks themselves are @simplewebauthn/server's, exercised end
// to end in the browser.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { authMode, cookie, createInvite, createSession, deviceName, endAllSessions, endSession, firstRun, readCookie, readInvite, removePasskey, sessionEmail, useInvite } from "../src/passkeys.ts";

function d1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0006_people.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0013_passkeys.sql", import.meta.url), "utf8"));
  const statement = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { prepare: (sql: string) => statement(sql), db } as unknown as D1Database;
}
const raw = (store: D1Database) => (store as unknown as { db: DatabaseSync }).db;
const addKey = (store: D1Database, id: string, email: string) =>
  raw(store).prepare("INSERT INTO passkeys (id, email, public_key, counter, name, created_at) VALUES (?, ?, 'pk', 0, 'Chrome on Mac', 1)").run(id, email);

test("Access when both settings are there, passkeys when neither", () => {
  assert.equal(authMode({ ACCESS_TEAM_DOMAIN: "https://t.cloudflareaccess.com", ACCESS_AUD: "abc" }), "access");
  assert.equal(authMode({}), "passkeys");
  assert.equal(authMode({ ACCESS_TEAM_DOMAIN: " ", ACCESS_AUD: "" }), "passkeys");
  assert.equal(authMode({ ACCESS_AUD: "abc" }), "misconfigured");
});

test("sessions: kept as hashes, expire, end", async () => {
  const store = d1();
  const token = await createSession(store, "ana@example.com", 1000);
  assert.match(token, /^d1m_s_/);
  assert.equal(raw(store).prepare("SELECT count(*) AS n FROM sessions WHERE hash = ?").get(token).n, 0);
  assert.equal(await sessionEmail(store, token, 2000), "ana@example.com");
  assert.equal(await sessionEmail(store, token, 1000 + 31 * 24 * 3600_000), null);
  assert.equal(await sessionEmail(store, "d1m_s_nope", 2000), null);
  await endSession(store, token);
  assert.equal(await sessionEmail(store, token, 2000), null);
  const a = await createSession(store, "bob@example.com");
  const b = await createSession(store, "bob@example.com");
  await endAllSessions(store, "bob@example.com");
  assert.equal(await sessionEmail(store, a), null);
  assert.equal(await sessionEmail(store, b), null);
});

test("invite links: once, for 7 days, and a new one replaces the old", async () => {
  const store = d1();
  const first = await createInvite(store, "bob@example.com", "ana@example.com", 1000);
  const second = await createInvite(store, "bob@example.com", "ana@example.com", 2000);
  assert.equal(await readInvite(store, first, 3000), null);
  assert.deepEqual(await readInvite(store, second, 3000), { email: "bob@example.com" });
  assert.equal(await readInvite(store, second, 2000 + 8 * 24 * 3600_000), null);
  assert.equal(await useInvite(store, second, 3000), true);
  assert.equal(await useInvite(store, second, 3000), false);
  assert.equal(await readInvite(store, second, 3000), null);
});

test("the first passkey: anyone on a fresh deploy, else only the named admins, then nobody", async () => {
  const store = d1();
  let first = await firstRun(store, []);
  assert.ok(first?.allowed("anyone@example.com"));
  first = await firstRun(store, ["boss@example.com"]);
  assert.ok(first?.allowed("boss@example.com") && !first.allowed("mal@example.com"));
  raw(store).prepare("INSERT INTO people (email, role, added_at) VALUES ('ana@example.com', 'admin', 1)").run();
  first = await firstRun(store, []);
  assert.ok(first?.allowed("ana@example.com") && !first.allowed("mal@example.com"));
  addKey(store, "k1", "ana@example.com");
  assert.equal(await firstRun(store, []), null);
});

test("a passkey can be removed, but never the last one, and only your own", async () => {
  const store = d1();
  addKey(store, "k1", "ana@example.com");
  addKey(store, "k2", "bob@example.com");
  assert.match((await removePasskey(store, "ana@example.com", "k1"))!, /only passkey/);
  assert.match((await removePasskey(store, "ana@example.com", "k2"))!, /isn't yours/);
  addKey(store, "k3", "ana@example.com");
  assert.equal(await removePasskey(store, "ana@example.com", "k1"), null);
});

test("cookies and device names", () => {
  assert.equal(cookie("d1m_session", "a b", 60_000), "d1m_session=a%20b; Path=/; Max-Age=60; HttpOnly; Secure; SameSite=Lax");
  const r = new Request("https://m.example/", { headers: { Cookie: "x=1; d1m_session=a%20b; y=2" } });
  assert.equal(readCookie(r, "d1m_session"), "a b");
  assert.equal(readCookie(r, "missing"), null);
  assert.equal(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"), "Chrome on Mac");
  assert.equal(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), "Safari on iPhone or iPad");
  assert.equal(deviceName(null), "A device");
});
