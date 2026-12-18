-- name: Paid signups
-- description: New workspaces on a paid plan (Starter or Growth).
-- time_column: created_at
-- time_unit: ms
SELECT created_at FROM workspaces WHERE plan IN ('starter', 'growth')
