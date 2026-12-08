/**
 * ApprenticeshipWatch 2-Level Geographic Directory Controller
 * Level 1: San Francisco Bay Area | Greater Sacramento | Central Valley | Northern California
 * Level 2: Clean sub-area drill-down (e.g., East Bay, San Francisco, South Bay, Peninsula, North Bay)
 * Every JATC row has proposed dates in the middle and a 1-click "Get Alert" button on the right.
 */

const STATUS_META = {
  OPEN: { label: "OPEN NOW", priority: 1 },
  OPENING_SOON: { label: "UPCOMING DATE", priority: 2 },
  YEAR_ROUND: { label: "YEAR-ROUND", priority: 3 },
  CHECK_MANUALLY: { label: "CHECK SITE", priority: 4 },
  CLOSED: { label: "CLOSED", priority: 5 },
};

const BAY_AREA_REGIONS = ["San Francisco", "East Bay", "South Bay", "Peninsula", "North Bay"];

// Explicit geographic hierarchy so every region opens clean, intuitive sub-areas
const REGION_TREE = [
  {
    id: "sf-bay-area",
    name: "San Francisco Bay Area",
    shortName: "SF Bay Area",
    desc: "SF, East Bay, South Bay, Peninsula & North Bay",
    alertRegion: "San Francisco",
    match: (p) => (p.regions || []).some((r) => BAY_AREA_REGIONS.includes(r)),
    subareas: [
      {
        id: "bay-all",
        name: "All SF Bay Area",
        cities: "All 9 Bay Area Counties",
        alertRegion: "East Bay",
        match: (p) => (p.regions || []).some((r) => BAY_AREA_REGIONS.includes(r)),
      },
      {
        id: "east-bay",
        name: "East Bay",
        cities: "Alameda & Contra Costa (Martinez, Concord, San Leandro, Livermore, Pittsburg)",
        alertRegion: "East Bay",
        match: (p) => (p.regions || []).includes("East Bay"),
      },
      {
        id: "san-francisco",
        name: "San Francisco",
        cities: "San Francisco City & County",
        alertRegion: "San Francisco",
        match: (p) => (p.regions || []).includes("San Francisco"),
      },
      {
        id: "south-bay",
        name: "South Bay",
        cities: "Santa Clara County & Silicon Valley (San Jose)",
        alertRegion: "South Bay",
        match: (p) => (p.regions || []).includes("South Bay"),
      },
      {
        id: "peninsula",
        name: "Peninsula",
        cities: "San Mateo County (Burlingame, San Mateo)",
        alertRegion: "Peninsula",
        match: (p) => (p.regions || []).includes("Peninsula"),
      },
      {
        id: "north-bay",
        name: "North Bay",
        cities: "Marin, Sonoma, Solano & Napa (Santa Rosa, Vallejo, Fairfield)",
        alertRegion: "North Bay",
        match: (p) => (p.regions || []).includes("North Bay"),
      },
    ],
  },
  {
    id: "sacramento",
    name: "Greater Sacramento",
    shortName: "Sacramento",
    desc: "Sacramento, Rancho Murieta, Mather & Capital Region",
    alertRegion: "Central Valley",
    match: (p) => {
      const text = `${p.id} ${p.name} ${p.typicalWindow} ${p.applicationMethod}`.toLowerCase();
      return (
        p.id === "ibew-340-sacramento" ||
        text.includes("sacramento") ||
        text.includes("rancho murieta") ||
        text.includes("mather") ||
        (p.regions || []).includes("NorCal")
      );
    },
    subareas: [
      {
        id: "sac-all",
        name: "All Greater Sacramento",
        cities: "Sacramento, Rancho Murieta, Mather, Roseville & Capital Region",
        alertRegion: "Central Valley",
        match: (p) => {
          const text = `${p.id} ${p.name} ${p.typicalWindow} ${p.applicationMethod}`.toLowerCase();
          return (
            p.id === "ibew-340-sacramento" ||
            text.includes("sacramento") ||
            text.includes("rancho murieta") ||
            text.includes("mather") ||
            (p.regions || []).includes("NorCal")
          );
        },
      },
      {
        id: "sac-local",
        name: "Sacramento & Rancho Murieta Centers",
        cities: "IBEW 340, OE3 Training Center, SMART 104 Mather, Local 39 Sac",
        alertRegion: "Central Valley",
        match: (p) => {
          const text = `${p.id} ${p.name} ${p.typicalWindow} ${p.applicationMethod}`.toLowerCase();
          return (
            p.id === "ibew-340-sacramento" ||
            text.includes("sacramento") ||
            text.includes("rancho murieta") ||
            text.includes("mather")
          );
        },
      },
      {
        id: "sac-regional",
        name: "Multi-County Trades Serving Sacramento",
        cities: "Cal-Nev Lineman, Carpenters, DC 16, Sprinkler 669, Laborers",
        alertRegion: "NorCal",
        match: (p) => (p.regions || []).includes("NorCal"),
      },
    ],
  },
  {
    id: "central-valley",
    name: "Central Valley",
    shortName: "Central Valley",
    desc: "Modesto, Stockton, Fresno & San Joaquin Valley",
    alertRegion: "Central Valley",
    match: (p) => (p.regions || []).includes("Central Valley"),
    subareas: [
      {
        id: "cv-all",
        name: "All Central Valley",
        cities: "Modesto, Stockton, Fresno & San Joaquin Valley",
        alertRegion: "Central Valley",
        match: (p) => (p.regions || []).includes("Central Valley"),
      },
      {
        id: "cv-north",
        name: "Modesto & Stockton",
        cities: "Stanislaus, San Joaquin & North Valley (IBEW 684, SMART 104, Regional)",
        alertRegion: "Central Valley",
        match: (p) =>
          (p.regions || []).includes("Central Valley") &&
          p.id !== "ibew-340-sacramento",
      },
      {
        id: "cv-south",
        name: "Fresno & South Valley",
        cities: "Fresno, Madera & South Valley (SMART 104, Local 39, Regional)" /* RFO2: Ironworkers 155 entry replaced by Bay Area Locals 377/378 */,
        alertRegion: "Central Valley",
        match: (p) => {
          const text = `${p.id} ${p.name} ${p.typicalWindow} ${p.applicationMethod}`.toLowerCase();
          return (
            text.includes("fresno") ||
            ((p.regions || []).includes("Central Valley") && (p.regions || []).includes("NorCal"))
          );
        },
      },
    ],
  },
  {
    id: "northern-california",
    name: "Northern California",
    shortName: "Northern California",
    desc: "46-County & Statewide Programs (Lineman, OE3, SMART 104, Carpenters)",
    alertRegion: "NorCal",
    match: (p) => (p.regions || []).includes("NorCal"),
    subareas: [
      {
        id: "norcal-all",
        name: "All Multi-County NorCal Programs",
        cities: "Programs accepting applicants across 46+ Northern California counties",
        alertRegion: "NorCal",
        match: (p) => (p.regions || []).includes("NorCal"),
      },
      {
        id: "norcal-lineman",
        name: "Utility & Lineman",
        cities: "Cal-Nev Outside Power Lineman & Line Clearance Tree Trimmer",
        alertRegion: "NorCal",
        match: (p) => (p.regions || []).includes("NorCal") && p.trade === "Lineman & Utility",
      },
      {
        id: "norcal-heavy",
        name: "Heavy Equipment, Industrial & Structural",
        cities: "OE3, Boilermakers 549, Stationary Engineers 39, Carpenters, Laborers",
        alertRegion: "NorCal",
        match: (p) =>
          (p.regions || []).includes("NorCal") &&
          ["Heavy Equipment & Operating Engineers", "Boilermakers", "Stationary Engineers", "Carpenters & Millwrights", "Laborers"].includes(p.trade),
      },
    ],
  },
];

