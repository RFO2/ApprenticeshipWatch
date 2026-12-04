-- ApprenticeshipWatch Production D1 Schema ($0/month Cloudflare D1 Free Tier)

CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'fallback',
  evidence TEXT NOT NULL DEFAULT '',
  matched_phrase TEXT,
  future_dates_json TEXT NOT NULL DEFAULT '[]',
  all_dates_json TEXT NOT NULL DEFAULT '[]',
  http_status INTEGER,
  etag TEXT,
  last_modified TEXT,
  content_hash TEXT,
  audit_mode TEXT NOT NULL DEFAULT 'baseline',
  last_checked_at TEXT,
  last_changed_at TEXT,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS changes (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL,
  name TEXT NOT NULL,
  local_name TEXT NOT NULL,
  trade TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  detected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_changes_detected_at ON changes(detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_changes_program_id ON changes(program_id);

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  watch_all INTEGER NOT NULL DEFAULT 0,
  trades_json TEXT NOT NULL DEFAULT '[]',
  regions_json TEXT NOT NULL DEFAULT '[]',
  programs_json TEXT NOT NULL DEFAULT '[]',
  unsubscribe_token TEXT NOT NULL,
  subscribed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_deliveries (
  change_id TEXT NOT NULL,
  subscriber_id INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (change_id, subscriber_id),
  FOREIGN KEY (subscriber_id) REFERENCES subscribers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_deliveries_sub ON alert_deliveries(subscriber_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip_hash TEXT NOT NULL,
  bucket TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  window_start INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, bucket)
);

CREATE TABLE IF NOT EXISTS audit_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shard TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  total_checked INTEGER NOT NULL DEFAULT 0,
  verified_count INTEGER NOT NULL DEFAULT 0,
  not_modified_count INTEGER NOT NULL DEFAULT 0,
  fallback_count INTEGER NOT NULL DEFAULT 0,
  blocked_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  changes_count INTEGER NOT NULL DEFAULT 0,
  emails_sent INTEGER NOT NULL DEFAULT 0
);
