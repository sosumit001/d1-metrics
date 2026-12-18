// The metric file behind "Save as metric": the choices, the same checks the
// build applies, and the file text. No database or page code here, so it's
// easy to test.

import type { Format, Metric } from "./content";

export interface Draft {
  name: string;
  id: string;
  description: string;
  kind: "events" | "snapshot" | "list";
  timeColumn: string;
  timeUnit: "ms" | "s" | "text";
  groupBy: string;
  sum: string;
  segment: string;
  format: string; // "number", "currency USD", "percent", …
  limit?: number; // a list's rows, 1 to 50 (default 10)
}

export const LIST_LIMIT = { default: 10, max: 50 };

export const FORMATS = ["number", "currency USD", "currency EUR", "currency INR", "percent"];
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = ["range", "refreshed", "wait", "view", "added", "removed", "page", "edit"];

// A starting point from the result: the first column that looks like a time
// becomes the time column, with its unit guessed from the values.
export function suggestDraft(columns: string[], rows: unknown[][]): Draft {
  const timeIndex = columns.findIndex((_, i) => guessUnit(rows.map((r) => r[i])) !== null);
  return {
    name: "",
    id: "",
    description: "",
    kind: timeIndex >= 0 ? "events" : "snapshot",
    timeColumn: timeIndex >= 0 ? columns[timeIndex]! : "",
    timeUnit: timeIndex >= 0 ? guessUnit(rows.map((r) => r[timeIndex]))! : "ms",
    groupBy: "",
    sum: "",
    segment: "",
    format: "number",
  };
}

// Unix milliseconds, Unix seconds, or dates as text; null if the values aren't times.
export function guessUnit(values: unknown[]): Draft["timeUnit"] | null {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (present.length === 0) return null;
  if (present.every((v) => typeof v === "number" && v > 1e11 && v < 1e14)) return "ms";
  if (present.every((v) => typeof v === "number" && v > 1e8 && v < 1e11)) return "s";
  if (present.every((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v))) return "text";
  return null;
}

export function draftFromForm(form: FormData): Draft {
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const name = get("m_name").replace(/\s+/g, " ").slice(0, 80);
  return {
    name,
    id: get("m_id") || slug(name),
    description: get("m_description").replace(/\s+/g, " ").slice(0, 300),
    kind: get("m_kind") === "snapshot" ? "snapshot" : get("m_kind") === "list" ? "list" : "events",
    timeColumn: get("m_time"),
    timeUnit: (["ms", "s", "text"].includes(get("m_unit")) ? get("m_unit") : "ms") as Draft["timeUnit"],
    groupBy: get("m_group"),
    sum: get("m_sum"),
    segment: get("m_segment"),
    format: FORMATS.includes(get("m_format")) ? get("m_format") : "number",
    limit: clampLimit(Number(get("m_limit")) || LIST_LIMIT.default),
  };
}

export function clampLimit(n: number): number {
  return Math.min(LIST_LIMIT.max, Math.max(1, Math.round(n)));
}

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

// The same rules the build applies to metric files, so a file this produces builds.
export function checkDraft(draft: Draft, sql: string, columns: string[]): string[] {
  const problems: string[] = [];
  const has = (c: string) => columns.includes(c);
  if (!draft.name) problems.push("Give the metric a name.");
  if (!IDENTIFIER.test(draft.id)) problems.push("The ID must be letters, numbers and underscores, starting with a letter.");
  if (draft.kind === "list") {
    // A list shows the query's rows as they are: none of the counting choices apply.
    if (!/^(select|with)\b/i.test(sql)) problems.push("A list's query must start with SELECT or WITH.");
    if (sql.includes(";")) problems.push("Remove semicolons from the query: a metric file holds exactly one statement.");
    if (/^--/.test(sql)) problems.push("Start the query with SELECT or WITH, not a comment: comment lines at the top are read as the header.");
    if (columns.length > 8) problems.push("A list card shows up to 8 columns: pick the ones that matter in the query.");
    return problems;
  }
  if (draft.kind === "events") {
    if (!draft.timeColumn) problems.push("Pick the column that holds each event's time (or make it a snapshot).");
    else if (!has(draft.timeColumn)) problems.push(`The query doesn't return a "${draft.timeColumn}" column.`);
  }
  const used = [draft.kind === "events" ? draft.timeColumn : "", draft.groupBy, draft.sum, draft.segment].filter(Boolean);
  for (const c of used) if (!has(c)) problems.push(`The query doesn't return a "${c}" column.`);
  for (const c of used) if (!IDENTIFIER.test(c)) problems.push(`"${c}" needs a plain name: give it one with AS in the query.`);
  if (new Set(used).size !== used.length) problems.push("Time, split, sum and segment must each be a different column.");
  if (RESERVED.includes(draft.segment)) problems.push(`A segment can't be called "${draft.segment}": the dashboard's address uses that name.`);
  if (draft.format === "percent" && draft.kind !== "snapshot") problems.push("Percent only fits a snapshot: adding up percentages over days doesn't mean anything.");
  if (!/^(select|with)\b/i.test(sql)) problems.push("A metric's query must start with SELECT or WITH.");
  if (sql.includes(";")) problems.push("Remove semicolons from the query: a metric file holds exactly one statement.");
  if (/^--/.test(sql)) problems.push("Start the query with SELECT or WITH, not a comment: comment lines at the top are read as the metric's header.");
  return problems;
}

