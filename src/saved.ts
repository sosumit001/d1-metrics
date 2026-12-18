// Metrics saved from Explore, kept in d1-metrics' own database rather than as
// files: they're counted and shown like file metrics, without a deploy.

import type { Metric } from "./content";
import { metricFromDraft, type Draft } from "./metric-file.ts";

export interface SavedMetric {
  metric: Metric;
  dashboard: string;
  display: "chart" | "number";
  createdBy: string;
  createdAt: number;
}

export async function listSaved(store: D1Database): Promise<SavedMetric[]> {
  let rows: { id: string; dashboard: string; draft: string; sql: string; created_at: number; created_by: string }[] = [];
  try {
    rows = (await store.prepare("SELECT id, dashboard, draft, sql, created_at, created_by FROM saved_metrics ORDER BY created_at, id").all<(typeof rows)[number]>()).results;
  } catch {
    return []; // a store without migration 0009: none saved yet
  }
  const out: SavedMetric[] = [];
  for (const r of rows) {
    try {
      const stored = JSON.parse(r.draft) as Draft & { display?: string };
      const draft = { ...stored, id: r.id };
      out.push({
        metric: await metricFromDraft(draft, r.sql),
        dashboard: r.dashboard,
        display: stored.display === "number" ? "number" : "chart",
        createdBy: r.created_by,
        createdAt: r.created_at,
      });
    } catch {
      // an unreadable row is skipped rather than breaking every page
    }
  }
  return out;
}

// Saves a checked draft. Returns a problem to show, or null when saved.
export async function saveMetric(
  store: D1Database,
  draft: Draft,
  sql: string,
  dashboard: string,
  email: string,
  taken: { metricIds: string[]; dashboards: string[] },
  at = Date.now(),
): Promise<string | null> {
  if (!taken.dashboards.includes(dashboard)) return "Pick a dashboard to put it on.";
  if (taken.metricIds.includes(draft.id)) return `There's already a metric called "${draft.id}". Give this one a different ID.`;
  const { id: _id, ...choices } = draft;
  const inserted = await store
    .prepare(
      `INSERT INTO saved_metrics (id, dashboard, draft, sql, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
    )
    .bind(draft.id, dashboard, JSON.stringify(choices), sql, at, email)
    .first<{ id: string }>();
  return inserted ? null : `There's already a metric called "${draft.id}". Give this one a different ID.`;
}

// Removes a saved metric and its counts. File metrics can't be removed here.
export async function removeSaved(store: D1Database, id: string): Promise<boolean> {
  const gone = await store.prepare("DELETE FROM saved_metrics WHERE id = ?1 RETURNING id").bind(id).first<{ id: string }>();
  if (!gone) return false;
  await store.batch([
    store.prepare("DELETE FROM rollups WHERE metric_id = ?1").bind(id),
    store.prepare("DELETE FROM metric_state WHERE metric_id = ?1").bind(id),
    store.prepare("DELETE FROM metric_errors WHERE metric_id = ?1").bind(id),
    store.prepare("DELETE FROM settings WHERE key = ?1").bind(`chart:${id}`),
  ]);
  return true;
}

// Shows a saved metric as a chart or as a single number. Kept with its choices,
// which don't affect how it counts.
export async function setDisplay(store: D1Database, id: string, display: "chart" | "number"): Promise<boolean> {
  const row = await store
    .prepare("UPDATE saved_metrics SET draft = json_set(draft, '$.display', ?2) WHERE id = ?1 RETURNING dashboard")
    .bind(id, display)
    .first<{ dashboard: string }>();
  return row !== null;
}
