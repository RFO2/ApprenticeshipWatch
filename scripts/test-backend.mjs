#!/usr/bin/env node
/**
 * Local End-to-End Pilot 1 Backend Test Suite
 *
 * Tests all public & admin Pilot 1 endpoints against a live local `wrangler dev`
 * instance backed by local Cloudflare D1 SQLite (zero remote mutations!).
 */

import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const PORT = 8789;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TEST_ADMIN_SECRET = "local-pilot1-test-secret-0123456789";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return true;
    } catch {}
    await sleep(300);
  }
  throw new Error(`wrangler dev did not become ready on ${BASE_URL} within ${timeoutMs}ms`);
}

async function runTests() {
  // 1. Apply schema to local D1
  console.log("1. Applying schema.sql to local D1...");
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "apprenticeshipwatch-db", "--local", "--file=schema.sql"],
    { cwd: ROOT, stdio: "pipe" }
  );

  // 2. Boot local wrangler dev
  console.log(`2. Starting local wrangler dev on ${BASE_URL}...`);
  const devProc = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--var",
      `ADMIN_SECRET:${TEST_ADMIN_SECRET}`,
    ],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] }
  );

  let stderrBuf = "";
  devProc.stderr.on("data", (d) => {
    stderrBuf += d.toString();
  });

  try {
    await waitForServer();

    // Test A: /api/health
    {
      const res = await fetch(`${BASE_URL}/api/health`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.totalPrograms, 36);
      assert.equal(data.byPathway.union_jatc, 30);
      assert.equal(data.byPathway.nonunion_apprenticeship, 3);
      assert.equal(data.byPathway.pre_apprenticeship, 3);
      console.log("  [PASS] GET /api/health -> 36 programs across union, nonunion & pre-apprenticeships");
    }

    // Test B: /api/programs + pathway & pilot filtering + verified alternate math route
    {
      const allRes = await fetch(`${BASE_URL}/api/programs`);
      assert.equal(allRes.status, 200);
      const all = await allRes.json();
      assert.equal(all.programs.length, 36);
      const ibew595 = all.programs.find((p) => p.id === "ibew-595-alameda");
      assert.ok(ibew595, "ibew-595-alameda present");
      assert.equal(ibew595.alternateRoutes.length, 1);
      assert.ok(ibew595.alternateRoutes[0].alternative.includes("Online Tech Math"));

      const nonunion = await (await fetch(`${BASE_URL}/api/programs?pathway=nonunion_apprenticeship`)).json();
      assert.equal(nonunion.programs.length, 3);
      assert.ok(nonunion.programs.every((p) => p.pathwayType === "nonunion_apprenticeship"));

      const preApp = await (await fetch(`${BASE_URL}/api/programs?pathway=pre_apprenticeship`)).json();
      assert.equal(preApp.programs.length, 3);
      const pge = preApp.programs.find((p) => p.id === "pge-powerpathway");
      assert.ok(pge && pge.baselineNote.toLowerCase().includes("does not guarantee employment"));
      console.log("  [PASS] GET /api/programs + ?pathway= filters + IBEW 595 ETA Online Tech Math + PG&E disclaimer");
    }

    // Test C: /api/guides & /api/guides/:slug
    {
      const list = await (await fetch(`${BASE_URL}/api/guides`)).json();
      assert.equal(list.totalGuides, 3);
      const detail = await (
        await fetch(`${BASE_URL}/api/guides/eligibility-alternate-math-pre-apprenticeships`)
      ).json();
      assert.ok(detail.guide.programEligibilityFacts.length >= 3);
      assert.ok(detail.guide.generalPreparationTips.length >= 2);
      const missing = await fetch(`${BASE_URL}/api/guides/does-not-exist`);
      assert.equal(missing.status, 404);
      console.log("  [PASS] GET /api/guides & /api/guides/:slug (3 guides, eligibility vs prep separated)");
    }

    // Test D: /api/interview-questions
    {
      const bank = await (await fetch(`${BASE_URL}/api/interview-questions`)).json();
      assert.equal(bank.totalQuestions, 12);
      assert.ok(bank.categories.length >= 4);
      const safety = await (
        await fetch(`${BASE_URL}/api/interview-questions?category=${encodeURIComponent("Safety & Accountability")}`)
      ).json();
      assert.ok(safety.totalQuestions >= 3);
      console.log("  [PASS] GET /api/interview-questions (12 questions, category filter)");
    }

    // Test E: Admin human verification auth guard + override priority
    {
      const unauth = await fetch(`${BASE_URL}/api/admin/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programId: "ibew-595-alameda", status: "OPENING_SOON" }),
      });
      assert.equal(unauth.status, 401);

      const verified = await fetch(`${BASE_URL}/api/admin/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Secret": TEST_ADMIN_SECRET,
        },
        body: JSON.stringify({
          programId: "ibew-595-alameda",
          status: "OPENING_SOON",
          dateState: "ANNOUNCED",
          announcedWindow: "March 2027 (1st Tuesday)",
          verifiedBy: "Ryan O'Toole",
          verificationNotes: "Manually confirmed on 595jatc.org/applicant-corner.",
        }),
      });
      assert.equal(verified.status, 200);
      const vData = await verified.json();
      assert.equal(vData.ok, true);

      const refreshed = await (await fetch(`${BASE_URL}/api/programs?pilot=1`)).json();
      const ibew = refreshed.programs.find((p) => p.id === "ibew-595-alameda");
      assert.equal(ibew.verificationSource, "human");
      // RFO2: Public /api/programs redacts reviewer identity and internal notes.
      assert.equal("verifiedBy" in ibew, false);
      assert.equal("verificationNotes" in ibew, false);
      assert.ok(ibew.verifiedAt);
      assert.equal(ibew.dateState, "ANNOUNCED");
      assert.equal(ibew.announcedWindow, "March 2027 (1st Tuesday)");
      assert.equal(ibew.confidence, "human_verified");
      console.log("  [PASS] POST /api/admin/verify (401 guard + human verification override visible + reviewer identity/notes redacted on /api/programs)");
    }

    // Test F: POST /api/outcomes + GET /api/impact
    {
      const bad = await fetch(`${BASE_URL}/api/outcomes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ milestone: "not_a_real_milestone" }),
      });
      assert.equal(bad.status, 400);

      const good = await fetch(`${BASE_URL}/api/outcomes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          milestone: "completed_math_route",
          trade: "Electrical",
          county: "Alameda",
          pathwayType: "union_jatc",
          programId: "ibew-595-alameda",
          sourceChannel: "parent",
          note: "Completed ETA Online Tech Math in time for the window.",
        }),
      });
      assert.equal(good.status, 201);

      const impact = await (await fetch(`${BASE_URL}/api/impact`)).json();
      assert.equal(impact.ok, true);
      assert.ok(impact.listings.humanVerified >= 1);
      assert.ok(impact.applicantMilestones.byMilestone.completed_math_route >= 1);
      assert.ok(impact.applicantMilestones.byCounty.Alameda >= 1);
      console.log("  [PASS] POST /api/outcomes & GET /api/impact (funder metrics aggregated cleanly)");
    }

    // Test G: POST /api/feedback + GET /api/admin/pilot-report
    {
      const fb = await fetch(`${BASE_URL}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guideSlug: "where-to-start-bay-area-trades",
          role: "counselor",
          helpful: true,
          trippedUpBy: "Students didn't know sealed high school transcripts take 5 days to order.",
          suggestedProgram: "IBEW Local 180 Solano/Napa",
        }),
      });
      assert.equal(fb.status, 201);

      const reportRes = await fetch(`${BASE_URL}/api/admin/pilot-report`, {
        headers: { "X-Admin-Secret": TEST_ADMIN_SECRET },
      });
      assert.equal(reportRes.status, 200);
      const report = await reportRes.json();
      assert.equal(report.ok, true);
      assert.ok(report.humanVerifications.length >= 1);
      assert.ok(report.recentGuideFeedback.length >= 1);
      assert.ok(Array.isArray(report.unverifiedPilotPrograms));
      console.log("  [PASS] POST /api/feedback & GET /api/admin/pilot-report");
    }

    // Clean up test rows in local D1 so local dev DB stays spotless
    execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        "apprenticeshipwatch-db",
        "--local",
        "--command",
        "DELETE FROM program_verifications WHERE program_id = 'ibew-595-alameda'; DELETE FROM applicant_outcomes WHERE note LIKE '%ETA Online Tech Math%'; DELETE FROM guide_feedback WHERE suggested_program = 'IBEW Local 180 Solano/Napa';",
      ],
      { cwd: ROOT, stdio: "pipe" }
    );

    console.log("\nALL PILOT 1 LOCAL BACKEND TESTS PASSED!");
  } catch (err) {
    console.error("Test failed:", err);
    if (stderrBuf) console.error("wrangler dev stderr:\n", stderrBuf.slice(-1500));
    process.exitCode = 1;
  } finally {
    devProc.kill("SIGTERM");
    await sleep(400);
  }
}

runTests();
