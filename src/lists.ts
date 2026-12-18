// List cards: a query's rows as a small table. Read at each refresh, through
// the same read-only guard as Explore, and kept in d1-metrics' own database,
// so viewing a dashboard never reads your app's database.

import type { Metric } from "./content";
import { checkQuery } from "./guard";
import { sqliteParser } from "./parser";
import { recordReads } from "./reads";

export interface ListResult {
  columns: string[];
  rows: unknown[][];
  refreshedAt: number;
}

// Reads each list's rows and keeps them. A list that fails keeps its last rows
// and is reported on Setup like a failing metric. With `prune`, results for
// lists that no longer exist are dropped.
export async function refreshLists(source: D1Database, store: D1Database, lists: Metric[], prune = true): Promise<void> {
  if (lists.length) {
    const parse = await sqliteParser();
    let rowsRead = 0;
    let measured = 0;
    for (const list of lists) {
      try {
        const checked = checkQuery(parse, list.sql);
        if (!checked.ok) throw new Error(checked.reason);
        const statement = source.prepare(`SELECT * FROM (\n${list.sql}\n) LIMIT ${list.limit ?? 10}`);
        const [columns, ...rows] = await statement.raw<unknown[]>({ columnNames: true });
        const read = (statement as { rowsRead?: number }).rowsRead;
        if (read !== undefined) {
          rowsRead += read;
          measured++;
        }
        await store.batch([
          store
            .prepare(
              `INSERT INTO list_results (list_id, columns, rows, refreshed_at) VALUES (?1, ?2, ?3, ?4)
               ON CONFLICT (list_id) DO UPDATE SET columns = excluded.columns, rows = excluded.rows, refreshed_at = excluded.refreshed_at`,
            )
            .bind(list.id, JSON.stringify(columns ?? []), JSON.stringify(rows), Date.now()),
          store.prepare("DELETE FROM metric_errors WHERE metric_id = ?1").bind(list.id),
        ]);
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "").replace(/:\s*SQLITE_[A-Z_]+$/, "");
        await store
          .prepare(
            `INSERT INTO metric_errors (metric_id, message, failed_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (metric_id) DO UPDATE SET message = excluded.message, failed_at = excluded.failed_at`,
          )
          .bind(list.id, message, Date.now())
          .run()
          .catch(() => {});
      }
    }
    if (measured) await recordReads(store, "refresh", rowsRead, measured);
  }
  if (prune) {
    const ids = lists.map((l) => l.id);
    await store
      .prepare(`DELETE FROM list_results WHERE list_id NOT IN (SELECT value FROM json_each(?1))`)
      .bind(JSON.stringify(ids))
      .run()
      .catch(() => {}); // a store without migration 0010
  }
}

export async function readList(store: D1Database, id: string): Promise<ListResult | null> {
  try {
    const row = await store
      .prepare("SELECT columns, rows, refreshed_at FROM list_results WHERE list_id = ?1")
      .bind(id)
      .first<{ columns: string; rows: string; refreshed_at: number }>();
    return row ? { columns: JSON.parse(row.columns), rows: JSON.parse(row.rows), refreshedAt: row.refreshed_at } : null;
  } catch {
    return null;
  }
}

// Which list ids have rows, for Setup's "counted" check.
export async function listsWithRows(store: D1Database): Promise<Set<string>> {
  try {
    const { results } = await store.prepare("SELECT list_id FROM list_results").all<{ list_id: string }>();
    return new Set(results.map((r) => r.list_id));
  } catch {
    return new Set();
  }
}
