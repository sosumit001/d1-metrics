// Rollups: daily counts per metric, kept in d1-metrics' own database.
//
// A refresh (hourly, or from the "Refresh now" button) is the only thing that
// reads your app's database. It
// recounts the last few days of each metric (to catch late or changed rows)
// and rebuilds a metric's whole history when its query changes. Dashboards
// read only the rollups, so opening one never touches your app's tables.

import { refreshLists } from "./lists";
import { recordReads } from "./reads";
import { countPerDay, lastDays, snapshotNow, type Counts, type DailyRow, type Metric } from "./content";

type Stored = { day: string; segment_key: string; group_key: string; value: number };

const RECENT_DAYS = 3; // recounted every hour
const HISTORY_DAYS = 90; // counted when a metric is new or its query changed
export const MANUAL_COOLDOWN_SECONDS = 60; // "Refresh now" at most once a minute

// The hourly cron, and the recount after an admin switches databases on
// Setup (logged as 'switch', and not held to Refresh's once-a-minute limit).
export async function scheduledRefresh(
  source: D1Database,
  store: D1Database,
  metrics: Metric[],
  trigger: "cron" | "switch" = "cron",
  requestedBy: string | null = null,
): Promise<void> {
  const run = await store
    .prepare("INSERT INTO refresh_runs (started_at, trigger, requested_by) VALUES (?1, ?2, ?3) RETURNING id")
    .bind(Date.now(), trigger, requestedBy)
    .first<{ id: number }>();
  await refreshAll(source, store, metrics);
  await finish(store, run!.id);
}

// The "Refresh now" button. Claims the run and checks the once-a-minute limit
// in one statement, so two quick clicks can't both get through.
export async function manualRefresh(
  source: D1Database,
  store: D1Database,
  metrics: Metric[],
  requestedBy: string,
): Promise<{ ok: true } | { ok: false; retryInSeconds: number }> {
  const now = Date.now();
  const cutoff = now - MANUAL_COOLDOWN_SECONDS * 1000;
  const run = await store
    .prepare(
      `INSERT INTO refresh_runs (started_at, trigger, requested_by)
       SELECT ?1, 'manual', ?2
       WHERE NOT EXISTS (SELECT 1 FROM refresh_runs WHERE trigger = 'manual' AND started_at > ?3)
       RETURNING id`,
    )
    .bind(now, requestedBy, cutoff)
    .first<{ id: number }>();

  if (!run) {
    const last = await store
      .prepare("SELECT max(started_at) AS at FROM refresh_runs WHERE trigger = 'manual'")
      .first<{ at: number }>();
    const retryInSeconds = Math.max(1, Math.ceil(((last?.at ?? now) + MANUAL_COOLDOWN_SECONDS * 1000 - now) / 1000));
    return { ok: false, retryInSeconds };
  }

  await refreshAll(source, store, metrics);
  await finish(store, run.id);
  return { ok: true };
}

async function finish(store: D1Database, id: number): Promise<void> {
  await store.prepare("UPDATE refresh_runs SET finished_at = ?1 WHERE id = ?2").bind(Date.now(), id).run();
}

// Counts one metric now, outside the usual refreshes: a metric just added to
// a dashboard, so it shows with its history straight away.
export async function countNow(source: D1Database, store: D1Database, metric: Metric): Promise<void> {
  await refreshAll(source, store, [metric], false);
}

async function refreshAll(source: D1Database, store: D1Database, metrics: Metric[], forgetOthers = true): Promise<void> {
  const states = await store
    .prepare("SELECT metric_id, definition_hash FROM metric_state")
    .all<{ metric_id: string; definition_hash: string }>();
  const hashes = new Map(states.results.map((s) => [s.metric_id, s.definition_hash]));

  // D1 runs one query at a time, so refresh the metrics one after another.
  // Lists aren't counted: their rows are read and kept as they are.
  let rowsRead = 0;
  let measured = 0;
  for (const metric of metrics.filter((m) => m.kind !== "list")) {
    const rebuild = hashes.get(metric.id) !== metric.hash;
    const started = Date.now();
    try {
      // A snapshot records today only; rebuilding one clears its history, since
      // what it measured before the query changed isn't comparable.
      const counts =
        metric.kind === "snapshot"
          ? await snapshotNow(source, metric)
          : await countPerDay(source, metric, rebuild ? HISTORY_DAYS : RECENT_DAYS);
      if (counts.rowsRead !== undefined) {
        rowsRead += counts.rowsRead;
        measured++;
      }
      await save(store, metric, counts, rebuild);
      // Tolerates a store that hasn't had migration 0007 yet: counting matters more.
      await store.prepare("DELETE FROM metric_errors WHERE metric_id = ?1").bind(metric.id).run().catch(() => {});
      const groups = metric.groupBy ? `, ${new Set(counts.cells.map((c) => c.group).filter(Boolean)).size} groups` : "";
      const segments = metric.segment ? `, ${new Set(counts.cells.map((c) => c.segment).filter(Boolean)).size} segments` : "";
      console.log(
        `d1-metrics: ${rebuild ? "rebuilt" : "refreshed"} ${metric.id}, ${counts.days.length} days${groups}${segments}, ${Date.now() - started} ms`,
      );
    } catch (error) {
      // One broken metric shouldn't stop the others.
      const message = (error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "").replace(/:\s*SQLITE_[A-Z]+$/, "");
      console.error(`d1-metrics: could not refresh ${metric.id}: ${message}`);
      // Kept for the Setup page, so a broken metric is visible without reading logs.
      await store
        .prepare(
          `INSERT INTO metric_errors (metric_id, message, failed_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (metric_id) DO UPDATE SET message = excluded.message, failed_at = excluded.failed_at`,
        )
        .bind(metric.id, message.slice(0, 500), Date.now())
        .run()
        .catch(() => {});
    }
  }

  // For the cost meter on Setup.
  if (measured) await recordReads(store, "refresh", rowsRead, measured);
  await refreshLists(source, store, metrics.filter((m) => m.kind === "list"), forgetOthers);

  // Forget metrics whose files were deleted (only on a full refresh).
  const ids = new Set(metrics.map((m) => m.id));
  for (const id of forgetOthers ? hashes.keys() : []) {
    if (!ids.has(id)) {
      await store.batch([
        store.prepare("DELETE FROM rollups WHERE metric_id = ?1").bind(id),
        store.prepare("DELETE FROM metric_state WHERE metric_id = ?1").bind(id),
        store.prepare("DELETE FROM metric_errors WHERE metric_id = ?1").bind(id),
      ]);
      console.log(`d1-metrics: removed rollups for deleted metric ${id}`);
    }
  }
}

