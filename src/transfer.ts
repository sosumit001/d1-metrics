// Export and import of metrics as ordinary metric files, so they can move
// into the repo, into another d1-metrics, or back again. Export takes every
// metric; import adds files as saved metrics, each checked the way Explore's
// Save as metric checks one.

import type { Dashboard, Metric } from "./content";
import { checkQuery } from "./guard";
import { checkDraft, metricFile, metricFromDraft, parseMetricFile, type Draft } from "./metric-file";
import { sqliteParser } from "./parser";
import { countNow } from "./rollups";
import { saveMetric, type SavedMetric } from "./saved";
import { readZip, writeZip, ZipError } from "./zip";
import { plainError } from "./errors";

export const MAX_IMPORT_FILES = 30;
export const MAX_UPLOAD_BYTES = 2_000_000;

export function draftOf(metric: Metric): Draft {
  return {
    name: metric.name,
    id: metric.id,
    description: metric.description,
    kind: metric.kind,
    timeColumn: metric.timeColumn ?? "",
    timeUnit: metric.timeUnit ?? "ms",
    groupBy: metric.groupBy ?? "",
    sum: metric.sum ?? "",
    segment: metric.segment ?? "",
    format: metric.format.style === "currency" ? `currency ${metric.format.currency}` : metric.format.style,
    ...(metric.kind === "list" ? { limit: metric.limit ?? 10 } : {}),
  };
}

// Where each metric sits: saved ones by their record, file ones by the first
// dashboard that places them.
export function placements(dashboards: Dashboard[], saved: SavedMetric[]): Map<string, string> {
  const at = new Map<string, string>();
  for (const d of dashboards) for (const b of d.blocks) if ((b.type === "metric" || b.type === "number") && !at.has(b.id)) at.set(b.id, d.slug);
  for (const s of saved) at.set(s.metric.id, s.dashboard);
  return at;
}

// A zip of metrics/<id>.sql files, each with a `-- dashboard:` line.
export function exportZip(all: Metric[], at: Map<string, string>, now = new Date()): Uint8Array {
  const files = all.map((m) => ({ name: `metrics/${m.id}.sql`, text: metricFile(draftOf(m), m.sql, at.get(m.id)) }));
  files.push({
    name: "README.txt",
    text:
      "Metrics exported from d1-metrics.\n\n" +
      "To add them to another d1-metrics: open Metrics there and import this zip (or some of its .sql files).\n" +
      "To keep them in a repo instead: copy metrics/*.sql into its metrics/ folder, put {% metric <id> %} on a\n" +
      "dashboard, and deploy. The `-- dashboard:` line records where each one was; the build ignores it.\n",
  });
  return writeZip(files, now);
}

export interface ImportResult {
  file: string;
  id: string | null;
  added: boolean;
  existing?: boolean; // skipped: a metric with this ID is already here
  message: string; // what happened, in a sentence
}

// The .sql files in an upload: loose files, and the ones inside zips.
export async function filesFromUpload(uploads: File[]): Promise<{ files: { name: string; text: string }[]; problems: string[] }> {
  const files: { name: string; text: string }[] = [];
  const problems: string[] = [];
  if (uploads.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) {
    return { files, problems: [`That's more than ${MAX_UPLOAD_BYTES / 1_000_000} MB. Import fewer files at a time.`] };
  }
  for (const upload of uploads) {
    if (/\.zip$/i.test(upload.name)) {
      try {
        const inside = await readZip(new Uint8Array(await upload.arrayBuffer()));
        files.push(...inside.filter((f) => /\.sql$/i.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name)));
      } catch (error) {
        problems.push(`${upload.name}: ${error instanceof ZipError ? error.message : "couldn't be read as a zip file."}`);
      }
    } else if (/\.sql$/i.test(upload.name)) {
      files.push({ name: upload.name, text: await upload.text() });
    } else if (upload.name) {
      problems.push(`${upload.name}: only .sql metric files and .zip files of them can be imported.`);
    }
  }
  if (files.length > MAX_IMPORT_FILES) {
    problems.push(`Only the first ${MAX_IMPORT_FILES} metric files were imported; import the rest separately.`);
    files.length = MAX_IMPORT_FILES;
  }
  return { files, problems };
}

// Adds each file as a saved metric, after the same checks as Save as metric:
// the read-only guard, the build's rules, and its columns on your database.
// Then counts it, so it shows straight away.
export async function importFiles(
  source: D1Database,
  store: D1Database,
  files: { name: string; text: string }[],
  options: { dashboard: string | null; email: string; metricIds: string[]; dashboards: { slug: string; title: string }[] },
): Promise<ImportResult[]> {
  const parse = await sqliteParser();
  const taken = [...options.metricIds];
  const results: ImportResult[] = [];
  for (const file of files) {
    const name = file.name.replace(/^.*\//, "");
    const { draft, sql, dashboard, problems } = parseMetricFile(name, file.text);
    const fail = (message: string) => results.push({ file: name, id: draft.id || null, added: false, message });

    if (taken.includes(draft.id)) {
      results.push({ file: name, id: draft.id, added: false, existing: true, message: "Already here." });
      continue;
    }
    const guarded = checkQuery(parse, sql);
    if (!guarded.ok) {
      fail(`Not imported: ${guarded.reason}`);
      continue;
    }
    let columns: string[];
    try {
      // The query's columns, reading no rows.
      const statement = source.prepare(`SELECT * FROM (\n${sql}\n) LIMIT 0`);
      const [names] = await statement.raw<unknown>({ columnNames: true });
      columns = (names as string[] | undefined) ?? [];
    } catch (error) {
      fail(`Not imported: ${plainError(error instanceof Error ? error.message : String(error))}`);
      continue;
    }
    const all = [...problems, ...checkDraft(draft, sql, columns)];
    if (all.length) {
      fail(`Not imported: ${all.join(" ")}`);
      continue;
    }
    const slugs = options.dashboards.map((d) => d.slug);
    const target = options.dashboard ?? (dashboard && slugs.includes(dashboard) ? dashboard : slugs[0]!);
    const title = options.dashboards.find((d) => d.slug === target)?.title ?? target;
    const problem = await saveMetric(store, draft, sql, target, options.email, { metricIds: taken, dashboards: slugs });
    if (problem) {
      fail(`Not imported: ${problem}`);
      continue;
    }
    taken.push(draft.id);
    try {
      await countNow(source, store, await metricFromDraft(draft, sql));
      results.push({ file: name, id: draft.id, added: true, message: `Added "${draft.name}" to ${title}, counted from the last 90 days.` });
    } catch {
      results.push({ file: name, id: draft.id, added: true, message: `Added "${draft.name}" to ${title}. It's counted at the next refresh.` });
    }
  }
  return results;
}
