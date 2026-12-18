// OAuth 2.1 for AI apps that sign in that way (Claude's custom connectors):
// the app registers itself (RFC 7591), sends the person to /authorize, where
// Cloudflare Access signs them in and they approve, then trades the code for
// tokens at /token, with PKCE (S256). Access tokens last an hour; refresh
// tokens 30 days and rotate on use. Only SHA-256 hashes are stored.
//
// The metadata documents (RFC 8414, RFC 9728) tell the app where all this is.

import { hashToken } from "./tokens.ts";

export const ACCESS_PREFIX = "d1o_";
const REFRESH_PREFIX = "d1r_";
const CODE_TTL = 5 * 60_000;
const ACCESS_TTL = 60 * 60_000;
const REFRESH_TTL = 30 * 24 * 60 * 60_000;

export const random = (prefix: string) => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return prefix + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const b64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function s256(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

// ------------------------------------------------------------ metadata

export function protectedResource(origin: string) {
  return { resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"], resource_name: "d1-metrics" };
}

export function authorizationServer(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["metrics"],
  };
}

// ------------------------------------------------------------ clients

export interface Client {
  clientId: string;
  name: string;
  redirectUris: string[];
  secretHash: string | null;
}

// Where an app may send people back to: https anywhere, http only on this machine.
export function okRedirect(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 500) return false;
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

type Json = Record<string, unknown>;
const oauthError = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: { "Cache-Control": "no-store" } });

