// The visual builder: a metric from menus instead of SQL. Pick a table, what
// to count, when things happened, an optional split (also through the data
// model's links, one step out) and filters; it writes the query.
//
// Pure: tables and links come in, SQL and the draft's choices go out.

import type { Link, Table } from "./model";

export type FilterOp = "is" | "is_not" | "empty" | "not_empty" | "gt" | "lt";

export interface Filter {
  column: string;
  op: FilterOp;
  value: string;
}

export interface Choice {
  table: string;
  measure: string; // "" counts rows; otherwise a number column to add up
  time: string; // a time column, or "" for a snapshot (how it stands now)
  split: string; // "", a column of the table, or "<link column>><table>.<column>" through a link
  filters: Filter[];
}

export const FILTER_OPS: [FilterOp, string][] = [
  ["is", "is"],
  ["is_not", "is not"],
  ["empty", "is empty"],
  ["not_empty", "is not empty"],
  ["gt", "is more than"],
  ["lt", "is less than"],
];

const NUMBER_TYPE = /int|real|num|dec|float|double/i;
const TIME_NAME = /(_at|_on|date|time|timestamp)$/i;

// createdAt too: camelCase schemas (Better Auth, Prisma) name times that way.
const isTime = (c: { name: string; type: string }) => TIME_NAME.test(c.name) || /[a-z]At$/.test(c.name) || /date|time/i.test(c.type);
const isId = (c: { name: string; pk: boolean }) => c.pk || /(^id|_id)$/i.test(c.name);
// Yes/no flags (is_free_email, has_plan): something to split or filter by, not to add up.
const isFlag = (c: { name: string }) => /^(is|has|can|should|was)_/i.test(c.name);

export interface Options {
  times: string[];
  numbers: string[];
  splits: { value: string; label: string }[];
  filterColumns: string[];
}

// What can be picked for a table: its time and number columns, and splits on
// its own columns or, through a link, on the linked table's.
export function optionsFor(tables: Table[], links: Link[], tableName: string): Options {
  const table = tables.find((t) => t.name === tableName);
  if (!table) return { times: [], numbers: [], splits: [], filterColumns: [] };
  const times = table.columns.filter(isTime).map((c) => c.name);
  const numbers = table.columns.filter((c) => NUMBER_TYPE.test(c.type) && !isId(c) && !isTime(c) && !isFlag(c)).map((c) => c.name);
  const own = table.columns.filter((c) => !isId(c) && !isTime(c) && !numbers.includes(c.name)).map((c) => ({ value: c.name, label: c.name }));
  const through = links
    .filter((l) => l.from.table === table.name)
    .flatMap((l) => {
      const target = tables.find((t) => t.name === l.to.table);
      return (target?.columns ?? [])
        .filter((c) => !isId(c) && !isTime(c))
        .map((c) => ({ value: `${l.from.column}>${target!.name}.${c.name}`, label: `${l.from.column.replace(/_id$/i, "")} → ${c.name}` }));
    });
  return { times, numbers, splits: [...own, ...through], filterColumns: table.columns.map((c) => c.name) };
}

export const quoteId = (name: string) => `"${name.replace(/"/g, '""')}"`;
const quoteText = (value: string) => `'${value.replace(/'/g, "''")}'`;
const literal = (value: string) => (/^-?\d+(\.\d+)?$/.test(value.trim()) ? value.trim() : quoteText(value));

export interface Built {
  sql: string;
  kind: "events" | "snapshot";
  timeColumn: string; // alias in the query
  groupBy: string;
  sum: string;
}

// The query for a choice, or why there isn't one yet.
export function buildQuery(tables: Table[], links: Link[], c: Choice): Built | { problem: string } {
  const table = tables.find((t) => t.name === c.table);
  if (!table) return { problem: "Pick a table to start from." };
  const has = (name: string) => table.columns.some((col) => col.name === name);
  const options = optionsFor(tables, links, c.table);
  if (c.time && !options.times.includes(c.time)) return { problem: `${c.time} isn't a time column of ${c.table}.` };
  if (c.measure && !options.numbers.includes(c.measure)) return { problem: `${c.measure} isn't a number column of ${c.table}.` };

  // The whole row, so a day's rows can be looked at (drill-down) with all their
  // columns. Counting only reads the named ones, and D1 bills rows, not columns.
  const select: string[] = ["t.*"];
  const joins: string[] = [];
  let groupBy = "";
  if (c.split) {
    const via = c.split.match(/^([^>]+)>([^.]+)\.(.+)$/);
    if (via) {
      const [, column, target, targetColumn] = via;
      const link = links.find((l) => l.from.table === c.table && l.from.column === column && l.to.table === target);
      const linked = tables.find((t) => t.name === target);
      if (!link || !linked?.columns.some((col) => col.name === targetColumn)) return { problem: "That split's link isn't in the data model any more." };
      // Many-to-one, so each row still counts once. LEFT JOIN keeps rows with no match.
      joins.push(`LEFT JOIN ${quoteId(target!)} AS u ON u.${quoteId(link.to.column)} = t.${quoteId(column!)}`);
      groupBy = `${target}_${targetColumn}`.replace(/[^A-Za-z0-9_]/g, "_");
      // Never the same name as one of the table's own columns.
      while (has(groupBy)) groupBy = `${groupBy}_`;
      select.push(`u.${quoteId(targetColumn!)} AS ${quoteId(groupBy)}`);
    } else {
      if (!has(c.split)) return { problem: `${c.split} isn't a column of ${c.table}.` };
      groupBy = c.split;
    }
  }

  const where: string[] = [];
  for (const f of c.filters) {
    if (!f.column) continue;
    if (!has(f.column)) return { problem: `${f.column} isn't a column of ${c.table}.` };
    const col = `t.${quoteId(f.column)}`;
    if (f.op === "empty") where.push(`(${col} IS NULL OR ${col} = '')`);
    else if (f.op === "not_empty") where.push(`(${col} IS NOT NULL AND ${col} != '')`);
    else {
      if (f.value.trim() === "") return { problem: `Give a value for the ${f.column} filter.` };
      const op = { is: "=", is_not: "!=", gt: ">", lt: "<" }[f.op];
      where.push(`${col} ${op} ${literal(f.value)}`);
    }
  }

  const sql = [`SELECT ${select.join(", ")}`, `FROM ${quoteId(c.table)} AS t`, ...joins, ...(where.length ? [`WHERE ${where.join("\n  AND ")}`] : [])].join("\n");
  return { sql, kind: c.time ? "events" : "snapshot", timeColumn: c.time, groupBy, sum: c.measure };
}

// A readable name for the choice, as a starting point.
export function suggestName(c: Choice, splitLabel: string | null): string {
  const thing = plural(c.table.replace(/_/g, " "));
  const base = c.measure ? `${c.measure.replace(/_/g, " ")} of ${thing}` : thing;
  const named = base.charAt(0).toUpperCase() + base.slice(1);
  return `${named}${splitLabel ? ` by ${splitLabel.replace(/ → /g, " ").replace(/_/g, " ")}` : ""}`;
}

// Plain English plurals for table names; words that don't take one stay as they are.
export function plural(words: string): string {
  const last = words.split(" ").pop() ?? "";
  if (/(s|age|data|info|ment|ing|ware|ness)$/i.test(last)) return words;
  if (/[^aeiou]y$/i.test(last)) return `${words.slice(0, -1)}ies`;
  return `${words}s`;
}
