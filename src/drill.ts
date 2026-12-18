// Drill-down: the rows behind one day of a per-day metric (and one group of
// a split one), read on demand from your app's database for editors, through
// the read-only guard.

import type { Metric } from "./content";
import { quoteId } from "./builder.ts";
import type { Parse } from "./guard.ts";

export const DRILL_LIMIT = 50;

export interface DrillAsk {
  day: string; // YYYY-MM-DD (UTC)
  group: string | null; // one group of a split metric; "" for rows with none
  segment: string | null; // a dashboard filter's pick, for metrics with a segment
}

// The query and its parameters. A day is a range on the raw value (start of
// the day to the next), so an index on the time column can be used.
//
// Given a widened query (see widenQuery), the rows come back whole: every
// column of the table the metric counts, whatever its query selects.
export function drillQuery(metric: Metric, ask: DrillAsk, wide?: Wide): { sql: string; params: unknown[] } | { problem: string } {
  if (metric.kind !== "events" || !metric.timeColumn || !metric.timeUnit) {
    return { problem: "Only per-day metrics have rows behind each day. A snapshot records how things stood, not the rows." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ask.day)) return { problem: "That isn't a day." };
  const t = `m.${quoteId(metric.timeColumn)}`;
  const range =
    metric.timeUnit === "ms"
      ? `${t} >= unixepoch(?1) * 1000 AND ${t} < unixepoch(?1, '+1 day') * 1000`
      : metric.timeUnit === "s"
        ? `${t} >= unixepoch(?1) AND ${t} < unixepoch(?1, '+1 day')`
        : `${t} >= ?1 AND ${t} < date(?1, '+1 day')`;
  const where = [range];
  const params: unknown[] = [ask.day];
  if (metric.groupBy && ask.group !== null) {
    if (ask.group === "") where.push(`(m.${quoteId(metric.groupBy)} IS NULL OR m.${quoteId(metric.groupBy)} = '')`);
    else {
      params.push(ask.group);
      where.push(`CAST(m.${quoteId(metric.groupBy)} AS TEXT) = ?${params.length}`);
    }
  }
  if (metric.segment && ask.segment !== null) {
    params.push(ask.segment);
    where.push(`CAST(m.${quoteId(metric.segment)} AS TEXT) = ?${params.length}`);
  }
  if (wide) {
    return {
      sql: `SELECT s.* FROM (\n${wide.inner}\n) AS m\nJOIN ${wide.table} AS s ON s.rowid = m.${ROW}\nWHERE ${where.join("\n  AND ")}\nORDER BY ${t} DESC\nLIMIT ${DRILL_LIMIT + 1}`,
      params,
    };
  }
  return {
    sql: `SELECT * FROM (\n${metric.sql}\n) AS m\nWHERE ${where.join("\n  AND ")}\nORDER BY ${t} DESC\nLIMIT ${DRILL_LIMIT + 1}`,
    params,
  };
}

// ------------------------------------------------------------ whole rows

const ROW = `"__d1m_row"`;

export interface Wide {
  inner: string; // the metric's query, also returning its table's rowid
  table: string; // that table, quoted
  name: string; // and its name, for people
}

type Ident = { value: string; span?: { start: { line: number; column: number } } };

// When the metric reads rows of one table (no grouping, no DISTINCT, no
// UNION, no WITH), the query is widened to also return each row's rowid, so
// the drill-down can show the whole row. Anything else returns null, and the
// drill shows the columns the query selects.
export function widenQuery(parse: Parse, input: string): Wide | null {
  const sql = input.trim().replace(/;\s*$/, "");
  let tree: unknown[];
  try {
    tree = parse(sql);
  } catch {
    return null;
  }
  const query = (tree[0] as { Query?: Record<string, unknown> } | undefined)?.Query;
  if (tree.length !== 1 || !query || query.with) return null;
  const select = (query.body as { Select?: Record<string, unknown> }).Select;
  if (!select || select.distinct || select.having) return null;
  const groupBy = select.group_by as { Expressions?: unknown[] } | string | undefined;
  if (groupBy && (typeof groupBy === "string" ? groupBy !== "Expressions" : (groupBy.Expressions?.[0] as unknown[] | undefined)?.length)) return null;
  const from = select.from as { relation: { Table?: { name: { Identifier?: Ident }[]; alias?: { name: Ident } | null; args?: unknown } } }[];
  if (from.length !== 1) return null;
  const table = from[0]!.relation.Table;
  if (!table || table.args) return null;
  const parts = table.name.map((n) => n.Identifier);
  if (!parts.length || parts.some((p) => !p)) return null;
  const quoted = parts.map((p) => quoteId(p!.value)).join(".");
  const ref = table.alias ? quoteId(table.alias.name.value) : quoted;

  // Add the rowid to what it selects, just before its FROM.
  const at = parts[0]!.span?.start;
  if (!at) return null;
  const lines = sql.split("\n");
  const offset = lines.slice(0, at.line - 1).reduce((n, l) => n + l.length + 1, 0) + at.column - 1;
  const before = sql.slice(0, offset);
  const fromAt = [...before.matchAll(/\bFROM\b/gi)].at(-1)?.index;
  if (fromAt === undefined) return null;
  return {
    inner: `${sql.slice(0, fromAt).trimEnd()}, ${ref}.rowid AS ${ROW}\n${sql.slice(fromAt)}`,
    table: quoted,
    name: parts.map((p) => p!.value).join("."),
  };
}

// Columns that may hold a secret (a password hash, a token, a key) are never
// shown, whatever the query or the picker says.
export function isSecretColumn(name: string): boolean {
  return /(^|_)(password|passwd|pass_hash|secret|token|tokens|hash|salt|otp|totp|signature|credential|credentials|private_key|api_key|key)($|_)/i.test(name) && !/_(id|at|count)$/i.test(name);
}

// The columns to show: never secrets, then the editor's pick if it still
// matches some columns, else all of them.
export function shownColumns(columns: string[], picked: string[] | null): { shown: number[]; offered: string[]; secret: number } {
  const offered = columns.filter((c) => !isSecretColumn(c));
  const want = picked ? new Set(picked) : null;
  const keep = want && offered.some((c) => want.has(c)) ? offered.filter((c) => want.has(c)) : offered;
  return { shown: columns.map((c, i) => (keep.includes(c) ? i : -1)).filter((i) => i >= 0), offered, secret: columns.length - offered.length };
}

export function parsePicked(json: string | null | undefined): string[] | null {
  try {
    const value = JSON.parse(json ?? "");
    return Array.isArray(value) && value.every((v) => typeof v === "string") ? value : null;
  } catch {
    return null;
  }
}
