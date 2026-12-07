-- Migration 0002: Pilot 1 Human Verification, Applicant Outcomes & Guide Feedback
-- Safe to run idempotently on existing apprenticeshipwatch-db (local or remote).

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
