// Share links: made, opened, expired, revoked. Against real SQLite.
// Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createShare, listShares, openShare, revokeShare } from "../src/share.ts";

function d1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0014_share_links.sql", import.meta.url), "utf8"));
  const statement = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}

test("a link opens its dashboard and counts views, until it expires", async () => {
  const store = d1();
  const token = await createShare(store, "main", "ana@example.com", 7, 1000);
  assert.match(token, /^d1m_v_[A-Za-z0-9_-]{32}$/);
  const opened = await openShare(store, token, 2000);
  assert.equal(opened?.dashboard, "main");
  await openShare(store, token, 3000);
  const [listed] = await listShares(store, "main", 3000);
  assert.equal(listed!.views, 2);
  assert.equal(listed!.lastViewedAt, 3000);
  assert.equal(await openShare(store, token, 1000 + 7 * 24 * 3600_000), null);
  assert.deepEqual(await listShares(store, "main", 1000 + 8 * 24 * 3600_000), []);
});

test("no end date lasts until revoked; revoked links stop at once", async () => {
  const store = d1();
  const token = await createShare(store, "product", "ana@example.com", null, 1000);
  assert.ok(await openShare(store, token, 1000 + 400 * 24 * 3600_000));
  const [link] = await listShares(store, "product", 2000);
  assert.equal(await revokeShare(store, link!.id), true);
  assert.equal(await revokeShare(store, link!.id), false);
  assert.equal(await openShare(store, token, 3000), null);
});

test("made-up or malformed tokens open nothing", async () => {
  const store = d1();
  await createShare(store, "main", "ana@example.com", 7, 1000);
  for (const t of ["d1m_v_guess", "", "x".repeat(200), "d1m_s_session"]) assert.equal(await openShare(store, t, 2000), null, t);
});
