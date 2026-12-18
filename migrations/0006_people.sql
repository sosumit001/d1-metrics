-- Who can do what. Everyone Cloudflare Access lets in can view; editors can
-- also explore and build; admins also manage people. Admins listed in the
-- ADMIN_EMAILS setting are admins whatever this table says.
CREATE TABLE people (
  email TEXT PRIMARY KEY, -- lower case
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'admin')),
  added_at INTEGER NOT NULL,
  added_by TEXT, -- null: added by signing in
  changed_at INTEGER,
  changed_by TEXT,
  last_seen_at INTEGER
);
