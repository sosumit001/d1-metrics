// The Cloudflare API token: listing D1 databases, and the Setup check built
// on it. Cloudflare is faked here. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkToken, CloudflareError, listDatabases } from "../src/cloudflare.ts";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "test-token";

// A fake Cloudflare: answers each request with the next response.
function fakeCloudflare(...answers: { status?: number; body: unknown }[]) {
  const seen: { url: string; auth: string | null }[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get("Authorization") });
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  };
  return { fetcher, seen };
}

const db = (name: string, size = 2048) => ({ uuid: `id-${name}`, name, file_size: size, created_at: "2026-01-01T00:00:00Z" });

test("lists the account's databases, every page, by name", async () => {
  const cf = fakeCloudflare(
    { body: { success: true, result: [db("zeta"), db("alpha")], result_info: { page: 1, total_pages: 2 } } },
    { body: { success: true, result: [db("mid")], result_info: { page: 2, total_pages: 2 } } },
  );
  const found = await listDatabases(TOKEN, ACCOUNT, cf.fetcher);
  assert.deepEqual(found.map((d) => d.name), ["alpha", "mid", "zeta"]);
  assert.equal(found[0].id, "id-alpha");
  assert.equal(cf.seen.length, 2);
  assert.match(cf.seen[0].url, new RegExp(`/accounts/${ACCOUNT}/d1/database\\?per_page=100&page=1$`));
  assert.equal(cf.seen[0].auth, `Bearer ${TOKEN}`);
});

test("a malformed account ID is caught before calling Cloudflare", async () => {
  const cf = fakeCloudflare();
  await assert.rejects(listDatabases(TOKEN, "my-account", cf.fetcher), CloudflareError);
  assert.equal(cf.seen.length, 0);
});

test("Cloudflare's refusals are explained", async () => {
  const cases: [number, unknown, RegExp][] = [
    [401, { success: false, errors: [{ code: 10000, message: "Authentication error" }] }, /refused the token/],
    [403, { success: false, errors: [{ code: 9109, message: "Unauthorized to access requested resource" }] }, /D1, Read permission/],
    [404, { success: false, errors: [{ code: 7003, message: "Could not route" }] }, /doesn't know that account/],
    [429, { success: false, errors: [] }, /rate-limiting/],
    [500, "not json", /answered 500/],
  ];
  for (const [status, body, expected] of cases) {
    const cf = fakeCloudflare({ status, body });
    await assert.rejects(listDatabases(TOKEN, ACCOUNT, cf.fetcher), expected);
  }
});

test("the Setup check: optional until set, then done or needing a fix", async () => {
  const none = await checkToken(undefined, undefined);
  assert.equal(none.status, "optional");

  const half = await checkToken(TOKEN, undefined);
  assert.equal(half.status, "problem");
  assert.match(half.summary, /CF_ACCOUNT_ID is missing/);

  const works = await checkToken(TOKEN, ACCOUNT, async () => [
    { id: "a", name: "app-db", size: 3 * 1024 * 1024, createdAt: null },
    { id: "b", name: "logs", size: null, createdAt: null },
  ]);
  assert.equal(works.status, "ok");
  assert.match(works.summary, /2 D1 databases/);
  assert.match(works.summary, /Choose which one to read/);

  const empty = await checkToken(TOKEN, ACCOUNT, async () => []);
  assert.equal(empty.status, "problem");

  const refused = await checkToken(TOKEN, ACCOUNT, async () => {
    throw new CloudflareError("Cloudflare refused the token.");
  });
  assert.equal(refused.status, "problem");
  assert.equal(refused.summary, "Cloudflare refused the token.");
});

test("the token never appears in what Setup shows", async () => {
  const secret = "s3cr3t-token-value";
  for (const list of [async () => [], async () => { throw new Error(`bad ${secret}`); }]) {
    const check = await checkToken(secret, ACCOUNT, list as never);
    assert.ok(!JSON.stringify(check).includes(secret));
  }
});

// A fake Cloudflare query endpoint over a real SQLite database.
import { DatabaseSync } from "node:sqlite";
import { apiDatabase } from "../src/cloudflare.ts";

function fakeQueryEndpoint() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, created_at INTEGER);
    INSERT INTO users (email, created_at) VALUES ('a@example.com', 1), ('b@example.com', 2), ('c@example.com', 3);`);
  const calls: { url: string; method?: string; body: { sql: string; params: unknown[] } }[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url, method: init?.method, body });
    try {
      const stmt = sqlite.prepare(body.sql);
      stmt.setReturnArrays(true);
      const rows = stmt.all(...(body.params ?? [])) as unknown as unknown[][];
      const columns = stmt.columns().map((c) => c.name);
      return Response.json({ success: true, errors: [], result: [{ results: { columns, rows }, meta: { rows_read: 3 }, success: true }] });
    } catch (error) {
      return Response.json({ success: false, errors: [{ code: 7500, message: `${(error as Error).message}: SQLITE_ERROR` }], result: null }, { status: 400 });
    }
  };
  return { fetcher, calls };
}

const PICKED = { id: "db-uuid-1", name: "app-db" };

test("a chosen database answers like a binding, through the API", async () => {
  const cf = fakeQueryEndpoint();
  const db = apiDatabase(TOKEN, ACCOUNT, PICKED, cf.fetcher);

  const all = await db.prepare("SELECT email FROM users WHERE id >= ?1 ORDER BY id").bind(2).all<{ email: string }>();
  assert.deepEqual(all.results, [{ email: "b@example.com" }, { email: "c@example.com" }]);
  assert.equal(cf.calls[0].method, "POST");
  assert.match(cf.calls[0].url, new RegExp(`/accounts/${ACCOUNT}/d1/database/db-uuid-1/raw$`));
  assert.deepEqual(cf.calls[0].body.params, ["2"]); // Cloudflare takes text params

  assert.deepEqual(await db.prepare("SELECT count(*) AS n FROM users").first(), { n: 3 });
  assert.equal(await db.prepare("SELECT count(*) AS n FROM users").first("n"), 3);
  assert.equal(await db.prepare("SELECT 1 FROM users WHERE 0").first(), null);

  const stmt = db.prepare("SELECT id, email FROM users ORDER BY id LIMIT 2");
  const raw = await stmt.raw({ columnNames: true });
  assert.deepEqual(raw, [["id", "email"], [1, "a@example.com"], [2, "b@example.com"]]);
  assert.equal((stmt as unknown as { rowsRead: number }).rowsRead, 3);
});

test("a chosen database reports the database's own errors, and never writes", async () => {
  const cf = fakeQueryEndpoint();
  const db = apiDatabase(TOKEN, ACCOUNT, PICKED, cf.fetcher);
  await assert.rejects(db.prepare("SELECT * FROM nope").all(), /no such table: nope/);
  await assert.rejects(db.prepare("DELETE FROM users").run(), /only reads/);
  await assert.rejects(db.batch([]), /only reads/);
  assert.equal(cf.calls.length, 1); // the refused writes never reached Cloudflare
});

test("a chosen database without the token says what's missing", async () => {
  const cf = fakeQueryEndpoint();
  const db = apiDatabase(undefined, ACCOUNT, PICKED, cf.fetcher);
  await assert.rejects(db.prepare("SELECT 1").all(), /reads app-db through a Cloudflare API token, but CF_API_TOKEN or CF_ACCOUNT_ID is missing/);
  assert.equal(cf.calls.length, 0);
});
