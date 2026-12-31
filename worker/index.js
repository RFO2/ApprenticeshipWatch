/**
 * ApprenticeshipWatch Production Cloudflare Worker ($0/month)
 *
 * Architecture:
 * - Single source of truth in Cloudflare D1 (`env.DB`):
 *     programs, changes, subscribers, alert_deliveries, rate_limits, audit_runs
 * - Shared Web-standard auditor (`../src/auditor.js`) + bundled `../data/sources.json`
 * - Sharded DST-safe daily crons (11:55 AM & 12:00 PM America/Los_Angeles) keeping
 *   each invocation well below Cloudflare Free Tier's 50-subrequest limit
 * - Resend Batch API (`/emails/batch`, up to 100 emails per fetch) with native
 *   Cloudflare `env.EMAIL` fallback and strict `(change_id, subscriber_id)` idempotency
 * - Safe unsubscribe flow: `GET` renders confirmation button (protects against email
 *   scanners like SafeLinks); `POST` deletes subscriber (supports RFC 8058 One-Click)
 * - Public routes:
 *     GET  /api/programs  & /data/apprenticeships.json  (5m edge-cached live D1 JSON)
 *     GET  /api/changes   & /data/changes.json          (5m edge-cached live D1 JSON)
 *     POST /api/alerts/subscribe                        (rate-limited + optional Turnstile)
 *     GET|POST /api/alerts/unsubscribe
 * - Protected Admin routes (`X-Admin-Secret` constant-time verified):
 *     GET  /api/admin/health
 *     POST /api/admin/audit?shard=0|1|all&only=<id>
 *     POST /api/admin/ingest
 */

// RFO2: Explicit JSON import attributes keep worker/index.js importable in both Wrangler and Node 22+.
import SOURCES from "../data/sources.json" with { type: "json" };
import GUIDES from "../data/guides.json" with { type: "json" };
import INTERVIEW_BANK from "../data/interview-bank.json" with { type: "json" };
import {
  auditPortal,
  diffProgramResult,
  sha256Hex,
  summarizePrograms,
} from "../src/auditor.js";

const EDGE_CACHE_TTL_SEC = 300;
const SUBSCRIBE_RATE_LIMIT_MAX = 5;
const SUBSCRIBE_RATE_WINDOW_MS = 10 * 60 * 1000;
const PUBLIC_WRITE_RATE_LIMIT_MAX = 10;
const TOTAL_SHARDS = 2;

const ALLOWED_MILESTONES = new Set([
  "avoided_missed_deadline",
  "completed_math_route",
  "ordered_transcripts",
  "passed_aptitude_test",
  "applied_on_time",
  "enrolled_pre_apprenticeship",
  "landed_helper_job",
  "entered_apprenticeship",
]);

const ALLOWED_ROLES = new Set([
  "applicant",
  "parent",
  "counselor",
  "apprentice",
  "coordinator",
  "workforce_org",
  "other",
]);

const ALLOWED_VERIFY_STATUSES = new Set([
  "OPEN",
  "OPENING_SOON",
  "YEAR_ROUND",
  "CLOSED",
  "UNANNOUNCED",
  "CHECK_MANUALLY",
]);

const ALLOWED_DATE_STATES = new Set([
  "ANNOUNCED",
  "UNANNOUNCED",
  "OPEN",
  "YEAR_ROUND",
  "CLOSED",
]);

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generateToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function securityHeaders(extra = {}) {
  const h = new Headers(extra);
  // RFO2: the workers.dev preview must stay out of search results; public site is apprenticeshipwatch.org
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("X-Frame-Options", "DENY");
  return h;
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  const headers = securityHeaders(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers });
}

async function constantTimeEqual(a, b) {
  if (!a || !b) return false;
  const ha = await sha256Hex(String(a), 0);
  const hb = await sha256Hex(String(b), 0);
  if (ha.length !== hb.length) return false;
  let diff = 0;
  for (let i = 0; i < ha.length; i++) {
    diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  }
  return diff === 0;
}

async function isAuthorizedAdmin(request, env) {
  const expected = env.ADMIN_SECRET || env.DISPATCH_SECRET || "";
  if (!expected) return false;
  const provided =
    request.headers.get("X-Admin-Secret") ||
    request.headers.get("X-Dispatch-Secret") ||
    (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  return constantTimeEqual(provided, expected);
}

async function hashClientIp(request) {
  const raw =
    request.headers.get("CF-Connecting-IP") ||
    (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "local";
  return sha256Hex(`ip:${raw}`, 32);
}

async function checkRateLimit(env, ipHash, bucket, maxHits, windowMs) {
  if (!env.DB) return { allowed: true };
  const now = Date.now();
  // Single atomic upsert so concurrent bursts cannot bypass the limit
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (ip_hash, bucket, hits, window_start)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(ip_hash, bucket) DO UPDATE SET
       hits = CASE WHEN (? - rate_limits.window_start) > ? THEN 1 ELSE rate_limits.hits + 1 END,
       window_start = CASE WHEN (? - rate_limits.window_start) > ? THEN ? ELSE rate_limits.window_start END
     RETURNING hits`
  )
    .bind(ipHash, bucket, now, now, windowMs, now, windowMs, now)
    .first();
  return { allowed: Number(row?.hits || 1) <= maxHits };
}

async function pruneOldOperationalRows(env) {
  if (!env.DB) return;
  const rateCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const runCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(rateCutoff),
    env.DB.prepare("DELETE FROM audit_runs WHERE finished_at < ?").bind(runCutoff),
  ]);
}

async function verifyTurnstileIfConfigured(request, body, env) {
  if (!env.TURNSTILE_SECRET) return true;
  const token = String(body?.turnstileToken || "").trim();
  if (!token) return false;
  try {
    const form = new URLSearchParams();
    form.set("secret", env.TURNSTILE_SECRET);
    form.set("response", token);
    const ip = request.headers.get("CF-Connecting-IP");
    if (ip) form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const data = await res.json();
    return Boolean(data?.success);
  } catch {
    return false;
  }
}

/**
 * Send a batch of personalized alert emails efficiently:
 * - Resend Batch API (`/emails/batch`): up to 100 emails in 1 HTTP subrequest
 * - Automatic fallback to Cloudflare `env.EMAIL` binding when Resend is not set
 */
async function sendEmailBatch(env, messages) {
  if (!messages || messages.length === 0) return [];
  const fromEmail = env.ALERTS_FROM_EMAIL || "alerts@apprenticeshipwatch.org";
  const sentIds = [];

  if (env.RESEND_API_KEY) {
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      const payload = chunk.map((m) => ({
        from: `ApprenticeshipWatch <${fromEmail}>`,
        to: [m.to],
        subject: m.subject,
        html: m.html,
        text: m.text,
        headers: m.unsubscribeUrl
          ? {
              "List-Unsubscribe": `<${m.unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            }
          : undefined,
      }));

      try {
        const endpoint =
          payload.length === 1
            ? "https://api.resend.com/emails"
            : "https://api.resend.com/emails/batch";
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload.length === 1 ? payload[0] : payload),
        });
        if (res.ok) {
          for (const m of chunk) sentIds.push(m.meta);
          continue;
        }
      } catch {
        // Fall through to native Cloudflare Email binding if configured
      }

      if (env.EMAIL && typeof env.EMAIL.send === "function") {
        for (const m of chunk) {
          try {
            await env.EMAIL.send({
              to: m.to,
              from: { email: fromEmail, name: "ApprenticeshipWatch" },
              subject: m.subject,
              html: m.html,
              text: m.text,
            });
            sentIds.push(m.meta);
          } catch {}
        }
      }
    }
    return sentIds;
  }

  if (env.EMAIL && typeof env.EMAIL.send === "function") {
    for (const m of messages) {
      try {
        await env.EMAIL.send({
          to: m.to,
          from: { email: fromEmail, name: "ApprenticeshipWatch" },
          subject: m.subject,
          html: m.html,
          text: m.text,
        });
        sentIds.push(m.meta);
      } catch {}
    }
  }

  return sentIds;
}

function buildLargeUnsubscribeBlock(unsubscribeUrl) {
  return `<div style="margin-top:24px;padding:18px;background:#fff1f2;border:2px solid #fecdd3;border-radius:10px;text-align:center;">
      <div style="font-size:13px;color:#4b5563;margin-bottom:10px;">
        Automated alert requested by you on <strong>apprenticeshipwatch.org</strong>. No newsletters, ever.
      </div>
      <a href="${escapeHtml(unsubscribeUrl)}" style="display:inline-block;background:#be123c;color:#ffffff;text-decoration:none;font-size:18px;font-weight:800;letter-spacing:0.04em;padding:12px 22px;border-radius:8px;text-transform:uppercase;">
        UNSUBSCRIBE &amp; DELETE MY EMAIL
      </a>
      <div style="font-size:12px;color:#6b7280;margin-top:8px;">
        Permanently erases your email address and alert preferences.
      </div>
    </div>`;
}

