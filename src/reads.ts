// The cost meter: rows d1-metrics reads from your app's database, per day.
// D1 bills by rows read, and its free plan allows 5 million a day (UTC).

export type ReadKind = "refresh" | "explore";

export const FREE_ROWS_PER_DAY = 5_000_000;
// One Explore query reading more than this gets a nudge to narrow it.
export const HEAVY_QUERY_ROWS = 100_000;

export interface ReadDay {
  day: string;
  refresh: number;
  explore: number;
}

export function utcDay(at = Date.now()): string {
  return new Date(at).toISOString().slice(0, 10);
}

// Adds to today's count. Never throws: counting reads must not break reading.
export async function recordReads(store: D1Database, kind: ReadKind, rows: number | undefined, queries = 1, at = Date.now()): Promise<void> {
  if (rows === undefined || !Number.isFinite(rows)) return;
  await store
    .prepare(
      `INSERT INTO source_reads (day, kind, rows_read, queries) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (day, kind) DO UPDATE SET rows_read = rows_read + excluded.rows_read, queries = queries + excluded.queries`,
    )
    .bind(utcDay(at), kind, Math.max(0, Math.round(rows)), queries)
    .run()
    .catch(() => {});
}

// The last `days` days, oldest first, every day present (0 if nothing read).
export async function readsByDay(store: D1Database, days = 14, now = Date.now()): Promise<ReadDay[]> {
  const window = Array.from({ length: days }, (_, i) => utcDay(now - (days - 1 - i) * 86_400_000));
  let rows: { day: string; kind: ReadKind; rows_read: number }[] = [];
  try {
    rows = (
      await store
        .prepare("SELECT day, kind, rows_read FROM source_reads WHERE day >= ?1")
        .bind(window[0])
        .all<{ day: string; kind: ReadKind; rows_read: number }>()
    ).results;
  } catch {
    // a store without migration 0008: nothing recorded yet
  }
  return window.map((day) => ({
    day,
    refresh: rows.find((r) => r.day === day && r.kind === "refresh")?.rows_read ?? 0,
    explore: rows.find((r) => r.day === day && r.kind === "explore")?.rows_read ?? 0,
  }));
}
