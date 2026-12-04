/**
 * Shared ApprenticeshipWatch Portal Auditor & Classifier (Web-Standard ESM)
 * Runs identically in Cloudflare Workers and Node.js v20+ CLI/tests.
 */

export const FETCH_TIMEOUT_MS = 14000;
export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// High-precision global patterns (office hours like "Monday through Friday" and bare "tentative" removed)
const GLOBAL_CLOSED_PATTERNS = [
  /not\s+(currently\s+)?accepting\s+applications/i,
  /applications?\s+(are|is)\s+(currently\s+)?closed/i,
  /closed\s+until\s+further\s+notice/i,
  /application\s+window\s+(is|has)\s+closed/i,
  /no\s+longer\s+accepting\s+applications/i,
  /applications?\s+for\s+20\d{2}\s+are\s+closed/i,
  /recruitment\s+(is|has)\s+closed/i,
];

const GLOBAL_OPEN_PATTERNS = [
  /now\s+accepting\s+applications/i,
  /applications?\s+(are|is)\s+(now\s+)?open/i,
  /accepting\s+applications\s+(now|online|today)/i,
  /apply\s+online\s+now/i,
  /open\s+for\s+applications/i,
];

const GLOBAL_SOON_PATTERNS = [
  /next\s+application\s+date/i,
  /will\s+begin\s+accepting\s+applications/i,
  /upcoming\s+recruitment/i,
  /accepting\s+20\d{2}\s+apprenticeship\s+applications\s+on/i,
  /application\s+dates?\s+will\s+be\s+announced/i,
  /20\d{2}\s+application\s+windows?/i,
];

const GLOBAL_YEAR_ROUND_PATTERNS = [
  /year[\s-]round/i,
  /open\s+enrollment/i,
  /second\s+friday\s+of\s+every\s+month/i,
  /submitted\s+online\s+at\s+any\s+time/i,
  /accepts?\s+applications?\s+year[\s-]round/i,
];

const MONTH_INDEX = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WRITTEN_DATE_RE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?,?\s+)?(20\d{2})\b/gi;

const NUMERIC_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/g;

