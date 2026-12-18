// A tiny stand-in for D1 over Node's built-in SQLite, enough for tests: prepare,
// bind, first, all, run, batch. The SQL itself runs in real SQLite.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

export function fakeD1(migrationsDir?: string): D1Database {
  const db = new DatabaseSync(":memory:");
  if (migrationsDir) {
    for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(`${migrationsDir}/${f}`, "utf8"));
    }
  }
  const statement = (sql: string, args: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async <T>() => (db.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(args as never[])) as T[], success: true, meta: {} }),
    run: async () => {
      db.prepare(sql).run(...(args as never[]));
      return { success: true, meta: {} };
    },
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (list: ReturnType<typeof statement>[]) => Promise.all(list.map((s) => s.all())),
  } as unknown as D1Database;
}