function buildWelcomeEmailHtml({ email, watchedSummary, siteUrl, unsubscribeUrl }) {
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f5f7f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#121c19;">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #d9e4df;border-radius:12px;padding:24px;">
    <h1 style="margin:0 0 8px;font-size:20px;color:#0d2f27;">ApprenticeshipWatch Email Alerts Active</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#42524d;">
      We audit SF Bay Area and Northern California union apprenticeship portals every day at <strong>12:00 PM Pacific</strong>. The moment a watched window opens or posts new dates, we will email you right away.
    </p>
    <div style="background:#f5f7f6;border:1px solid #d9e4df;border-radius:10px;padding:14px;margin-bottom:16px;font-size:14px;">
      <div><strong>Email:</strong> ${escapeHtml(email)}</div>
      <div style="margin-top:4px;"><strong>Watching:</strong> ${escapeHtml(watchedSummary)}</div>
    </div>
    <p style="margin:0 0 18px;font-size:14px;">
      <a href="${escapeHtml(siteUrl)}" style="display:inline-block;background:#0b996e;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:700;">View SF Bay Area Directory</a>
    </p>
    ${buildLargeUnsubscribeBlock(unsubscribeUrl)}
  </div>
</body>
</html>`;
}

function buildOpeningAlertEmailHtml({ openings, siteUrl, unsubscribeUrl }) {
  const rows = openings
    .map(
      (item) => `<li style="margin-bottom:14px;padding:12px;background:#f5f7f6;border:1px solid #d9e4df;border-radius:10px;">
        <div style="font-weight:800;color:#086e4c;font-size:12px;">${escapeHtml(
          item.toStatus === "OPEN" ? "OPEN NOW" : "NEW DATE POSTED"
        )}</div>
        <div style="font-weight:700;font-size:15px;color:#0d2f27;margin-top:2px;">${escapeHtml(item.name)}</div>
        <div style="font-size:13px;color:#42524d;margin:4px 0 8px;">${escapeHtml(
          item.evidence || "Enrollment status updated on official portal."
        )}</div>
        <a href="${escapeHtml(item.url)}" style="display:inline-block;background:#0b996e;color:#ffffff;text-decoration:none;padding:7px 14px;border-radius:8px;font-size:13px;font-weight:700;">Open Official Portal -&gt;</a>
      </li>`
    )
    .join("");

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f5f7f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#121c19;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #d9e4df;border-radius:12px;padding:24px;">
    <h1 style="margin:0 0 8px;font-size:20px;color:#0d2f27;">Apprenticeship Window Alert</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#42524d;">
      Our 12:00 PM Pacific audit just detected a new opening or scheduled date matching your alerts. Many Bay Area windows close in 1 to 2 weeks or once applicant caps fill.
    </p>
    <ul style="list-style:none;padding:0;margin:0 0 18px;">${rows}</ul>
    <p style="margin:0 0 18px;font-size:14px;">
      <a href="${escapeHtml(siteUrl)}" style="color:#0b996e;font-weight:700;">See all tracked SF Bay Area &amp; NorCal JATCs on ApprenticeshipWatch</a>
    </p>
    ${buildLargeUnsubscribeBlock(unsubscribeUrl)}
  </div>
</body>
</html>`;
}

function summarizeWatchlist(record) {
  const parts = [];
  if (record.watchAll) parts.push("All Bay Area & Central Valley programs");
  if (record.trades?.length) parts.push(`Trades: ${record.trades.join(", ")}`);
  if (record.regions?.length) parts.push(`Regions: ${record.regions.join(", ")}`);
  if (record.programs?.length) parts.push(`${record.programs.length} specific program(s)`);
  return parts.length ? parts.join(" | ") : "All Bay Area & Central Valley programs";
}

function subscriberMatchesChange(sub, change, sourceMeta) {
  if (sub.watchAll) return true;
  if (sub.programs.includes(change.programId)) return true;
  if (sub.trades.includes(change.trade)) return true;
  if (sub.regions.length && sourceMeta?.regions?.some((r) => sub.regions.includes(r))) {
    return true;
  }
  return false;
}

function parseJsonArray(raw) {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

async function getProgramsSnapshot(env) {
  const stateMap = new Map();
  const verificationMap = new Map();
  if (env.DB) {
    const res = await env.DB.prepare("SELECT * FROM programs").all();
    for (const row of res.results || []) {
      stateMap.set(row.id, row);
    }
    try {
      const vRes = await env.DB.prepare("SELECT * FROM program_verifications").all();
      for (const vRow of vRes.results || []) {
        verificationMap.set(vRow.program_id, vRow);
      }
    } catch {
      // Graceful fallback if migration 0002 has not been applied yet
    }
  }

  let latestAudit = null;
  let latestHumanVerify = null;
  let liveCount = 0;
  let humanVerifiedCount = 0;
  const byPathway = {};

  const programs = SOURCES.map((src) => {
    const pathwayType = src.pathwayType || "union_jatc";
    byPathway[pathwayType] = (byPathway[pathwayType] || 0) + 1;

    const row = stateMap.get(src.id);
    const vRow = verificationMap.get(src.id);

    let merged;
    if (!row) {
      merged = {
        ...src,
        pathwayType,
        status: src.baselineStatus || "CHECK_MANUALLY",
        dateState: src.dateState || "UNANNOUNCED",
        announcedWindow: "",
        confidence: "baseline",
        evidence: src.baselineNote || "",
        detectedDates: [],
        futureDates: [],
        matchedPhrase: null,
        httpStatus: null,
        contentHash: null,
        auditMode: "baseline",
        lastChecked: null,
        error: null,
        verifiedAt: null,
        verifiedBy: null,
        verificationNotes: "",
        verificationSource: "baseline",
        autoOverrideLocked: false,
      };
    } else {
      if (row.last_checked_at && (!latestAudit || row.last_checked_at > latestAudit)) {
        latestAudit = row.last_checked_at;
      }
      if (row.audit_mode === "live") liveCount++;

      const futureDates = parseJsonArray(row.future_dates_json);
      const allDates = parseJsonArray(row.all_dates_json);
      const derivedDateState =
        row.status === "OPEN"
          ? "OPEN"
          : row.status === "YEAR_ROUND"
          ? "YEAR_ROUND"
          : futureDates.length > 0
          ? "ANNOUNCED"
          : src.dateState || "UNANNOUNCED";

      merged = {
        ...src,
        pathwayType,
        status: row.status,
        dateState: derivedDateState,
        announcedWindow: futureDates.length > 0 ? futureDates.join(", ") : "",
        confidence: row.confidence,
        evidence: row.evidence,
        detectedDates: futureDates.length ? futureDates : allDates.slice(0, 3),
        futureDates,
        matchedPhrase: row.matched_phrase,
        httpStatus: row.http_status,
        contentHash: row.content_hash,
        auditMode: row.audit_mode,
        lastChecked: row.last_checked_at,
        error: row.error_message,
        verifiedAt: null,
        verifiedBy: null,
        verificationNotes: "",
        verificationSource: row.confidence === "verified" ? "automated" : "baseline",
        autoOverrideLocked: false,
      };
    }

    if (vRow) {
      humanVerifiedCount++;
      if (vRow.verified_at && (!latestHumanVerify || vRow.verified_at > latestHumanVerify)) {
        latestHumanVerify = vRow.verified_at;
      }
      const locked = Boolean(vRow.auto_override_locked);
      merged.verifiedAt = vRow.verified_at;
      // RFO2: verified_by / verification_notes intentionally not copied to public output
      merged.autoOverrideLocked = locked;
      if (locked || !row || (row.last_checked_at || "") <= (vRow.verified_at || "")) {
        merged.status = vRow.status;
        merged.dateState = vRow.date_state || merged.dateState;
        merged.announcedWindow = vRow.announced_window || merged.announcedWindow;
        merged.confidence = "human_verified";
        merged.verificationSource = "human";
        // RFO2: show the public window text as evidence instead of the reviewer's notes
        merged.evidence = vRow.announced_window || merged.evidence;
      }
    }

    // RFO2: never publish reviewer identity, internal notes or parser internals
    delete merged.verifiedBy;
    delete merged.verificationNotes;
    delete merged.openPatterns;
    delete merged.closedPatterns;
    delete merged.soonPatterns;
    delete merged.auditUrl;
    return merged;
  });

  return {
    site: "apprenticeshipwatch.org",
    lastAuditedAt: latestAudit,
    lastHumanVerifiedAt: latestHumanVerify,
    scheduleLabel: "Daily at 12:00 PM Pacific (human-verified overrides take priority)",
    auditMode: liveCount > 0 ? "live" : "baseline",
    totalPrograms: programs.length,
    humanVerifiedCount,
    byPathway,
    summary: summarizePrograms(programs),
    programs,
  };
}

async function getChangesSnapshot(env) {
  if (!env.DB) {
    return { lastUpdatedAt: null, latestRunChanges: 0, changes: [] };
  }
  const res = await env.DB.prepare(
    "SELECT id, program_id, name, local_name, trade, url, type, from_status, to_status, evidence, detected_at FROM changes ORDER BY detected_at DESC LIMIT 100"
  ).all();
  const rows = res.results || [];
  const changes = rows.map((r) => ({
    id: r.program_id,
    changeId: r.id,
    name: r.name,
    local: r.local_name,
    trade: r.trade,
    url: r.url,
    type: r.type,
    fromStatus: r.from_status,
    toStatus: r.to_status,
    evidence: r.evidence,
    detectedAt: r.detected_at,
  }));
  return {
    lastUpdatedAt: changes[0]?.detectedAt || null,
    latestRunChanges: changes.length,
    changes,
  };
}

async function purgeEdgeSnapshotCache(env) {
  const siteUrl = (env.SITE_URL || "https://apprenticeshipwatch.org").replace(/\/$/, "");
  const cache = caches.default;
  const paths = [
    "/api/programs",
    "/api/changes",
    "/data/apprenticeships.json",
    "/data/changes.json",
  ];
  await Promise.allSettled(
    paths.map((p) => cache.delete(new Request(`${siteUrl}${p}`, { method: "GET" })))
  );
}

async function serveCachedSnapshot(request, env, kind) {
  const cache = caches.default;
  const siteUrl = (env.SITE_URL || "https://apprenticeshipwatch.org").replace(/\/$/, "");
  const url = new URL(request.url);
  const hasFilters =
    kind === "programs" &&
    (url.searchParams.has("pathway") ||
      url.searchParams.has("trade") ||
      url.searchParams.has("region") ||
      url.searchParams.has("status") ||
      url.searchParams.has("pilot"));

  const cacheKey = new Request(`${siteUrl}${url.pathname}`, { method: "GET" });

  if (!hasFilters) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {}
  }

  let payload =
    kind === "programs" ? await getProgramsSnapshot(env) : await getChangesSnapshot(env);

  if (hasFilters && kind === "programs") {
    const pathway = (url.searchParams.get("pathway") || "").trim().toLowerCase();
    const trade = (url.searchParams.get("trade") || "").trim().toLowerCase();
    const region = (url.searchParams.get("region") || "").trim().toLowerCase();
    const status = (url.searchParams.get("status") || "").trim().toUpperCase();
    const pilotOnly = url.searchParams.get("pilot") === "1" || url.searchParams.get("pilot") === "true";

    const filtered = payload.programs.filter((p) => {
      if (pilotOnly && !p.isBayAreaPilot) return false;
      if (pathway && (p.pathwayType || "").toLowerCase() !== pathway) return false;
      if (trade && (p.trade || "").toLowerCase() !== trade) return false;
      if (status && (p.status || "").toUpperCase() !== status) return false;
      if (region && !(p.regions || []).some((r) => r.toLowerCase() === region)) return false;
      return true;
    });

    payload = {
      ...payload,
      totalPrograms: filtered.length,
      summary: summarizePrograms(filtered),
      programs: filtered,
    };
  }

  const response = jsonResponse(payload, 200, {
    "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_SEC}, s-maxage=${EDGE_CACHE_TTL_SEC}`,
  });

  if (!hasFilters) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch {}
  }
  return response;
}

