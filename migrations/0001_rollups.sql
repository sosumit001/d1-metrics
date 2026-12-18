-- d1-metrics' own database. It never writes to your app's database.

-- One row per metric per day (UTC). Days with no events are stored as 0, so a
-- missing row means "not computed yet", not "zero".
CREATE TABLE rollups (
  metric_id TEXT NOT NULL,
  day TEXT NOT NULL,
  value INTEGER NOT NULL,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (metric_id, day)
);

-- What each metric's rollups were built from. When a metric's query changes,
-- its rollups are rebuilt from scratch.
CREATE TABLE metric_state (
  metric_id TEXT PRIMARY KEY,
  definition_hash TEXT NOT NULL,
  refreshed_at INTEGER NOT NULL
);
