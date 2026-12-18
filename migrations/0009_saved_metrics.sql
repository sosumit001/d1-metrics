-- Metrics saved from Explore, kept here instead of as files in the repo, so
-- they show up on a dashboard without a deploy. `draft` holds the same
-- choices as a metric file's header (JSON); `sql` is its query. They appear
-- after the dashboard's own metrics.
CREATE TABLE saved_metrics (
  id TEXT PRIMARY KEY,
  dashboard TEXT NOT NULL, -- a dashboard's slug
  draft TEXT NOT NULL,
  sql TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
);
