-- name: Signups by plan
-- description: New workspaces, split by the plan they started on.
-- time_column: created_at
-- time_unit: ms
-- group_by: plan
-- segment: workspace_type
SELECT created_at, plan, CASE WHEN CAST(substr(id, 4, 3) AS INTEGER) % 10 = 0 THEN 'test' ELSE 'real' END AS workspace_type
FROM workspaces
