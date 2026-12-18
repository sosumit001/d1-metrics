// "Fill with sample data": only ever into an empty database. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fillSample, tableCount } from "../src/sample.ts";

const dir = new URL("../demo/", import.meta.url);
const sample = {
  migrations: readdirSync(new URL("migrations/", dir)).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(new URL(`migrations/${name}`, dir), "utf8") })),
  seed: readFileSync(new URL("seed.sql", dir), "utf8"),
};

function d1(db: DatabaseSync) {
  const statement = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (list: { sql: string; args: unknown[] }[]) => {
      db.exec("BEGIN");
      try {
        for (const s of list) db.prepare(s.sql).run(...(s.args as never[]));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}

test("an empty database gets the demo's tables, rows and migration records", async () => {
  const raw = new DatabaseSync(":memory:");
  const db = d1(raw);
  assert.equal(await fillSample(db, sample), "filled");
  assert.ok(await tableCount(db) >= 2);
  assert.ok((raw.prepare("SELECT count(*) AS n FROM workspaces").get() as { n: number }).n > 100);
  assert.deepEqual((raw.prepare("SELECT name FROM d1_migrations ORDER BY name").all() as { name: string }[]).map((r) => r.name), sample.migrations.map((m) => m.name));
  assert.equal(await fillSample(db, sample), "not-empty", "never twice");
});

test("a database with any table of its own is left alone", async () => {
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY); INSERT INTO workspaces VALUES ('real')");
  assert.equal(await fillSample(d1(raw), sample), "not-empty");
  assert.deepEqual(raw.prepare("SELECT id FROM workspaces").all().map((r) => ({ ...r })), [{ id: "real" }]);
  assert.equal((raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'd1_migrations'").get() as { n: number }).n, 0);
});
