// Personal tokens for AI clients. A token is 32 random bytes, shown once;
// d1-metrics keeps only its SHA-256 hash, so a leaked database doesn't leak
// tokens. Each token acts as the person who made it, with their current role:
// change their role and the token follows; remove them and it stops working.

export const TOKEN_PREFIX = "d1m_";
const MAX_PER_PERSON = 10;

export interface TokenRow {
  id: string;
  name: string;
  hint: string;
  createdAt: number;
  lastUsedAt: number | null;
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hashToken(token: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
}

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return TOKEN_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function cleanTokenName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 40) || "AI client";
}

// Makes a token; returns it (the only time it's seen) or why not.
export async function createToken(store: D1Database, email: string, name: string, now = Date.now()): Promise<{ token: string } | { problem: string }> {
  const count = await store.prepare("SELECT count(*) AS n FROM api_tokens WHERE email = ?1 AND revoked_at IS NULL").bind(email).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PER_PERSON) return { problem: `You have ${MAX_PER_PERSON} tokens already. Revoke one you no longer use first.` };
  const token = newToken();
  await store
    .prepare("INSERT INTO api_tokens (id, email, name, hash, hint, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(crypto.randomUUID(), email, cleanTokenName(name), await hashToken(token), token.slice(-4), now)
    .run();
  return { token };
}

export async function listTokens(store: D1Database, email: string): Promise<TokenRow[]> {
  const { results } = await store
    .prepare("SELECT id, name, hint, created_at, last_used_at FROM api_tokens WHERE email = ?1 AND revoked_at IS NULL ORDER BY created_at DESC")
    .bind(email)
    .all<{ id: string; name: string; hint: string; created_at: number; last_used_at: number | null }>();
  return results.map((r) => ({ id: r.id, name: r.name, hint: r.hint, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

// Only the person's own tokens.
export async function revokeToken(store: D1Database, email: string, id: string, now = Date.now()): Promise<boolean> {
  const done = await store.prepare("UPDATE api_tokens SET revoked_at = ?3 WHERE id = ?1 AND email = ?2 AND revoked_at IS NULL").bind(id, email, now).run();
  return (done.meta.changes ?? 0) > 0;
}

// Whose token this is, from an Authorization: Bearer header. Notes when it
// was last used, at most once a minute.
export async function tokenOwner(store: D1Database, header: string | null, now = Date.now()): Promise<string | null> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  const row = await store
    .prepare("SELECT id, email, last_used_at FROM api_tokens WHERE hash = ?1 AND revoked_at IS NULL")
    .bind(await hashToken(token))
    .first<{ id: string; email: string; last_used_at: number | null }>();
  if (!row) return null;
  if (!row.last_used_at || now - row.last_used_at > 60_000) {
    await store.prepare("UPDATE api_tokens SET last_used_at = ?2 WHERE id = ?1").bind(row.id, now).run();
  }
  return row.email;
}
