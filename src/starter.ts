// A starter dashboard for a database d1-metrics hasn't seen: one per-day
// chart for each table that records when things happen, split by a column
// like status or plan when there is one, most-linked tables first.
//
// Pure: tables and links in, a plan out. Index samples each time column (to
// learn how times are stored) before anything is saved.

import { buildQuery, quoteId, suggestName, type Choice } from "./builder.ts";
import type { Dashboard } from "./content";
import type { Link, Table } from "./model";

export const STARTER_MAX = 8;

export interface Proposal {
  table: string;
  time: string;
  split: string; // "" for none
  sum?: string; // a number column to add up; counts rows without
  format?: string; // "number", "currency USD", …
  name: string;
  id: string;
  sql: string;
  groupBy: string;
}

// Tables that are bookkeeping, or hold sign-in secrets, not things to chart.
const SKIP = /^(sqlite_|_cf_|d1_|__)|migration|^(account|accounts|session|sessions|verification|verifications|verification_token|api_key|api_keys|jwks|passkey|two_factor)$|token|secret/i;

// When a row was made, best first. updated_at and friends say something else.
const TIME_FIRST = ["created_at", "createdat", "created", "inserted_at", "occurred_at", "timestamp", "date", "time"];
const NOT_CREATED = /^(updated|modified|deleted|expires|expired|last|seen|synced|archived|read)(_|at$)|_(updated|modified|deleted|expires)_at$/i;

// Low-cardinality columns worth splitting by, best first.
const SPLIT_FIRST = ["status", "state", "plan", "tier", "type", "kind", "stage", "source", "channel", "role", "category", "provider", "method"];

export function timeColumn(table: Table): string | null {
  const names = table.columns.map((c) => c.name);
  for (const want of TIME_FIRST) {
    const found = names.find((n) => n.toLowerCase().replace(/_/g, "") === want.replace(/_/g, ""));
    if (found) return found;
  }
  return names.find((n) => /(_at|_on)$/i.test(n) && !NOT_CREATED.test(n)) ?? null;
}

function splitColumn(table: Table): string {
  const names = table.columns.filter((c) => !c.pk).map((c) => c.name);
  for (const want of SPLIT_FIRST) {
    const found = names.find((n) => n.toLowerCase() === want) ?? names.find((n) => n.toLowerCase().endsWith(`_${want}`) && !/_id$/i.test(n));
    if (found) return found;
  }
  return "";
}

// An ID for a metric name that isn't taken yet; takes it.
export function freeId(name: string, taken: Set<string>): string {
  let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 56) || "metric";
  if (!/^[a-z]/.test(id)) id = `m_${id}`;
  for (let n = 2; taken.has(id); n++) id = `${id.replace(/_\d+$/, "")}_${n}`;
  taken.add(id);
  return id;
}

export function planStarter(tables: Table[], links: Link[], takenIds: string[]): Proposal[] {
  // Tables others point at (users, organizations) come first: they're the
  // things the app is about.
  const score = (t: Table) => links.filter((l) => l.to.table === t.name).length * 2 + links.filter((l) => l.from.table === t.name).length;
  const ranked = tables
    .filter((t) => !SKIP.test(t.name))
    .map((t) => ({ t, time: timeColumn(t), s: score(t) }))
    .filter((x): x is { t: Table; time: string; s: number } => x.time !== null)
    .sort((a, b) => b.s - a.s || a.t.name.localeCompare(b.t.name))
    .slice(0, STARTER_MAX);

  const taken = new Set(takenIds);
  const out: Proposal[] = [];
  for (const { t, time } of ranked) {
    const split = splitColumn(t);
    const choice: Choice = { table: t.name, measure: "", time, split, filters: [] };
    const built = buildQuery(tables, links, choice);
    if ("problem" in built) continue;
    const name = suggestName(choice, split || null);
    const id = freeId(name, taken);
    out.push({ table: t.name, time, split, name, id, sql: built.sql, groupBy: built.groupBy });
  }
  return out;
}

// How times are stored: one cheap read per table, the newest row's value.
export function sampleQuery(p: Pick<Proposal, "table" | "time">): string {
  return `SELECT ${quoteId(p.time)} AS v FROM ${quoteId(p.table)} WHERE ${quoteId(p.time)} IS NOT NULL LIMIT 5`;
}

// ------------------------------------------------------------ dashboards
// Made in the browser, kept in d1-metrics' own settings ("dashboards").

export interface StoredDashboard {
  slug: string;
  title: string;
  intro: string;
  createdBy: string;
  createdAt: number;
}

export function parseStored(json: string | null | undefined): StoredDashboard[] {
  try {
    const v = JSON.parse(json ?? "");
    return Array.isArray(v)
      ? v.filter((d) => d && typeof d.slug === "string" && /^[a-z0-9-]+$/.test(d.slug) && typeof d.title === "string")
      : [];
  } catch {
    return [];
  }
}

export function asDashboard(d: StoredDashboard, escape: (s: string) => string): Dashboard {
  return { slug: d.slug, title: d.title, blocks: d.intro ? [{ type: "html", html: `<p>${escape(d.intro)}</p>` }] : [], filters: [], stored: true };
}

// A slug for a new dashboard that no other uses.
export function freeSlug(title: string, taken: string[]): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "dashboard";
  let slug = base === "main" ? "main-2" : base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}

export function starterTitle(database: string | null): string {
  return database ? `${database.replace(/[-_]+/g, " ").replace(/\b\w/, (c) => c.toUpperCase())}` : "Starter";
}