// Replaces one metric's rows for the counted days, and its state, in one
// batch, so a dashboard never sees half a refresh. Days are deleted first so a
// group that disappeared from a recounted day doesn't linger.
async function save(store: D1Database, metric: Metric, counts: Counts, rebuild: boolean): Promise<void> {
  const now = Date.now();
  const rows = counts.cells.map((c) => [metric.id, c.day, c.segment, c.group, c.value, now] as const);
  // D1 allows 100 bound values per statement: 6 per row, so 16 rows each.
  const inserts = [];
  for (let i = 0; i < rows.length; i += 16) {
    const chunk = rows.slice(i, i + 16);
    inserts.push(
      store
        .prepare(
          `INSERT INTO rollups (metric_id, day, segment_key, group_key, value, computed_at) VALUES ${chunk
            .map(() => "(?, ?, ?, ?, ?, ?)")
            .join(", ")}`,
        )
        .bind(...chunk.flat()),
    );
  }

  await store.batch([
    rebuild
      ? store.prepare("DELETE FROM rollups WHERE metric_id = ?1").bind(metric.id)
      : store.prepare("DELETE FROM rollups WHERE metric_id = ?1 AND day >= ?2").bind(metric.id, counts.days[0]!),
    ...inserts,
    store
      .prepare(
        `INSERT INTO metric_state (metric_id, definition_hash, refreshed_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (metric_id) DO UPDATE SET definition_hash = excluded.definition_hash, refreshed_at = excluded.refreshed_at`,
      )
      .bind(metric.id, metric.hash, now),
  ]);
}

export interface MetricSeries {
  rows: DailyRow[]; // the total per day
  recorded: boolean[]; // per day: false where a snapshot wasn't taken (events: always true)
  groups: { name: string; values: number[]; total: number }[]; // with group_by, largest first
  refreshedAt: number | null; // null until the first refresh
  current: boolean; // false while the stored rollups are from an older query
}

// The last `days` days of a metric from the rollups. Any day not counted yet
// (usually just today, before the first refresh after midnight) shows as 0.
// `segment` picks one value of the metric's segment column; null means all.
export async function readSeries(store: D1Database, metric: Metric, days = 30, segment: string | null = null): Promise<MetricSeries> {
  const window = lastDays(days);
  const wanted = metric.segment && segment !== null ? segment : "";
  const [state, stored] = await store.batch<unknown>([
    store.prepare("SELECT definition_hash, refreshed_at FROM metric_state WHERE metric_id = ?1").bind(metric.id),
    store
      .prepare("SELECT day, segment_key, group_key, value FROM rollups WHERE metric_id = ?1 AND day >= ?2 AND segment_key IN ('', ?3)")
      .bind(metric.id, window[0], wanted),
  ]);

  const info = state!.results[0] as { definition_hash: string; refreshed_at: number } | undefined;
  const index = new Map(window.map((d, i) => [d, i]));
  const totals = window.map(() => 0);
  const recorded = window.map(() => metric.kind !== "snapshot");
  const byGroup = new Map<string, number[]>();
  for (const r of stored!.results as Stored[]) {
    const i = index.get(r.day);
    if (i === undefined) continue;
    // The overall total marks a day as recorded, whichever segment is shown.
    if (r.segment_key === "" && r.group_key === "") recorded[i] = true;
    if (r.segment_key !== wanted) continue;
    if (r.group_key === "") {
      totals[i] = r.value;
    } else {
      if (!byGroup.has(r.group_key)) byGroup.set(r.group_key, window.map(() => 0));
      byGroup.get(r.group_key)![i] = r.value;
    }
  }

  return {
    rows: window.map((day, i) => ({ day, value: totals[i]! })),
    recorded,
    groups: [...byGroup]
      .map(([name, values]) => ({ name, values, total: values.reduce((a, b) => a + b, 0) }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    refreshedAt: info?.refreshed_at ?? null,
    current: info?.definition_hash === metric.hash,
  };
}
