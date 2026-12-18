// Moving metrics as files: the zip format, and reading metric files back the
// way the build reads them. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, crc32 } from "node:zlib";
import { readZip, writeZip, ZipError } from "../src/zip.ts";
import { metricFile, parseMetricFile, type Draft } from "../src/metric-file.ts";

test("a zip we write reads back the same, names and text intact", async () => {
  const files = [
    { name: "metrics/leads.sql", text: "-- name: Leads\nSELECT 1\n" },
    { name: "metrics/ünïcode.sql", text: "-- name: Café ☕\nSELECT 'é'\n" },
    { name: "README.txt", text: "" },
  ];
  const zip = writeZip(files, new Date(Date.UTC(2026, 11, 17, 12, 0, 0)));
  assert.deepEqual(await readZip(zip), files);
});

// A deflated zip, the way a computer's "Compress" makes one, built by hand here.
function deflatedZip(name: string, text: string): Uint8Array {
  const data = Buffer.from(text);
  const packed = deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBytes.length, 12);
  end.writeUInt32LE(30 + nameBytes.length + packed.length, 16);
  return new Uint8Array(Buffer.concat([local, nameBytes, packed, central, nameBytes, end]));
}

test("compressed zips read too", async () => {
  const text = "-- name: Leads\n" + "SELECT created_at FROM lead\n".repeat(50);
  assert.deepEqual(await readZip(deflatedZip("leads.sql", text)), [{ name: "leads.sql", text }]);
});

test("something that isn't a zip says so", async () => {
  await assert.rejects(readZip(new TextEncoder().encode("hello, not a zip at all, sorry")), ZipError);
});

const draft: Draft = {
  name: "Team activity",
  id: "team_activity",
  description: "What people do.",
  kind: "events",
  timeColumn: "created_at",
  timeUnit: "ms",
  groupBy: "action",
  sum: "",
  segment: "",
  format: "number",
};

test("an exported file reads back to the same metric, dashboard included", () => {
  const sql = "SELECT created_at, action FROM audit_log";
  const back = parseMetricFile("metrics/team_activity.sql", metricFile(draft, sql, "acme"));
  assert.deepEqual(back, { draft, sql, dashboard: "acme", problems: [] });
});

test("files are read the way the build reads them", () => {
  const snap = parseMetricFile("mrr.sql", "-- name: MRR\r\n-- kind: snapshot\r\n-- format: currency GBP\r\n\r\nSELECT 29 AS amount;\r\n");
  assert.equal(snap.draft.kind, "snapshot");
  assert.equal(snap.draft.format, "currency GBP");
  assert.equal(snap.sql, "SELECT 29 AS amount");
  assert.deepEqual(snap.problems, []);

  const bad = parseMetricFile("x.sql", "-- name: X\n-- kind: snapshot\n-- time_column: created_at\n-- format: euros\nSELECT 1");
  assert.equal(bad.problems.length, 2);

  const noUnit = parseMetricFile("y.sql", "-- name: Y\n-- time_column: created_at\nSELECT created_at FROM t");
  assert.match(noUnit.problems.join(" "), /time_unit/);
});

test("a list round-trips through its file, limit included", () => {
  const list: Draft = { ...draft, kind: "list", timeColumn: "", groupBy: "", limit: 25 };
  const sql = "SELECT name, plan, created_at FROM workspaces ORDER BY created_at DESC";
  const file = metricFile(list, sql, "main");
  assert.match(file, /-- kind: list\n-- limit: 25\n-- dashboard: main\n/);
  assert.doesNotMatch(file, /time_column|group_by/); // a list has none of the counting choices
  const back = parseMetricFile("latest.sql", file);
  assert.deepEqual(back.problems, []);
  assert.equal(back.draft.kind, "list");
  assert.equal(back.draft.limit, 25);
  assert.equal(parseMetricFile("x.sql", "-- name: X\n-- kind: list\n-- limit: lots\nSELECT 1").problems.length, 1);
  assert.equal(parseMetricFile("x.sql", "-- name: X\n-- kind: list\n-- limit: 500\nSELECT 1").draft.limit, 50);
});

test("database errors read in plain words", async () => {
  const { plainError } = await import("../src/errors.ts");
  assert.equal(plainError("D1_ERROR: no such column: source at offset 37: SQLITE_ERROR"), "this database has no source column where the query looks for it.");
  assert.equal(plainError("no such table: main.audit_log: SQLITE_ERROR"), "this database has no audit_log table.");
  assert.equal(plainError("ambiguous column name: id: SQLITE_ERROR"), "more than one table has a column named id: say which, like table.id.");
  assert.equal(plainError("near \"FORM\": syntax error at offset 9: SQLITE_ERROR"), 'the database said: near "FORM": syntax error.');
});
