// OAuth for Claude's custom connectors: register, approve, trade the code with
// PKCE, refresh, revoke. Against real SQLite. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { approve, authorizationServer, grantOwner, listApps, protectedResource, readAuthorize, register, revokeApp, s256, token } from "../src/oauth.ts";

// Just enough of D1 over node:sqlite.
function d1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0012_oauth.sql", import.meta.url), "utf8"));
  const statement = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const verifier = "a".repeat(20) + "-verifier-" + "b".repeat(30);

async function connect(store: D1Database, method = "none") {
  const reg = await register(store, { client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: method });
  assert.equal(reg.status, 201);
  const client = (await reg.json()) as { client_id: string; client_secret?: string };
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: await s256(verifier), code_challenge_method: "S256", state: "xyz" });
  const ask = await readAuthorize(store, q);
  assert.ok("client" in ask);
  const back = new URL(await approve(store, ask, "ana@example.com"));
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "xyz");
  return { client, code: back.searchParams.get("code")! };
}
const tokenRequest = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request("https://m.example/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(fields).toString() });

test("discovery documents point at each other", () => {
  assert.deepEqual(protectedResource("https://m.example").authorization_servers, ["https://m.example"]);
  const as = authorizationServer("https://m.example");
  assert.equal(as.token_endpoint, "https://m.example/token");
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
});

test("register, approve, and trade the code with PKCE", async () => {
  const store = d1();
  const { client, code } = await connect(store);
  const bad = await token(store, tokenRequest({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: "wrong-" + verifier, redirect_uri: REDIRECT }));
  assert.equal(bad.status, 400);
  const ok = await token(store, tokenRequest({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT }));
  assert.equal(ok.status, 200);
  const t = (await ok.json()) as { access_token: string; refresh_token: string; expires_in: number };
  assert.match(t.access_token, /^d1o_/);
  assert.equal(t.expires_in, 3600);
  assert.equal(await grantOwner(store, t.access_token), "ana@example.com");
  // A code works once.
  const again = await token(store, tokenRequest({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier }));
  assert.equal(again.status, 400);
});

test("refresh rotates both tokens; the old ones stop working", async () => {
  const store = d1();
  const { client, code } = await connect(store);
  const first = (await (await token(store, tokenRequest({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier }))).json()) as any;
  const second = (await (await token(store, tokenRequest({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: first.refresh_token }))).json()) as any;
  assert.ok(second.access_token && second.access_token !== first.access_token);
  assert.equal(await grantOwner(store, first.access_token), null);
  assert.equal(await grantOwner(store, second.access_token), "ana@example.com");
  const reused = await token(store, tokenRequest({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: first.refresh_token }));
  assert.equal(reused.status, 400);
  assert.equal((await listApps(store, "ana@example.com")).length, 1);
});

test("a confidential client must show its secret; disconnecting ends access", async () => {
  const store = d1();
  const { client, code } = await connect(store, "client_secret_basic");
  assert.ok(client.client_secret);
  const noSecret = await token(store, tokenRequest({ grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: verifier }));
  assert.equal(noSecret.status, 401);
  const basic = "Basic " + btoa(`${client.client_id}:${client.client_secret}`);
  const ok = (await (await token(store, tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier }, { Authorization: basic }))).json()) as any;
  assert.ok(ok.access_token);
  const [app] = await listApps(store, "ana@example.com");
  assert.equal(await revokeApp(store, "someone@example.com", app!.id), false);
  assert.equal(await revokeApp(store, "ana@example.com", app!.id), true);
  assert.equal(await grantOwner(store, ok.access_token), null);
});

test("bad registrations and requests are refused", async () => {
  const store = d1();
  for (const redirect_uris of [[], ["http://evil.example/cb"], ["javascript:alert(1)"], "https://x.example"]) {
    assert.equal((await register(store, { redirect_uris })).status, 400, JSON.stringify(redirect_uris));
  }
  assert.equal((await register(store, { redirect_uris: ["http://localhost:3333/cb"] })).status, 201);
  const reg = (await (await register(store, { redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" })).json()) as { client_id: string };
  const elsewhere = await readAuthorize(store, new URLSearchParams({ client_id: reg.client_id, redirect_uri: "https://evil.example/cb", response_type: "code" }));
  assert.ok("page" in elsewhere);
  const noPkce = await readAuthorize(store, new URLSearchParams({ client_id: reg.client_id, redirect_uri: REDIRECT, response_type: "code", state: "s" }));
  assert.ok("redirect" in noPkce && noPkce.redirect.includes("error=invalid_request") && noPkce.redirect.includes("state=s"));
  assert.ok("page" in (await readAuthorize(store, new URLSearchParams({ client_id: "nope" }))));
});
