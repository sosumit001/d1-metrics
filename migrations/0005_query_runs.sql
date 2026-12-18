-- Every query run from the explore page, allowed or refused: who ran what,
-- when, and what it cost. d1-metrics' own database, never your app's.
CREATE TABLE query_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at INTEGER NOT NULL,
  ran_by TEXT NOT NULL,
  sql TEXT NOT NULL,
  outcome TEXT NOT NULL, -- 'ok', 'refused' (by the guard) or 'failed' (by the database)
  message TEXT,
  row_count INTEGER,
  rows_read INTEGER,
  duration_ms REAL
);

CREATE INDEX query_runs_ran_at ON query_runs (ran_at);