// `dashboard`, when given, records where the metric was placed: the build
// ignores that line, import uses it.
export function metricFile(draft: Draft, sql: string, dashboard?: string): string {
  const lines = [`-- name: ${draft.name}`];
  if (draft.description) lines.push(`-- description: ${draft.description}`);
  if (draft.kind === "list") {
    lines.push("-- kind: list");
    if ((draft.limit ?? LIST_LIMIT.default) !== LIST_LIMIT.default) lines.push(`-- limit: ${draft.limit}`);
    if (dashboard) lines.push(`-- dashboard: ${dashboard}`);
    return `${lines.join("\n")}\n${sql}\n`;
  }
  if (draft.kind === "snapshot") lines.push("-- kind: snapshot");
  else lines.push(`-- time_column: ${draft.timeColumn}`, `-- time_unit: ${draft.timeUnit}`);
  if (draft.groupBy) lines.push(`-- group_by: ${draft.groupBy}`);
  if (draft.sum) lines.push(`-- sum: ${draft.sum}`);
  if (draft.segment) lines.push(`-- segment: ${draft.segment}`);
  if (draft.format !== "number") lines.push(`-- format: ${draft.format}`);
  if (dashboard) lines.push(`-- dashboard: ${dashboard}`);
  return `${lines.join("\n")}\n${sql}\n`;
}

// The metric a draft describes, exactly as the build makes one from a file:
// the hash covers the same fields, so changing how it counts rebuilds it.
export async function metricFromDraft(draft: Draft, sql: string): Promise<Metric> {
  const currency = draft.format.match(/^currency (\w{3})$/);
  const format: Format = currency
    ? { style: "currency", currency: currency[1]! }
    : draft.format === "percent"
      ? { style: "percent" }
      : { style: "number" };
  if (draft.kind === "list") {
    // A list isn't counted, so nothing to rebuild: its hash is just for tidiness.
    return {
      id: draft.id, name: draft.name, description: draft.description, kind: "list",
      timeColumn: null, timeUnit: null, groupBy: null, sum: null, segment: null,
      format: { style: "number" }, sql, hash: "list", limit: clampLimit(draft.limit ?? LIST_LIMIT.default),
    };
  }
  const timeColumn = draft.kind === "events" ? draft.timeColumn : null;
  const timeUnit = draft.kind === "events" ? draft.timeUnit : null;
  const counting = JSON.stringify([draft.kind, timeColumn, timeUnit, draft.groupBy || null, draft.sum || null, sql, ...(draft.segment ? [draft.segment] : [])]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(counting));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  return {
    id: draft.id,
    name: draft.name,
    description: draft.description,
    kind: draft.kind,
    timeColumn,
    timeUnit,
    groupBy: draft.groupBy || null,
    sum: draft.sum || null,
    segment: draft.segment || null,
    format,
    sql,
    hash,
  };
}

// A metric file read back: the header as the build reads it, then the query.
// The id comes from the file name. Problems are the build's own, so a file
// that imports is one that builds.
export function parseMetricFile(fileName: string, text: string): { draft: Draft; sql: string; dashboard: string | null; problems: string[] } {
  const id = fileName.replace(/^.*\//, "").replace(/\.sql$/i, "");
  const header: Record<string, string> = {};
  const sqlLines: string[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const match = sqlLines.length === 0 && line.match(/^--\s*([a-z_]+)\s*:\s*(.*?)\s*$/);
    if (match) header[match[1]!] = match[2]!;
    else if (sqlLines.length > 0 || line.trim() !== "") sqlLines.push(line);
  }
  const sql = sqlLines.join("\n").trim().replace(/;\s*$/, "");
  const problems: string[] = [];
  const kind = header.kind ?? "events";
  if (!["events", "snapshot", "list"].includes(kind)) problems.push("`kind` must be events, snapshot or list.");
  if (kind === "events" && !["ms", "s", "text"].includes(header.time_unit ?? "")) problems.push("`time_unit` must be ms, s or text.");
  if (header.limit !== undefined && !/^\d+$/.test(header.limit)) problems.push("`limit` must be a number of rows.");
  const format = header.format ?? "number";
  if (!/^(number|percent|currency [A-Z]{3})$/.test(format)) problems.push("`format` must be number, percent, or currency and a three-letter code.");
  if (kind !== "events" && (header.time_column !== undefined || header.time_unit !== undefined)) {
    problems.push(`A ${kind} has no \`time_column\` or \`time_unit\`.`);
  }
  const draft: Draft = {
    name: (header.name ?? "").slice(0, 80),
    id,
    description: (header.description ?? "").slice(0, 300),
    kind: kind === "snapshot" ? "snapshot" : kind === "list" ? "list" : "events",
    timeColumn: kind === "events" ? (header.time_column ?? "") : "",
    timeUnit: (["ms", "s", "text"].includes(header.time_unit ?? "") ? header.time_unit : "ms") as Draft["timeUnit"],
    groupBy: header.group_by ?? "",
    sum: header.sum ?? "",
    segment: header.segment ?? "",
    format,
    ...(kind === "list" ? { limit: clampLimit(Number(header.limit ?? LIST_LIMIT.default)) } : {}),
  };
  return { draft, sql, dashboard: header.dashboard || null, problems };
}