export function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;|&lsquo;|&rsquo;/gi, "'")
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, " - ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function stripHtml(html) {
  if (!html) return "";
  return decodeHtmlEntities(
    String(html)
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strips chrome (nav/header/footer) before hashing so dynamic menus, copyright years,
 * or sidebar calendars do not trigger false PAGE_UPDATED diffs every day.
 */
export function extractHashableText(html) {
  if (!html) return "";
  const withoutChrome = String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, " ")
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  const mainMatch =
    withoutChrome.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    withoutChrome.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);

  const focused = mainMatch && stripHtml(mainMatch[1]).length >= 120 ? mainMatch[1] : withoutChrome;
  return stripHtml(focused)
    .replace(/\bcopyright\s*©?\s*20\d{2}\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function sha256Hex(str, sliceLen = 16) {
  const bytes = new TextEncoder().encode(String(str || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return sliceLen ? hex.slice(0, sliceLen) : hex;
}

export function detectBlockedOrJsShell(text, statusCode) {
  if (statusCode === 403 || statusCode === 429) {
    return { kind: "blocked", reason: `HTTP ${statusCode} bot/security challenge` };
  }
  if (/vercel security checkpoint|just a moment|attention required! \| cloudflare|cf-browser-verification/i.test(text)) {
    return { kind: "blocked", reason: "Anti-bot security checkpoint" };
  }
  if (text.length < 200 || /\{\{[a-z0-9_.]+\}\}/i.test(text) || /enable javascript to run this app/i.test(text)) {
    return { kind: "js_shell", reason: "JavaScript-rendered shell with minimal static text" };
  }
  return null;
}

export function extractDatesWithMeta(text, now = new Date()) {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const all = [];
  const future = [];
  const seen = new Set();

  const record = (label, year, monthIdx, day) => {
    const clean = label.replace(/\s+/g, " ").trim();
    if (seen.has(clean)) return;
    seen.add(clean);
    all.push(clean);

    // If month-only (e.g. "March 2027"), treat end of that month as date for future check
    const effectiveDay = day || new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const ts = Date.UTC(year, monthIdx, effectiveDay);
    if (Number.isFinite(ts) && ts >= todayUtc) {
      future.push(clean);
    }
  };

  let m;
  WRITTEN_DATE_RE.lastIndex = 0;
  while ((m = WRITTEN_DATE_RE.exec(text)) !== null) {
    const mon = MONTH_INDEX[m[1].toLowerCase()];
    const startDay = m[2] ? Number(m[2]) : null;
    const endDay = m[3] ? Number(m[3]) : null;
    const year = Number(m[4]);
    if (mon !== undefined && year >= 2024 && year <= 2035) {
      // Use endDay for date ranges (e.g. "April 1-11, 2027") so mid-window ranges stay active
      record(m[0], year, mon, endDay || startDay);
    }
    if (all.length >= 12) break;
  }

  NUMERIC_DATE_RE.lastIndex = 0;
  while ((m = NUMERIC_DATE_RE.exec(text)) !== null && all.length < 12) {
    const mon = Number(m[1]) - 1;
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (year >= 2024 && year <= 2035) {
      record(m[0], year, mon, day);
    }
  }

  return {
    allDates: all.slice(0, 6),
    futureDates: future.slice(0, 6),
  };
}

function extractSnippet(text, matchIndex, matchLength) {
  const start = Math.max(0, matchIndex - 65);
  const end = Math.min(text.length, matchIndex + matchLength + 125);
  let snippet = text.slice(start, end).trim();
  if (start > 0) snippet = "..." + snippet;
  if (end < text.length) snippet = snippet + "...";
  return snippet;
}

function findFirstMatch(text, patterns) {
  for (const pat of patterns || []) {
    const regex = pat instanceof RegExp ? pat : new RegExp(pat, "i");
    const match = regex.exec(text);
    if (match) {
      return {
        matched: match[0],
        index: match.index,
        snippet: extractSnippet(text, match.index, match[0].length),
      };
    }
  }
  return null;
}

export function classifyPageText(text, source, now = new Date()) {
  const customClosed = source.closedPatterns || [];
  const customOpen = source.openPatterns || [];
  const customSoon = source.soonPatterns || [];
  const customYearRound = source.yearRoundPatterns || [];

  const { allDates, futureDates } = extractDatesWithMeta(text, now);

  // 1. Check explicit CLOSED signals first
  const closedHit =
    findFirstMatch(text, customClosed) ||
    findFirstMatch(text, GLOBAL_CLOSED_PATTERNS);

  if (closedHit) {
    // Only upgrade CLOSED -> OPENING_SOON if a soon phrase AND an actual FUTURE date exist
    const soonHit =
      findFirstMatch(text, customSoon) ||
      findFirstMatch(text, GLOBAL_SOON_PATTERNS);
    if (soonHit && futureDates.length > 0) {
      return {
        status: "OPENING_SOON",
        confidence: "verified",
        matchedPhrase: soonHit.matched,
        evidence: soonHit.snippet,
        detectedDates: futureDates,
        futureDates,
        allDates,
      };
    }
    return {
      status: "CLOSED",
      confidence: "verified",
      matchedPhrase: closedHit.matched,
      evidence: closedHit.snippet,
      detectedDates: futureDates.length ? futureDates : allDates.slice(0, 2),
      futureDates,
      allDates,
    };
  }

  // 2. Check explicit source-specific SOON patterns before generic OPEN (e.g. "2027 Application Windows")
  const customSoonHit = findFirstMatch(text, customSoon);
  if (customSoonHit) {
    return {
      status: "OPENING_SOON",
      confidence: "verified",
      matchedPhrase: customSoonHit.matched,
      evidence: customSoonHit.snippet,
      detectedDates: futureDates.length ? futureDates : allDates.slice(0, 4),
      futureDates,
      allDates,
    };
  }

  // 3. Check explicit OPEN signals
  const openHit =
    findFirstMatch(text, customOpen) ||
    findFirstMatch(text, GLOBAL_OPEN_PATTERNS);
  if (openHit) {
    return {
      status: "OPEN",
      confidence: "verified",
      matchedPhrase: openHit.matched,
      evidence: openHit.snippet,
      detectedDates: futureDates.length ? futureDates : allDates.slice(0, 4),
      futureDates,
      allDates,
    };
  }

  // 4. Check YEAR_ROUND / ongoing intake
  const yearRoundHit =
    findFirstMatch(text, customYearRound) ||
    findFirstMatch(text, GLOBAL_YEAR_ROUND_PATTERNS);
  if (yearRoundHit) {
    return {
      status: "YEAR_ROUND",
      confidence: "verified",
      matchedPhrase: yearRoundHit.matched,
      evidence: yearRoundHit.snippet,
      detectedDates: futureDates.length ? futureDates : allDates.slice(0, 4),
      futureDates,
      allDates,
    };
  }

  // 5. Check global OPENING_SOON signals (require a future date to avoid stale notices)
  const soonHit = findFirstMatch(text, GLOBAL_SOON_PATTERNS);
  if (soonHit && futureDates.length > 0) {
    return {
      status: "OPENING_SOON",
      confidence: "verified",
      matchedPhrase: soonHit.matched,
      evidence: soonHit.snippet,
      detectedDates: futureDates,
      futureDates,
      allDates,
    };
  }

  // 6. Explicit fallback (never disguised as a verified live match)
  return {
    status: source.baselineStatus || "CHECK_MANUALLY",
    confidence: "fallback",
    matchedPhrase: null,
    evidence:
      source.baselineNote ||
      "Portal reached, but no explicit open/closed banner matched. Verify official portal.",
    detectedDates: futureDates.length ? futureDates : allDates.slice(0, 3),
    futureDates,
    allDates,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function auditPortal(source, prevState = null, { dryRun = false, now = new Date() } = {}) {
  const auditedAt = now.toISOString();
  const targetUrl = source.auditUrl || source.url;

  if (dryRun) {
    const { allDates, futureDates } = extractDatesWithMeta(
      `${source.baselineNote || ""} ${source.typicalWindow || ""}`,
      now
    );
    return {
      id: source.id,
      status: source.baselineStatus || "CHECK_MANUALLY",
      confidence: "baseline",
      evidence: source.baselineNote || "",
      matchedPhrase: null,
      detectedDates: futureDates.length ? futureDates : allDates.slice(0, 4),
      futureDates,
      allDates,
      httpStatus: null,
      etag: prevState?.etag || null,
      lastModified: prevState?.lastModified || null,
      contentHash: prevState?.contentHash || null,
      auditMode: "baseline",
      notModified: false,
      lastChecked: auditedAt,
      error: null,
    };
  }

  let lastErr = null;
  let lastHttp = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const reqHeaders = {
        "User-Agent": BROWSER_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      };
      if (prevState?.etag) reqHeaders["If-None-Match"] = prevState.etag;
      if (prevState?.lastModified) reqHeaders["If-Modified-Since"] = prevState.lastModified;

      const response = await fetch(targetUrl, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: reqHeaders,
      });
      lastHttp = response.status;

      // Conditional 304 Not Modified: keep previous verified state at minimal cost
      if (response.status === 304 && prevState && prevState.status) {
        return {
          id: source.id,
          status: prevState.status,
          confidence: prevState.confidence || "verified",
          evidence: prevState.evidence || source.baselineNote || "",
          matchedPhrase: prevState.matchedPhrase || null,
          detectedDates: prevState.futureDates?.length ? prevState.futureDates : prevState.allDates || [],
          futureDates: prevState.futureDates || [],
          allDates: prevState.allDates || [],
          httpStatus: 304,
          etag: response.headers.get("etag") || prevState.etag || null,
          lastModified: response.headers.get("last-modified") || prevState.lastModified || null,
          contentHash: prevState.contentHash || null,
          auditMode: "live",
          notModified: true,
          lastChecked: auditedAt,
          error: null,
        };
      }

      const html = await response.text();
      const fullText = stripHtml(html);

      const blockCheck = detectBlockedOrJsShell(fullText, response.status);
      if (blockCheck) {
        const baselineDates = extractDatesWithMeta(
          `${source.baselineNote || ""} ${source.typicalWindow || ""}`,
          now
        );
        const preservedFuture = prevState?.futureDates?.length ? prevState.futureDates : baselineDates.futureDates;
        const preservedAll = prevState?.allDates?.length ? prevState.allDates : baselineDates.allDates;
        return {
          id: source.id,
          status: prevState?.status || source.baselineStatus || "CHECK_MANUALLY",
          confidence: blockCheck.kind,
          evidence: `${source.baselineNote} (Auto-check note: ${blockCheck.reason})`,
          matchedPhrase: null,
          detectedDates: preservedFuture.length ? preservedFuture : preservedAll.slice(0, 3),
          futureDates: preservedFuture,
          allDates: preservedAll,
          httpStatus: response.status,
          etag: prevState?.etag || null,
          lastModified: prevState?.lastModified || null,
          contentHash: prevState?.contentHash || null,
          auditMode: "fallback",
          notModified: false,
          lastChecked: auditedAt,
          error: blockCheck.reason,
        };
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const hashable = extractHashableText(html);
      const contentHash = await sha256Hex(hashable, 16);
      const cls = classifyPageText(fullText, source, now);

      return {
        id: source.id,
        status: cls.status,
        confidence: cls.confidence,
        evidence: cls.evidence,
        matchedPhrase: cls.matchedPhrase,
        detectedDates: cls.detectedDates,
        futureDates: cls.futureDates,
        allDates: cls.allDates,
        httpStatus: response.status,
        etag: response.headers.get("etag") || null,
        lastModified: response.headers.get("last-modified") || null,
        contentHash,
        auditMode: "live",
        notModified: false,
        lastChecked: auditedAt,
        error: null,
      };
    } catch (err) {
      lastErr = err;
      // Do not immediately hammer rate-limited hosts; backoff only on transient network/5xx errors
      if (attempt < 2 && lastHttp !== 429 && lastHttp !== 403) {
        await sleep(1000);
      } else {
        break;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const fallbackDates = extractDatesWithMeta(
    `${source.baselineNote || ""} ${source.typicalWindow || ""}`,
    now
  );
  return {
    id: source.id,
    status: prevState?.status || source.baselineStatus || "CHECK_MANUALLY",
    confidence: "error",
    evidence: `${source.baselineNote} (Auto-check could not reach portal: ${lastErr?.message || "network error"})`,
    matchedPhrase: null,
    detectedDates: fallbackDates.futureDates.length ? fallbackDates.futureDates : fallbackDates.allDates.slice(0, 3),
    futureDates: fallbackDates.futureDates,
    allDates: fallbackDates.allDates,
    httpStatus: lastHttp,
    etag: prevState?.etag || null,
    lastModified: prevState?.lastModified || null,
    contentHash: prevState?.contentHash || null,
    auditMode: "fallback",
    notModified: false,
    lastChecked: auditedAt,
    error: lastErr?.message || "Unknown fetch error",
  };
}

export function diffProgramResult(source, prevState, nextResult, auditedAt) {
  if (!prevState || !prevState.status) return null;
  // Never fire status-change alerts when either side is an error/blocked fallback
  const prevReliable = prevState.confidence === "verified" || prevState.confidence === "baseline";
  const nextReliable = nextResult.confidence === "verified";

  if (prevState.status !== nextResult.status && nextReliable) {
    const day = auditedAt.slice(0, 10);
    return {
      id: `${source.id}:${nextResult.status}:${day}`,
      programId: source.id,
      name: source.name,
      local: source.local,
      trade: source.trade,
      url: source.url,
      type: "STATUS_CHANGE",
      fromStatus: prevState.status,
      toStatus: nextResult.status,
      evidence: nextResult.evidence,
      detectedAt: auditedAt,
    };
  }

  if (
    prevReliable &&
    nextReliable &&
    prevState.contentHash &&
    nextResult.contentHash &&
    prevState.contentHash !== nextResult.contentHash
  ) {
    const day = auditedAt.slice(0, 10);
    return {
      id: `${source.id}:PAGE_UPDATED:${nextResult.contentHash}:${day}`,
      programId: source.id,
      name: source.name,
      local: source.local,
      trade: source.trade,
      url: source.url,
      type: "PAGE_UPDATED",
      fromStatus: prevState.status,
      toStatus: nextResult.status,
      evidence: "Official portal application text changed since the previous audit.",
      detectedAt: auditedAt,
    };
  }

  return null;
}

export function summarizePrograms(items) {
  const counts = {
    OPEN: 0,
    OPENING_SOON: 0,
    YEAR_ROUND: 0,
    CLOSED: 0,
    CHECK_MANUALLY: 0,
  };
  for (const item of items) {
    if (counts[item.status] !== undefined) counts[item.status]++;
  }
  return counts;
}