// RFO2: Alerts are disabled by default; sending requires explicit env.ALERTS_ENABLED === "true".
export function isAlertsEnabled(env) {
  return env?.ALERTS_ENABLED === "true";
}

// RFO2: Return only actionable opening/date status changes eligible for alert outbox rows.
function getActionableChanges(newChanges) {
  if (!Array.isArray(newChanges) || newChanges.length === 0) return [];
  return newChanges.filter(
    (c) =>
      c &&
      c.type === "STATUS_CHANGE" &&
      (c.toStatus === "OPEN" || c.toStatus === "OPENING_SOON")
  );
}

// RFO2: Load subscribers normalized for matching against detected changes.
async function loadSubscribersForMatching(env) {
  const subRes = await env.DB.prepare(
    "SELECT id, email, watch_all, trades_json, regions_json, programs_json, unsubscribe_token FROM subscribers"
  ).all();
  return (subRes.results || []).map((r) => ({
    id: r.id,
    email: r.email,
    watchAll: Boolean(r.watch_all),
    trades: parseJsonArray(r.trades_json),
    regions: parseJsonArray(r.regions_json),
    programs: parseJsonArray(r.programs_json),
    unsubscribeToken: r.unsubscribe_token,
  }));
}

// RFO2: Load already-delivered (change_id, subscriber_id) keys from alert_deliveries.
async function loadAlreadyDeliveredKeys(env, changeIds) {
  if (!changeIds.length) return new Set();
  const placeholders = changeIds.map(() => "?").join(",");
  const sentRes = await env.DB.prepare(
    `SELECT change_id, subscriber_id FROM alert_deliveries WHERE change_id IN (${placeholders})`
  )
    .bind(...changeIds)
    .all();
  return new Set(
    (sentRes.results || []).map((r) => `${r.change_id}:${r.subscriber_id}`)
  );
}

