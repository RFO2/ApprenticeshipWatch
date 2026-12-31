#!/usr/bin/env node
// RFO2: Offline unit/integration test suite for approval-gated alert_outbox using Node built-in node:sqlite.
// RFO2: Sends ZERO live emails and requires no wrangler dev process.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import worker, {
  dispatchAlertsForChanges,
  enqueuePendingAlerts,
  isAlertsEnabled,
} from "../worker/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_SQL = fs.readFileSync(path.join(ROOT, "schema.sql"), "utf8");
const MIGRATION_0004_SQL = fs.readFileSync(
  path.join(ROOT, "migrations/0004_alert_outbox.sql"),
  "utf8"
);

// RFO2: Minimal Cloudflare D1 adapter backed by Node's built-in DatabaseSync.
function createD1Adapter(db) {
  function makeStatement(sql, params = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...nextParams) {
        return makeStatement(sql, nextParams);
      },
      async all() {
        const stmt = db.prepare(sql);
        const results = stmt.all(...params);
        return { success: true, results };
      },
      async first(colName) {
        const stmt = db.prepare(sql);
        const row = stmt.get(...params) ?? null;
        if (!row) return null;
        return colName ? row[colName] : row;
      },
      async run() {
        const stmt = db.prepare(sql);
        const info = stmt.run(...params);
        return {
          success: true,
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
    };
  }

  return {
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of statements) {
          const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(s._sql);
          if (isSelect) {
            results.push(await s.all());
          } else {
            results.push(await s.run());
          }
        }
        db.exec("COMMIT");
        return results;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function setupDb() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(SCHEMA_SQL);
  // RFO2: Confirm migration 0004 is additive & idempotent on top of schema.sql.
  raw.exec(MIGRATION_0004_SQL);
  return { raw, db: createD1Adapter(raw) };
}

