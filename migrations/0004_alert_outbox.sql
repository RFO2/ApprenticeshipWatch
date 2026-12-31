-- RFO2: Migration 0004 - Durable approval-gated alert outbox (additive & idempotent).
-- RFO2: Does not modify existing tables or rows. Safe to re-run (IF NOT EXISTS).
-- RFO2: change_id is TEXT to match changes.id (TEXT PRIMARY KEY) and alert_deliveries.change_id (TEXT).
CREATE TABLE IF NOT EXISTS alert_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id TEXT NOT NULL,
  subscriber_id INTEGER NOT NULL,
  program_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval', -- RFO2: pending_approval | approved | sending | sent | failed
  approved_by TEXT,
  approved_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE(change_id, subscriber_id),
  FOREIGN KEY (subscriber_id) REFERENCES subscribers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_alert_outbox_status ON alert_outbox(status, created_at);
CREATE INDEX IF NOT EXISTS idx_alert_outbox_change ON alert_outbox(change_id);
