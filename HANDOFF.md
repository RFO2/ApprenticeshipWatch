# ApprenticeshipWatch tracker handoff and work log

## Current handoff (December 5, 2026)

Start with the [ApprenticeshipWatch.org implementation handoff](../ApprenticeshipWatch.org/HANDOFF.md). It records the live checks, donor repair, safe publication and email flow, and staging tests. Use the [Pilot 1 blueprint](PILOT-BLUEPRINT.md) for product scope. Preserve the local Pilot 1 changes in this Git checkout.

The public domain is `apprenticeshipwatch.org`. The separate tracker preview currently has 29 programs. The local 36-source pilot work and its migration are pending production rollout. The original tracker records below are historical and may describe superseded domains, commands, and readiness assumptions. Follow the current implementation handoff for deployment.

---

## Source: `PROJECT_INDEX.md`

# ApprenticeshipWatch - Complete Project Index & Agent Handoff

- **Domain:** `apprenticeshipwatch.com` (reserved by Ryan OToole)
- **Live Worker Preview URL:** `https://apprenticeshipwatch.otoole415.workers.dev`
- **Cloudflare D1 Database:** `apprenticeshipwatch-db` (`c2c4cd48-3bc4-48cf-add6-fdbe80d11e92`, WNAM)
- **Local Project Path:** `/Users/ryansito/Documents/Dev & Technical/Software Projects/Websites/ApprenticeshipWatch`
- **Last Updated:** 2026-12-03
- **Current Stage:** Production backend deployed live on Cloudflare Workers + Cloudflare D1 (`$0/month`), self-tested and verified across all 29 portals. Pending custom domain DNS zone connection and Resend API key.

---

## 1. Mission & Design Principles

1. **Solve the "Missed Window" Problem:** Union apprenticeships in Northern California often open for only 1 to 2 weeks (or a few hours until a 50-applicant or 750-applicant cap fills) with little public notice.
2. **Dates & Action First:** ApprenticeshipWatch leads with an **Action Radar** table of open/upcoming dates and caps before the full directory.
3. **Prerequisites Ready Before Windows Open:** Every card includes an interactive **Prerequisites Checklist** saved in `localStorage` so applicants have sealed transcripts, Algebra proof, and original IDs ready ahead of time.
4. **Single-Source Daily 12:00 PM Pacific Cloud Audit:** Runs natively inside Cloudflare Workers via a single-slot DST-safe sharded cron (`0,55 18,19,20 * * *`): Shard 0 at **11:55 AM Pacific** (15 portals) and Shard 1 at **12:00 PM Pacific** (14 portals), writing directly to Cloudflare D1 and dispatching batched email alerts with zero duplicate deliveries.

---

## 2. Complete File Map

