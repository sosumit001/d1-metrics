-- name: Latest signups
-- description: The newest workspaces, with the plan they started on.
-- kind: list
-- limit: 8
SELECT name, plan, created_at
FROM workspaces
ORDER BY created_at DESC