// RFO2: Resolve timestamp option consistently for Worker runtime and deterministic tests.
function resolveNowIso(options) {
  if (options?.now instanceof Date) return options.now.toISOString();
  if (typeof options?.now === "string" || typeof options?.now === "number") {
    const parsed = new Date(options.now);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/**
 * RFO2: Enqueue matching subscriber alerts into `alert_outbox` with status='pending_approval'.
 * Never sends emails. Uses INSERT OR IGNORE on UNIQUE(change_id, subscriber_id).
 */
export async function enqueuePendingAlerts(env, newChanges, options = {}) {
  if (!env?.DB) return { enqueued: 0, skipped: 0, pending: 0 };
  const actionable = getActionableChanges(newChanges);
  if (actionable.length === 0) return { enqueued: 0, skipped: 0, pending: 0 };

  const subscribers = await loadSubscribersForMatching(env);
  if (subscribers.length === 0) return { enqueued: 0, skipped: 0, pending: 0 };

  const changeIds = [...new Set(actionable.map((c) => c.id))];
  const alreadySent = await loadAlreadyDeliveredKeys(env, changeIds);
  const sourceMap = new Map(SOURCES.map((s) => [s.id, s]));
  const createdAt = resolveNowIso(options);

  const stmts = [];
  let skipped = 0;

  for (const sub of subscribers) {
    for (const c of actionable) {
      if (!subscriberMatchesChange(sub, c, sourceMap.get(c.programId))) continue;
      if (alreadySent.has(`${c.id}:${sub.id}`)) {
        skipped++;
        continue;
      }
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO alert_outbox (change_id, subscriber_id, program_id, status, created_at)
           VALUES (?, ?, ?, 'pending_approval', ?)`
        ).bind(c.id, sub.id, c.programId, createdAt)
      );
    }
  }

  let enqueued = 0;
  if (stmts.length > 0) {
    const results = await env.DB.batch(stmts);
    for (const res of results || []) {
      const changed = Number(res?.meta?.changes || 0);
      if (changed > 0) enqueued += changed;
      else skipped++;
    }
  }

  return { enqueued, skipped, pending: enqueued };
}

/**
 * RFO2: Approval-gated, claim-before-send idempotent email dispatch via `alert_outbox` + `alert_deliveries`.
 * Requires BOTH `env.ALERTS_ENABLED === "true"` AND explicit human approval (`options.approved === true`
 * with non-empty `options.approvedBy`). Otherwise enqueues `pending_approval` rows and sends 0 emails.
 */
export async function dispatchAlertsForChanges(env, newChanges, options = {}) {
  if (!env?.DB || !Array.isArray(newChanges) || newChanges.length === 0) {
    return { sent: 0, emailed: 0, skipped: 0, failed: 0, enqueued: 0, gated: false, reason: "no_changes" };
  }

  const actionable = getActionableChanges(newChanges);
  if (actionable.length === 0) {
    return { sent: 0, emailed: 0, skipped: 0, failed: 0, enqueued: 0, gated: false, reason: "no_actionable_changes" };
  }

  // RFO2: Gate 1 - master kill-switch (off by default).
  if (!isAlertsEnabled(env)) {
    const queued = await enqueuePendingAlerts(env, actionable, options);
    return {
      sent: 0,
      emailed: 0,
      skipped: actionable.length,
      failed: 0,
      enqueued: queued.enqueued,
      gated: true,
      reason: "alerts_disabled",
    };
  }

  // RFO2: Gate 2 - explicit human approval required before any send.
  const approvedBy = String(options?.approvedBy || "").trim();
  if (options?.approved !== true || !approvedBy) {
    const queued = await enqueuePendingAlerts(env, actionable, options);
    return {
      sent: 0,
      emailed: 0,
      skipped: actionable.length,
      failed: 0,
      enqueued: queued.enqueued,
      gated: true,
      reason: "approval_required",
    };
  }

  const subscribers = await loadSubscribersForMatching(env);
  if (subscribers.length === 0) {
    return { sent: 0, emailed: 0, skipped: 0, failed: 0, enqueued: 0, gated: false, reason: "no_subscribers" };
  }

  const changeIds = [...new Set(actionable.map((c) => c.id))];
  const alreadySent = await loadAlreadyDeliveredKeys(env, changeIds);
  const sourceMap = new Map(SOURCES.map((s) => [s.id, s]));
  const siteUrl = env.SITE_URL || "https://apprenticeshipwatch.org";
  const nowIso = resolveNowIso(options);

  // RFO2: Step 1 - Ensure matching undelivered pairs exist in alert_outbox as pending_approval.
  const ensureStmts = [];
  const candidateBySub = new Map();
  let skipped = 0;

  for (const sub of subscribers) {
    const matched = [];
    for (const c of actionable) {
      if (!subscriberMatchesChange(sub, c, sourceMap.get(c.programId))) continue;
      if (alreadySent.has(`${c.id}:${sub.id}`)) {
        skipped++;
        continue;
      }
      matched.push(c);
      ensureStmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO alert_outbox (change_id, subscriber_id, program_id, status, created_at)
           VALUES (?, ?, ?, 'pending_approval', ?)`
        ).bind(c.id, sub.id, c.programId, nowIso)
      );
    }
    if (matched.length > 0) candidateBySub.set(sub.id, { sub, matched });
  }

  if (ensureStmts.length > 0) {
    await env.DB.batch(ensureStmts);
  }

  // RFO2: Step 2 - Durable state transitions: pending_approval/failed -> approved -> sending (claim-before-send).
  const outbound = [];
  for (const { sub, matched } of candidateBySub.values()) {
    const claimed = [];
    for (const c of matched) {
      await env.DB.prepare(
        `UPDATE alert_outbox
         SET status = 'approved', approved_by = ?, approved_at = ?
         WHERE change_id = ?
           AND subscriber_id = ?
           AND status IN ('pending_approval', 'failed')
           AND NOT EXISTS (
             SELECT 1 FROM alert_deliveries d
             WHERE d.change_id = alert_outbox.change_id
               AND d.subscriber_id = alert_outbox.subscriber_id
           )`
      )
        .bind(approvedBy, nowIso, c.id, sub.id)
        .run();

      const claimRes = await env.DB.prepare(
        `UPDATE alert_outbox
         SET status = 'sending', attempts = attempts + 1, last_error = NULL
         WHERE change_id = ?
           AND subscriber_id = ?
           AND status = 'approved'
           AND NOT EXISTS (
             SELECT 1 FROM alert_deliveries d
             WHERE d.change_id = alert_outbox.change_id
               AND d.subscriber_id = alert_outbox.subscriber_id
           )`
      )
        .bind(c.id, sub.id)
        .run();

      if (Number(claimRes?.meta?.changes || 0) === 1) {
        claimed.push(c);
      } else {
        skipped++;
      }
    }

    if (claimed.length === 0) continue;

    const unsubscribeUrl = `${siteUrl}/api/alerts/unsubscribe?email=${encodeURIComponent(
      sub.email
    )}&token=${encodeURIComponent(sub.unsubscribeToken)}`;

    const subject =
      claimed.length === 1
        ? `Apprenticeship Alert: ${claimed[0].name} (${
            claimed[0].toStatus === "OPEN" ? "OPEN NOW" : "NEW DATE"
          })`
        : `Apprenticeship Alert: ${claimed.length} watched programs just updated`;

    const plainList = claimed
      .map((m) => `- ${m.name} (${m.toStatus}): ${m.url}`)
      .join("\n");

    outbound.push({
      to: sub.email,
      subject,
      unsubscribeUrl,
      text: `New apprenticeship window update:\n\n${plainList}\n\nView all: ${siteUrl}\n\nUNSUBSCRIBE & DELETE MY EMAIL:\n${unsubscribeUrl}`,
      html: buildOpeningAlertEmailHtml({ openings: claimed, siteUrl, unsubscribeUrl }),
      meta: { subscriberId: sub.id, changeIds: claimed.map((m) => m.id) },
    });
  }

  if (outbound.length === 0) {
    return { sent: 0, emailed: 0, skipped, failed: 0, enqueued: 0, gated: false, reason: "already_handled" };
  }

  // RFO2: Step 3 - Invoke sender only after rows are durably claimed as 'sending'.
  const sender = typeof options?.sendEmail === "function" ? options.sendEmail : sendEmailBatch;
  let deliveredMeta = [];
  let batchError = null;
  try {
    const result = await sender(env, outbound);
    deliveredMeta = Array.isArray(result) ? result : [];
  } catch (err) {
    batchError = String(err?.message || err || "send_failed").slice(0, 500);
  }

  const deliveredSubIds = new Set(deliveredMeta.map((m) => m?.subscriberId).filter((v) => v !== undefined));
  const finishedAt = resolveNowIso(options);
  const finalizeStmts = [];
  let sentCount = 0;
  let failedCount = 0;

  for (const msg of outbound) {
    const { subscriberId, changeIds: msgChangeIds } = msg.meta;
    if (deliveredSubIds.has(subscriberId)) {
      sentCount++;
      for (const cid of msgChangeIds) {
        finalizeStmts.push(
          env.DB.prepare(
            "INSERT OR IGNORE INTO alert_deliveries (change_id, subscriber_id, sent_at) VALUES (?, ?, ?)"
          ).bind(cid, subscriberId, finishedAt)
        );
        finalizeStmts.push(
          env.DB.prepare(
            `UPDATE alert_outbox
             SET status = 'sent', sent_at = ?, last_error = NULL
             WHERE change_id = ? AND subscriber_id = ? AND status = 'sending'`
          ).bind(finishedAt, cid, subscriberId)
        );
      }
    } else {
      failedCount++;
      const errMsg = batchError || "delivery_not_confirmed";
      for (const cid of msgChangeIds) {
        finalizeStmts.push(
          env.DB.prepare(
            `UPDATE alert_outbox
             SET status = 'failed', last_error = ?
             WHERE change_id = ? AND subscriber_id = ? AND status = 'sending'`
          ).bind(errMsg, cid, subscriberId)
        );
      }
    }
  }

  if (finalizeStmts.length > 0) {
    await env.DB.batch(finalizeStmts);
  }

  return {
    sent: sentCount,
    emailed: sentCount,
    skipped,
    failed: failedCount,
    enqueued: 0,
    gated: false,
    reason: sentCount > 0 ? "dispatched" : "delivery_failed",
  };
}

function getSourcesForShard(shardArg, onlyId) {
  if (onlyId) {
    return SOURCES.filter((s) => s.id === onlyId);
  }
  if (shardArg === "all") return SOURCES;
  const shardIdx = Number(shardArg);
  if (!Number.isInteger(shardIdx) || shardIdx < 0 || shardIdx >= TOTAL_SHARDS) {
    return SOURCES;
  }
  return SOURCES.filter((_, idx) => idx % TOTAL_SHARDS === shardIdx);
}

