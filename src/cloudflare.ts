// Talks to Cloudflare's API with a token you give d1-metrics, so it can see
// the D1 databases in your account without each one being bound in
// wrangler.jsonc. Give it a token with only "D1 Read": Cloudflare itself then
// refuses any write over the API, whatever SQL reaches it.

import type { Check } from "./setup";

const API = "https://api.cloudflare.com/client/v4";

export interface D1Info {
  id: string;
  name: string;
  size: number | null; // bytes
  createdAt: string | null;
}

export class CloudflareError extends Error {}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page?: number; total_pages?: number };
}

// Every D1 database the token can see in the account, by name.
export async function listDatabases(token: string, accountId: string, fetcher: Fetch = fetch): Promise<D1Info[]> {
  if (!/^[0-9a-f]{32}$/i.test(accountId)) {
    throw new CloudflareError("CF_ACCOUNT_ID doesn't look like an account ID: it's 32 letters and digits, shown on your account's Overview page.");
  }
  const found: D1Info[] = [];
  for (let page = 1; page <= 20; page++) {
    const body = await call<{ uuid: string; name: string; file_size?: number; created_at?: string }[]>(
      fetcher,
      token,
      `/accounts/${accountId}/d1/database?per_page=100&page=${page}`,
    );
    for (const db of body.result ?? []) {
      found.push({ id: db.uuid, name: db.name, size: db.file_size ?? null, createdAt: db.created_at ?? null });
    }
    const pages = body.result_info?.total_pages ?? 1;
    if (page >= pages || !body.result?.length) break;
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

async function call<T>(fetcher: Fetch, token: string, path: string, payload?: unknown): Promise<Envelope<T>> {
  let response: Response;
  try {
    response = await fetcher(API + path, {
      method: payload === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(payload === undefined ? {} : { "Content-Type": "application/json" }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    throw new CloudflareError("Couldn't reach Cloudflare's API. Try again in a minute.");
  }
  let body: Envelope<T> | null = null;
  try {
    body = (await response.json()) as Envelope<T>;
  } catch {
    // not JSON: explained below by the status
  }
  if (response.ok && body?.success) return body;
  // A query the database itself rejected: pass its words on, as a binding would.
  if (response.status === 400 && body?.errors?.[0]?.message) throw new Error(body.errors[0].message);
  throw new CloudflareError(explain(response.status, body?.errors ?? []));
}

// One of your D1 databases, read through the API with the token. It answers
// the same calls as a D1 binding (prepare, bind, all, first, raw), so
// refreshes and Explore don't care which they get. It never writes: run() and
// batch() refuse, and a D1 Read token makes Cloudflare refuse too.
export function apiDatabase(
  token: string | undefined,
  accountId: string | undefined,
  database: { id: string; name: string },
  fetcher: Fetch = fetch,
): D1Database {
  const query = async (sql: string, params: unknown[]) => {
    if (!token || !accountId) {
      throw new CloudflareError(`This deploy reads ${database.name} through a Cloudflare API token, but CF_API_TOKEN or CF_ACCOUNT_ID is missing. Set both again, or choose the binding on Setup.`);
    }
    const body = await call<{ results?: { columns?: string[]; rows?: unknown[][] }; meta?: { rows_read?: number } }[]>(
      fetcher,
      token.trim(),
      `/accounts/${accountId.trim()}/d1/database/${encodeURIComponent(database.id)}/raw`,
      { sql, params: params.map((p) => (p === null || p === undefined ? null : String(p))) },
    );
    const last = body.result?.[body.result.length - 1];
    return { columns: last?.results?.columns ?? [], rows: last?.results?.rows ?? [], rowsRead: last?.meta?.rows_read };
  };
  const objects = (columns: string[], rows: unknown[][]) =>
    rows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])) as Record<string, unknown>);

  const statement = (sql: string, params: unknown[]) => {
    const stmt = {
      rowsRead: undefined as number | undefined, // after a query: rows D1 read
      bind: (...values: unknown[]) => statement(sql, values),
      async all<T>() {
        const r = await query(sql, params);
        stmt.rowsRead = r.rowsRead;
        return { results: objects(r.columns, r.rows) as T[], success: true, meta: { rows_read: r.rowsRead ?? 0 } };
      },
      async first<T>(column?: string) {
        const { results } = await stmt.all<Record<string, unknown>>();
        const row = results[0];
        return (row === undefined ? null : column ? row[column] : row) as T | null;
      },
      async raw<T>(options?: { columnNames?: boolean }) {
        const r = await query(sql, params);
        stmt.rowsRead = r.rowsRead;
        return (options?.columnNames ? [r.columns, ...r.rows] : r.rows) as T[];
      },
      async run() {
        throw new CloudflareError("d1-metrics only reads your app's database.");
      },
    };
    return stmt;
  };

  return {
    prepare: (sql: string) => statement(sql, []),
    batch: async () => {
      throw new CloudflareError("d1-metrics only reads your app's database.");
    },
    exec: async () => {
      throw new CloudflareError("d1-metrics only reads your app's database.");
    },
  } as unknown as D1Database;
}

// Cloudflare's errors, in words that say what to change.
function explain(status: number, errors: { code: number; message: string }[]): string {
  const codes = errors.map((e) => e.code);
  if (status === 401 || codes.includes(10000) || codes.includes(1000)) {
    return "Cloudflare refused the token. It may be mistyped, expired or deleted: create a new one and put it in CF_API_TOKEN again.";
  }
  if (status === 403 || codes.includes(9109)) {
    return "The token works but can't see D1 in this account. Give it the Account, D1, Read permission, for the account in CF_ACCOUNT_ID.";
  }
  if (status === 404 || codes.includes(7003)) {
    return "Cloudflare doesn't know that account. Check CF_ACCOUNT_ID against your account's Overview page.";
  }
  if (status === 429) return "Cloudflare is rate-limiting this token. Try again in a few minutes.";
  const first = errors[0]?.message;
  return first ? `Cloudflare said: ${first}` : `Cloudflare's API answered ${status}.`;
}

// Checks the Cloudflare API token by listing the account's D1 databases: one
// call to Cloudflare, made only from the Setup page. The token is never shown.
export async function checkToken(
  token: string | undefined,
  accountId: string | undefined,
  list: (token: string, accountId: string) => Promise<D1Info[]> = listDatabases,
): Promise<Check> {
  const title = "Cloudflare API token";
  if (!token && !accountId) return tokenNotSet();
  if (!token || !accountId) {
    return {
      id: "token",
      title,
      status: "problem",
      summary: `Half set up: ${token ? "CF_ACCOUNT_ID" : "CF_API_TOKEN"} is missing.`,
      detail: [token ? "npx wrangler secret put CF_ACCOUNT_ID" : "npx wrangler secret put CF_API_TOKEN", "Add --config <your config> for a deployment folder."],
    };
  }
  try {
    const databases = await list(token.trim(), accountId.trim());
    if (!databases.length) {
      return { id: "token", title, status: "problem", summary: "The token works, but it can't see any D1 databases in this account." };
    }
    return {
      id: "token",
      title,
      status: "ok",
      summary: `Works: it can see ${databases.length} D1 database${databases.length === 1 ? "" : "s"} in your account. Choose which one to read in the card above.`,
    };
  } catch (error) {
    return {
      id: "token",
      title,
      status: "problem",
      summary: (error instanceof CloudflareError ? error.message : `Couldn't check it: ${error instanceof Error ? error.message : String(error)}`).replaceAll(token.trim(), "[token]"),
    };
  }
}

export function tokenNotSet(): Check {
  return {
    id: "token",
    title: "Cloudflare API token",
    status: "optional",
    summary: "With a read-only token, d1-metrics can see every D1 database in your account, so you can choose one here instead of binding it in wrangler.jsonc.",
    detail: [
      "Create it: My Profile, API Tokens, Create Token, Custom token. Permission: Account, D1, Read. Account resources: just this account.",
      "Read only matters: Cloudflare then refuses any write through it, on top of d1-metrics' own check.",
      "npx wrangler secret put CF_API_TOKEN",
      "npx wrangler secret put CF_ACCOUNT_ID",
      "Add --config <your config> for a deployment folder. Your account ID is on your account's Overview page.",
    ],
  };
}
