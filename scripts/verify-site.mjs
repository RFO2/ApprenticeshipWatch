// RFO2: Minimal zero-dependency verification gate for ApprenticeshipWatch (origin/main baseline).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT, "public");

const errors = [];
function check(ok, msg) {
  if (!ok) errors.push(msg);
}

function parseJsonc(text) {
  const stripped = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*/g, (m) =>
    m.startsWith("//") ? "" : m
  );
  return JSON.parse(stripped);
}

function resolvePublicPath(urlPath) {
  const clean = decodeURIComponent(urlPath.split("#")[0].split("?")[0]);
  if (!clean || clean === "/") return path.join(PUBLIC_DIR, "index.html");
  const rel = clean.replace(/^\/+/, "").replace(/\/+$/, "");
  const candidates = [
    path.join(PUBLIC_DIR, rel),
    path.join(PUBLIC_DIR, `${rel}.html`),
    path.join(PUBLIC_DIR, rel, "index.html"),
  ];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) || null;
}

// 1. JS syntax checks
for (const rel of ["worker/index.js", "src/auditor.js"]) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, rel)], { stdio: "pipe" });
  } catch (err) {
    errors.push(`${rel} syntax failed: ${err.stderr?.toString() || err.message}`);
  }
}

// 2. wrangler.jsonc validation — workers.dev must stay disabled to match live Cloudflare state
try {
  const cfg = parseJsonc(fs.readFileSync(path.join(ROOT, "wrangler.jsonc"), "utf8"));
  check(cfg.main === "worker/index.js", `wrangler.jsonc main expected "worker/index.js", got ${cfg.main}`);
  check(cfg.assets?.directory === "./public", `wrangler.jsonc assets.directory expected "./public", got ${cfg.assets?.directory}`);
  check(cfg.workers_dev === false, `wrangler.jsonc workers_dev must remain false (got ${cfg.workers_dev})`);
  check(cfg.preview_urls === false, `wrangler.jsonc preview_urls must remain false (got ${cfg.preview_urls})`);
} catch (err) {
  errors.push(`wrangler.jsonc invalid: ${err.message}`);
}

// 3. data/sources.json validation
try {
  const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "data/sources.json"), "utf8"));
  const list = Array.isArray(sources) ? sources : sources?.programs || [];
  check(list.length > 0, "data/sources.json contains no programs");
} catch (err) {
  errors.push(`data/sources.json invalid: ${err.message}`);
}

// 4. Required public assets
for (const rel of ["index.html", "robots.txt", "sitemap.xml", "app.js", "styles.css"]) {
  const fp = path.join(PUBLIC_DIR, rel);
  check(fs.existsSync(fp) && fs.statSync(fp).size > 0, `Missing or empty public/${rel}`);
}

// 5. Internal links & no RFO2 in public HTML comments
const indexPath = path.join(PUBLIC_DIR, "index.html");
if (fs.existsSync(indexPath)) {
  const html = fs.readFileSync(indexPath, "utf8");
  for (const m of html.matchAll(/<!--([\s\S]*?)-->/g)) {
    if (/\bRFO2\b/.test(m[1])) {
      errors.push("Public HTML comment contains RFO2 in public/index.html");
    }
  }
  for (const m of html.matchAll(/\b(?:href|src)=["'](\/[^"']*)["']/g)) {
    const raw = m[1];
    if (raw.startsWith("//") || raw.startsWith("/api/") || raw.startsWith("/data/")) continue;
    check(Boolean(resolvePublicPath(raw)), `Broken internal link "${raw}" in public/index.html`);
  }
}

if (errors.length > 0) {
  console.error(`ApprenticeshipWatch infra verify FAILED (${errors.length} issue(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log("ApprenticeshipWatch infra verify PASSED (workers_dev=false enforced).");