| File | Purpose |
| --- | --- |
| `schema.sql` | Production Cloudflare D1 SQLite schema (`programs`, `changes`, `subscribers`, `alert_deliveries`, `rate_limits`, `audit_runs`) with composite primary key `(change_id, subscriber_id)` for idempotent alerting. |
| `src/auditor.js` | Single shared Web-standard ESM portal auditor and classifier imported by both `worker/index.js` and `scripts/audit.mjs`. Handles browser UA headers, conditional `ETag`/`Last-Modified` (`304 Not Modified`), chrome-stripped SHA-256 content hashing, future-vs-past UTC date parsing, and explicit `confidence` tagging (`verified`, `fallback`, `blocked`, `js_shell`, `error`). |
| `worker/index.js` | Production Cloudflare Worker backend: serves live D1 snapshots at `/api/programs`, `/data/apprenticeships.json`, `/api/changes`, `/data/changes.json` (5-minute edge cache auto-purged after audits); atomic D1 subscriber upsert with IP rate limiting and optional Turnstile; SafeLinks-safe `GET` + `POST` RFC 8058 unsubscribe; Resend `/emails/batch` delivery + `env.EMAIL` fallback; sharded `scheduled()` cron; constant-time `X-Admin-Secret` protected `/api/admin/health`, `/api/admin/audit`, and `/api/admin/ingest`. |
| `wrangler.jsonc` | Cloudflare Workers config binding `DB` (`apprenticeshipwatch-db`), `ASSETS` (`./public` with `run_worker_first: ["/api/*", "/data/*"]`), `EMAIL`, single-slot DST-safe cron `"0,55 18,19,20 * * *"`, and ready-to-uncomment `routes` for `apprenticeshipwatch.com`. |
| `public/index.html` | Public web root HTML served from `./public`. Features the 2-level SF Bay Area & Northern California Region -> Sub-Area navigator, scannable 3-column JATC rows, and Email-Only Alert Modal. |
| `public/styles.css` | Clean Emerald (`#0B996E`) & Deep Forest (`#0D2F27`) directory stylesheet with responsive 3-column JATC rows. |
| `public/app.js` | 2-level Region -> Sub-Area controller (`San Francisco Bay Area`, `Greater Sacramento`, `Central Valley`, `Northern California`) consuming `/data/apprenticeships.json`, `/data/changes.json`, and `/api/alerts/subscribe`, plus `localStorage`-backed prerequisite checkboxes. |
| `preview.html` | Standalone double-clickable local HTML preview (embeds `public/*` + `data/*.json` so Ryan can open it directly in Safari/Chrome from Finder with zero local server). |
| `public/robots.txt` | Crawler rules allowing `/` and disallowing `/api/`. |
| `public/sitemap.xml` | Canonical sitemap for `https://apprenticeshipwatch.com/`. |
| `public/_headers` | Edge security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`) applied directly to static assets with zero Worker overhead. |
| `data/sources.json` | Master registry of **29 verified Bay Area & Central Valley union apprenticeship portals** (official `url`, optional `auditUrl`, `infoUrl`, trade, subtrade, regions, application method/caps, typical window, baseline status/notes, structured prerequisites, and custom open/closed/soon patterns). |
| `data/apprenticeships.json` | Local CLI snapshot generated by `node scripts/audit.mjs` (production traffic reads live from Cloudflare D1). |
| `data/changes.json` | Local CLI rolling change log generated by `node scripts/audit.mjs` (production traffic reads live from Cloudflare D1). |
| `scripts/audit.mjs` | Zero-dependency Node.js (v20+) CLI wrapper around `src/auditor.js`. Supports `--self-test` (10 test suites + 29-source validation), `--dry-run`, `--only=<id>`, and `--ingest-url=<url>`. |
| `scripts/com.apprenticeshipwatch.daily-audit.plist` | Legacy optional macOS `launchd` LaunchAgent (no longer needed for production now that Cloudflare Workers runs the daily sharded cron automatically). |
| `.github/workflows/daily-audit.yml` | Manual-only (`workflow_dispatch`) GitHub Actions workflow for running self-tests or pushing an external audit to `/api/admin/ingest`. Duplicate cron removed to prevent split-brain schedules. |
| `WORK-LOG.md` | Detailed chronological engineering log of all backend upgrades, live deployment IDs, and verification results. |
| `README.md` | Quick-start commands for local dev, D1 queries, secrets, and Cloudflare deployment. |
| `PROJECT_INDEX.md` | This file: master handoff index for any future agent or developer. |

---

## 3. Coverage Inventory (29 Verified Sources)

### Core Trades Requested by Ryan
- **Electrical (IBEW Inside Wireman & Sound/Comm - 9 programs):**
  - `ibew-6-sf` (SFJATC - San Francisco)
  - `ibew-595-alameda` (Alameda County JATC - San Leandro)
  - `ibew-302-contra-costa` (Contra Costa JATC - Martinez)
  - `ibew-332-santa-clara` (ETASV / Local 332 - San Jose)
  - `ibew-617-san-mateo` (SMETA - San Mateo, capped at 500)
  - `ibew-551-north-bay` (North Bay - Santa Rosa)
  - `norcal-sc-jatc` (NorCal Sound & Communication - Low Voltage / VDV)
  - `ibew-340-sacramento` (Sacramento Electrical Training Center)
  - `ibew-684-modesto` (Central Valley JATC - Modesto)
- **Lineman & Utility (2 programs):**
  - `calnev-lineman` (Cal-Nev JATC Outside Power Lineman - IBEW 1245/47, live URL `calnevjatc.org`)
  - `calnev-tree-trimmer` (Cal-Nev JATC Line Clearance Tree Trimmer)
- **HVAC & Sheet Metal (1 regional powerhouse):**
  - `smart-104-hvac` (SMART Local 104 - 49 CA counties)
- **Pipe & Plumbing (5 programs):**
  - `ua-342-east-bay` (Concord / Alameda & Contra Costa)
  - `ua-159-martinez` (Martinez / Contra Costa)
  - `ua-38-sf` (San Francisco / North Bay - next June 2027)
  - `ua-467-san-mateo` (Burlingame - quarterly 3-hour window, first 50)
  - `ua-393-san-jose` (Pipe Trades Training Center - San Jose)
- **Fire Protection (2 programs):**
  - `sprinkler-483-bay` (Bay Area Sprinkler Fitters Local 483)
  - `sprinkler-669-central-valley` (Road Sprinkler Fitters Local 669)
- **Elevator Constructors (1 program):**
  - `neiep-local-8-elevator` (IUEC Local 8 - SF/Vallejo, next April 2027 tentative, capped at 750)
- **Insulation & Asbestos (1 program):**
  - `insulators-16-bay` (Heat & Frost Insulators Local 16 - NorCal)

### High-Value Trades Added
- **Heavy Equipment & Technical Engineers (2 programs):** `oe3-heavy-equipment`, `oe3-technical-engineers`
- **Boilermakers (1 program):** `boilermakers-549` (currently HTTP 403 bot-blocked; flagged honestly as `blocked`)
- **Stationary Engineers (1 program):** `stationary-engineers-39` (currently HTTP 429 Vercel Security Checkpoint; flagged honestly as `blocked`)
- **Carpenters & Millwrights (1 multi-craft program):** `carpenters-ctcnc` (`auditUrl: https://www.ctcnc.org/`, applicant `url: https://onlineapp.ctcnc.org/`)
- **Ironworkers (1 program):** `ironworkers-155-norcal` (currently HTTP 429 Vercel Security Checkpoint; flagged honestly as `blocked`)
- **Glaziers & Finishing Trades (1 program):** `dc16-glaziers-painters`
- **Laborers (1 program):** `liuna-norcal-laborers`