async function runAuditAndPersist(env, { shard = "0", onlyId = null, dryRun = false } = {}) {
  const startedAt = new Date().toISOString();
  const targetSources = getSourcesForShard(shard, onlyId);
  if (targetSources.length === 0) {
    return { ok: false, error: "No matching sources" };
  }

  const prevMap = new Map();
  if (env.DB) {
    const prevRes = await env.DB.prepare("SELECT * FROM programs").all();
    for (const r of prevRes.results || []) {
      prevMap.set(r.id, {
        status: r.status,
        confidence: r.confidence,
        evidence: r.evidence,
        matchedPhrase: r.matched_phrase,
        futureDates: parseJsonArray(r.future_dates_json),
        allDates: parseJsonArray(r.all_dates_json),
        etag: r.etag,
        lastModified: r.last_modified,
        contentHash: r.content_hash,
        consecutiveErrors: Number(r.consecutive_errors || 0),
      });
    }
  }

  // Run with small concurrency (5) to stay polite to JATC servers and fast inside Worker CPU budget
  const results = [];
  for (let i = 0; i < targetSources.length; i += 5) {
    const chunk = targetSources.slice(i, i + 5);
    const settled = await Promise.all(
      chunk.map((src) => auditPortal(src, prevMap.get(src.id) || null, { dryRun }))
    );
    results.push(...settled);
  }

  const auditedAt = new Date().toISOString();
  const sourceById = new Map(targetSources.map((s) => [s.id, s]));
  const detectedChanges = [];
  const dbStatements = [];

  let verifiedCount = 0;
  let notModifiedCount = 0;
  let fallbackCount = 0;
  let blockedCount = 0;
  let errorCount = 0;

  for (const res of results) {
    const src = sourceById.get(res.id);
    const prev = prevMap.get(res.id) || null;

    if (res.notModified) notModifiedCount++;
    if (res.confidence === "verified") verifiedCount++;
    else if (res.confidence === "blocked" || res.confidence === "js_shell") blockedCount++;
    else if (res.confidence === "error") errorCount++;
    else fallbackCount++;

    const change = diffProgramResult(src, prev, res, auditedAt);
    if (change) {
      detectedChanges.push(change);
      if (env.DB) {
        dbStatements.push(
          env.DB.prepare(
            "INSERT OR IGNORE INTO changes (id, program_id, name, local_name, trade, url, type, from_status, to_status, evidence, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(
            change.id,
            change.programId,
            change.name,
            change.local,
            change.trade,
            change.url,
            change.type,
            change.fromStatus,
            change.toStatus,
            change.evidence,
            change.detectedAt
          )
        );
      }
    }

    const consecutiveErrors =
      res.confidence === "error" || res.confidence === "blocked"
        ? (prev?.consecutiveErrors || 0) + 1
        : 0;

    if (env.DB) {
      dbStatements.push(
        env.DB.prepare(
          `INSERT INTO programs (
            id, status, confidence, evidence, matched_phrase,
            future_dates_json, all_dates_json, http_status, etag, last_modified,
            content_hash, audit_mode, last_checked_at, last_changed_at,
            consecutive_errors, error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            confidence = excluded.confidence,
            evidence = excluded.evidence,
            matched_phrase = excluded.matched_phrase,
            future_dates_json = excluded.future_dates_json,
            all_dates_json = excluded.all_dates_json,
            http_status = excluded.http_status,
            etag = excluded.etag,
            last_modified = excluded.last_modified,
            content_hash = excluded.content_hash,
            audit_mode = excluded.audit_mode,
            last_checked_at = excluded.last_checked_at,
            last_changed_at = COALESCE(excluded.last_changed_at, programs.last_changed_at),
            consecutive_errors = excluded.consecutive_errors,
            error_message = excluded.error_message`
        ).bind(
          res.id,
          res.status,
          res.confidence,
          res.evidence || "",
          res.matchedPhrase,
          JSON.stringify(res.futureDates || []),
          JSON.stringify(res.allDates || []),
          res.httpStatus,
          res.etag,
          res.lastModified,
          res.contentHash,
          res.auditMode,
          res.lastChecked,
          change ? auditedAt : null,
          consecutiveErrors,
          res.error
        )
      );
    }
  }

  if (env.DB && dbStatements.length > 0) {
    await env.DB.batch(dbStatements);
  }

  // RFO2: Enqueue detected changes into alert_outbox for human approval; never auto-send emails from audits.
  const enqueueResult = await enqueuePendingAlerts(env, detectedChanges);
  const finishedAt = new Date().toISOString();

  if (env.DB) {
    await env.DB.prepare(
      "INSERT INTO audit_runs (shard, started_at, finished_at, total_checked, verified_count, not_modified_count, fallback_count, blocked_count, error_count, changes_count, emails_sent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        onlyId ? `only:${onlyId}` : String(shard),
        startedAt,
        finishedAt,
        results.length,
        verifiedCount,
        notModifiedCount,
        fallbackCount,
        blockedCount,
        errorCount,
        detectedChanges.length,
        0
      )
      .run();
  }

  await purgeEdgeSnapshotCache(env);

  return {
    ok: true,
    shard: onlyId ? `only:${onlyId}` : String(shard),
    totalChecked: results.length,
    verifiedCount,
    notModifiedCount,
    fallbackCount,
    blockedCount,
    errorCount,
    changesCount: detectedChanges.length,
    alertsQueued: enqueueResult.enqueued,
    emailsSent: 0,
    finishedAt,
  };
}

