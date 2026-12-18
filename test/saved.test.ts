// Metrics saved from Explore into d1-metrics' own database. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { listSaved, removeSaved, saveMetric } from "../src/saved.ts";
import { metricFromDraft, type Draft } from "../src/metric-file.ts";
import { fakeD1 } from "./d1-fake.ts";

const draft: Draft = {
  name: "Leads",
  id: "leads",
  description: "New leads.",
  kind: "events",
  timeColumn: "created_at",
  timeUnit: "ms",
  groupBy: "",
  sum: "",
  segment: "",
  format: "number",
};
const SQL = "SELECT created_at FROM lead";
const taken = { metricIds: ["signups"], dashboards: ["main", "sales"] };

test("a saved metric comes back exactly as the draft describes it", async () => {
  const store = fakeD1("migrations");
  assert.equal(await saveMetric(store, draft, SQL, "sales", "editor@example.com", taken, 1000), null);
  const [saved] = await listSaved(store);
  assert.equal(saved!.dashboard, "sales");
  assert.equal(saved!.createdBy, "editor@example.com");
  assert.deepEqual(saved!.metric, await metricFromDraft(draft, SQL));
  assert.equal(saved!.metric.timeColumn, "created_at");
});

test("its hash matches what the build makes from the same file", async () => {
  // The build hashes [kind, time_column, time_unit, group_by, sum, sql (, segment)].
  const { createHash } = await import("node:crypto");
  const expected = createHash("sha256").update(JSON.stringify(["events", "created_at", "ms", null, null, SQL])).digest("hex").slice(0, 16);
  assert.equal((await metricFromDraft(draft, SQL)).hash, expected);
  const withSegment = createHash("sha256").update(JSON.stringify(["events", "created_at", "ms", null, null, SQL, "plan"])).digest("hex").slice(0, 16);
  assert.equal((await metricFromDraft({ ...draft, segment: "plan" }, SQL)).hash, withSegment);
});

test("IDs can't clash, and the dashboard must exist", async () => {
  const store = fakeD1("migrations");
  assert.match((await saveMetric(store, { ...draft, id: "signups" }, SQL, "main", "e@example.com", taken))!, /already a metric called "signups"/);
  assert.match((await saveMetric(store, draft, SQL, "nowhere", "e@example.com", taken))!, /Pick a dashboard/);
  assert.equal(await saveMetric(store, draft, SQL, "main", "e@example.com", taken), null);
  assert.match((await saveMetric(store, draft, SQL, "main", "e@example.com", taken))!, /already a metric called "leads"/);
  assert.equal((await listSaved(store)).length, 1);
});

test("removing takes the metric and its counts, and only saved ones", async () => {
  const store = fakeD1("migrations");
  await saveMetric(store, draft, SQL, "main", "e@example.com", taken);
  await store.prepare("INSERT INTO rollups (metric_id, day, segment_key, group_key, value, computed_at) VALUES ('leads', '2026-12-17', '', '', 3, 1)").run();
  await store.prepare("INSERT INTO rollups (metric_id, day, segment_key, group_key, value, computed_at) VALUES ('signups', '2026-12-17', '', '', 9, 1)").run();
  assert.equal(await removeSaved(store, "signups"), false); // a file metric: not here
  assert.equal(await removeSaved(store, "leads"), true);
  assert.equal((await listSaved(store)).length, 0);
  const left = (await store.prepare("SELECT metric_id FROM rollups").all<{ metric_id: string }>()).results.map((r) => r.metric_id);
  assert.deepEqual(left, ["signups"]);
});

test("a store without the table lists nothing instead of failing", async () => {
  assert.deepEqual(await listSaved(fakeD1()), []);
});
