-- name: MRR
-- description: Monthly recurring revenue from paid plans (Starter $29, Growth $79).
-- kind: snapshot
-- group_by: plan
-- sum: monthly_price
-- format: currency USD
-- segment: workspace_type
SELECT plan, CASE plan WHEN 'starter' THEN 29 WHEN 'growth' THEN 79 ELSE 0 END AS monthly_price,
  CASE WHEN CAST(substr(id, 4, 3) AS INTEGER) % 10 = 0 THEN 'test' ELSE 'real' END AS workspace_type
FROM workspaces
WHERE plan != 'free'