async function handleSubscribe(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const email = String(body?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    return jsonResponse({ error: "Please enter a valid email address." }, 400);
  }

  const ipHash = await hashClientIp(request);
  const rate = await checkRateLimit(
    env,
    ipHash,
    "subscribe",
    SUBSCRIBE_RATE_LIMIT_MAX,
    SUBSCRIBE_RATE_WINDOW_MS
  );
  if (!rate.allowed) {
    return jsonResponse(
      { error: "Too many alert signup attempts. Please wait a few minutes and try again." },
      429
    );
  }

  const turnstileOk = await verifyTurnstileIfConfigured(request, body, env);
  if (!turnstileOk) {
    return jsonResponse({ error: "Verification check failed. Please try again." }, 400);
  }

  // Canonicalize & validate against live SOURCES catalog so typos or junk strings are never stored
  const validTrades = new Map(SOURCES.map((s) => [s.trade.toLowerCase(), s.trade]));
  const validRegions = new Map(SOURCES.flatMap((s) => (s.regions || []).map((r) => [r.toLowerCase(), r])));
  const validProgramIds = new Set(SOURCES.map((s) => s.id));

  const trades = Array.isArray(body?.trades)
    ? [...new Set(body.trades.map((v) => validTrades.get(String(v).trim().toLowerCase())).filter(Boolean))].slice(0, 30)
    : [];
  const regions = Array.isArray(body?.regions)
    ? [...new Set(body.regions.map((v) => validRegions.get(String(v).trim().toLowerCase())).filter(Boolean))].slice(0, 20)
    : [];
  const programs = Array.isArray(body?.programs)
    ? [...new Set(body.programs.map((v) => String(v).trim()).filter((id) => validProgramIds.has(id)))].slice(0, 50)
    : [];
  const hasSpecific = trades.length > 0 || regions.length > 0 || programs.length > 0;

  if (!env.DB) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      message: `Email alert preferences validated for ${email}. Bind DB in wrangler.jsonc to activate live daily 12:00 PM email alerts.`,
    });
  }

  const existing = await env.DB.prepare(
    "SELECT id, watch_all, trades_json, regions_json, programs_json, unsubscribe_token, subscribed_at FROM subscribers WHERE email = ?"
  )
    .bind(email)
    .first();

  // If user explicitly chose specific trades/regions/programs, allow narrowing from watchAll
  const finalWatchAll = body?.watchAll === true ? true : hasSpecific ? false : true;
  const mergedTrades = finalWatchAll
    ? []
    : [...new Set([...(existing && !existing.watch_all ? parseJsonArray(existing.trades_json) : []), ...trades])];
  const mergedRegions = finalWatchAll
    ? []
    : [...new Set([...(existing && !existing.watch_all ? parseJsonArray(existing.regions_json) : []), ...regions])];
  const mergedPrograms = finalWatchAll
    ? []
    : [...new Set([...(existing && !existing.watch_all ? parseJsonArray(existing.programs_json) : []), ...programs])];

  const token = existing?.unsubscribe_token || generateToken();
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO subscribers (email, watch_all, trades_json, regions_json, programs_json, unsubscribe_token, subscribed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       watch_all = excluded.watch_all,
       trades_json = excluded.trades_json,
       regions_json = excluded.regions_json,
       programs_json = excluded.programs_json,
       updated_at = excluded.updated_at`
  )
    .bind(
      email,
      finalWatchAll ? 1 : 0,
      JSON.stringify(mergedTrades),
      JSON.stringify(mergedRegions),
      JSON.stringify(mergedPrograms),
      token,
      existing?.subscribed_at || nowIso,
      nowIso
    )
    .run();

  const siteUrl = env.SITE_URL || "https://apprenticeshipwatch.org";
  const unsubscribeUrl = `${siteUrl}/api/alerts/unsubscribe?email=${encodeURIComponent(
    email
  )}&token=${encodeURIComponent(token)}`;
  const watchedSummary = summarizeWatchlist({
    watchAll: finalWatchAll,
    trades: mergedTrades,
    regions: mergedRegions,
    programs: mergedPrograms,
  });

  const sent = await sendEmailBatch(env, [
    {
      to: email,
      subject: "ApprenticeshipWatch: Your daily open-window email alerts are active",
      unsubscribeUrl,
      text: `Your ApprenticeshipWatch email alerts are active (${watchedSummary}). We check portals daily at 12:00 PM Pacific. No newsletters, ever.\n\nUNSUBSCRIBE & DELETE MY EMAIL:\n${unsubscribeUrl}`,
      html: buildWelcomeEmailHtml({ email, watchedSummary, siteUrl, unsubscribeUrl }),
      meta: email,
    },
  ]);
  const confirmationSent = sent.length > 0;

  return jsonResponse({
    ok: true,
    confirmationSent,
    message: confirmationSent
      ? `Email alerts active for ${watchedSummary}. Confirmation sent to ${email} with a large UNSUBSCRIBE link.`
      : `Email alerts saved for ${watchedSummary}. We will email ${email} automatically whenever a watched window opens.`,
  });
}

async function renderUnsubscribePage({ title, bodyHtml, siteUrl }) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><meta name="robots" content="noindex,nofollow" /><title>${escapeHtml(
    title
  )} - ApprenticeshipWatch</title></head>
<body style="margin:0;padding:40px 20px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dde2ea;border-radius:10px;padding:28px;">
    <h1 style="margin:0 0 12px;font-size:20px;">${escapeHtml(title)}</h1>
    ${bodyHtml}
    <p style="margin-top:20px;"><a href="${escapeHtml(
      siteUrl
    )}" style="color:#0f4c81;font-weight:600;font-size:14px;text-decoration:none;">Return to ApprenticeshipWatch</a></p>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: securityHeaders({
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "no-store",
    }),
  });
}

async function handleUnsubscribe(request, url, env) {
  const siteUrl = env.SITE_URL || "https://apprenticeshipwatch.org";
  let email = String(url.searchParams.get("email") || "").trim().toLowerCase();
  let token = String(url.searchParams.get("token") || "").trim();

  if (request.method === "GET") {
    if (!email || !token) {
      return renderUnsubscribePage({
        title: "Invalid Unsubscribe Link",
        bodyHtml:
          '<p style="margin:0;font-size:15px;line-height:1.5;color:#374151;">This unsubscribe link is missing required details.</p>',
        siteUrl,
      });
    }
    // Render POST confirmation form so corporate email link scanners cannot auto-unsubscribe users
    return renderUnsubscribePage({
      title: "Confirm Unsubscribe",
      bodyHtml: `<p style="margin:0 0 18px;font-size:15px;line-height:1.5;color:#374151;">
        Click below to permanently erase <strong>${escapeHtml(
          email
        )}</strong> and all alert preferences from ApprenticeshipWatch.
      </p>
      <form method="POST" action="/api/alerts/unsubscribe">
        <input type="hidden" name="email" value="${escapeHtml(email)}" />
        <input type="hidden" name="token" value="${escapeHtml(token)}" />
        <button type="submit" style="background:#be123c;color:#ffffff;border:none;border-radius:8px;padding:12px 20px;font-size:16px;font-weight:700;cursor:pointer;">
          UNSUBSCRIBE &amp; DELETE MY EMAIL
        </button>
      </form>`,
      siteUrl,
    });
  }

  // POST (handles both confirmation form submission and RFC 8058 List-Unsubscribe=One-Click)
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/x-www-form-urlencoded")) {
    try {
      const form = new URLSearchParams(await request.text());
      email = String(form.get("email") || email).trim().toLowerCase();
      token = String(form.get("token") || token).trim();
    } catch {}
  }

  let deleted = false;
  if (env.DB && email && token) {
    const row = await env.DB.prepare(
      "SELECT id, unsubscribe_token FROM subscribers WHERE email = ?"
    )
      .bind(email)
      .first();
    if (row && (await constantTimeEqual(row.unsubscribe_token, token))) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM alert_deliveries WHERE subscriber_id = ?").bind(row.id),
        env.DB.prepare("DELETE FROM subscribers WHERE id = ?").bind(row.id),
      ]);
      deleted = true;
    }
  }

  return renderUnsubscribePage({
    title: deleted ? "Unsubscribed & Email Deleted" : "Link Already Used or Invalid",
    bodyHtml: `<p style="margin:0;font-size:15px;line-height:1.5;color:#374151;">${
      deleted
        ? `We unsubscribed <strong>${escapeHtml(
            email
          )}</strong> and permanently erased your email address and alert preferences.`
        : "Your email is no longer subscribed, or this unsubscribe link was already used."
    }</p>`,
    siteUrl,
  });
}

async function handleAdminHealth(env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "DB binding missing" }, 500);
  const [progRes, runsRes, subCount, delivCount] = await Promise.all([
    env.DB.prepare(
      "SELECT id, status, confidence, http_status, consecutive_errors, error_message, last_checked_at FROM programs ORDER BY id ASC"
    ).all(),
    env.DB.prepare("SELECT * FROM audit_runs ORDER BY id DESC LIMIT 10").all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").first(),
  ]);

  const rows = progRes.results || [];
  const byConfidence = {};
  const needsAttention = [];
  for (const r of rows) {
    byConfidence[r.confidence] = (byConfidence[r.confidence] || 0) + 1;
    if (r.confidence !== "verified") {
      needsAttention.push({
        id: r.id,
        status: r.status,
        confidence: r.confidence,
        httpStatus: r.http_status,
        consecutiveErrors: r.consecutive_errors,
        error: r.error_message,
      });
    }
  }

  return jsonResponse({
    ok: true,
    totalSources: SOURCES.length,
    storedPrograms: rows.length,
    byConfidence,
    subscribers: Number(subCount?.n || 0),
    totalDeliveries: Number(delivCount?.n || 0),
    needsAttention,
    recentRuns: runsRes.results || [],
  });
}

async function handleAdminIngest(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }
  const incoming = Array.isArray(payload?.results) ? payload.results : [];
  if (incoming.length === 0) return jsonResponse({ error: "results array required" }, 400);

  const sourceById = new Map(SOURCES.map((s) => [s.id, s]));
  const prevRes = await env.DB.prepare("SELECT * FROM programs").all();
  const prevMap = new Map((prevRes.results || []).map((r) => [r.id, r]));

  const auditedAt = new Date().toISOString();
  const changes = [];
  const stmts = [];

  for (const r of incoming) {
    const src = sourceById.get(r.id);
    if (!src) continue;
    const prevRow = prevMap.get(r.id);
    const prevState = prevRow
      ? {
          status: prevRow.status,
          confidence: prevRow.confidence,
          contentHash: prevRow.content_hash,
        }
      : null;

    const change = diffProgramResult(src, prevState, r, auditedAt);
    if (change) {
      changes.push(change);
      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO changes (id, program_id, name, local_name, trade, url, type, from_status, to_status, evidence, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(
          change.id,
          change.programId,
          change.name,
          change.local,
          change.trade,
          change.url,
          change.type,
          change.fromStatus,
          change.toStatus,
          change.evidence,
          change.detectedAt
        )
      );
    }

    stmts.push(
      env.DB.prepare(
        `INSERT INTO programs (
          id, status, confidence, evidence, matched_phrase,
          future_dates_json, all_dates_json, http_status, etag, last_modified,
          content_hash, audit_mode, last_checked_at, last_changed_at,
          consecutive_errors, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          confidence = excluded.confidence,
          evidence = excluded.evidence,
          matched_phrase = excluded.matched_phrase,
          future_dates_json = excluded.future_dates_json,
          all_dates_json = excluded.all_dates_json,
          http_status = excluded.http_status,
          etag = excluded.etag,
          last_modified = excluded.last_modified,
          content_hash = excluded.content_hash,
          audit_mode = excluded.audit_mode,
          last_checked_at = excluded.last_checked_at,
          last_changed_at = COALESCE(excluded.last_changed_at, programs.last_changed_at),
          consecutive_errors = excluded.consecutive_errors,
          error_message = excluded.error_message`
      ).bind(
        r.id,
        r.status || src.baselineStatus || "CHECK_MANUALLY",
        r.confidence || "verified",
        r.evidence || "",
        r.matchedPhrase || null,
        JSON.stringify(r.futureDates || r.detectedDates || []),
        JSON.stringify(r.allDates || r.detectedDates || []),
        r.httpStatus ?? 200,
        r.etag || null,
        r.lastModified || null,
        r.contentHash || null,
        r.auditMode || "live",
        r.lastChecked || auditedAt,
        change ? auditedAt : null,
        0,
        r.error || null
      )
    );
  }

  if (stmts.length > 0) await env.DB.batch(stmts);
  // RFO2: Enqueue pending alerts on ingest instead of sending emails directly.
  const enqueueResult = await enqueuePendingAlerts(env, changes);
  await purgeEdgeSnapshotCache(env);

  return jsonResponse({
    ok: true,
    ingested: incoming.length,
    changesCount: changes.length,
    alertsQueued: enqueueResult.enqueued,
    emailsSent: 0,
  });
}

function handleGuidesList() {
  return jsonResponse(
    {
      site: "apprenticeshipwatch.org",
      totalGuides: GUIDES.length,
      guides: GUIDES.map((g) => ({
        slug: g.slug,
        order: g.order,
        kicker: g.kicker,
        title: g.title,
        summary: g.summary,
        audience: g.audience,
        readTimeMinutes: g.readTimeMinutes,
        lastReviewedAt: g.lastReviewedAt,
      })),
    },
    200,
    { "Cache-Control": "public, max-age=300, s-maxage=300" }
  );
}

function handleGuideDetail(slug) {
  const cleanSlug = decodeURIComponent(String(slug || "")).trim().toLowerCase();
  const guide = GUIDES.find((g) => g.slug === cleanSlug);
  if (!guide) {
    return jsonResponse({ error: "Guide not found." }, 404);
  }
  return jsonResponse(
    {
      site: "apprenticeshipwatch.org",
      guide,
    },
    200,
    { "Cache-Control": "public, max-age=300, s-maxage=300" }
  );
}

function handleInterviewQuestions(url) {
  const category = (url.searchParams.get("category") || "").trim().toLowerCase();
  const categories = [...new Set(INTERVIEW_BANK.map((q) => q.category))];
  const questions = category
    ? INTERVIEW_BANK.filter((q) => q.category.toLowerCase() === category)
    : INTERVIEW_BANK;

  return jsonResponse(
    {
      site: "apprenticeshipwatch.org",
      totalQuestions: questions.length,
      categories,
      questions,
    },
    200,
    { "Cache-Control": "public, max-age=300, s-maxage=300" }
  );
}

async function handleSubmitOutcome(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const milestone = String(body?.milestone || "").trim().toLowerCase();
  if (!ALLOWED_MILESTONES.has(milestone)) {
    return jsonResponse(
      {
        error: "Invalid milestone.",
        allowedMilestones: [...ALLOWED_MILESTONES],
      },
      400
    );
  }

  const ipHash = await hashClientIp(request);
  const rate = await checkRateLimit(
    env,
    ipHash,
    "outcome",
    PUBLIC_WRITE_RATE_LIMIT_MAX,
    SUBSCRIBE_RATE_WINDOW_MS
  );
  if (!rate.allowed) {
    return jsonResponse({ error: "Too many submissions. Please try again later." }, 429);
  }

  const validProgramIds = new Set(SOURCES.map((s) => s.id));
  const rawProgramId = String(body?.programId || "").trim();
  const programId = validProgramIds.has(rawProgramId) ? rawProgramId : "";
  const trade = String(body?.trade || "").trim().slice(0, 80);
  const county = String(body?.county || "").trim().slice(0, 60);
  const pathwayType = String(body?.pathwayType || "").trim().slice(0, 40);
  const rawChannel = String(body?.sourceChannel || "applicant").trim().toLowerCase();
  const sourceChannel = ALLOWED_ROLES.has(rawChannel) ? rawChannel : "applicant";
  const note = String(body?.note || "").trim().slice(0, 500);

  if (!env.DB) {
    return jsonResponse({ ok: true, dryRun: true, milestone }, 201);
  }

  await env.DB.prepare(
    `INSERT INTO applicant_outcomes (milestone, trade, county, pathway_type, program_id, source_channel, note, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(milestone, trade, county, pathwayType, programId, sourceChannel, note, ipHash)
    .run();

  return jsonResponse(
    {
      ok: true,
      milestone,
      message: "Thank you for sharing your milestone—this helps keep ApprenticeshipWatch free for Northern California families.",
    },
    201,
    { "Cache-Control": "no-store" }
  );
}

async function handlePublicImpact(env) {
  const snap = await getProgramsSnapshot(env);
  let subscribers = 0;
  let totalDeliveries = 0;
  const outcomesByMilestone = {};
  const outcomesByCounty = {};
  let totalOutcomes = 0;

  if (env.DB) {
    try {
      const [subRes, delivRes, msRes, countyRes] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers").first(),
        env.DB.prepare("SELECT COUNT(*) AS n FROM alert_deliveries").first(),
        env.DB.prepare(
          "SELECT milestone, COUNT(*) AS n FROM applicant_outcomes GROUP BY milestone ORDER BY n DESC"
        ).all(),
        env.DB.prepare(
          "SELECT county, COUNT(*) AS n FROM applicant_outcomes WHERE county != '' GROUP BY county ORDER BY n DESC LIMIT 12"
        ).all(),
      ]);
      subscribers = Number(subRes?.n || 0);
      totalDeliveries = Number(delivRes?.n || 0);
      for (const r of msRes.results || []) {
        const n = Number(r.n || 0);
        outcomesByMilestone[r.milestone] = n;
        totalOutcomes += n;
      }
      for (const r of countyRes.results || []) {
        outcomesByCounty[r.county] = Number(r.n || 0);
      }
    } catch {
      // Tables may not be migrated yet
    }
  }

  return jsonResponse(
    {
      ok: true,
      site: "apprenticeshipwatch.org",
      pilotRegion: "San Francisco Bay Area & Northern California",
      listings: {
        total: snap.totalPrograms,
        humanVerified: snap.humanVerifiedCount,
        byPathway: snap.byPathway,
        lastHumanVerifiedAt: snap.lastHumanVerifiedAt,
        lastAuditedAt: snap.lastAuditedAt,
      },
      guidesPublished: GUIDES.length,
      interviewQuestionsPublished: INTERVIEW_BANK.length,
      alerts: {
        activeSubscribers: subscribers,
        emailsDelivered: totalDeliveries,
      },
      applicantMilestones: {
        totalReported: totalOutcomes,
        byMilestone: outcomesByMilestone,
        byCounty: outcomesByCounty,
      },
    },
    200,
    { "Cache-Control": "public, max-age=60, s-maxage=60" }
  );
}

