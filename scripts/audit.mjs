#!/usr/bin/env node
/**
 * ApprenticeshipWatch CLI Auditor & Self-Test Harness
 * Uses the exact same Web-standard engine (`src/auditor.js`) that runs in Cloudflare Workers.
 *
 * Usage:
 *   node scripts/audit.mjs             # Live audit of all sources -> writes local data/*.json
 *   node scripts/audit.mjs --dry-run   # Baseline snapshot without network
 *   node scripts/audit.mjs --self-test # Unit tests for classifier, date parser, diff & schema
 *   node scripts/audit.mjs --only=ibew-6-sf
 *   node scripts/audit.mjs --ingest-url=https://apprenticeshipwatch.com/api/admin/ingest
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  auditPortal,
  classifyPageText,
  detectBlockedOrJsShell,
  diffProgramResult,
  extractDatesWithMeta,
  extractHashableText,
  stripHtml,
  summarizePrograms,
} from "../src/auditor.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const SOURCES_PATH = path.join(DATA_DIR, "sources.json");
const OUTPUT_PATH = path.join(DATA_DIR, "apprenticeships.json");
const CHANGES_PATH = path.join(DATA_DIR, "changes.json");
const CONCURRENCY = 5;

async function runWithConcurrency(items, worker, limit) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function next() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

function runSelfTest() {
  const fakeNow = new Date("2026-12-03T20:00:00Z");

  // 1. HTML stripping + chrome removal for hash stability
  const clean = stripHtml(
    "<html><style>.a{}</style><body><h1>Now Accepting Applications</h1><script>alert(1)</script><p>Window: April 14, 2027</p></body></html>"
  );
  assert.equal(clean, "Now Accepting Applications Window: April 14, 2027");

  const hashA = extractHashableText(
    "<html><nav>News 1</nav><main><p>Inside Wireman Applications are currently closed for the winter season. Check back for upcoming dates and eligibility rules in 2027.</p></main><footer>Copyright 2026</footer></html>"
  );
  const hashB = extractHashableText(
    "<html><nav>Different Menu</nav><main><p>Inside Wireman Applications are currently closed for the winter season. Check back for upcoming dates and eligibility rules in 2027.</p></main><footer>Copyright 2027</footer></html>"
  );
  assert.equal(hashA, hashB, "Nav/footer changes must not alter main content hash");

  // 2. Closed takes precedence over generic apply words
  const closedRes = classifyPageText(
    "Inside Wireman Apprentice Applications are currently closed. Check back to apply.",
    { baselineStatus: "CHECK_MANUALLY" },
    fakeNow
  );
  assert.equal(closedRes.status, "CLOSED");
  assert.equal(closedRes.confidence, "verified");

  // 3. Office hours "Monday through Friday" must NOT trigger false YEAR_ROUND
  const officeHrs = classifyPageText(
    "Call Linda at (510) 631-4902 between 8:00 a.m. - 4:00 p.m., Monday through Friday.",
    { baselineStatus: "OPEN" },
    fakeNow
  );
  assert.notEqual(officeHrs.status, "YEAR_ROUND");
  assert.equal(officeHrs.confidence, "fallback");

  // 4. Boilerplate "tentative" without future date must NOT trigger false OPENING_SOON
  const tentativeBoilerplate = classifyPageText(
    "Select a local to view its recruitment window, current status, and next tentative opening.",
    { baselineStatus: "CHECK_MANUALLY" },
    fakeNow
  );
  assert.equal(tentativeBoilerplate.status, "CHECK_MANUALLY");
  assert.equal(tentativeBoilerplate.confidence, "fallback");

  // 5. Past dates must NOT upgrade CLOSED to OPENING_SOON
  const pastDateClosed = classifyPageText(
    "Applications are closed. Our next application date was October 14, 2026.",
    { baselineStatus: "CLOSED" },
    fakeNow
  );
  assert.equal(pastDateClosed.status, "CLOSED");

  // 6. Future dates + soon phrase DO upgrade CLOSED to OPENING_SOON
  const futureDateSoon = classifyPageText(
    "Applications are currently closed. The next application date is June 2027.",
    { baselineStatus: "CLOSED" },
    fakeNow
  );
  assert.equal(futureDateSoon.status, "OPENING_SOON");
  assert.deepEqual(futureDateSoon.futureDates, ["June 2027"]);

  // 7. Numeric dates parsed accurately
  const numDates = extractDatesWithMeta("Closed on 6/1/2026. Reopens 01/13/2027.", fakeNow);
  assert.deepEqual(numDates.futureDates, ["01/13/2027"]);
  assert.equal(numDates.allDates.length, 2);

  // 8. Anti-bot / JS shell detection
  assert.equal(detectBlockedOrJsShell("Vercel Security Checkpoint", 429)?.kind, "blocked");
  assert.equal(detectBlockedOrJsShell("CTCNC {{menuInfo.start}}", 200)?.kind, "js_shell");

  // 9. Diff engine ignores error/fallback false flips and produces deterministic IDs
  const src = { id: "a", name: "Local 6", local: "IBEW 6", trade: "Electrical", url: "https://example.com" };
  const errDiff = diffProgramResult(
    src,
    { status: "CLOSED", confidence: "verified", contentHash: "111" },
    { status: "CHECK_MANUALLY", confidence: "error", contentHash: null },
    "2026-12-03T20:00:00Z"
  );
  assert.equal(errDiff, null, "Transient errors must not fire STATUS_CHANGE");

  const openDiff = diffProgramResult(
    src,
    { status: "CLOSED", confidence: "verified", contentHash: "111" },
    { status: "OPEN", confidence: "verified", contentHash: "222", evidence: "Now accepting applications" },
    "2026-12-03T20:00:00Z"
  );
  assert.equal(openDiff?.type, "STATUS_CHANGE");
  assert.equal(openDiff?.id, "a:OPEN:2026-12-03");

  // 10. Validate sources.json schema
  const sources = JSON.parse(fs.readFileSync(SOURCES_PATH, "utf8"));
  assert.ok(Array.isArray(sources) && sources.length >= 25, "Expected at least 25 verified sources");
  const ids = new Set();
  for (const s of sources) {
    assert.ok(s.id && !ids.has(s.id), `Duplicate or missing id: ${s.id}`);
    ids.add(s.id);
    assert.ok(s.url.startsWith("http"), `Invalid URL for ${s.id}`);
    assert.ok(Array.isArray(s.regions) && s.regions.length > 0, `Missing regions for ${s.id}`);
    assert.ok(Array.isArray(s.prerequisites) && s.prerequisites.length > 0, `Missing prerequisites for ${s.id}`);
  }

  console.log(`Self-test passed (10 test suites + ${sources.length} verified sources validated).`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) {
    runSelfTest();
    return;
  }

  const dryRun = args.includes("--dry-run") || args.includes("--seed");
  const onlyArg = args.find((a) => a.startsWith("--only="));
  const onlyId = onlyArg ? onlyArg.split("=")[1] : null;
  const ingestArg = args.find((a) => a.startsWith("--ingest-url="));
  const ingestUrl = ingestArg ? ingestArg.split("=")[1] : null;

  const allSources = JSON.parse(fs.readFileSync(SOURCES_PATH, "utf8"));
  const targetSources = onlyId ? allSources.filter((s) => s.id === onlyId) : allSources;
  if (targetSources.length === 0) {
    console.error(`No source found matching id: ${onlyId}`);
    process.exit(1);
  }

  let prevById = new Map();
  if (fs.existsSync(OUTPUT_PATH)) {
    try {
      const prevSnap = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
      for (const p of prevSnap.programs || []) prevById.set(p.id, p);
    } catch {}
  }

  const auditedAt = new Date().toISOString();
  console.log(
    `[ApprenticeshipWatch] Starting ${dryRun ? "baseline dry-run" : "live"} audit of ${targetSources.length} portals at ${auditedAt}...`
  );

  const results = await runWithConcurrency(
    targetSources,
    (src) => auditPortal(src, prevById.get(src.id) || null, { dryRun }),
    CONCURRENCY
  );

  const resultMap = new Map(results.map((r) => [r.id, r]));
  const changes = [];
  const mergedPrograms = allSources.map((src) => {
    const r = resultMap.get(src.id);
    if (!r) return prevById.get(src.id) || { ...src, status: src.baselineStatus };
    const diff = diffProgramResult(src, prevById.get(src.id) || null, r, auditedAt);
    if (diff) changes.push(diff);
    return { ...src, ...r };
  });

  const summary = summarizePrograms(mergedPrograms);
  const snapshot = {
    site: "apprenticeshipwatch.com",
    lastAuditedAt: auditedAt,
    scheduleLabel: "Daily at 12:00 PM Pacific",
    auditMode: dryRun ? "baseline" : "live",
    totalPrograms: mergedPrograms.length,
    summary,
    programs: mergedPrograms,
  };
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2) + "\n", "utf8");

  let existingChanges = [];
  if (fs.existsSync(CHANGES_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CHANGES_PATH, "utf8"));
      existingChanges = Array.isArray(parsed.changes) ? parsed.changes : [];
    } catch {}
  }
  const changeLog = {
    lastUpdatedAt: auditedAt,
    latestRunChanges: changes.length,
    changes: [...changes, ...existingChanges].slice(0, 100),
  };
  fs.writeFileSync(CHANGES_PATH, JSON.stringify(changeLog, null, 2) + "\n", "utf8");

  const verified = results.filter((r) => r.confidence === "verified").length;
  const blocked = results.filter((r) => r.confidence === "blocked" || r.confidence === "js_shell").length;
  console.log(
    `[ApprenticeshipWatch] Complete: verified=${verified}/${results.length}, blocked=${blocked}, OPEN=${summary.OPEN}, OPENING_SOON=${summary.OPENING_SOON}, YEAR_ROUND=${summary.YEAR_ROUND}, CLOSED=${summary.CLOSED}, CHECK_MANUALLY=${summary.CHECK_MANUALLY}, changes=${changes.length}.`
  );

  if (ingestUrl && process.env.ADMIN_SECRET) {
    const res = await fetch(ingestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Secret": process.env.ADMIN_SECRET,
      },
      body: JSON.stringify({ results }),
    });
    console.log(`[ApprenticeshipWatch] Ingest POST -> HTTP ${res.status}:`, await res.text());
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  main().catch((err) => {
    console.error("[ApprenticeshipWatch] Fatal audit error:", err);
    process.exit(1);
  });
}
