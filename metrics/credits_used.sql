-- name: Credits used
-- description: Credits spent across all workspaces, by what they were spent on.
-- time_column: created_at
-- time_unit: ms
-- group_by: kind
-- sum: amount
SELECT created_at, kind, amount FROM usage
