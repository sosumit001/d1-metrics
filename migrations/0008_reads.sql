-- How many rows d1-metrics reads from your app's database, per day (UTC, as D1
-- counts its daily allowance) and by what: refreshes, or Explore (queries and
-- Save-as-metric previews). D1 bills by rows read. Only what d1-metrics itself
-- reads is here, not your app's own traffic.
CREATE TABLE source_reads (
  day TEXT NOT NULL, -- YYYY-MM-DD, UTC
  kind TEXT NOT NULL CHECK (kind IN ('refresh', 'explore')),
  rows_read INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