export async function register(store: D1Database, body: Json, now = Date.now()): Promise<Response> {
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(okRedirect)) {
    return oauthError("invalid_redirect_uri", "redirect_uris must be 1 to 10 https addresses (or http on localhost).");
  }
  const method = typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "client_secret_basic";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(method)) return oauthError("invalid_client_metadata", `${method} isn't supported.`);
  const name = (typeof body.client_name === "string" ? body.client_name : "").replace(/\s+/g, " ").trim().slice(0, 80) || "An AI app";
  const clientId = crypto.randomUUID();
  const secret = method === "none" ? null : random("d1s_");
  await store
    .prepare("INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(clientId, secret ? await hashToken(secret) : null, name, JSON.stringify(uris), now)
    .run();
  return Response.json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function getClient(store: D1Database, clientId: string): Promise<Client | null> {
  const row = await store
    .prepare("SELECT client_id, name, redirect_uris, secret_hash FROM oauth_clients WHERE client_id = ?1")
    .bind(clientId)
    .first<{ client_id: string; name: string; redirect_uris: string; secret_hash: string | null }>();
  return row ? { clientId: row.client_id, name: row.name, redirectUris: JSON.parse(row.redirect_uris), secretHash: row.secret_hash } : null;
}

// ------------------------------------------------------------ authorize

export interface AuthorizeAsk {
  client: Client;
  redirectUri: string;
  state: string | null;
  challenge: string;
}

// Checks /authorize's query. A bad client or redirect is shown on the page
// (never redirected to); anything else goes back to the app as an error.
export async function readAuthorize(store: D1Database, q: URLSearchParams): Promise<AuthorizeAsk | { page: string } | { redirect: string }> {
  const client = await getClient(store, q.get("client_id") ?? "");
  if (!client) return { page: "This app isn't registered with d1-metrics. Remove it in the app and add d1-metrics again." };
  const redirectUri = q.get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : "");
  if (!client.redirectUris.includes(redirectUri)) return { page: "This app asked to come back to an address it didn't register." };
  const back = (error: string, description: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (q.get("state")) u.searchParams.set("state", q.get("state")!);
    return { redirect: u.toString() };
  };
  if (q.get("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code.");
  const challenge = q.get("code_challenge") ?? "";
  if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return back("invalid_request", "PKCE with S256 is required.");
  return { client, redirectUri, state: q.get("state"), challenge };
}

export async function approve(store: D1Database, ask: AuthorizeAsk, email: string, now = Date.now()): Promise<string> {
  const code = random("d1c_");
  await store
    .prepare("INSERT INTO oauth_codes (code_hash, client_id, email, redirect_uri, challenge, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(await hashToken(code), ask.client.clientId, email, ask.redirectUri, ask.challenge, now + CODE_TTL)
    .run();
  const u = new URL(ask.redirectUri);
  u.searchParams.set("code", code);
  if (ask.state) u.searchParams.set("state", ask.state);
  return u.toString();
}

export function deny(ask: AuthorizeAsk): string {
  const u = new URL(ask.redirectUri);
  u.searchParams.set("error", "access_denied");
  u.searchParams.set("error_description", "The person declined.");
  if (ask.state) u.searchParams.set("state", ask.state);
  return u.toString();
}

// ------------------------------------------------------------ token

async function clientFrom(store: D1Database, request: Request, form: URLSearchParams): Promise<Client | null> {
  let id = form.get("client_id") ?? "";
  let secret = form.get("client_secret");
  const basic = request.headers.get("Authorization")?.match(/^Basic\s+(.+)$/i)?.[1];
  if (basic) {
    try {
      const [u, p] = atob(basic).split(":");
      id = decodeURIComponent(u ?? "");
      secret = decodeURIComponent(p ?? "");
    } catch {
      return null;
    }
  }
  const client = await getClient(store, id);
  if (!client) return null;
  if (client.secretHash) return secret && (await hashToken(secret)) === client.secretHash ? client : null;
  return client; // public: PKCE proves it
}

async function issue(store: D1Database, clientId: string, email: string, now: number, grantId: string | null) {
  const access = random(ACCESS_PREFIX);
  const refresh = random(REFRESH_PREFIX);
  if (grantId) {
    await store
      .prepare("UPDATE oauth_grants SET access_hash = ?2, access_expires_at = ?3, refresh_hash = ?4, refresh_expires_at = ?5 WHERE id = ?1")
      .bind(grantId, await hashToken(access), now + ACCESS_TTL, await hashToken(refresh), now + REFRESH_TTL)
      .run();
  } else {
    await store
      .prepare(
        "INSERT INTO oauth_grants (id, client_id, email, access_hash, access_expires_at, refresh_hash, refresh_expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      )
      .bind(crypto.randomUUID(), clientId, email, await hashToken(access), now + ACCESS_TTL, await hashToken(refresh), now + REFRESH_TTL, now)
      .run();
  }
  return Response.json(
    { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: "metrics" },
    { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
  );
}

export async function token(store: D1Database, request: Request, now = Date.now()): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const client = await clientFrom(store, request, form);
  if (!client) return oauthError("invalid_client", "Unknown app, or the wrong secret.", 401);
  const grant = form.get("grant_type");

  if (grant === "authorization_code") {
    const row = await store
      .prepare("SELECT client_id, email, redirect_uri, challenge, expires_at, used_at FROM oauth_codes WHERE code_hash = ?1")
      .bind(await hashToken(form.get("code") ?? ""))
      .first<{ client_id: string; email: string; redirect_uri: string; challenge: string; expires_at: number; used_at: number | null }>();
    if (!row || row.used_at || row.expires_at < now || row.client_id !== client.clientId) return oauthError("invalid_grant", "That code is unknown, used or expired.");
    if ((form.get("redirect_uri") ?? row.redirect_uri) !== row.redirect_uri) return oauthError("invalid_grant", "redirect_uri doesn't match.");
    if ((await s256(form.get("code_verifier") ?? "")) !== row.challenge) return oauthError("invalid_grant", "The PKCE code_verifier doesn't match.");
    // One use only: a second try is refused even if it races the first.
    const used = await store.prepare("UPDATE oauth_codes SET used_at = ?2 WHERE code_hash = ?1 AND used_at IS NULL").bind(await hashToken(form.get("code")!), now).run();
    if (!used.meta.changes) return oauthError("invalid_grant", "That code was already used.");
    return issue(store, client.clientId, row.email, now, null);
  }

  if (grant === "refresh_token") {
    const row = await store
      .prepare("SELECT id, client_id, email, refresh_expires_at, revoked_at FROM oauth_grants WHERE refresh_hash = ?1")
      .bind(await hashToken(form.get("refresh_token") ?? ""))
      .first<{ id: string; client_id: string; email: string; refresh_expires_at: number; revoked_at: number | null }>();
    if (!row || row.revoked_at || row.refresh_expires_at < now || row.client_id !== client.clientId) return oauthError("invalid_grant", "That refresh token is unknown, revoked or expired.");
    return issue(store, client.clientId, row.email, now, row.id);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

// Whose OAuth access token this is, or null. Notes use at most once a minute.
export async function grantOwner(store: D1Database, accessToken: string, now = Date.now()): Promise<string | null> {
  const row = await store
    .prepare("SELECT id, email, access_expires_at, last_used_at FROM oauth_grants WHERE access_hash = ?1 AND revoked_at IS NULL")
    .bind(await hashToken(accessToken))
    .first<{ id: string; email: string; access_expires_at: number; last_used_at: number | null }>();
  if (!row || row.access_expires_at < now) return null;
  if (!row.last_used_at || now - row.last_used_at > 60_000) {
    await store.prepare("UPDATE oauth_grants SET last_used_at = ?2 WHERE id = ?1").bind(row.id, now).run();
  }
  return row.email;
}

// ------------------------------------------------------------ connected apps

export interface ConnectedApp {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export async function listApps(store: D1Database, email: string): Promise<ConnectedApp[]> {
  const { results } = await store
    .prepare(
      `SELECT g.id, c.name, g.created_at, g.last_used_at FROM oauth_grants g JOIN oauth_clients c ON c.client_id = g.client_id
       WHERE g.email = ?1 AND g.revoked_at IS NULL AND g.refresh_expires_at > ?2 ORDER BY g.created_at DESC`,
    )
    .bind(email, Date.now())
    .all<{ id: string; name: string; created_at: number; last_used_at: number | null }>();
  return results.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

export async function revokeApp(store: D1Database, email: string, id: string, now = Date.now()): Promise<boolean> {
  const done = await store.prepare("UPDATE oauth_grants SET revoked_at = ?3 WHERE id = ?1 AND email = ?2 AND revoked_at IS NULL").bind(id, email, now).run();
  return (done.meta.changes ?? 0) > 0;
}
