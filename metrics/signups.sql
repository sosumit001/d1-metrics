-- name: Signups
-- description: New workspaces created.
-- time_column: created_at
-- time_unit: ms
-- segment: workspace_type
SELECT created_at, CASE WHEN CAST(substr(id, 4, 3) AS INTEGER) % 10 = 0 THEN 'test' ELSE 'real' END AS workspace_type
FROM workspaces
