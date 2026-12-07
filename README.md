# ApprenticeshipWatch tracker

Cloudflare Workers and D1 backend for tracking apprenticeship application windows, prerequisites, and caps. The public project is [ApprenticeshipWatch.org](https://apprenticeshipwatch.org). Start with the [implementation handoff](../ApprenticeshipWatch.org/HANDOFF.md) and [Bay Area pilot blueprint](PILOT-BLUEPRINT.md) when implementing or preparing a release.

## Deployment and local development

- The [tracker preview](https://apprenticeshipwatch.otoole415.workers.dev) runs the 29-program build. Its scheduled checks run at 11:55 a.m. and noon Pacific. Treat parser output as a source observation.
- This checkout has a 36-source seed and adds the guides, interview bank, verification tooling, feedback, and impact work for Pilot 1. The [tracker work log](HANDOFF.md) identifies the historical material.
- Both projects use the production D1 database `apprenticeshipwatch-db`. Use isolated D1 for writes during development and staging. The local pilot migration is `migrations/0002_pilot1_backend.sql`.

## Local checks

```bash
node scripts/audit.mjs --self-test
node scripts/test-backend.mjs
npx wrangler dev
```

A live source audit via `node scripts/audit.mjs` rewrites local `data/apprenticeships.json` and `data/changes.json`. Use the self-test for offline validation that leaves the snapshot files alone. For a static UI preview, run `python3 -m http.server 8080 --directory public`.

## Operations

The Worker has protected admin health, targeted audit, external ingest, and local verification routes. Use `X-Admin-Secret` via a secure client. Keep email disabled or use a test sink while exercising write paths in staging. The [implementation handoff](../ApprenticeshipWatch.org/HANDOFF.md#3-make-alerts-follow-the-published-record) describes the approval and delivery changes needed before enabling public emails.
