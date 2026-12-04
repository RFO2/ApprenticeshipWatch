# ApprenticeshipWatch (`apprenticeshipwatch.com`)

Web app tracking Northern California union apprenticeship enrollment windows, exact application dates, intake caps, and prerequisites across the **SF Bay Area, East Bay, South Bay, Peninsula, North Bay, and Central Valley**, powered by a **\$0/month Cloudflare Workers + Cloudflare D1** backend with automated daily 12:00 PM Pacific auditing and email-only alerts (zero SMS).

- **Live Preview URL:** `https://apprenticeshipwatch.otoole415.workers.dev`
- **Cloudflare D1 Database:** `apprenticeshipwatch-db` (`c2c4cd48-3bc4-48cf-add6-fdbe80d11e92`)
- **Automated Cloud Schedule:** Single-slot DST-safe sharded cron (`0,55 18,19,20 * * *`)
  - **11:55 AM Pacific:** Shard 0 (15 portals)
  - **12:00 PM Pacific:** Shard 1 (14 portals)

## Quick Start (Local)

1. **Run offline auditor self-tests (10 test suites + 29-source validation):**
   ```bash
   cd "/Users/ryansito/Documents/Dev & Technical/Software Projects/Websites/ApprenticeshipWatch"
   node scripts/audit.mjs --self-test
   ```

2. **Run a local live audit of all 29 portals (writes local `data/apprenticeships.json` and `data/changes.json`):**
   ```bash
   node scripts/audit.mjs
   ```

3. **Preview locally with full Worker + D1 API support:**
   ```bash
   npx wrangler dev
   ```
   (For static UI preview only, serve `./public`: `python3 -m http.server 8080 --directory public`.)

## Production Deployment & Secrets (Cloudflare Workers + D1)

The D1 database (`apprenticeshipwatch-db`), SQL schema (`schema.sql`), `ADMIN_SECRET`, and live Worker are already deployed and running.

1. **Enable live email delivery (\$0/month):**
   - **Recommended - Resend Free Tier (3,000 emails/mo, supports `/emails/batch`):**
     Verify `apprenticeshipwatch.com` in Resend, then run:
     ```bash
     npx wrangler secret put RESEND_API_KEY
     ```
   - **Fallback - Native Cloudflare Email Sending:**
     ```bash
     npx wrangler email sending enable apprenticeshipwatch.com
     ```

2. **Connect `apprenticeshipwatch.com` custom domain:**
   Add `apprenticeshipwatch.com` as an active zone in Cloudflare, uncomment the `routes` block in `wrangler.jsonc`, and deploy:
   ```bash
   npx wrangler deploy
   ```

3. **Optional Turnstile bot protection on `/api/alerts/subscribe`:**
   ```bash
   npx wrangler secret put TURNSTILE_SECRET
   ```

4. **Admin & Operations Endpoints (require `X-Admin-Secret` header):**
   - `GET /api/admin/health`: Per-portal confidence breakdown, subscriber/delivery totals, portals needing attention, and recent cron shard runs.
   - `POST /api/admin/audit?shard=0` (or `shard=1`, `shard=all`, `only=<programId>`): Trigger an on-demand audit and D1 write.
   - `POST /api/admin/ingest`: Push externally audited portal results into D1 and dispatch alerts.

   To rotate `ADMIN_SECRET` at any time:
   ```bash
   npx wrangler secret put ADMIN_SECRET
   ```

See `PROJECT_INDEX.md` and `WORK-LOG.md` for full architecture, schema details, and live verification logs.
