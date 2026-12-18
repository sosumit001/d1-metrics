// "Fill with sample data": puts the demo's tables and fake rows into an
// EMPTY app database, so a fresh deploy (the Deploy to Cloudflare button, say)
// shows working dashboards without a terminal.
//
// This is the one place d1-metrics writes to the app's database, and only to
// one with no tables at all: anything else is refused, so a real app's
// database is never touched.

import { migrate, statements, type Migration } from "./migrate.ts";

export interface Sample {
  migrations: Migration[];
  seed: string;
}

export async function tableCount(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'")
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export type FillResult = "filled" | "not-empty";

export async function fillSample(db: D1Database, sample: Sample): Promise<FillResult> {
  if ((await tableCount(db)) > 0) return "not-empty";
  // Recorded in d1_migrations like wrangler does, so `npm run demo:remote`
  // later agrees that the tables are there.
  await migrate(db, sample.migrations);
  const seed = statements(sample.seed);
  if (seed.length) await db.batch(seed.map((s) => db.prepare(s)));
  return "filled";
}
