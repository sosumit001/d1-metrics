// d1-metrics migrating its own database. Against real SQLite. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate, statements } from "../src/migrate.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") }));

function d1(db = new DatabaseSync(":memory:")) {
  const statement = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => (db.prepare(sql).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  const store = {
    prepare: (sql: string) => statement(sql),
    // Like D1: all or nothing.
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
  };
  return { store: store as unknown as D1Database, db };
}
const schema = (db: DatabaseSync) =>
  (db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY name").all() as { name: string; sql: string }[]).map((r) => `${r.name}: ${statements(r.sql ?? "")[0]?.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")")}`);

test("splitting a file: comments out, semicolons in quotes kept", () => {
  assert.deepEqual(statements("-- a; note\nCREATE TABLE a (x TEXT DEFAULT ';'); /* b; */\nINSERT INTO a VALUES ('it''s; fine');\n"), [
    "CREATE TABLE a (x TEXT DEFAULT ';')",
    "INSERT INTO a VALUES ('it''s; fine')",
  ]);
});

test("a fresh database gets every migration, the same as running the files", async () => {
  const { store, db } = d1();
  const applied = await migrate(store, files);
  assert.deepEqual(applied, files.map((f) => f.name));
  const byHand = new DatabaseSync(":memory:");
  for (const f of files) byHand.exec(f.sql);
  assert.deepEqual(schema(db), schema(byHand));
  assert.deepEqual(await migrate(store, files), [], "nothing twice");
});

test("a database migrated by wrangler is left alone, and gets only what's new", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  for (const f of files.slice(0, -2)) {
    db.exec(f.sql);
    db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(f.name);
  }
  const { store } = d1(db);
  assert.deepEqual(await migrate(store, files), files.slice(-2).map((f) => f.name));
});

test("a broken migration changes nothing and says which", async () => {
  const { store, db } = d1();
  await assert.rejects(migrate(store, [{ name: "0001_ok.sql", sql: "CREATE TABLE ok (x);" }, { name: "0002_bad.sql", sql: "CREATE TABLE half (x); NOT SQL;" }]), /0002_bad\.sql/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'half'").get() as { n: number }).n, 0);
  assert.deepEqual((db.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name), ["0001_ok.sql"]);
});
