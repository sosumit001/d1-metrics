-- Every refresh, hourly or from the "Refresh now" button: when it ran and who
-- asked. Also used to stop "Refresh now" from running more than once a minute.
CREATE TABLE refresh_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  trigger TEXT NOT NULL, -- 'cron' or 'manual'
  requested_by TEXT -- the signed-in email, for manual runs
);

CREATE INDEX refresh_runs_started_at ON refresh_runs (started_at);
