-- Fake signups for the last 90 days, ending today. No real data.
-- Safe to run again: it clears the table first.
DELETE FROM workspaces;

WITH RECURSIVE
  days(d) AS (SELECT 0 UNION ALL SELECT d + 1 FROM days WHERE d < 89),
  slots(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM slots WHERE n < 12),
  signups AS (
    SELECT d, n FROM days, slots
    -- A gentle upward trend with a weekly wobble and some quiet days.
    WHERE n <= (d / 15) + ((d * 37) % 7) - 2
  )
INSERT INTO workspaces (id, name, plan, created_at)
SELECT
  printf('ws_%03d_%02d', d, n),
  printf('Demo Workspace %d-%d', d, n),
  CASE WHEN (d * n) % 11 = 0 THEN 'growth' WHEN (d + n) % 5 = 0 THEN 'starter' ELSE 'free' END,
  (unixepoch('now', 'start of day', printf('-%d days', 89 - d)) + ((d * 7919 + n * 104729) % 86400)) * 1000
FROM signups;

-- Fake credit usage: a few uses per workspace per day after it signs up,
-- growing as more workspaces join. No real data.
DELETE FROM usage;

WITH RECURSIVE days(d) AS (SELECT 0 UNION ALL SELECT d + 1 FROM days WHERE d < 89)
INSERT INTO usage (id, workspace_id, kind, amount, created_at)
SELECT
  printf('use_%s_%03d', w.id, d),
  w.id,
  CASE WHEN (unicode(substr(w.id, -1)) + unicode(substr(w.id, 5, 1)) + d) % 3 = 0 THEN 'action' ELSE 'enrichment' END,
  1 + (d * 7 + unicode(substr(w.id, -1))) % 5,
  (unixepoch('now', 'start of day', printf('-%d days', 89 - d)) + 3600 + (d * 131) % 80000) * 1000
FROM workspaces w, days
WHERE (unixepoch('now', 'start of day', printf('-%d days', 89 - d)) + 3600) * 1000 > w.created_at
  AND (d + unicode(substr(w.id, -1))) % 4 = 0;