const STORAGE_KEY = "apprenticeshipwatch_prereqs_v1";

let allPrograms = [];
let selectedRegionId = "sf-bay-area";
let selectedSubareaId = "bay-all";
let selectedStatus = "ALL";
let savedChecks = loadSavedChecks();

function loadSavedChecks() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveChecks() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(savedChecks));
  } catch {
    // Ignore private browsing storage errors
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// RFO2: contact line (phone / email / address / county) shown on every program row
function renderContact(p) {
  const c = p.contact || {};
  const bits = [];
  const digits = String(c.phone || "").replace(/[^\d]/g, "");
  if (c.phone) bits.push(digits.length >= 10 ? `<a href="tel:+1${escapeHtml(digits.slice(0, 10))}">${escapeHtml(c.phone)}</a>` : escapeHtml(c.phone));
  if (c.email && /@/.test(c.email) && !/\s/.test(c.email)) bits.push(`<a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a>`);
  if (c.address) bits.push(escapeHtml(c.address));
  else if (c.county) bits.push(`${escapeHtml(c.county)} County`);
  if (p.startingWage) bits.push(`Starting wage: ${escapeHtml(p.startingWage)}`);
  return bits.length ? `<div class="row-contact">${bits.join(" &middot; ")}</div>` : "";
}

function formatLocalTime(isoString) {
  if (!isoString) return "Not audited yet";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getCurrentRegion() {
  return REGION_TREE.find((r) => r.id === selectedRegionId) || REGION_TREE[0];
}

function getCurrentSubarea() {
  const reg = getCurrentRegion();
  return reg.subareas.find((s) => s.id === selectedSubareaId) || reg.subareas[0];
}

function renderRegionGrid() {
  const grid = document.getElementById("regionGrid");
  grid.innerHTML = REGION_TREE.map((reg) => {
    const matches = allPrograms.filter(reg.match);
    const activeCount = matches.filter((p) => p.status === "OPEN" || p.status === "OPENING_SOON").length;
    const isActive = reg.id === selectedRegionId;
    return `<button class="region-card ${isActive ? "active" : ""}" data-region-id="${escapeHtml(reg.id)}" type="button" role="tab" aria-selected="${isActive}">
      <div class="region-card-top">
        <span class="region-name">${escapeHtml(reg.name)}</span>
        <span class="region-count">${matches.length}</span>
      </div>
      <div class="region-desc">${escapeHtml(reg.desc)}</div>
      ${activeCount > 0 ? `<div class="region-open-tag">${activeCount} open or dated</div>` : ""}
    </button>`;
  }).join("");
}

function renderSubareaPills() {
  const reg = getCurrentRegion();
  document.getElementById("subareaLabel").textContent = `2. Sub-Area in ${reg.name}`;

  const container = document.getElementById("subareaPills");
  container.innerHTML = reg.subareas
    .map((sub) => {
      const count = allPrograms.filter(sub.match).length;
      const isActive = sub.id === selectedSubareaId;
      return `<button class="subarea-pill ${isActive ? "active" : ""}" data-subarea-id="${escapeHtml(sub.id)}" type="button" role="tab" aria-selected="${isActive}">
        <span>${escapeHtml(sub.name)}</span>
        <span class="sub-count">${count}</span>
      </button>`;
    })
    .join("");
}

function renderChanges(changeData) {
  const panel = document.getElementById("changesPanel");
  const list = document.getElementById("changesList");
  const pill = document.getElementById("changesCountPill");

  const recent = (changeData?.changes || []).slice(0, 6);
  if (recent.length === 0) {
    panel.classList.add("hidden");
    return;
  }

  panel.classList.remove("hidden");
  pill.textContent = `${recent.length} update${recent.length === 1 ? "" : "s"}`;
  list.innerHTML = recent
    .map((c) => {
      const detail =
        c.type === "STATUS_CHANGE"
          ? `<strong>${escapeHtml(c.fromStatus)} -&gt; ${escapeHtml(c.toStatus)}</strong>`
          : `Portal text updated (${escapeHtml(c.toStatus)})`;
      return `<li>
        <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)}</a>:
        ${detail}
      </li>`;
    })
    .join("");
}

function renderStatusCounts(areaPrograms) {
  const counts = { ALL: areaPrograms.length, OPEN: 0, OPENING_SOON: 0, YEAR_ROUND: 0, CLOSED: 0, CHECK_MANUALLY: 0 };
  for (const p of areaPrograms) {
    if (counts[p.status] !== undefined) counts[p.status]++;
  }
  document.getElementById("tabAll").textContent = counts.ALL;
  document.getElementById("tabOpen").textContent = counts.OPEN;
  document.getElementById("tabSoon").textContent = counts.OPENING_SOON;
  document.getElementById("tabYear").textContent = counts.YEAR_ROUND;
  document.getElementById("tabClosed").textContent = counts.CLOSED;
  document.getElementById("tabCheck").textContent = counts.CHECK_MANUALLY;
}

function renderBoard() {
  const reg = getCurrentRegion();
  const sub = getCurrentSubarea();
  const areaPrograms = allPrograms.filter(sub.match);
  renderStatusCounts(areaPrograms);

  document.getElementById("areaBreadcrumb").textContent =
    sub.name.startsWith("All ") ? reg.name : `${reg.name}  >  ${sub.name}`;
  document.getElementById("selectedAreaTitle").textContent = `${sub.name} JATCs`;
  document.getElementById("selectedAreaSub").textContent = sub.cities;

  const areaAlertBtn = document.getElementById("selectedAreaAlertBtn");
  areaAlertBtn.textContent = `Get Alert for ${sub.name}`;

  const q = document.getElementById("searchInput").value.trim().toLowerCase();
  const trade = document.getElementById("tradeFilter").value;

  const filtered = areaPrograms
    .filter((p) => {
      if (selectedStatus !== "ALL" && p.status !== selectedStatus) return false;
      if (trade !== "ALL" && p.trade !== trade) return false;
      if (q) {
        const hay = [
          p.name,
          p.local,
          p.trade,
          p.subtrade,
          p.typicalWindow,
          p.applicationMethod,
          p.evidence,
          ...(p.regions || []),
          ...(p.prerequisites || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pa = STATUS_META[a.status]?.priority ?? 9;
      const pb = STATUS_META[b.status]?.priority ?? 9;
      if (pa !== pb) return pa - pb;
      return a.trade.localeCompare(b.trade) || a.name.localeCompare(b.name);
    });

  document.getElementById("resultsCount").textContent = `${filtered.length} JATC${filtered.length === 1 ? "" : "s"}`;

  const container = document.getElementById("jatcList");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="loading-row">No JATCs match those filters in ${escapeHtml(sub.name)}. Click Reset to view all programs in this area.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((p) => {
      const meta = STATUS_META[p.status] || { label: p.status };
      const dateChips = (p.detectedDates || [])
        .map((d) => `<span class="date-chip">${escapeHtml(d)}</span>`)
        .join("");

      const prereqs = p.prerequisites || [];
      const doneCount = prereqs.filter((_, idx) => savedChecks[`${p.id}:${idx}`]).length;
      const prereqHtml = prereqs
        .map((req, idx) => {
          const key = `${p.id}:${idx}`;
          const checked = Boolean(savedChecks[key]);
          return `<li>
            <label>
              <input type="checkbox" data-prereq-key="${escapeHtml(key)}" ${checked ? "checked" : ""} />
              <span class="${checked ? "prereq-done" : ""}">${escapeHtml(req)}</span>
            </label>
          </li>`;
        })
        .join("");

      return `<div class="jatc-row">
        <div class="row-main">
          <div class="row-title-line">
            <span class="badge badge-${escapeHtml(p.status)}">${escapeHtml(meta.label)}</span>
            <a class="row-title" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)}</a>
          </div>
          <div class="row-meta">${escapeHtml(p.trade)} &middot; ${escapeHtml(p.subtrade)}</div>
          ${renderContact(p)}
          <details class="prereq-inline">
            <summary>Prerequisites (${doneCount}/${prereqs.length} ready)</summary>
            <ul>${prereqHtml}</ul>
          </details>
        </div>

        <div class="row-dates">
          ${dateChips ? `<div class="date-chips-wrap">${dateChips}</div>` : ""}
          ${p.announcedWindow ? `<div class="window-text"><strong>${escapeHtml(p.announcedWindow)}</strong></div>` : ""}
          <div class="window-text">${escapeHtml(p.typicalWindow)}</div>
          <div class="apply-method">${escapeHtml(p.applicationMethod)}</div>
        </div>

        <div class="row-actions">
          <a class="btn-portal" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">Official Site -&gt;</a>
          <button class="btn-row-alert" type="button" data-alert-program-id="${escapeHtml(p.id)}" data-alert-program-name="${escapeHtml(p.name)}">
            Get Alert
          </button>
        </div>
      </div>`;
    })
    .join("");
}

function populateTradeFilter(programs) {
  const select = document.getElementById("tradeFilter");
  const trades = [...new Set(programs.map((p) => p.trade))].sort();
  select.innerHTML = `<option value="ALL">All Trades</option>`;
  for (const t of trades) {
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    select.appendChild(opt);
  }
}

function populateAlertScopeOptions() {
  const select = document.getElementById("alertScopeSelect");
  select.innerHTML = `<option value="ALL">All SF Bay Area &amp; Northern California JATCs</option>`;
  ["East Bay", "San Francisco", "South Bay", "Peninsula", "North Bay", "Central Valley", "NorCal"].forEach((r) => {
    const opt = document.createElement("option");
    opt.value = `REGION:${r}`;
    opt.textContent = `Area: ${r}`;
    select.appendChild(opt);
  });
}

function openAlertModal({ programId = "", programName = "", region = "", regionLabel = "" } = {}) {
  const backdrop = document.getElementById("alertModalBackdrop");
  const kicker = document.getElementById("alertModalKicker");
  const title = document.getElementById("alertModalTitle");
  const subtitle = document.getElementById("alertModalSubtitle");
  const hiddenProgram = document.getElementById("alertProgramId");
  const hiddenRegion = document.getElementById("alertRegionValue");
  const scopeBox = document.getElementById("alertScopeBox");
  const scopeSelect = document.getElementById("alertScopeSelect");
  const feedback = document.getElementById("alertFormFeedback");

  hiddenProgram.value = programId;
  hiddenRegion.value = region;
  feedback.className = "modal-feedback hidden";
  feedback.textContent = "";

  if (programId) {
    kicker.textContent = "JATC EMAIL ALERT";
    title.textContent = programName;
    subtitle.textContent = "We will email you at 12:00 PM Pacific the day this JATC opens or posts new dates.";
    scopeBox.classList.add("hidden");
  } else if (region) {
    kicker.textContent = "AREA EMAIL ALERT";
    title.textContent = regionLabel || `All ${region} Openings`;
    subtitle.textContent = `Get emailed at 12:00 PM Pacific whenever any JATC in ${regionLabel || region} opens or posts new dates.`;
    scopeBox.classList.add("hidden");
  } else {
    kicker.textContent = "FREE EMAIL ALERTS";
    title.textContent = "Get Open-Window Email Alerts";
    subtitle.textContent = "Choose a region or watch all 29 SF Bay Area & Northern California JATCs daily.";
    scopeSelect.value = "ALL";
    scopeBox.classList.remove("hidden");
  }

  backdrop.classList.remove("hidden");
  document.getElementById("alertEmail").focus();
}

function closeAlertModal() {
  document.getElementById("alertModalBackdrop").classList.add("hidden");
}

async function handleAlertFormSubmit(event) {
  event.preventDefault();
  const email = document.getElementById("alertEmail").value.trim();
  const programId = document.getElementById("alertProgramId").value.trim();
  const regionVal = document.getElementById("alertRegionValue").value.trim();
  const scopeVal = document.getElementById("alertScopeSelect").value;
  const submitBtn = document.getElementById("alertSubmitBtn");
  const feedback = document.getElementById("alertFormFeedback");

  let regions = [];
  let watchAll = false;
  if (programId) {
    watchAll = false;
  } else if (regionVal && regionVal !== "ALL") {
    regions = [regionVal];
  } else if (scopeVal.startsWith("REGION:")) {
    regions = [scopeVal.replace("REGION:", "")];
  } else {
    watchAll = true;
  }

  const payload = {
    email,
    watchAll,
    regions,
    trades: [],
    programs: programId ? [programId] : [],
  };

  submitBtn.disabled = true;
  submitBtn.textContent = "Activating...";
  feedback.className = "modal-feedback hidden";

  try {
    const res = await fetch("/api/alerts/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error("Run via Cloudflare Worker (`npx wrangler dev` or `npx wrangler deploy`) to activate live email alerts.");
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not save alert.");
    feedback.className = "modal-feedback success";
    feedback.textContent = data.message || "Email alert activated.";
  } catch (err) {
    feedback.className = "modal-feedback error";
    feedback.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Activate Free Email Alert";
  }
}

function bindEvents() {
  document.getElementById("regionGrid").addEventListener("click", (event) => {
    const card = event.target.closest("button[data-region-id]");
    if (!card) return;
    selectedRegionId = card.getAttribute("data-region-id") || "sf-bay-area";
    const reg = getCurrentRegion();
    selectedSubareaId = reg.subareas[0].id;
    selectedStatus = "ALL";
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-status") === "ALL"));
    renderRegionGrid();
    renderSubareaPills();
    renderBoard();
  });

  document.getElementById("subareaPills").addEventListener("click", (event) => {
    const pill = event.target.closest("button[data-subarea-id]");
    if (!pill) return;
    selectedSubareaId = pill.getAttribute("data-subarea-id") || getCurrentRegion().subareas[0].id;
    selectedStatus = "ALL";
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-status") === "ALL"));
    renderSubareaPills();
    renderBoard();
  });

  document.getElementById("statusTabs").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-status]");
    if (!btn) return;
    selectedStatus = btn.getAttribute("data-status") || "ALL";
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderBoard();
  });

  document.getElementById("searchInput").addEventListener("input", renderBoard);
  document.getElementById("tradeFilter").addEventListener("change", renderBoard);

  document.getElementById("resetFiltersBtn").addEventListener("click", () => {
    document.getElementById("searchInput").value = "";
    document.getElementById("tradeFilter").value = "ALL";
    selectedStatus = "ALL";
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-status") === "ALL"));
    renderBoard();
  });

  document.getElementById("jatcList").addEventListener("change", (event) => {
    const cb = event.target;
    if (cb.matches("input[type='checkbox'][data-prereq-key]")) {
      const key = cb.getAttribute("data-prereq-key");
      savedChecks[key] = cb.checked;
      saveChecks();
      const span = cb.nextElementSibling;
      if (span) span.classList.toggle("prereq-done", cb.checked);
      const details = cb.closest("details");
      if (details) {
        const total = details.querySelectorAll("input[type='checkbox']").length;
        const done = details.querySelectorAll("input[type='checkbox']:checked").length;
        const summary = details.querySelector("summary");
        if (summary) summary.textContent = `Prerequisites (${done}/${total} ready)`;
      }
    }
  });

  document.getElementById("jatcList").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-alert-program-id]");
    if (btn) {
      openAlertModal({
        programId: btn.getAttribute("data-alert-program-id") || "",
        programName: btn.getAttribute("data-alert-program-name") || "",
      });
    }
  });

  document.getElementById("selectedAreaAlertBtn").addEventListener("click", () => {
    const sub = getCurrentSubarea();
    openAlertModal({ region: sub.alertRegion, regionLabel: sub.name });
  });
  document.getElementById("openGlobalAlertBtn").addEventListener("click", () => openAlertModal());
  document.getElementById("closeAlertModalBtn").addEventListener("click", closeAlertModal);
  document.getElementById("alertModalBackdrop").addEventListener("click", (event) => {
    if (event.target.id === "alertModalBackdrop") closeAlertModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAlertModal();
  });
  document.getElementById("alertSignupForm").addEventListener("submit", handleAlertFormSubmit);
}

async function init() {
  bindEvents();
  populateAlertScopeOptions();
  try {
    const [dataRes, changesRes] = await Promise.all([
      fetch("data/apprenticeships.json", { cache: "no-store" }),
      fetch("data/changes.json", { cache: "no-store" }).catch(() => null),
    ]);
    if (!dataRes.ok) throw new Error(`HTTP ${dataRes.status}`);

    const data = await dataRes.json();
    const changeData = changesRes && changesRes.ok ? await changesRes.json() : null;

    allPrograms = data.programs || [];
    document.getElementById("lastAudited").textContent = formatLocalTime(data.lastAuditedAt);
    populateTradeFilter(allPrograms);
    renderChanges(changeData);
    renderRegionGrid();
    renderSubareaPills();
    renderBoard();
  } catch (err) {
    document.getElementById("jatcList").innerHTML = `<div class="loading-row">Unable to load data: ${escapeHtml(err.message)}</div>`;
  }
}

init();
