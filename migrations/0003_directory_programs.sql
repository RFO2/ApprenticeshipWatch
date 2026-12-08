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
