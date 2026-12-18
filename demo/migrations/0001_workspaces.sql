-- Demo schema: one row per signup (a new workspace).
-- created_at is Unix time in milliseconds, like most Drizzle/SQLite apps.
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  created_at INTEGER NOT NULL
);

CREATE INDEX workspaces_created_at ON workspaces (created_at);
