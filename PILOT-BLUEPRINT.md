# ApprenticeshipWatch.org — Bay Area Pilot Blueprint & Buildout Spec

_Status: Planning & Donor Alignment (Do NOT auto-deploy over the `apprenticeshipwatch.org` pre-launch manifesto until Ryan approves Pilot 1 launch.)_
_Source context: Ryan's December 5, 2026 founder handoff and the tracker inventory. Follow the [implementation handoff](../ApprenticeshipWatch.org/HANDOFF.md) for staging and release._

---

## 1. Core Purpose & Founder Origin

- **Mission:** Help young people enter the skilled trades by giving anyone—without family or industry connections—the same practical timing, preparation, and insider clarity that trade families pass down informally.
- **Primary Audiences:**
  1. **Parents** asking *"My kid wants to get into the trades. Where should they start?"*
  2. **Aspiring applicants** (ages 17–30) navigating scattered union, nonunion, utility, and pre-apprenticeship pathways.
  3. **High school career counselors & workforce development organizations** needing one trustworthy Bay Area hub to share with students.
- **Founder Grounding:** Built from firsthand experience navigating Bay Area apprenticeships and working in the utility/trades industry (PG&E). Ground the guides in real applicant experience and seek review from current apprentices and program coordinators.

---

## 2. Four Product Pillars (What Pilot 1 Must Deliver)

### Pillar 1 — Find Openings (Union + Nonunion + Pre-Apprenticeships)
- **Scope:** Start tightly in the **San Francisco Bay Area** across core high-demand trades (Electrical, HVAC/Sheet Metal, Pipe/Plumbing, Construction Labor / Drywall / Utility).
- **Current coverage.** The deployed tracker covers 29 union programs. The local 36-source seed also includes nonunion and preparatory pathways. Start with approximately 20 Bay Area programs checked against their official sources, across the following categories.
  - **Union JATCs** (e.g., IBEW 6/595/302/332/617, UA 38/342/393/467, SMART 104, Cal-Nev, OE3, Carpenters CTCNC, Laborers, Drywall/Finishing).
  - **State-Approved Nonunion Programs** (e.g., WECA, ABC NorCal, PHCC — verifying official CA DIR / DAS registration).
  - **Pre-Apprenticeships & Utility Pathways** (e.g., PG&E PowerPathway, Cypress Mandela, CityBuild, Rising Sun, Tradeswomen).
- **Verification Discipline:** Every listing must display:
  - Official application link & prerequisites
  - Published date precision and current intake status. Show **Unannounced** when the sponsor has not announced a date.
  - **Last verified** date from an authorized human review of the official source.
  - Free email alerts when watched programs or trades open.

### Pillar 2 — Get Applicants Ready (Practical, Firsthand Guides)
- **Strict Editorial Rule:** Clearly separate **program-specific eligibility requirements** (verified directly from official JATC/program docs) from **general preparation advice** (study habits, test strategies, interview craft).
- **Core Guide Topics:**
  - Sealed transcripts, IDs, driver's license / DMV records, certifications
  - Aptitude exam topics & realistic study habits
  - Trade résumés (what actually matters vs. corporate fluff)
  - Oral-board interview preparation + a **practice question bank** showing applicants how to draw concrete examples from their own life (jobs, school, sports, fixing things, teamwork).

### Pillar 3 — Explain Alternate Routes & Pre-Apprenticeships
- **Math / Eligibility Workarounds (Program-Verified Only):** Document confirmed alternatives when an applicant lacks qualifying high school algebra — e.g., **Alameda County Electrical JATC (IBEW 595)** accepting the Electrical Training Alliance's **Online Tech Math** course (`https://www.595jatc.org/applicant-corner`). Always verify acceptance per program before recommending a course.
- **Pre-Apprenticeship Comparison:** Side-by-side factual comparison of Bay Area pre-apprenticeships covering eligibility, schedule/length, cost/stipend, and realistic outcomes.
  - Example: **PG&E PowerPathway** (`https://jobs.pge.com/power-pathway`) — explicitly note PG&E's official statement that *completion does not guarantee employment*.

### Pillar 4 — Keep Moving After Applying
- Explain what passing an aptitude test actually means for each specific program (ranking list, oral interview wait, expiration window, re-interview rules).
- Actionable playbook for waiting periods: how to contact participating contractors for entry-level **shop, parts-room, material handler, CW, or helper** roles to build relevant trade experience while waiting for an interview or call-up (clearly noting that hiring and apprenticeship entry depend on the employer and program).

