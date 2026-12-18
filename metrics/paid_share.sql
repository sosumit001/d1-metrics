-- name: Paid share
-- description: The share of all workspaces on a paid plan.
-- kind: snapshot
-- sum: share
-- format: percent
SELECT 100.0 * sum(plan != 'free') / count(*) AS share FROM workspaces
