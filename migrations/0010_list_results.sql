-- The rows behind each list card, read at each refresh (hourly, or Refresh),
-- so viewing a dashboard never reads your app's database. Columns and rows
-- are JSON.
CREATE TABLE list_results (
  list_id TEXT PRIMARY KEY,
  columns TEXT NOT NULL,
  rows TEXT NOT NULL,
  refreshed_at INTEGER NOT NULL
);
