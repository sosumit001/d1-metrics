-- Breakdowns: a metric with `-- group_by:` keeps one row per day per group,
-- next to its usual per-day total. Totals use group_key '' (an empty string).
-- SQLite can't change a primary key in place, so the table is rebuilt.
CREATE TABLE rollups_new (
  metric_id TEXT NOT NULL,
  day TEXT NOT NULL,
  group_key TEXT NOT NULL DEFAULT '',
  value INTEGER NOT NULL,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (metric_id, day, group_key)
);

INSERT INTO rollups_new (metric_id, day, group_key, value, computed_at)
SELECT metric_id, day, '', value, computed_at FROM rollups;

DROP TABLE rollups;

ALTER TABLE rollups_new RENAME TO rollups;
