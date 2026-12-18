-- name: Workspaces by plan
-- description: Every workspace, by the plan it's on today.
-- kind: snapshot
-- group_by: plan
-- segment: workspace_type
SELECT plan, CASE WHEN CAST(substr(id, 4, 3) AS INTEGER) % 10 = 0 THEN 'test' ELSE 'real' END AS workspace_type
FROM workspaces
