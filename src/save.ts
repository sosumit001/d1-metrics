// "Save as metric": turns a query from the explore page into a metric. It
// checks the choices and previews the metric with the real counting code on
// your data. Then it's added to a dashboard (kept in d1-metrics' own
// database, see src/saved.ts), or handed back as a .sql file for the repo.

import { columnChart, formatNumber, type Stack } from "./chart";
import { countPerDay, snapshotNow, type Cell, type Metric } from "./content";
import { FORMATS, metricFromDraft, type Draft } from "./metric-file";
import { rowsTable } from "./explore";

export { checkDraft, draftFromForm, metricFile, slug, suggestDraft } from "./metric-file";

export interface Preview {
  metric: Metric;
  cells: Cell[];
  days: string[];
  rowsRead?: number;
  list?: { columns: string[]; rows: unknown[][] }; // a list's rows
}

// Runs the real counting on the source database: what the first refresh
// after deploying would store.
export async function previewDraft(source: D1Database, draft: Draft, sql: string): Promise<Preview> {
  const metric = await metricFromDraft(draft, sql);
  if (metric.kind === "list") {
    // A list's preview is the rows the card will show.
    const statement = source.prepare(`SELECT * FROM (\n${sql}\n) LIMIT ${metric.limit ?? 10}`);
    const [columns, ...rows] = await statement.raw<unknown[]>({ columnNames: true });
    return { metric, days: [], cells: [], rowsRead: (statement as { rowsRead?: number }).rowsRead, list: { columns: (columns as string[] | undefined) ?? [], rows } };
  }
  const counts = metric.kind === "snapshot" ? await snapshotNow(source, metric) : await countPerDay(source, metric, 30);
  return { metric, ...counts };
}

// The main way to keep a previewed metric: add it to a dashboard, stored in
// d1-metrics' own database. Carries every choice again, so the server checks
// and counts exactly what was previewed.
export function renderAddToDashboard(
  draft: Draft,
  sql: string,
  dashboards: { slug: string; title: string }[],
  escape: (s: string) => string,
): string {
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
  return `<form method="post" action="/explore" class="add-form">
${hidden("sql", sql)}${hidden("intent", "save")}
${hidden("m_name", draft.name)}${hidden("m_id", draft.id)}${hidden("m_description", draft.description)}${hidden("m_kind", draft.kind)}
${hidden("m_time", draft.timeColumn)}${hidden("m_unit", draft.timeUnit)}${hidden("m_group", draft.groupBy)}${hidden("m_sum", draft.sum)}
${hidden("m_segment", draft.segment)}${hidden("m_format", draft.format)}${hidden("m_limit", String(draft.limit ?? 10))}
<label class="pick">Dashboard<select name="dashboard">${dashboards.map((d) => `<option value="${escape(d.slug)}">${escape(d.title)}</option>`).join("")}</select></label>
<button type="submit" class="press">Add to dashboard</button>
</form>`;
}

export function renderPreview(preview: Preview, file: string, escape: (s: string) => string, add = ""): string {
  const { metric, cells, days } = preview;
  const total = (day: string, group = "") =>
    cells.find((c) => c.day === day && c.segment === "" && c.group === group)?.value ?? 0;
  const totals = days.map((day) => ({ day, value: total(day) }));

  // The five largest groups get a colour, the rest add up as "Other", as on dashboards.
  const groupTotals = new Map<string, number>();
  for (const c of cells) if (c.segment === "" && c.group !== "") groupTotals.set(c.group, (groupTotals.get(c.group) ?? 0) + c.value);
  const ranked = [...groupTotals].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const shown = ranked.length > 5 ? ranked.slice(0, 4) : ranked;
  const stacks: Stack[] = shown.map((g, i) => ({ name: g, color: `var(--series-${i + 1})`, values: days.map((d) => total(d, g)) }));
  if (ranked.length > shown.length) {
    const rest = ranked.slice(shown.length);
    stacks.push({ name: `Other (${rest.length})`, color: "var(--series-other)", values: days.map((d) => rest.reduce((s, g) => s + total(d, g), 0)) });
  }

  const segments = [...new Set(cells.map((c) => c.segment).filter(Boolean))];
  const shownAs = preview.list
    ? `<div class="plate preview">
<h3>${escape(metric.name)}</h3>
<p class="muted">The ${preview.list.rows.length === 1 ? "row" : `${preview.list.rows.length} rows`} the card will show, read again at each refresh.</p>
<div class="table-wrap list-table">${rowsTable(preview.list.columns, preview.list.rows, escape)}</div>
</div>`
    : "";
  const headline =
    metric.kind === "snapshot" ? totals.at(-1)!.value : totals.reduce((sum, r) => sum + r.value, 0);
  const what =
    metric.kind === "snapshot"
      ? "now. A snapshot's history starts when it's deployed; this is today's value."
      : "in the last 30 days, counted the way the dashboard will count it.";

  return `${shownAs || `<div class="plate preview">
<h3>${escape(metric.name)}${metric.kind === "snapshot" ? "" : " per day"}</h3>
<p class="hero">${formatNumber(headline, metric.format)}</p>
<p class="muted">${what}</p>
${stacks.length ? `<ul class="legend">${stacks.map((s) => `<li><span class="swatch" style="background:${s.color}"></span>${escape(s.name)}</li>`).join("")}</ul>` : ""}
${metric.kind === "events" ? `<div class="plot">${columnChart(totals, metric.name, stacks, undefined, metric.format)}<div class="tooltip" hidden></div></div>` : ""}
${segments.length ? `<p class="muted">Filter values for ${escape(metric.segment!)}: ${segments.map(escape).join(", ")}.</p>` : ""}
</div>`}
${add ? `<div class="plate file">
<h3>Add it to a dashboard</h3>
<p class="muted">${metric.kind === "list" ? "Its rows are read straight away" : "It's counted straight away"} and it shows at the end of the dashboard's first page. No deploy needed.</p>
${add}
</div>` : ""}
<details class="plate file">
<summary>Or keep it in your repo as a file</summary>
<p class="muted">Add this as <code>metrics/${escape(metric.id)}.sql</code> (or in your deployment's <code>metrics/</code> folder), put <code>{% metric ${escape(metric.id)} %}</code> on a dashboard, and deploy. The build checks it again.</p>
<pre id="metric-file">${escape(file)}</pre>
<div class="sql-actions">
<button type="button" class="lift" data-copy="metric-file">Copy</button>
<button type="button" class="lift" data-download="metric-file" data-filename="${escape(metric.id)}.sql">Download ${escape(metric.id)}.sql</button>
</div>
</details>`;
}

