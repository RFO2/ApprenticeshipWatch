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

-- RFO2: Durable approval-gated alert outbox (claim-before-send; prevents auto-sending & duplicate deliveries)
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

-- RFO2: Migration 0003 - public program directory (system of record for apprenticeshipwatch.org/programs)
-- RFO2: additive only; does not touch existing tracker tables. Safe to re-run (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS directory_programs (
  id TEXT PRIMARY KEY,                       -- RFO2: URL slug used at /programs/<id>
  das_occ_id TEXT NOT NULL DEFAULT '',       -- RFO2: CA DIR DAS registry occupation id (varOccId)
  tracker_id TEXT NOT NULL DEFAULT '',       -- RFO2: link to tracker programs/program_verifications id
  name TEXT NOT NULL,
  sponsor TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  trade_category TEXT NOT NULL DEFAULT '',
  program_type TEXT NOT NULL DEFAULT '',
  pathway_type TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL DEFAULT '',
  lat REAL,
  lon REAL,
  counties_served TEXT NOT NULL DEFAULT '',
  bay_area_counties_served TEXT NOT NULL DEFAULT '',
  statewide TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  phone_source TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  email_source TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  website_source TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  application_status TEXT NOT NULL DEFAULT 'CHECK_SITE', -- RFO2: OPEN | OPENING_SOON | YEAR_ROUND | CLOSED | CHECK_SITE
  application_window TEXT NOT NULL DEFAULT '',
  application_process TEXT NOT NULL DEFAULT '',
  min_age TEXT NOT NULL DEFAULT '',
  education TEXT NOT NULL DEFAULT '',
  written_test TEXT NOT NULL DEFAULT '',
  oral_exam TEXT NOT NULL DEFAULT '',
  physical_requirements TEXT NOT NULL DEFAULT '',
  other_prerequisites TEXT NOT NULL DEFAULT '',
  additional_requirements TEXT NOT NULL DEFAULT '',
  starting_wage TEXT NOT NULL DEFAULT '',
  program_length TEXT NOT NULL DEFAULT '',
  veteran_benefits TEXT NOT NULL DEFAULT '',
  dol_listed TEXT NOT NULL DEFAULT '',
  verification_level TEXT NOT NULL DEFAULT 'registry', -- RFO2: verified | partial | registry | research | listed
  verification_status TEXT NOT NULL DEFAULT '',
  verification_notes TEXT NOT NULL DEFAULT '',
  verified_on TEXT NOT NULL DEFAULT '',
  source_urls TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '',          -- RFO2: other names people search for (IBEW 6, UA 467, DOL listing name)
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_dir_region ON directory_programs(region);
CREATE INDEX IF NOT EXISTS idx_dir_county ON directory_programs(county);
CREATE INDEX IF NOT EXISTS idx_dir_category ON directory_programs(trade_category);
CREATE INDEX IF NOT EXISTS idx_dir_status ON directory_programs(application_status);
CREATE INDEX IF NOT EXISTS idx_dir_das ON directory_programs(das_occ_id);
CREATE INDEX IF NOT EXISTS idx_dir_tracker ON directory_programs(tracker_id);
-- RFO2: one-row metadata about the last import (counts, sources, date)
CREATE TABLE IF NOT EXISTS directory_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