---

## 3. Recommended Bay Area Pilot 1 Scope (Actionable Build Plan)

### A. First-Visit Experience ("The Parent Test")
- Lead with a clear **"Start Here: New to the Trades?"** guided entry answering *"My kid wants to get into the trades. Where should they start?"*:
  1. Pick a trade (plain-English day-to-day + pay/path overview)
  2. Check eligibility & alternate math routes
  3. Pick a credible study / prep resource
  4. Sign up for free open-window email alerts.

### B. First Three Priority Guides
1. **Guide 1:** *Where to Start in the Bay Area Skilled Trades (For Families, Students & Counselors)* — union vs. nonunion vs. utility pathways, realistic timelines, picking a trade.
2. **Guide 2:** *Eligibility, Alternate Math Routes & Bay Area Pre-Apprenticeships* — transcripts, verified algebra alternatives (like ETA Online Tech Math for IBEW 595), honest pre-apprenticeship comparison.
3. **Guide 3:** *Aptitude Tests, Oral-Board Interviews & How to Stay in Motion After Applying* — study habits, practice interview questions with real-life example prompts, and landing shop/parts-room/helper jobs while waiting.

### C. Planned Schema & Backend Extensions (When Building Out `ApprenticeshipWatch/`)
Reuse Cloudflare Workers and D1. Validate the extension in staging before migrating the shared production database.
- `pathway_type`: `'union_jatc' | 'nonunion_apprenticeship' | 'pre_apprenticeship' | 'utility_pathway'`
- Show the human verification date on each card. Keep reviewer identity, internal notes, and source evidence in the private audit trail.
- Store opening status and date precision independently. Give each approval a source, version, and expiry, and use it for both public listings and alerts.
- `alternate_routes_json`: program-confirmed math/eligibility alternatives (with official source URL)
- `post_test_steps_json`: program-specific next steps after passing the aptitude exam
- `applicant_outcomes` table (privacy-safe milestone check-ins for funder impact reporting)
- Static Markdown/HTML guides under `/guides/*` (pure SSR/static HTML for fast mobile load & Google/counselor sharing).

---

## 4. Funding, Fiscal Sponsorship & Impact Measurement

- **Core Principle:** Keep core guidance and open-window alerts **100% free** for applicants and families.
- **Funding Model for Pilot 1:** Pitch Bay Area companies with workforce development / community giving programs and local foundations for a **defined 3-month Bay Area pilot**.
- **Fiscal sponsorship option.** Evaluate a sponsor’s program eligibility, fee structure, and grant process before representing the arrangement to funders. Budget for development, manual verification, outreach, guide writing, and alert operations.
- **Budget drafts.** The earlier three-month pilot estimate is $12,000–$18,000. The separate 12-month founder proposal is $100,000 ($60,000 founder time, $20,000 outreach, $20,000 tools). Both are planning estimates. Confirm scope, costs, and sponsor terms before presenting either.
- **Funder Impact Metrics:**
  1. Number of human-verified Bay Area listings (union + nonunion + pre-apprenticeships) kept accurate
  2. Free email alert signups (broken down by Bay Area county & trade)
  3. High school counselors / workforce orgs adopting the Starter Guide
  4. Self-reported applicant milestones via lightweight 60-day check-in (avoided a missed deadline, completed math/transcript prerequisite, took aptitude exam, enrolled in pre-apprenticeship, or landed a helper/shop job).

---

## 5. Editorial & Credibility Guardrails (Pre-Donor Review Notes)

1. **Manifesto copy.** Replace the homepage claim about 90% cohort acceptance with the source-backed language in the [implementation handoff](../ApprenticeshipWatch.org/HANDOFF.md#1-repair-the-live-donor-path-and-homepage-copy). Attribute placement outcomes to individual programs and keep admission, job placement, and employment guarantees distinct.
2. **Employer / Conflict-of-Interest Hygiene:** Keep all utility guidance strictly based on public sources (`jobs.pge.com`, public JATC sites) and verify employer outside-activity / community-giving policies before pitching a current employer's foundation.
3. **Human verification.** Use automated checks to propose changes. A current, human-approved record drives the public status and any opening alert.