---

## 4. Auditor Logic & Reliability Guarantees

- **Single Shared Engine (`src/auditor.js`):** Both Cloudflare Workers and Node.js CLI execute the exact same parsing, hashing, date-extraction, and classification logic.
- **Anti-False-Positive Rules:**
  - Removed noisy global regexes (`Monday through Friday` office hours, bare `tentative`).
  - Only upgrades `CLOSED` -> `OPENING_SOON` when a **future** parsed calendar date (`>= today UTC`) is present alongside an announcement phrase.
  - Strips `<nav>`, `<footer>`, `<script>`, `<style>`, and copyright notices before SHA-256 hashing so routine footer changes do not fire false `PAGE_UPDATED` alerts.
  - Transient errors, JS shells, or HTTP 403/429 bot blocks are flagged explicitly in `confidence` (`blocked`, `js_shell`, `error`) and never trigger fake `STATUS_CHANGE` alerts.
- **Zero Duplicate Emails:** `alert_deliveries` enforces `PRIMARY KEY (change_id, subscriber_id)` with deterministic `change_id` (`${programId}:${status}:${YYYY-MM-DD}`).

---

## 5. Completed Work Log

- **2026-12-03 (Initial MVP):** Researched 29 Bay Area & Central Valley portals, built initial frontend, JSON registry, Node.js auditor, and KV Worker prototype.
- **2026-12-03 (Production Backend Refactor & Live Deployment):** Migrated storage from KV JSON arrays to **Cloudflare D1 (`apprenticeshipwatch-db`)**, unified auditor into `src/auditor.js`, isolated public assets into `public/` with `_headers` + `robots.txt` + `sitemap.xml`, implemented single-slot DST-safe sharded cron (`0,55 18,19,20 * * *`), added Resend `/emails/batch` + `alert_deliveries` idempotency + D1 IP rate limiting + SafeLinks-safe unsubscribe + constant-time `X-Admin-Secret` admin API, deployed live (`b393b758-43c4-4d42-96d2-800603f0fb1d`), and verified all 29 portals live on Cloudflare edge.
- **2026-12-03 (2-Level SF Bay Area Directory + Final Backend Hardening):**
  - Rebuilt `public/index.html`, `public/styles.css`, and `public/app.js` into a clean 2-level Craigslist-style geographic directory (`San Francisco Bay Area`, `Greater Sacramento`, `Central Valley`, `Northern California`) with sub-area drill-down (`East Bay`, `San Francisco`, `South Bay`, `Peninsula`, `North Bay`, etc.), 3-column scannable JATC rows, proposed dates in the middle, and 1-click **`Get Alert`** buttons on every row and area. Generated standalone double-clickable `preview.html`.
  - Hardened `worker/index.js`: upgraded `checkRateLimit` to a single atomic D1 upsert (`INSERT ... ON CONFLICT ... RETURNING hits`), added `pruneOldOperationalRows` on the daily Shard 1 cron (cleans `rate_limits` > 24h and `audit_runs` > 90d), canonicalized & validated `programs`/`regions`/`trades` in `/api/alerts/subscribe` against `data/sources.json`, added public 60s-cached `GET /api/health` uptime endpoint, and updated alert email CTA styling to match the Emerald/Forest palette while preserving the large bold `UNSUBSCRIBE & DELETE MY EMAIL` button.

