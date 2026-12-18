-- Read-only links to one dashboard, for people without an account. Only a
-- hash of the link's token is kept, so a link is shown once when it's made.
CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  dashboard TEXT NOT NULL, -- slug
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER, -- null: until revoked
  revoked_at INTEGER,
  views INTEGER NOT NULL DEFAULT 0,
  last_viewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS share_links_by_dashboard ON share_links (dashboard);