function seedSubscriber(raw, { email, watchAll = 1, trades = [], regions = [], programs = [], token }) {
  const now = "2026-12-30T12:00:00.000Z";
  const info = raw
    .prepare(
      `INSERT INTO subscribers (email, watch_all, trades_json, regions_json, programs_json, unsubscribe_token, subscribed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      email,
      watchAll ? 1 : 0,
      JSON.stringify(trades),
      JSON.stringify(regions),
      JSON.stringify(programs),
      token,
      now,
      now
    );
  return Number(info.lastInsertRowid);
}

function makeChange({
  id = "ibew-595-alameda:OPEN:2026-12-30",
  programId = "ibew-595-alameda",
  name = "IBEW Local 595 (East Bay)",
  local = "IBEW 595",
  trade = "Electrical",
  url = "https://www.595jatc.org/",
  type = "STATUS_CHANGE",
  fromStatus = "CLOSED",
  toStatus = "OPEN",
  evidence = "Window open now.",
  detectedAt = "2026-12-30T19:00:00.000Z",
} = {}) {
  return { id, programId, name, local, trade, url, type, fromStatus, toStatus, evidence, detectedAt };
}

async function run() {
  // RFO2: Stub Cloudflare Cache API for offline Worker route tests.
  if (!globalThis.caches) {
    globalThis.caches = {
      default: {
        match: async () => undefined,
        put: async () => {},
        delete: async () => false,
      },
    };
  }

  // Test 1: Alerts disabled by default even when approved: true
  {
    assert.equal(isAlertsEnabled({}), false);
    assert.equal(isAlertsEnabled({ ALERTS_ENABLED: "false" }), false);
    assert.equal(isAlertsEnabled({ ALERTS_ENABLED: "1" }), false);
    assert.equal(isAlertsEnabled({ ALERTS_ENABLED: "true" }), true);

    const { raw, db } = setupDb();
    const subId = seedSubscriber(raw, { email: "applicant1@example.org", token: "tok-1" });
    const change = makeChange();
    let sendCalls = 0;

    const rUnset = await dispatchAlertsForChanges(
      { DB: db },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T20:00:00.000Z",
        sendEmail: async () => {
          sendCalls++;
          return [];
        },
      }
    );
    assert.equal(rUnset.sent, 0);
    assert.equal(rUnset.emailed, 0);
    assert.equal(rUnset.gated, true);
    assert.equal(rUnset.reason, "alerts_disabled");
    assert.equal(sendCalls, 0);

    const rFalse = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "false" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T20:01:00.000Z",
        sendEmail: async () => {
          sendCalls++;
          return [];
        },
      }
    );
    assert.equal(rFalse.sent, 0);
    assert.equal(rFalse.gated, true);
    assert.equal(rFalse.reason, "alerts_disabled");
    assert.equal(sendCalls, 0);

    const rows = raw.prepare("SELECT * FROM alert_outbox").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].subscriber_id, subId);
    assert.equal(rows[0].change_id, change.id);
    assert.equal(rows[0].status, "pending_approval");
    assert.equal(rows[0].attempts, 0);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").get().n, 0);
    console.log("  [PASS] 1. Alerts disabled by default (unset / 'false') -> 0 emails sent, queued pending_approval");
  }

  // Test 2: enqueuePendingAlerts creates pending_approval rows only (0 emails)
  {
    const { raw, db } = setupDb();
    const matchSub = seedSubscriber(raw, { email: "elec@example.org", watchAll: 0, trades: ["Electrical"], token: "tok-e" });
    seedSubscriber(raw, { email: "plumb@example.org", watchAll: 0, trades: ["Plumbing"], token: "tok-p" });

    const openChange = makeChange({ id: "ibew-595-alameda:OPEN:2026-12-30" });
    const pageUpdated = makeChange({ id: "ibew-595-alameda:PAGE_UPDATED:abc:2026-12-30", type: "PAGE_UPDATED" });
    const closedChange = makeChange({ id: "ibew-595-alameda:CLOSED:2026-12-30", toStatus: "CLOSED" });

    const first = await enqueuePendingAlerts(
      { DB: db, ALERTS_ENABLED: "true" },
      [openChange, pageUpdated, closedChange],
      { now: "2026-12-30T20:00:00.000Z" }
    );
    assert.equal(first.enqueued, 1);

    // RFO2: Re-enqueue is idempotent via UNIQUE(change_id, subscriber_id).
    const second = await enqueuePendingAlerts(
      { DB: db, ALERTS_ENABLED: "true" },
      [openChange],
      { now: "2026-12-30T20:05:00.000Z" }
    );
    assert.equal(second.enqueued, 0);
    assert.equal(second.skipped, 1);

    const rows = raw.prepare("SELECT * FROM alert_outbox").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].subscriber_id, matchSub);
    assert.equal(rows[0].program_id, "ibew-595-alameda");
    assert.equal(rows[0].status, "pending_approval");
    console.log("  [PASS] 2. enqueuePendingAlerts creates idempotent pending_approval rows only (0 emails)");
  }

  // Test 3: Unapproved dispatchAlertsForChanges is blocked even when ALERTS_ENABLED="true"
  {
    const { raw, db } = setupDb();
    seedSubscriber(raw, { email: "sub@example.org", token: "tok-s" });
    const change = makeChange();
    let sendCalls = 0;

    const noApproval = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        sendEmail: async () => {
          sendCalls++;
          return [];
        },
      }
    );
    assert.equal(noApproval.sent, 0);
    assert.equal(noApproval.gated, true);
    assert.equal(noApproval.reason, "approval_required");

    const missingApprover = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        approved: true,
        approvedBy: "   ",
        sendEmail: async () => {
          sendCalls++;
          return [];
        },
      }
    );
    assert.equal(missingApprover.sent, 0);
    assert.equal(missingApprover.gated, true);
    assert.equal(missingApprover.reason, "approval_required");
    assert.equal(sendCalls, 0);

    const rows = raw.prepare("SELECT * FROM alert_outbox").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "pending_approval");
    console.log("  [PASS] 3. Unapproved dispatchAlertsForChanges blocked (gated: true, 0 emails)");
  }

  // Test 4 & 5: Claim-before-send approved dispatch + idempotent re-run
  {
    const { raw, db } = setupDb();
    const subId = seedSubscriber(raw, { email: "ready@example.org", token: "tok-r" });
    const change = makeChange();
    let sendCalls = 0;
    let sawSendingState = false;

    const res = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true", SITE_URL: "https://apprenticeshipwatch.org" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T21:00:00.000Z",
        sendEmail: async (_env, messages) => {
          sendCalls++;
          assert.equal(messages.length, 1);
          const inFlight = raw
            .prepare("SELECT status, attempts, approved_by FROM alert_outbox WHERE change_id = ? AND subscriber_id = ?")
            .get(change.id, subId);
          // RFO2: Outbox row must already be durably claimed as 'sending' before delivery runs.
          assert.equal(inFlight.status, "sending");
          assert.equal(inFlight.attempts, 1);
          assert.equal(inFlight.approved_by, "Ryan O'Toole");
          assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").get().n, 0);
          sawSendingState = true;
          return messages.map((m) => m.meta);
        },
      }
    );

    assert.equal(sawSendingState, true);
    assert.equal(sendCalls, 1);
    assert.equal(res.sent, 1);
    assert.equal(res.emailed, 1);
    assert.equal(res.failed, 0);
    assert.equal(res.gated, false);

    const row = raw.prepare("SELECT * FROM alert_outbox WHERE change_id = ? AND subscriber_id = ?").get(change.id, subId);
    assert.equal(row.status, "sent");
    assert.equal(row.attempts, 1);
    assert.equal(row.last_error, null);
    assert.ok(row.sent_at);

    const deliveries = raw.prepare("SELECT * FROM alert_deliveries").all();
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].change_id, change.id);
    assert.equal(deliveries[0].subscriber_id, subId);

    // Test 5: Re-running dispatch is idempotent (0 duplicate sends)
    const rerun = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T21:05:00.000Z",
        sendEmail: async () => {
          sendCalls++;
          throw new Error("Must never send twice");
        },
      }
    );
    assert.equal(rerun.sent, 0);
    assert.equal(rerun.emailed, 0);
    assert.equal(sendCalls, 1);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").get().n, 1);
    assert.equal(raw.prepare("SELECT attempts FROM alert_outbox WHERE change_id = ? AND subscriber_id = ?").get(change.id, subId).attempts, 1);
    console.log("  [PASS] 4 & 5. Claim-before-send ('sending' -> 'sent') + idempotent re-run (0 duplicates)");
  }

  // Test 6: Partial failure marks 'failed' with attempts=1 & last_error; retry skips already-sent rows
  {
    const { raw, db } = setupDb();
    const sub1 = seedSubscriber(raw, { email: "ok@example.org", token: "tok-1" });
    const sub2 = seedSubscriber(raw, { email: "flaky@example.org", token: "tok-2" });
    const change = makeChange({ id: "ibew-595-alameda:OPENING_SOON:2026-12-30", toStatus: "OPENING_SOON" });

    // Attempt 1: sub1 delivers, sub2 fails to confirm
    const r1 = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T22:00:00.000Z",
        sendEmail: async (_env, messages) => {
          assert.equal(messages.length, 2);
          return messages.filter((m) => m.meta.subscriberId === sub1).map((m) => m.meta);
        },
      }
    );
    assert.equal(r1.sent, 1);
    assert.equal(r1.failed, 1);

    const row1After1 = raw.prepare("SELECT * FROM alert_outbox WHERE subscriber_id = ?").get(sub1);
    const row2After1 = raw.prepare("SELECT * FROM alert_outbox WHERE subscriber_id = ?").get(sub2);
    assert.equal(row1After1.status, "sent");
    assert.equal(row1After1.attempts, 1);
    assert.equal(row2After1.status, "failed");
    assert.equal(row2After1.attempts, 1);
    assert.equal(row2After1.last_error, "delivery_not_confirmed");
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").get().n, 1);

    // Attempt 2: sender throws; only sub2 is attempted; sub1 untouched
    const r2 = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T22:05:00.000Z",
        sendEmail: async (_env, messages) => {
          assert.equal(messages.length, 1);
          assert.equal(messages[0].meta.subscriberId, sub2);
          throw new Error("SMTP 450 temporary error");
        },
      }
    );
    assert.equal(r2.sent, 0);
    assert.equal(r2.failed, 1);

    const row2After2 = raw.prepare("SELECT * FROM alert_outbox WHERE subscriber_id = ?").get(sub2);
    assert.equal(row2After2.status, "failed");
    assert.equal(row2After2.attempts, 2);
    assert.match(row2After2.last_error, /SMTP 450/);
    assert.equal(raw.prepare("SELECT attempts FROM alert_outbox WHERE subscriber_id = ?").get(sub1).attempts, 1);

    // Attempt 3: retry succeeds for sub2 only; total deliveries = 2
    const r3 = await dispatchAlertsForChanges(
      { DB: db, ALERTS_ENABLED: "true" },
      [change],
      {
        approved: true,
        approvedBy: "Ryan O'Toole",
        now: "2026-12-30T22:10:00.000Z",
        sendEmail: async (_env, messages) => {
          assert.equal(messages.length, 1);
          assert.equal(messages[0].meta.subscriberId, sub2);
          return messages.map((m) => m.meta);
        },
      }
    );
    assert.equal(r3.sent, 1);
    assert.equal(r3.failed, 0);
    const row2After3 = raw.prepare("SELECT * FROM alert_outbox WHERE subscriber_id = ?").get(sub2);
    assert.equal(row2After3.status, "sent");
    assert.equal(row2After3.attempts, 3);
    assert.equal(row2After3.last_error, null);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").get().n, 2);
    console.log("  [PASS] 6. Failed delivery marks 'failed' (attempts + last_error); retries skip sent rows");
  }

  // Test 7: /api/admin/verify respects ALERTS_ENABLED gate & queues pending_approval
  {
    const { raw, db } = setupDb();
    seedSubscriber(raw, { email: "verify@example.org", token: "tok-v" });
    const req = new Request("https://apprenticeshipwatch.org/api/admin/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Secret": "test-secret-only",
      },
      body: JSON.stringify({
        programId: "ibew-595-alameda",
        status: "OPEN",
        dispatchAlerts: true,
        verifiedBy: "Ryan O'Toole",
        verificationNotes: "Offline unit test check.",
      }),
    });
    const res = await worker.fetch(req, { DB: db, ADMIN_SECRET: "test-secret-only" });
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.emailsSent, 0);
    assert.equal(payload.alertsGated, true);
    assert.equal(payload.alertsReason, "alerts_disabled");
    assert.equal(payload.alertsQueued, 1);
    const rows = raw.prepare("SELECT status, change_id FROM alert_outbox").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "pending_approval");
    console.log("  [PASS] 7. POST /api/admin/verify respects ALERTS_ENABLED kill-switch & queues pending_approval");
  }

  // Test 8: RFO2: POST /api/admin/verify -> GET /api/programs?pilot=1 preserves human verification and redacts reviewer identity/notes
  {
    const { db } = setupDb();
    const reviewerName = "Ryan O'Toole";
    const internalNote = "INTERNAL-ONLY-NOTE: confirmed directly with training director.";
    const adminSecret = "test-secret-only";

    const verifyReq = new Request("https://apprenticeshipwatch.org/api/admin/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Secret": adminSecret,
      },
      body: JSON.stringify({
        programId: "ibew-595-alameda",
        status: "OPENING_SOON",
        dateState: "ANNOUNCED",
        announcedWindow: "March 2027 (1st Tuesday)",
        verifiedBy: reviewerName,
        verificationNotes: internalNote,
      }),
    });
    const verifyRes = await worker.fetch(verifyReq, { DB: db, ADMIN_SECRET: adminSecret });
    assert.equal(verifyRes.status, 200);
    const verifyPayload = await verifyRes.json();
    assert.equal(verifyPayload.ok, true);

    const programsReq = new Request("https://apprenticeshipwatch.org/api/programs?pilot=1", {
      method: "GET",
    });
    const programsRes = await worker.fetch(programsReq, { DB: db });
    assert.equal(programsRes.status, 200);
    const rawPublicJson = await programsRes.text();
    const publicPayload = JSON.parse(rawPublicJson);
    const ibew = publicPayload.programs.find((p) => p.id === "ibew-595-alameda");
    assert.ok(ibew, "ibew-595-alameda should exist in public /api/programs?pilot=1");
    assert.equal(ibew.verificationSource, "human");
    assert.equal(ibew.confidence, "human_verified");
    assert.ok(ibew.verifiedAt);
    assert.equal("verifiedBy" in ibew, false);
    assert.equal("verificationNotes" in ibew, false);
    assert.equal(rawPublicJson.includes(reviewerName), false);
    assert.equal(rawPublicJson.includes(internalNote), false);
    console.log("  [PASS] 8. GET /api/programs?pilot=1 exposes human verification while redacting verifiedBy & verificationNotes");
  }

  console.log("\nALL ALERT OUTBOX TESTS PASSED (0 live emails sent).");
}

run().catch((err) => {
  console.error("Alert outbox test FAILED:", err);
  process.exit(1);
});
