// What metrics and dashboards are, and how a metric's daily counts are
// computed from the source database.

// How numbers are shown: plain, money in one currency, or a percentage (the
// value is already a percentage: 12.5 shows as 12.5%).
export type Format = { style: "number" } | { style: "currency"; currency: string } | { style: "percent" };

export interface Metric {
  id: string;
  name: string;
  description: string;
  // events: things that happened, counted per day (can be recounted for past days).
  // snapshot: how things stand now, recorded once per day from the first refresh on.
  // list: rows as the query returns them, read at each refresh, not counted.
  kind: "events" | "snapshot" | "list";
  timeColumn: string | null; // events only
  timeUnit: "ms" | "s" | "text" | null; // events only
  groupBy: string | null; // a column to split each day by, or null
  sum: string | null; // a column to add up per day, or null to count rows
  segment: string | null; // a column dashboard filters can pick a value of
  format: Format;
  sql: string;
  hash: string; // changes when the counting changes
  limit?: number; // a list's rows
}

// A dashboard is a page: Markdown text (rendered and escaped at build time)
// with metrics placed in it.
export interface Dashboard {
  slug: string;
  title: string;
  blocks: ({ type: "html"; html: string } | { type: "metric" | "number"; id: string } | { type: "page"; title: string; slug: string })[];
  // Dropdowns at the top: each picks one value of a segment column, or all.
  filters: { segment: string; label: string; default: string | null }[];
  stored?: true; // made in the browser (a starter dashboard), not from a file
}

export interface DailyRow {
  day: string; // YYYY-MM-DD, UTC
  value: number;
}

// One stored number: a metric's value on one day, for one segment value and
// one group. An empty segment means "all segments"; an empty group means "the
// total". So every metric has an ('', '') total per day, and a breakdown or a
// segment adds rows next to it.
export interface Cell {
  day: string;
  segment: string;
  group: string;
  value: number;
}

export interface Counts {
  days: string[]; // the days this count covers, oldest first
  cells: Cell[];
  rowsRead?: number; // what D1 read to count it, when it says
}

// Counts (or sums) per day for the last `days` days (UTC). Runs against the
// source database, so only a refresh calls it. The metric's own query runs as
// a subquery, filtered to the window first so the database only reads the
// rows it needs (given an index on the time column).
export async function countPerDay(db: D1Database, metric: Metric, days = 30): Promise<Counts> {
  const column = `m."${metric.timeColumn}"`;
  const { day, since } = timeExpressions(column, metric.timeUnit!);
  const { value, group, segment } = aggregates(metric);

  const { results, meta } = await db
    .prepare(
      `WITH m AS (${metric.sql})
       SELECT ${day} AS day, ${segment} AS segment, ${group} AS "group", ${value} AS value
       FROM m
       WHERE ${column} >= ${since}
       GROUP BY 1, 2, 3`,
    )
    .bind(`-${days - 1} days`)
    .all<Cell>();

  const window = lastDays(days);
  const inWindow = new Set(window);
  // Rows dated in the future are ignored; every day gets a total, even if 0.
  return { days: window, cells: combine(metric, results.filter((r) => inWindow.has(r.day)), window), rowsRead: meta?.rows_read };
}

// How a snapshot metric stands right now, recorded as today's value.
export async function snapshotNow(db: D1Database, metric: Metric): Promise<Counts> {
  const { value, group, segment } = aggregates(metric);
  const { results, meta } = await db
    .prepare(`WITH m AS (${metric.sql}) SELECT ${segment} AS segment, ${group} AS "group", ${value} AS value FROM m GROUP BY 1, 2`)
    .all<Omit<Cell, "day">>();

  const today = lastDays(1);
  return { days: today, cells: combine(metric, results.map((r) => ({ ...r, day: today[0]! })), today), rowsRead: meta?.rows_read };
}

// Adds up the raw rows into every cell a dashboard can ask for: the overall
// total, each group, and (with a segment) the same again per segment value.
function combine(metric: Metric, rows: Cell[], days: string[]): Cell[] {
  const cells = new Map<string, Cell>();
  const add = (day: string, segment: string, group: string, value: number) => {
    const key = JSON.stringify([day, segment, group]);
    const cell = cells.get(key);
    if (cell) cell.value += value;
    else cells.set(key, { day, segment, group, value });
  };
  for (const day of days) add(day, "", "", 0);
  for (const r of rows) {
    add(r.day, "", "", r.value);
    if (metric.groupBy) add(r.day, "", r.group, r.value);
    if (metric.segment) {
      add(r.day, r.segment, "", r.value);
      if (metric.groupBy) add(r.day, r.segment, r.group, r.value);
    }
  }
  return [...cells.values()];
}

function aggregates(metric: Metric) {
  // Empty and missing values are shown as "(none)", so '' stays free for "all".
  const label = (column: string | null) =>
    column ? `coalesce(nullif(cast(m."${column}" AS TEXT), ''), '(none)')` : `''`;
  return {
    // Count rows, or add up a column. Text that isn't a number counts as 0.
    value: metric.sum ? `coalesce(total(m."${metric.sum}"), 0)` : "count(*)",
    group: label(metric.groupBy),
    segment: label(metric.segment),
  };
}

// The last `days` dates (UTC), oldest first, ending today.
export function lastDays(days: number): string[] {
  const today = new Date();
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10));
  }
  return out;
}

function timeExpressions(column: string, unit: "ms" | "s" | "text") {
  const start = `date('now', ?1)`;
  switch (unit) {
    case "ms":
      return { day: `date(${column} / 1000, 'unixepoch')`, since: `unixepoch(${start}) * 1000` };
    case "s":
      return { day: `date(${column}, 'unixepoch')`, since: `unixepoch(${start})` };
    case "text":
      return { day: `date(${column})`, since: start };
  }
}