---

## 6. Next-Phase Roadmap

1. **Deploy Latest `public/` + Hardened `worker/index.js`:** Run `npx wrangler deploy` inside `ApprenticeshipWatch/` to push the 2-level Region -> Sub-Area UI and hardened Worker live to `apprenticeshipwatch.otoole415.workers.dev`.
2. **Connect Custom Domain (`apprenticeshipwatch.com`):** Add `apprenticeshipwatch.com` as an active Cloudflare zone, uncomment `routes` in `wrangler.jsonc`, and run `npx wrangler deploy`.
3. **Activate Live Email Sending (`$0/month`):** Verify `apprenticeshipwatch.com` in Resend Free (3,000 emails/mo) and run `npx wrangler secret put RESEND_API_KEY` (and/or enable Cloudflare Email Sending).
4. **Custom Visual Layout:** When Ryan shares a Figma or Excalidraw wireframe, update `public/index.html` and `public/styles.css` to match it pixel-for-pixel (and regenerate `preview.html`).
5. **Optional Registry Expansion:** Remaining Bay Area / Central Valley locals (IBEW 180, IBEW 100, UA 442, Roofers 40/81/95, Cement Masons 300, Bricklayers 3) and public utilities (PG&E, BART, EBMUD, SFMTA, Caltrans, SMUD).


---

## Source: `WORK-LOG.md`

# ApprenticeshipWatch - Engineering Work Log

## 2026-12-03 - Production Backend Refactor & Cloudflare D1 Deployment (Antigravity)

**Scope:** Backend architecture, data reliability, security hardening, and live Cloudflare deployment. Frontend files (`index.html`, `styles.css`, `app.js`) were preserved visually and functionally untouched, and moved into `public/` to isolate static assets from backend source code.

