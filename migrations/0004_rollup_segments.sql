-- Filters: a metric with `-- segment:` keeps its numbers per value of that
-- column as well as for all values together (segment_key '' means "all").
-- SQLite can't change a primary key in place, so the table is rebuilt.
CREATE TABLE rollups_new (
  metric_id TEXT NOT NULL,
  day TEXT NOT NULL,
  segment_key TEXT NOT NULL DEFAULT '',
  group_key TEXT NOT NULL DEFAULT '',
  value INTEGER NOT NULL,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (metric_id, day, segment_key, group_key)
);

INSERT INTO rollups_new (metric_id, day, segment_key, group_key, value, computed_at)
SELECT metric_id, day, '', group_key, value, computed_at FROM rollups;

DROP TABLE rollups;

ALTER TABLE rollups_new RENAME TO rollups;