// The form under a result: the metric's settings, with column choices taken
// from the result itself.
export function renderSaveForm(
  sql: string,
  columns: string[],
  draft: Draft,
  problems: string[],
  escape: (s: string) => string,
  preview = "",
): string {
  const options = (selected: string, none: string | null, values: string[]) =>
    [
      ...(none === null ? [] : [`<option value=""${selected === "" ? " selected" : ""}>${none}</option>`]),
      ...values.map((v) => `<option value="${escape(v)}"${v === selected ? " selected" : ""}>${escape(v)}</option>`),
    ].join("");

  return `<details class="save"${problems.length || draft.name ? " open" : ""}>
<summary>Save as metric</summary>
<div class="plate save-body">
<p class="meta">For a metric, the query returns one row per event (or, for a snapshot, one row per thing as it stands now). d1-metrics does the counting per day.</p>
${problems.length ? `<ul class="problems" role="alert">${problems.map((p) => `<li>${escape(p)}</li>`).join("")}</ul>` : ""}
<form method="post" action="/explore" class="save-form">
<input type="hidden" name="sql" value="${escape(sql)}">
<input type="hidden" name="intent" value="preview">
<label>Name <input name="m_name" value="${escape(draft.name)}" placeholder="Leads captured" required></label>
<label>ID <input name="m_id" value="${escape(draft.id)}" placeholder="from the name" pattern="[A-Za-z_][A-Za-z0-9_]*"></label>
<label class="wide">Description <input name="m_description" value="${escape(draft.description)}" placeholder="Optional: what it counts, in a sentence"></label>
<label>Kind <select name="m_kind">${["events", "snapshot", "list"]
    .map((k) => `<option value="${k}"${k === draft.kind ? " selected" : ""}>${{ events: "events (count per day)", snapshot: "snapshot (how it stands now)", list: "list (show the rows)" }[k]}</option>`)
    .join("")}</select></label>
<label>Rows (lists) <select name="m_limit">${[5, 10, 25, 50]
    .map((n) => `<option value="${n}"${n === (draft.limit ?? 10) ? " selected" : ""}>${n}</option>`)
    .join("")}</select></label>
<label>Time column <select name="m_time">${options(draft.timeColumn, "none (snapshot)", columns)}</select></label>
<label>Time stored as <select name="m_unit">${["ms", "s", "text"]
    .map((u) => `<option value="${u}"${u === draft.timeUnit ? " selected" : ""}>${{ ms: "Unix milliseconds", s: "Unix seconds", text: "date text" }[u]}</option>`)
    .join("")}</select></label>
<label>Split by <select name="m_group">${options(draft.groupBy, "nothing", columns)}</select></label>
<label>Add up <select name="m_sum">${options(draft.sum, "nothing (count rows)", columns)}</select></label>
<label>Filter segment <select name="m_segment">${options(draft.segment, "none", columns)}</select></label>
<label>Format <select name="m_format">${options(draft.format, null, FORMATS)}</select></label>
<div class="sql-actions wide"><button type="submit" class="press">Preview metric</button></div>
</form>
</div>
${preview}
</details>`;
}
