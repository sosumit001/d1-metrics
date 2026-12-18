// d1-metrics brings its own database up to date: on the first request a
// Worker instance handles, any migration not yet applied runs, in order, each
// in one atomic batch with its record. It uses wrangler's own bookkeeping
// table (d1_migrations), so `wrangler d1 migrations list` and this agree: a
// database migrated by hand is left alone, and one migrated here shows up
// there as applied.
//
// Only METRICS_DB, d1-metrics' own database. Never your app's database.

export interface Migration {
  name: string;
  sql: string;
}

// One migration file as separate statements: comments dropped, split on
// semicolons outside quotes.
export function statements(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!;
    if (quote) {
      current += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      current += "\n";
      continue;
    }
    if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") quote = c;
    if (c === ";") {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += c;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const BOOKKEEPING = "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)";

export async function migrate(store: D1Database, migrations: Migration[]): Promise<string[]> {
  await store.prepare(BOOKKEEPING).run();
  const { results } = await store.prepare("SELECT name FROM d1_migrations").all<{ name: string }>();
  const done = new Set(results.map((r) => r.name));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    try {
      await store.batch([...statements(m.sql).map((s) => store.prepare(s)), store.prepare("INSERT INTO d1_migrations (name) VALUES (?1)").bind(m.name)]);
      applied.push(m.name);
    } catch (error) {
      // Another instance may have just applied it: fine if it's recorded now.
      const now = await store.prepare("SELECT 1 FROM d1_migrations WHERE name = ?1").bind(m.name).first();
      if (!now) throw new Error(`Migration ${m.name} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return applied;
}

// Once per Worker instance; tried again on the next request if it failed.
let ready: Promise<unknown> | null = null;
export function ensureMigrated(store: D1Database, migrations: Migration[]): Promise<unknown> {
  ready ??= migrate(store, migrations).catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}
