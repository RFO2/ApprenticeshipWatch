-- ApprenticeshipWatch Production & Pilot 1 D1 Schema ($0/month Cloudflare D1 Free Tier)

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

-- Human-first verification overrides & explicit UNANNOUNCED date tracking (Pilot 1)
CREATE TABLE IF NOT EXISTS program_verifications (
  program_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  date_state TEXT NOT NULL DEFAULT 'UNANNOUNCED',
  announced_window TEXT NOT NULL DEFAULT '',
  verified_by TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  verification_notes TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  auto_override_locked INTEGER NOT NULL DEFAULT 1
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

-- Privacy-safe self-reported applicant & counselor milestones for funder impact reporting (Pilot 1)
CREATE TABLE IF NOT EXISTS applicant_outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  milestone TEXT NOT NULL,
  trade TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  pathway_type TEXT NOT NULL DEFAULT '',
  program_id TEXT NOT NULL DEFAULT '',
  source_channel TEXT NOT NULL DEFAULT 'applicant',
  note TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_outcomes_milestone ON applicant_outcomes(milestone);
CREATE INDEX IF NOT EXISTS idx_outcomes_created ON applicant_outcomes(created_at DESC);

-- Applicant, apprentice & coordinator feedback on guides & bottlenecks (Pilot 1)
CREATE TABLE IF NOT EXISTS guide_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_slug TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'applicant',
  helpful INTEGER,
  tripped_up_by TEXT NOT NULL DEFAULT '',
  suggested_program TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_feedback_slug ON guide_feedback(guide_slug);

-- Shared with apprenticeshipwatch.org manifesto donor inquiry portal
CREATE TABLE IF NOT EXISTS donor_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  organization TEXT DEFAULT '',
  support_type TEXT NOT NULL,
  message TEXT DEFAULT '',
  ip_hash TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
