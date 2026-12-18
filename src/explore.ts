// The explore page: type SQL, see the result as a table (and a chart when it
// has a date column and a number column). Every query goes through the guard
// in src/guard.ts first and is logged in query_runs.

import { HEAVY_QUERY_ROWS, recordReads } from "./reads";
import { columnChart, formatNumber } from "./chart";
import { checkQuery, MAX_ROWS } from "./guard";
import { guessUnit } from "./metric-file";
import { plainError, sentence } from "./errors";
import { sqliteParser } from "./parser";

export interface ExploreResult {
  sql: string;
  outcome: "ok" | "refused" | "failed";
  message?: string;
  columns?: string[];
  rows?: unknown[][];
  more?: boolean; // more rows than MAX_ROWS
  rowsRead?: number;
  durationMs?: number;
}

export async function runQuery(source: D1Database, store: D1Database, sql: string, email: string): Promise<ExploreResult> {
  const checked = checkQuery(await sqliteParser(), sql);
  let result: ExploreResult;

  if (!checked.ok) {
    result = { sql, outcome: "refused", message: checked.reason };
  } else {
    const started = Date.now();
    try {
      // raw() keeps the column order and duplicate names that objects would lose.
      const statement = source.prepare(checked.sql);
      const [columns, ...rows] = await statement.raw<unknown[]>({ columnNames: true });
      // Read through the API token, D1 says how many rows it read: what it bills.
      const rowsRead = (statement as { rowsRead?: number }).rowsRead;
      result = {
        sql,
        outcome: "ok",
        columns: (columns as string[] | undefined) ?? [],
        rows: rows.slice(0, MAX_ROWS),
        more: rows.length > MAX_ROWS,
        rowsRead,
        durationMs: Date.now() - started,
      };
    } catch (error) {
      result = {
        sql,
        outcome: "failed",
        message: sentence(plainError(error instanceof Error ? error.message : String(error))),
        durationMs: Date.now() - started,
      };
    }
  }

  await store
    .prepare(
      `INSERT INTO query_runs (ran_at, ran_by, sql, outcome, message, row_count, rows_read, duration_ms)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(Date.now(), email, sql.slice(0, 20_000), result.outcome, result.message ?? null, result.rows?.length ?? null, result.rowsRead ?? null, result.durationMs ?? null)
    .run();
  await recordReads(store, "explore", result.rowsRead);
  return result;
}

export interface SchemaTable {
  name: string;
  columns: { name: string; type: string }[];
}

// Every table with its columns (primary keys marked) and its CREATE TABLE,
// in one query: what the data model is built from.
export async function readTables(source: D1Database): Promise<import("./model").Table[]> {
  const { results } = await source
    .prepare(
      `SELECT m.name AS tbl, m.sql AS sql,
              json_group_array(json_object('name', p.name, 'type', p.type, 'pk', p.pk > 0)) AS cols
       FROM sqlite_master m, pragma_table_info(m.name) p
       WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' AND m.name != 'd1_migrations'
       GROUP BY m.name ORDER BY m.name`,
    )
    .all<{ tbl: string; sql: string | null; cols: string }>();
  return results.map((r) => ({
    name: r.tbl,
    sql: r.sql,
    columns: (JSON.parse(r.cols) as { name: string; type: string; pk: number | boolean }[]).map((c) => ({ name: c.name, type: c.type, pk: !!c.pk })),
  }));
}

// Your app's tables and columns, for the sidebar. Internal tables are left out.
export async function readSchema(source: D1Database): Promise<SchemaTable[]> {
  const { results } = await source
    .prepare(
      `SELECT m.name AS tbl, p.name AS col, p.type AS type
       FROM sqlite_master m, pragma_table_info(m.name) p
       WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' AND m.name != 'd1_migrations'
       ORDER BY m.name, p.cid`,
    )
    .all<{ tbl: string; col: string; type: string }>();
  const tables = new Map<string, SchemaTable>();
  for (const r of results) {
    if (!tables.has(r.tbl)) tables.set(r.tbl, { name: r.tbl, columns: [] });
    tables.get(r.tbl)!.columns.push({ name: r.col, type: r.type });
  }
  return [...tables.values()];
}

// The result as HTML: a status line, a chart when it fits, and the table.
export function renderResult(result: ExploreResult, escape: (s: string) => string): string {
  if (result.outcome !== "ok") {
    const title = result.outcome === "refused" ? "Not run" : "The database returned an error";
    return `<div class="result-error" role="alert"><strong>${title}.</strong> ${escape(result.message ?? "")}</div>`;
  }

  const columns = result.columns!;
  const rows = result.rows!;
  const status = `${formatNumber(rows.length)} row${rows.length === 1 ? "" : "s"}${
    result.more ? ` (the first ${formatNumber(MAX_ROWS)}; add a LIMIT or narrow the query to see others)` : ""
  }, in ${formatNumber(result.durationMs ?? 0)} ms${
    result.rowsRead === undefined ? "" : `. D1 read ${formatNumber(result.rowsRead)} row${result.rowsRead === 1 ? "" : "s"} for it`
  }.`;
  const heavy =
    (result.rowsRead ?? 0) > HEAVY_QUERY_ROWS
      ? `<p class="result-warning" role="status">That's a lot of rows for one query, and D1 bills by rows read. Narrow it with a WHERE on an indexed column, such as a recent date range.</p>`
      : "";

  return `<p class="meta" role="status">${status}</p>${heavy}
${chartFor(columns, rows, escape)}
<div class="table-wrap">${rowsTable(columns, rows, escape)}</div>`;
}

// Rows as a table, shared by Explore and list cards. Unix-time columns read as
// dates: only where the name says it's a time and every value is a plausible
// timestamp, so IDs and phone numbers stay numbers.
export function rowsTable(columns: string[], rows: unknown[][], escape: (s: string) => string): string {
  // A heading lines up with its column: right over numbers.
  const numeric = columns.map((_, i) => rows.length > 0 && rows.every((r) => r[i] === null || typeof r[i] === "number"));
  const timeUnits = columns.map((c, i) => {
    if (!/(_at|_on|time|date|timestamp|_ts)$/i.test(c)) return null;
    const unit = guessUnit(rows.map((r) => r[i]));
    return unit === "ms" || unit === "s" ? unit : null;
  });
  const body = rows
    .map((row) => `<tr>${row.map((cell, i) => (timeUnits[i] && typeof cell === "number" ? `<td>${timeHtml(cell, timeUnits[i]!)}</td>` : `<td${typeof cell === "number" ? ' class="cell-num"' : ""}>${cellHtml(cell, escape)}</td>`)).join("")}</tr>`)
    .join("");
  const head = columns.map((c, i) => `<th${numeric[i] && !timeUnits[i] ? ' class="cell-num"' : ""}>${escape(c)}</th>`).join("");
  return `<table class="result"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function timeHtml(value: number, unit: "ms" | "s"): string {
  const date = new Date(unit === "ms" ? value : value * 1000);
  const shown = date.toISOString().slice(0, 16).replace("T", " ");
  return `<time datetime="${date.toISOString()}" title="${value} (Unix ${unit === "ms" ? "milliseconds" : "seconds"})">${shown} <span class="null">UTC</span></time>`;
}

function cellHtml(cell: unknown, escape: (s: string) => string): string {
  if (cell === null || cell === undefined) return `<span class="null">null</span>`;
  if (cell instanceof ArrayBuffer || ArrayBuffer.isView(cell)) return `<span class="null">(binary)</span>`;
  const text = typeof cell === "number" ? formatNumber(cell) : String(cell);
  return escape(text.length > 300 ? `${text.slice(0, 300)}…` : text);
}

// A column chart when the result has a date column (YYYY-MM-DD…) with one row
// per date, and a number column: the usual shape of "something per day".
function chartFor(columns: string[], rows: unknown[][], escape: (s: string) => string): string {
  if (rows.length < 2) return "";
  const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);
  const dateCol = columns.findIndex((_, i) => rows.every((r) => isDate(r[i])));
  const numberCol = columns.findIndex((_, i) => i !== dateCol && rows.every((r) => typeof r[i] === "number"));
  if (dateCol < 0 || numberCol < 0) return "";

  const given = rows
    .map((r) => ({ day: String(r[dateCol]).slice(0, 10), value: r[numberCol] as number }))
    .sort((a, b) => a.day.localeCompare(b.day));
  if (new Set(given.map((p) => p.day)).size !== given.length) return "";
  if (given.some((p) => p.value < 0)) return "";

  // Days missing from the result had nothing, so they're filled in as 0 and the
  // bars keep calendar spacing. Beyond about a year that's too many bars to draw.
  const first = Date.parse(`${given[0]!.day}T00:00:00Z`);
  const last = Date.parse(`${given.at(-1)!.day}T00:00:00Z`);
  const span = Math.round((last - first) / 86_400_000) + 1;
  let points = given;
  if (Number.isFinite(span) && span <= 400) {
    const byDay = new Map(given.map((p) => [p.day, p.value]));
    points = Array.from({ length: span }, (_, i) => {
      const day = new Date(first + i * 86_400_000).toISOString().slice(0, 10);
      return { day, value: byDay.get(day) ?? 0 };
    });
  }

  return `<div class="plate result-chart"><p class="meta">${escape(columns[numberCol]!)} by ${escape(columns[dateCol]!)}</p><div class="plot">${columnChart(points, columns[numberCol]!)}${columnChart(points, columns[numberCol]!, [], undefined, undefined, 1440)}<div class="tooltip" hidden></div></div></div>`;
}
