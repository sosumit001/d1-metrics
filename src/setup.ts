// The Setup page's checks: everything a fresh deploy needs, each with what's
// wrong and exactly what to do about it. Admins only.

import { dashboards } from "./generated/content";
import type { Metric } from "./content";
import { listsWithRows } from "./lists";
import { tokenNotSet } from "./cloudflare";
import type { Person } from "./roles";

// "optional" checks are extras: listed on Setup, never counted as left to do.
export type Status = "ok" | "todo" | "problem" | "optional";

export interface Check {
  id: string;
  title: string;
  status: Status;
  summary: string; // one plain sentence
  detail?: string[]; // extra lines: what's failing, or what to run
  link?: { href: string; label: string };
  // The app's database is connected but empty: offer to fill it with sample data.
  canFill?: boolean;
}

// The tables d1-metrics' own database must have, from its migrations.
const STORE_TABLES = ["rollups", "metric_state", "refresh_runs", "query_runs", "people", "metric_errors", "settings", "list_results", "api_tokens", "oauth_clients", "oauth_codes", "oauth_grants", "passkeys", "sessions", "invites", "auth_challenges", "share_links"];

export interface SetupInput {
  who: Person;
  adminEmails: string[];
  devSignIn: boolean;
  accessTeam: string | null;
  passkeys?: boolean; // no Access: d1-metrics signs people in with passkeys
  // The check of your app's database, made by checkSource. Pages pass the
  // remembered one, so viewing never reads your app's database.
  sourceCheck: Check | null;
  // The check of the Cloudflare API token, made by checkToken. Remembered the
  // same way, so only the Setup page calls Cloudflare's API.
  tokenCheck: Check | null;
  metrics: Metric[]; // from files and saved from Explore
  store: D1Database;
}

