-- Built-in sign-in with passkeys, for deployments without Cloudflare Access.
-- Only hashes of session and invite tokens are kept; a passkey's public key
-- is public by design.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, -- the credential ID, base64url
  email TEXT NOT NULL,
  public_key TEXT NOT NULL, -- base64url
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT, -- JSON array
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_by_email ON passkeys (email);

CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS sessions_by_email ON sessions (email);

-- One-time links to set up a passkey: for someone new, or someone who lost theirs.
CREATE TABLE IF NOT EXISTS invites (
  hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- A WebAuthn ceremony in progress: its challenge, for five minutes.
CREATE TABLE IF NOT EXISTS auth_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  kind TEXT NOT NULL, -- signin, register
  email TEXT,
  expires_at INTEGER NOT NULL
);