async function handleGuideFeedback(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const guideSlug = String(body?.guideSlug || "general").trim().toLowerCase().slice(0, 80);
  const rawRole = String(body?.role || "applicant").trim().toLowerCase();
  const role = ALLOWED_ROLES.has(rawRole) ? rawRole : "applicant";
  const helpful =
    body?.helpful === true ? 1 : body?.helpful === false ? 0 : null;
  const trippedUpBy = String(body?.trippedUpBy || "").trim().slice(0, 800);
  const suggestedProgram = String(body?.suggestedProgram || "").trim().slice(0, 200);

  if (helpful === null && !trippedUpBy && !suggestedProgram) {
    return jsonResponse(
      { error: "Provide helpful (true/false), trippedUpBy, or suggestedProgram." },
      400
    );
  }

  const ipHash = await hashClientIp(request);
  const rate = await checkRateLimit(
    env,
    ipHash,
    "feedback",
    PUBLIC_WRITE_RATE_LIMIT_MAX,
    SUBSCRIBE_RATE_WINDOW_MS
  );
  if (!rate.allowed) {
    return jsonResponse({ error: "Too many feedback submissions. Please try again later." }, 429);
  }

  if (!env.DB) {
    return jsonResponse({ ok: true, dryRun: true }, 201);
  }

  await env.DB.prepare(
    `INSERT INTO guide_feedback (guide_slug, role, helpful, tripped_up_by, suggested_program, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(guideSlug, role, helpful, trippedUpBy, suggestedProgram, ipHash)
    .run();

  return jsonResponse(
    {
      ok: true,
      message: "Thank you—your input directly shapes which Bay Area programs and guides we build next.",
    },
    201,
    { "Cache-Control": "no-store" }
  );
}

async function handleAdminVerify(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "DB binding missing" }, 500);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const programId = String(body?.programId || "").trim();
  const src = SOURCES.find((s) => s.id === programId);
  if (!src) {
    return jsonResponse({ error: `Unknown programId: ${programId}` }, 404);
  }

  const status = String(body?.status || "").trim().toUpperCase();
  if (!ALLOWED_VERIFY_STATUSES.has(status)) {
    return jsonResponse(
      { error: "Invalid status.", allowedStatuses: [...ALLOWED_VERIFY_STATUSES] },
      400
    );
  }

  const rawDateState = String(body?.dateState || "").trim().toUpperCase();
  const dateState = ALLOWED_DATE_STATES.has(rawDateState)
    ? rawDateState
    : status === "OPEN"
    ? "OPEN"
    : status === "YEAR_ROUND"
    ? "YEAR_ROUND"
    : status === "OPENING_SOON"
    ? "ANNOUNCED"
    : "UNANNOUNCED";

  const announcedWindow = String(body?.announcedWindow || "").trim().slice(0, 200);
  const verifiedBy = String(body?.verifiedBy || "Ryan O'Toole").trim().slice(0, 100);
  const verificationNotes = String(body?.verificationNotes || "").trim().slice(0, 1000);
  const sourceUrl = String(body?.sourceUrl || src.url).trim().slice(0, 300);
  const autoOverrideLocked = body?.autoOverrideLocked === false ? 0 : 1;
  const dispatchAlerts = body?.dispatchAlerts === true;
  const verifiedAt = new Date().toISOString();

  const prev = await env.DB.prepare(
    "SELECT status FROM program_verifications WHERE program_id = ?"
  )
    .bind(programId)
    .first();

  await env.DB.prepare(
    `INSERT INTO program_verifications (
      program_id, status, date_state, announced_window, verified_by, verified_at,
      verification_notes, source_url, auto_override_locked
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(program_id) DO UPDATE SET
      status = excluded.status,
      date_state = excluded.date_state,
      announced_window = excluded.announced_window,
      verified_by = excluded.verified_by,
      verified_at = excluded.verified_at,
      verification_notes = excluded.verification_notes,
      source_url = excluded.source_url,
      auto_override_locked = excluded.auto_override_locked`
  )
    .bind(
      programId,
      status,
      dateState,
      announcedWindow,
      verifiedBy,
      verifiedAt,
      verificationNotes,
      sourceUrl,
      autoOverrideLocked
    )
    .run();

  let emailsSent = 0;
  let alertResult = null;
  if (dispatchAlerts && (status === "OPEN" || status === "OPENING_SOON")) {
    const change = {
      id: `${programId}:${status}:${verifiedAt.slice(0, 10)}`,
      programId,
      name: src.name,
      local: src.local,
      trade: src.trade,
      url: sourceUrl,
      type: "STATUS_CHANGE",
      fromStatus: prev?.status || src.baselineStatus || "CLOSED",
      toStatus: status,
      evidence:
        verificationNotes ||
        announcedWindow ||
        `Human-verified ${status} by ${verifiedBy}`,
      detectedAt: verifiedAt,
    };
    await env.DB.prepare(
      "INSERT OR IGNORE INTO changes (id, program_id, name, local_name, trade, url, type, from_status, to_status, evidence, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        change.id,
        change.programId,
        change.name,
        change.local,
        change.trade,
        change.url,
        change.type,
        change.fromStatus,
        change.toStatus,
        change.evidence,
        change.detectedAt
      )
      .run();

    // RFO2: Route through approval- & kill-switch-gated outbox dispatch (enqueues pending_approval if ALERTS_ENABLED !== "true").
    alertResult = await dispatchAlertsForChanges(env, [change], {
      approved: true,
      approvedBy: verifiedBy,
    });
    emailsSent = alertResult.emailed;
  }

  await purgeEdgeSnapshotCache(env);

  return jsonResponse({
    ok: true,
    verification: {
      programId,
      status,
      dateState,
      announcedWindow,
      verifiedBy,
      verifiedAt,
      verificationNotes,
      sourceUrl,
      autoOverrideLocked: Boolean(autoOverrideLocked),
    },
    emailsSent,
    alertsGated: Boolean(alertResult?.gated),
    alertsReason: alertResult?.reason || null,
    alertsQueued: alertResult?.enqueued || 0,
  });
}

async function handleAdminPilotReport(env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "DB binding missing" }, 500);

  const [impactRes, feedbackRes, donorsRes, verificationsRes] = await Promise.all([
    handlePublicImpact(env).then((r) => r.json()),
    env.DB.prepare(
      "SELECT id, guide_slug, role, helpful, tripped_up_by, suggested_program, created_at FROM guide_feedback ORDER BY id DESC LIMIT 30"
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      "SELECT id, name, email, organization, support_type, message, created_at FROM donor_inquiries ORDER BY id DESC LIMIT 30"
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      "SELECT program_id, status, date_state, announced_window, verified_by, verified_at FROM program_verifications ORDER BY verified_at DESC"
    )
      .all()
      .catch(() => ({ results: [] })),
  ]);

  const verifiedIds = new Set((verificationsRes.results || []).map((r) => r.program_id));
  const unverifiedPilotPrograms = SOURCES.filter(
    (s) => s.isBayAreaPilot && !verifiedIds.has(s.id)
  ).map((s) => ({
    id: s.id,
    name: s.name,
    trade: s.trade,
    pathwayType: s.pathwayType || "union_jatc",
    url: s.url,
  }));

  return jsonResponse({
    ok: true,
    generatedAt: new Date().toISOString(),
    impact: impactRes,
    humanVerifications: verificationsRes.results || [],
    unverifiedPilotPrograms,
    recentGuideFeedback: feedbackRes.results || [],
    recentDonorInquiries: donorsRes.results || [],
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Canonical apex redirect for www
    if (
      url.hostname === "www.apprenticeshipwatch.org" ||
      url.hostname === "www.apprenticeshipwatch.com"
    ) {
      url.hostname = "apprenticeshipwatch.org";
      return new Response(null, {
        status: 301,
        headers: securityHeaders({ Location: url.toString() }),
      });
    }

    // Lightweight public uptime endpoint (no sensitive metrics, 60s edge cache)
    if (url.pathname === "/api/health" && request.method === "GET") {
      const snap = await getProgramsSnapshot(env);
      return jsonResponse(
        {
          ok: true,
          service: "apprenticeshipwatch",
          totalPrograms: snap.totalPrograms,
          humanVerifiedCount: snap.humanVerifiedCount,
          byPathway: snap.byPathway,
          auditMode: snap.auditMode,
          lastAuditedAt: snap.lastAuditedAt,
          lastHumanVerifiedAt: snap.lastHumanVerifiedAt,
        },
        200,
        { "Cache-Control": "public, max-age=60, s-maxage=60" }
      );
    }

    // Live D1 JSON endpoints (supports ?pathway=&trade=&region=&status=&pilot=1)
    if (
      (url.pathname === "/api/programs" || url.pathname === "/data/apprenticeships.json") &&
      request.method === "GET"
    ) {
      return serveCachedSnapshot(request, env, "programs");
    }

    if (
      (url.pathname === "/api/changes" || url.pathname === "/data/changes.json") &&
      request.method === "GET"
    ) {
      return serveCachedSnapshot(request, env, "changes");
    }

    // Pilot 1 Starter Guides & Oral-Board Practice Bank
    if (url.pathname === "/api/guides" && request.method === "GET") {
      return handleGuidesList();
    }

    if (url.pathname.startsWith("/api/guides/") && request.method === "GET") {
      return handleGuideDetail(url.pathname.slice("/api/guides/".length));
    }

    if (url.pathname === "/api/interview-questions" && request.method === "GET") {
      return handleInterviewQuestions(url);
    }

    // Pilot 1 Privacy-Safe Funder Impact & Applicant Feedback Endpoints
    if (url.pathname === "/api/outcomes" && request.method === "POST") {
      return handleSubmitOutcome(request, env);
    }

    if (url.pathname === "/api/impact" && request.method === "GET") {
      return handlePublicImpact(env);
    }

    if (url.pathname === "/api/feedback" && request.method === "POST") {
      return handleGuideFeedback(request, env);
    }

    if (url.pathname === "/api/alerts/subscribe" && request.method === "POST") {
      return handleSubscribe(request, env);
    }

    if (
      url.pathname === "/api/alerts/unsubscribe" &&
      (request.method === "GET" || request.method === "POST")
    ) {
      return handleUnsubscribe(request, url, env);
    }

    // Protected Admin Endpoints
    if (url.pathname.startsWith("/api/admin/")) {
      if (!(await isAuthorizedAdmin(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      if (url.pathname === "/api/admin/health" && request.method === "GET") {
        return handleAdminHealth(env);
      }
      if (url.pathname === "/api/admin/pilot-report" && request.method === "GET") {
        return handleAdminPilotReport(env);
      }
      if (url.pathname === "/api/admin/verify" && request.method === "POST") {
        return handleAdminVerify(request, env);
      }
      if (url.pathname === "/api/admin/audit" && request.method === "POST") {
        const shard = url.searchParams.get("shard") ?? "0";
        const onlyId = url.searchParams.get("only") || null;
        const dryRun = url.searchParams.get("dryRun") === "1";
        const res = await runAuditAndPersist(env, { shard, onlyId, dryRun });
        return jsonResponse(res);
      }
      if (url.pathname === "/api/admin/ingest" && request.method === "POST") {
        return handleAdminIngest(request, env);
      }
      return jsonResponse({ error: "Not Found" }, 404);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers: securityHeaders(assetRes.headers),
      });
    }

    return new Response("Not Found", { status: 404, headers: securityHeaders() });
  },

  async scheduled(event, env, ctx) {
    // DST-safe Pacific check:
    // - 11:55 AM Pacific -> Shard 0 (first half of portals)
    // - 12:00 PM Pacific -> Shard 1 (second half of portals)
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(event.scheduledTime));

    const ptHour = parts.find((p) => p.type === "hour")?.value;
    const ptMinute = parts.find((p) => p.type === "minute")?.value;

    let shard = null;
    if (ptHour === "11" && Number(ptMinute) >= 50) shard = "0";
    else if (ptHour === "12" && Number(ptMinute) < 15) shard = "1";
    else return;

    ctx.waitUntil(
      (async () => {
        // RFO2: Report final daily audit shard health to Healthchecks.io when configured.
        const pingUrl = env.HEALTHCHECKS_PING_URL ? String(env.HEALTHCHECKS_PING_URL).trim() : "";
        try {
          await runAuditAndPersist(env, { shard });
          if (shard === "1") {
            await pruneOldOperationalRows(env);
            if (pingUrl) {
              await fetch(pingUrl).catch(() => {});
            }
          }
        } catch (err) {
          console.error("[cron] ApprenticeshipWatch scheduled audit failed:", err);
          if (pingUrl) {
            await fetch(`${pingUrl.replace(/\/+$/, "")}/fail`).catch(() => {});
          }
        }
      })()
    );
  },
};