export async function runChecks(input: SetupInput): Promise<Check[]> {
  const { who, adminEmails, store, metrics } = input;
  const checks: Check[] = [];

  // 1. Admin
  checks.push(
    adminEmails.includes(who.email)
      ? { id: "admin", title: "You're the admin", status: "ok", summary: `${who.email} is an admin through the ADMIN_EMAILS setting.` }
      : {
          id: "admin",
          title: "You're the admin",
          status: "todo",
          summary: `${who.email} is an admin${who.source === "first" ? " because you were the first to sign in" : ""}. Pin it so it can't be lost.`,
          detail: [`Add "ADMIN_EMAILS": "${who.email}" to vars in your wrangler.jsonc (keep it out of a public repo), then deploy.`],
        },
  );

  // 2. Sign-in
  checks.push(
    input.devSignIn
      ? {
          id: "signin",
          title: "Sign-in",
          status: "todo",
          summary: "You're on local development, signed in through DEV_USER_EMAIL.",
          detail: [
            input.accessTeam
              ? "When you deploy, Cloudflare Access signs people in, with the team and AUD tag in your wrangler.jsonc."
              : "When you deploy, people sign in with passkeys: the first to open it becomes the admin. To use Cloudflare Access instead, set ACCESS_TEAM_DOMAIN and ACCESS_AUD.",
          ],
        }
      : input.passkeys
        ? { id: "signin", title: "Sign-in", status: "ok", summary: "d1-metrics signs people in with passkeys. Only people on the People page get in; send each a sign-in link from there.", link: { href: "/people", label: "People" } }
        : { id: "signin", title: "Sign-in", status: "ok", summary: `Cloudflare Access checks everyone${input.accessTeam ? ` (${input.accessTeam.replace(/^https:\/\//, "")})` : ""}, and each request's signed token is verified.` },
  );

  // 3. d1-metrics' own database
  const present = new Set(
    (await store.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>()).results.map((r) => r.name),
  );
  const missing = STORE_TABLES.filter((t) => !present.has(t));
  checks.push(
    missing.length
      ? {
          id: "store",
          title: "d1-metrics' own database",
          status: "problem",
          summary: `It's missing ${missing.length} table${missing.length === 1 ? "" : "s"} (${missing.join(", ")}): its migrations haven't all run.`,
          detail: ["npx wrangler d1 migrations list METRICS_DB --remote", "npx wrangler d1 migrations apply METRICS_DB --remote", "Add --config <your config> for a deployment folder."],
        }
      : { id: "store", title: "d1-metrics' own database", status: "ok", summary: "Ready: rollups, people, logs and settings are all in place." },
  );

  // 4. Your app's database: remembered from the last refresh or Setup visit.
  checks.push(
    input.sourceCheck ?? {
      id: "source",
      title: "Your app's database",
      status: "todo",
      summary: "Not checked yet. Open Setup or press Refresh to check it.",
    },
  );

  // 5. Metrics and dashboards
  if (!missing.length) {
    const failing = (await store.prepare("SELECT metric_id, message FROM metric_errors ORDER BY metric_id").all<{ metric_id: string; message: string }>()).results.filter(
      (f) => metrics.some((m) => m.id === f.metric_id),
    );
    // Lists count as counted once their rows have been read.
    const counted = new Set([
      ...(await listsWithRows(store)),
      ...(await store.prepare("SELECT metric_id FROM metric_state").all<{ metric_id: string }>()).results.map((r) => r.metric_id),
    ]);
    const never = metrics.filter((m) => !counted.has(m.id) && !failing.some((f) => f.metric_id === m.id));
    // A recount after switching databases, still running (or cut off within the last 10 minutes).
    const recounting = await store
      .prepare("SELECT 1 AS yes FROM refresh_runs WHERE trigger = 'switch' AND finished_at IS NULL AND started_at > ?1")
      .bind(Date.now() - 10 * 60_000)
      .first<{ yes: number }>();
    const name = (id: string) => metrics.find((m) => m.id === id)?.name ?? id;
    const totals = `${metrics.length} metric${metrics.length === 1 ? "" : "s"} on ${dashboards.length} dashboard${dashboards.length === 1 ? "" : "s"}`;
    checks.push(
      metrics.length === 0
        ? {
            id: "metrics",
            title: "Metrics",
            status: "todo",
            summary: "No metrics yet. Make a dashboard from a template, write one in SQL, or ask your AI client to build one.",
            link: { href: "/starter", label: "New dashboard" },
          }
        : failing.length
        ? {
            id: "metrics",
            title: "Metrics",
            status: "problem",
            summary: `${failing.length} of ${totals.replace(/ on .*/, "")} couldn't be counted at the last refresh. ${failing.length === 1 ? "Its query doesn't" : "Their queries don't"} fit your database yet.`,
            detail: failing.map((f) => `${name(f.metric_id)}: ${f.message}`),
            link: { href: "/explore", label: "Try the query in SQL" },
          }
        : recounting && never.length
          ? {
              id: "metrics",
              title: "Metrics",
              status: "todo",
              summary: `Recounting from the database you switched to: ${metrics.length - never.length} of ${metrics.length} done. Reload in a minute.`,
            }
          : never.length
          ? {
              id: "metrics",
              title: "Metrics",
              status: "todo",
              summary: `${totals}. ${never.length} haven't been counted yet: press Refresh on a dashboard, or wait for the hourly refresh.`,
              link: { href: "/", label: "Open dashboards" },
            }
          : { id: "metrics", title: "Metrics", status: "ok", summary: `${totals}, all counted.`, link: { href: "/", label: "Open dashboards" } },
    );

    // 6. The hourly refresh
    const last = await store.prepare("SELECT max(started_at) AS at FROM refresh_runs WHERE trigger = 'cron'").first<{ at: number | null }>();
    const ago = last?.at ? Math.round((Date.now() - last.at) / 60_000) : null;
    checks.push(
      ago === null
        ? {
            id: "cron",
            title: "Hourly refresh",
            status: "todo",
            summary: "It hasn't run yet. It runs at 7 minutes past each hour once deployed; Refresh works meanwhile.",
          }
        : ago > 120
          ? {
              id: "cron",
              title: "Hourly refresh",
              status: "problem",
              summary: `The last one was ${Math.round(ago / 60)} hours ago. Check the Worker's Trigger events in the Cloudflare dashboard.`,
            }
          : { id: "cron", title: "Hourly refresh", status: "ok", summary: `Last ran ${ago < 1 ? "just now" : `${ago} minutes ago`}.` },
    );

    // 7. People
    const people = await store.prepare("SELECT count(*) AS n FROM people").first<{ n: number }>();
    checks.push({
      id: "people",
      title: "People",
      status: "ok",
      summary: (people?.n ?? 0) > 1 ? `${people!.n} people have roles.` : "Just you so far. Add teammates and choose what each can do.",
      link: { href: "/people", label: "Manage people" },
    });
  }

  // 8. The Cloudflare API token (optional)
  checks.push(input.tokenCheck ?? tokenNotSet());

  return checks;
}

// Checks your app's database (the only check that reads it). Run on the Setup
// page and after refreshes, and remembered for every other page.
// `chosen` is the database picked on Setup, read through the API token; without
// one, it's the SOURCE_DB binding.
export async function checkSource(source: D1Database | undefined, chosen: ChosenDatabase | null = null): Promise<Check> {
  if (!source) {
    return {
      id: "source",
      title: "Your app's database",
      status: "problem",
      summary: "No source database is connected: there's no SOURCE_DB binding.",
      detail: ["Add a d1_databases entry with binding SOURCE_DB and your database's name and id to wrangler.jsonc, then deploy."],
    };
  }
  try {
    const { results } = await source
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name")
      .all<{ name: string }>();
    const names = results.map((r) => r.name);
    return names.length
      ? {
          id: "source",
          title: "Your app's database",
          status: "ok",
          summary: `${chosen ? `Reading ${chosen.name} through your API token` : "Connected through the SOURCE_DB binding"}: ${names.length} table${names.length === 1 ? "" : "s"}, read only by refreshes and Explore.`,
          detail: [names.slice(0, 12).join(", ") + (names.length > 12 ? `, and ${names.length - 12} more` : "")],
          link: { href: "/explore", label: "Query it" },
        }
      : {
          id: "source",
          title: "Your app's database",
          status: "problem",
          summary: chosen
            ? `${chosen.name} has no tables. Is it the right database? Switch to another here.`
            : "Connected, but it has no tables yet. Fill it with sample data to try d1-metrics, or point SOURCE_DB at your app's database in wrangler.jsonc.",
          canFill: !chosen,
        };
  } catch (error) {
    return { id: "source", title: "Your app's database", status: "problem", summary: `Couldn't read ${chosen ? chosen.name : "it"}: ${message(error)}` };
  }
}

// Checks that read outside d1-metrics' own database are remembered in its
// settings, so the sidebar's ring can show them without asking again.
export async function rememberCheck(store: D1Database, check: Check): Promise<void> {
  await store
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(`check:${check.id}`, JSON.stringify(check), Date.now())
    .run()
    .catch(() => {});
}

export async function rememberedCheck(store: D1Database, id: "source" | "token"): Promise<Check | null> {
  try {
    const row = await store.prepare("SELECT value FROM settings WHERE key = ?1").bind(`check:${id}`).first<{ value: string }>();
    return row ? (JSON.parse(row.value) as Check) : null;
  } catch {
    return null;
  }
}

// The database chosen on Setup, read through the API token. None: the binding.
export interface ChosenDatabase {
  id: string;
  name: string;
}

export async function chosenDatabase(store: D1Database): Promise<ChosenDatabase | null> {
  try {
    const row = await store.prepare("SELECT value FROM settings WHERE key = 'source:database'").first<{ value: string }>();
    const parsed = row ? (JSON.parse(row.value) as ChosenDatabase) : null;
    return parsed?.id && parsed.name ? { id: parsed.id, name: parsed.name } : null;
  } catch {
    return null;
  }
}

// Switches the database d1-metrics reads. Counts from the old one don't belong
// next to the new one's, so they're cleared and recounted. Returns whether
// anything changed.
export async function chooseDatabase(store: D1Database, next: ChosenDatabase | null): Promise<boolean> {
  const current = await chosenDatabase(store);
  if ((current?.id ?? null) === (next?.id ?? null)) return false;
  await store.batch([
    next
      ? store
          .prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES ('source:database', ?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
          .bind(JSON.stringify({ id: next.id, name: next.name }), Date.now())
      : store.prepare("DELETE FROM settings WHERE key = 'source:database'"),
    store.prepare("DELETE FROM rollups"),
    store.prepare("DELETE FROM metric_state"),
    store.prepare("DELETE FROM list_results"),
    store.prepare("DELETE FROM metric_errors"),
    store.prepare("DELETE FROM settings WHERE key = 'check:source'"),
  ]);
  return true;
}

export interface SetupProgress {
  done: number;
  total: number;
  open: Check[]; // problems first, then to-dos
}

// Optional checks count once they're set up (done, or needing a fix), and
// never as left to do.
export function progressOf(checks: Check[]): SetupProgress {
  const rank = { problem: 0, todo: 1, ok: 2, optional: 3 } as const;
  const counted = checks.filter((c) => c.status !== "optional");
  return {
    done: counted.filter((c) => c.status === "ok").length,
    total: counted.length,
    open: counted.filter((c) => c.status !== "ok").sort((a, b) => rank[a.status] - rank[b.status]),
  };
}

// For the dashboards: how many metrics an admin should know are failing.
export async function failingCount(store: D1Database, metrics: Metric[]): Promise<number> {
  try {
    const { results } = await store.prepare("SELECT metric_id FROM metric_errors").all<{ metric_id: string }>();
    return results.filter((r) => metrics.some((m) => m.id === r.metric_id)).length;
  } catch {
    return 0;
  }
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "");
}
