-- Why a metric couldn't be counted at its last refresh, shown on the Setup
-- page and to admins on dashboards. Cleared when it counts again.
CREATE TABLE metric_errors (
  metric_id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  failed_at INTEGER NOT NULL
);

-- Small settings d1-metrics keeps for itself (for example, that setup was seen).
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
