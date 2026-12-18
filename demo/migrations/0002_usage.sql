-- Demo schema: credits each workspace used, one row per use.
CREATE TABLE usage (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'enrichment' or 'action'
  amount INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX usage_created_at ON usage (created_at);
