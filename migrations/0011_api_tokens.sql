-- Personal tokens for AI clients (the MCP server at /mcp). Each belongs to one
-- person and carries their role. Only a SHA-256 hash of the token is kept;
-- the token itself is shown once, when it's made.
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL, -- the token's last 4 characters, to tell tokens apart
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS api_tokens_by_email ON api_tokens (email);
