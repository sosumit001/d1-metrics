// Share links: a read-only view of one dashboard for someone without an
// account (an investor, a client). Admins make them on the dashboard; each
// can expire and can be revoked. The view shows charts and numbers from the
// stored counts, never lists of rows, and never reads your app's database.

import { hashToken } from "./tokens.ts";

export const SHARE_PREFIX = "d1m_v_";
export const EXPIRIES: [string, number | null][] = [
  ["7 days", 7],
  ["30 days", 30],
  ["90 days", 90],
  ["No end date", null],
];

export interface ShareLink {
  id: string;
  dashboard: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number | null;
  views: number;
  lastViewedAt: number | null;
}

type Row = { id: string; dashboard: string; created_by: string; created_at: number; expires_at: number | null; views: number; last_viewed_at: number | null };
const toLink = (r: Row): ShareLink => ({ id: r.id, dashboard: r.dashboard, createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, views: r.views, lastViewedAt: r.last_viewed_at });

export function newShareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return SHARE_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createShare(store: D1Database, dashboard: string, by: string, days: number | null, now = Date.now()): Promise<string> {
  const token = newShareToken();
  await store
    .prepare("INSERT INTO share_links (id, hash, dashboard, created_by, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(crypto.randomUUID(), await hashToken(token), dashboard, by, now, days === null ? null : now + days * 24 * 3600_000)
    .run();
  return token;
}

export async function listShares(store: D1Database, dashboard: string, now = Date.now()): Promise<ShareLink[]> {
  const { results } = await store
    .prepare("SELECT id, dashboard, created_by, created_at, expires_at, views, last_viewed_at FROM share_links WHERE dashboard = ?1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?2) ORDER BY created_at DESC")
    .bind(dashboard, now)
    .all<Row>();
  return results.map(toLink);
}

export async function revokeShare(store: D1Database, id: string, now = Date.now()): Promise<boolean> {
  const done = await store.prepare("UPDATE share_links SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL").bind(id, now).run();
  return (done.meta.changes ?? 0) > 0;
}

// The dashboard a link opens, while it's live; counts the view.
export async function openShare(store: D1Database, token: string, now = Date.now()): Promise<ShareLink | null> {
  if (!token.startsWith(SHARE_PREFIX) || token.length > 80) return null;
  const hash = await hashToken(token);
  const row = await store
    .prepare("SELECT id, dashboard, created_by, created_at, expires_at, views, last_viewed_at FROM share_links WHERE hash = ?1 AND revoked_at IS NULL")
    .bind(hash)
    .first<Row>();
  if (!row || (row.expires_at !== null && row.expires_at <= now)) return null;
  await store.prepare("UPDATE share_links SET views = views + 1, last_viewed_at = ?2 WHERE id = ?1").bind(row.id, now).run();
  return toLink(row);
}
