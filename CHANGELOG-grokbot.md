# CHANGELOG — Grok Bot update, 2026-12-07 (RFO2)

Branch: `grokbot-update-2026-12-07` (local, not pushed). Pre-change snapshot: branch `grokbot-backup-2026-12-07` (tree was clean; HEAD 00fe441).
Folder backup: `../ApprenticeshipWatch-backup-2026-12-07/` (includes `d1-export-pre-grokbot-2026-12-07.sql`, the full remote D1 export taken before any migration).

## Deployed
- Worker `apprenticeshipwatch` (tracker) → https://apprenticeshipwatch.otoole415.workers.dev, version 34f632d0-66a2-4a8f-bfb1-23d40f7c81e8. Cron unchanged.

## Remote D1 (apprenticeshipwatch-db)
1. `migrations/0002` applied (it had never been applied remotely; `program_verifications` was missing).
2. `migrations/0003_directory_programs.sql` (new): tables `directory_programs` (contact, address, county, lat/lon, DAS registry id, requirements, wage, length, sources, verification level, aliases) and `directory_meta`. Also appended to `schema.sql`.
3. `data/directory-import/d1_directory_import.sql`: 1,427 programs (re-run after alias fix).
4. `data/directory-import/d1_verifications.sql`: locks the 36 audited statuses (verified_by `audit-2026-12-07`), removes the old ids.

## Data (`data/sources.json`, 36 tracked programs)
- Applied the audit corrections: 7 wrong statuses fixed; broken links fixed (etasv, rejatc, ualocal38, abcnorcal, phccgsa, sf.gov/citybuild, sprinkler669); Ironworkers renamed `ironworkers-155-norcal` → `ironworkers-377-378-bay` (Benicia, (707) 746-7666); Sprinkler Fitters 483 phone fixed; IBEW 551 region fixed; Drywall/Lathers 9109 merged into `carpenters-ctcnc`.
- Added `future-build-east-county` (Cohort 31 OPEN, starts Jan 2027). Windows recorded: UA 467 (opens Jan 13, 2027), IBEW 684 (Feb 2027), IBEW 595 (Mar 2027), Rising Sun (info sessions Jan 7/14, 2027), NorCal Cement Masons OPEN, BAC 3 year-round walk-in.
- New fields per program: contact (phone/email/address/county), `dasOccIds`, `startingWage`.

## Directory build (`scripts/directory-build/`)
- Sources: CA DAS registry (1,029 programs, scraped/parsed/enriched), US DOL Partner Finder CSV (CA sponsors), 41 curated non-DAS programs (pre-apprenticeships, utility/transit, public-sector pathways), the 36 audited tracker programs.
- Dedupe: normalized name + phone + token similarity (≥0.75) + manual alias list; DOL rows that matched DAS were merged, 354 DOL-only sponsors added as `listed`.
- Verification levels: verified / partial / registry / research / listed. Unverified fields left blank — nothing guessed.
- Exports: `data/directory-import/programs-master-v2.csv|json`.

## Worker / UI
- `worker/index.js`: public API strips `verifiedBy`, `verificationNotes` and pattern internals; evidence uses `announced_window`; `X-Robots-Tag: noindex`; default links now .org.
- `public/app.js` + `styles.css`: contact block (phone, email, address/county, wage) and announced window on each row; stale Ironworkers 155 references removed.
- `public/robots.txt` (Disallow all, .org sitemap), `public/sitemap.xml` (.org), `public/_headers` (noindex), `public/index.html` (noindex meta, canonical → apprenticeshipwatch.org/programs).

## Not done / needs Ryan
- Turnstile keys and Web Analytics token not configured (see .org changelog).
- Full single-Worker merge not done; plan documented in `suggested backend by grokbot.txt`.