### 1. Cloudflare Infrastructure Provisioned & Deployed
- **Cloudflare Account:** `Otoole415@gmail.com` (`0d8c3bffb579c06dca6bd81ed42db29f`)
- **Cloudflare D1 Database:** `apprenticeshipwatch-db` (`database_id: c2c4cd48-3bc4-48cf-add6-fdbe80d11e92`, region `WNAM`)
  - Applied `schema.sql` remotely (6 tables: `programs`, `changes`, `subscribers`, `alert_deliveries`, `rate_limits`, `audit_runs`, plus indexes).
- **Live Worker URL:** `https://apprenticeshipwatch.otoole415.workers.dev`
- **Deployed Version ID:** `b393b758-43c4-4d42-96d2-800603f0fb1d`
- **Worker Secret Configured:** `ADMIN_SECRET` (32-byte random hex stored only as an encrypted Cloudflare Worker secret; protects `/api/admin/*` with constant-time SHA-256 verification).
- **Scheduled Cron Trigger:** `"0,55 18,19,20 * * *"`
  - Uses only **1 of the 5 account-wide Cloudflare Workers Free cron slots** while executing **both DST-safe shards daily in `America/Los_Angeles`**:
    - **11:55 AM Pacific:** Shard 0 (first 15 portals)
    - **12:00 PM Pacific:** Shard 1 (remaining 14 portals)
  - Extra UTC ticks exit in under 1ms with zero DB or network calls.

### 2. Files Created & Modified Inside `ApprenticeshipWatch/`
| File | Action | Details |
| --- | --- | --- |
| `schema.sql` | Created | Production Cloudflare D1 SQLite schema (`programs`, `changes`, `subscribers`, `alert_deliveries`, `rate_limits`, `audit_runs`) with composite primary key `(change_id, subscriber_id)` for zero duplicate alert emails. |
| `src/auditor.js` | Created | Single shared Web-standard ESM portal auditor and classifier imported by both `worker/index.js` and `scripts/audit.mjs`. Eliminates code drift, removes false-positive regexes (`Monday through Friday`, bare `tentative`), strips `<nav>`/`<footer>`/copyright chrome before SHA-256 hashing, parses real dates into UTC timestamps (`futureDates` vs `allDates`), supports conditional HTTP (`If-None-Match` / `If-Modified-Since` -> `304 Not Modified`), and explicitly tags bot challenges or JS shells as `confidence: "blocked" | "js_shell"`. |
| `worker/index.js` | Rewritten | Full Cloudflare D1 backend: serves live D1 snapshots at `/api/programs`, `/data/apprenticeships.json`, `/api/changes`, `/data/changes.json` with 5-minute edge caching (`caches.default`, auto-purged after audits); atomic SQLite `INSERT ... ON CONFLICT DO UPDATE` for `/api/alerts/subscribe` (fixes KV race condition and sticky `watchAll` bug); D1 IP rate limiting (5 req / 10 min) and optional Turnstile check; SafeLinks-safe `GET` confirmation + `POST` one-click RFC 8058 `/api/alerts/unsubscribe`; Resend `/emails/batch` delivery (100 emails = 1 subrequest) with `env.EMAIL` fallback and `alert_deliveries` idempotency; protected `/api/admin/health`, `/api/admin/audit`, and `/api/admin/ingest`. |
| `scripts/audit.mjs` | Rewritten | Thin Node.js v20+ CLI wrapper importing `../src/auditor.js`. Supports `--self-test` (10 unit test suites + 29-source validation), `--dry-run`, `--only=<id>`, and `--ingest-url=<url>`. |
| `data/sources.json` | Updated | Tuned live URLs and high-precision patterns across 9 portals (`ibew-595-alameda`, `calnev-lineman`, `calnev-tree-trimmer`, `smart-104-hvac`, `ua-342-east-bay`, `ua-393-san-jose`, `oe3-technical-engineers`, `carpenters-ctcnc` with `auditUrl`, and `dc16-glaziers-painters`). |
| `public/` | Created | Isolated static web root containing moved `index.html`, `styles.css`, `app.js` plus new `robots.txt`, `sitemap.xml`, and `_headers` (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`). Prevents `worker/index.js`, `wrangler.jsonc`, `schema.sql`, and `scripts/` from ever being served publicly. |
| `wrangler.jsonc` | Updated | Bound `DB` (`apprenticeshipwatch-db`), pointed `assets.directory` to `./public` with `run_worker_first: ["/api/*", "/data/*"]`, switched to single-slot DST-safe cron `"0,55 18,19,20 * * *"`, and enabled `workers_dev: true` until `apprenticeshipwatch.com` zone is added to Cloudflare. |
| `.github/workflows/daily-audit.yml` | Updated | Removed conflicting scheduled cron so Cloudflare Worker is the single source of truth; kept manual `workflow_dispatch` self-test and optional `/api/admin/ingest` workflow. |
| `PROJECT_INDEX.md` & `README.md` | Updated | Synced documentation, file maps, D1 commands, and setup instructions to match the new production backend. |

### 3. Verification Results (Live Production & Local)
- **Syntax & Offline Unit Tests:** `node --check src/auditor.js worker/index.js scripts/audit.mjs` exited `0`; `node scripts/audit.mjs --self-test` passed **10/10 test suites + 29 source schema checks**.
- **Live Cloudflare Edge Audit (Both Shards):**
  - Shard 0: 15 portals audited in 3.9s (`verified: 8, fallback: 5, blocked: 2, errors: 0`).
  - Shard 1: 14 portals audited in 2.8s (`verified: 5, fallback: 8, blocked: 1, errors: 0`).
  - Total stored in remote D1: **29/29 portals, 0 network errors** (`OPEN: 3, OPENING_SOON: 6, YEAR_ROUND: 5, CLOSED: 8, CHECK_MANUALLY: 7`).
  - **13/29 live-verified** (`confidence: "verified"`), **13/29 HTTP 200 content-hash monitored** (`confidence: "fallback"`), **3/29 transparently flagged as bot-blocked** (`boilermakers-549` HTTP 403, `stationary-engineers-39` HTTP 429 Vercel Checkpoint, `ironworkers-155-norcal` HTTP 429 Vercel Checkpoint).
- **Security & API Smoke Tests (Live):**
  - `GET /`, `/robots.txt`, `/sitemap.xml`: HTTP `200` with `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.
  - `GET /api/programs`, `/data/apprenticeships.json`, `/api/changes`, `/data/changes.json`: HTTP `200`, 5-minute edge cache, live D1 data.
  - `GET /worker/index.js`, `/wrangler.jsonc`, `/schema.sql`, `/scripts/audit.mjs`: HTTP `404` (private repo files fully isolated).
  - `GET /api/admin/health` without header: HTTP `401`.
  - `POST /api/alerts/subscribe` -> D1 row verified including narrowing from `watchAll` to specific trade (`watch_all: 0`).
  - `GET /api/alerts/unsubscribe` -> renders POST confirmation form (SafeLinks safe).
  - `POST /api/alerts/unsubscribe` -> permanently deletes subscriber (verified 0 test rows left in D1).

### 4. Remaining Setup Steps for Ryan (Go-Live on `apprenticeshipwatch.com`)
1. Add `apprenticeshipwatch.com` as an active zone in Cloudflare, then uncomment `routes` in `wrangler.jsonc` and run `npx wrangler deploy`.
2. Configure email sending (free tier):
   - Recommended: verify `apprenticeshipwatch.com` in Resend (Free: 3,000 emails/mo) and run `npx wrangler secret put RESEND_API_KEY`.
   - Fallback: enable Cloudflare Email Sending on `apprenticeshipwatch.com`.
3. Optional bot protection: create a free Cloudflare Turnstile widget and set `TURNSTILE_SECRET` (`npx wrangler secret put TURNSTILE_SECRET`) if public signup spam ever appears.
4. Optional for the 3 bot-blocked portals (`local39.org`, `ironworkers155.org`, `boilermakerslocal549.org`): periodically review them manually or run a headless browser check from Mac/GitHub pushing to `/api/admin/ingest`.
