# ShasthoGrid — Hackathon Submission Package

**Hackathon:** *Agents that act. Systems that answer.* (`accountable-agents.devpost.com` / `studentchakra.com/hackathons/2`)  
**Recommended Tracks:** *Public Life & Access* (primary) · *Community & Operations* (secondary)  
**Source Repository:** `https://github.com/lamu143/ShasthoGrid`

---

## 1. Problem Statement & Solution Overview

Bangladesh's frontline healthcare faces two coupled operational failures:
1. **Antibiotic misuse:** 92.4% of surveyed community pharmacy staff dispense antibiotics without a prescription (`PMC12778233`), accelerating antimicrobial resistance while clinics run out of WHO Access-group stock.
2. **Critical-care referral delays:** ~50% of public ICU beds sit unstaffed (`New Age, Apr 2026`), and 74.5% of maternal/perinatal deaths in LMIC cohorts involve 2+ hospital referrals (`J Glob Health 2026`), often because ambulances arrive at hospitals lacking a staffed ICU, ventilator, or compatible blood — or two dispatchers double-book the last bed.

**ShasthoGrid** unifies **RxSolve** (offline-capable WHO AWaRe antibiotic stewardship) and **CareMatch / LockStep** (constraint-based ICU, ventilator, and ABO/Rh blood co-dispatch) into an accountable decision-and-action system. Every AI step is bounded, de-identified, and verified by deterministic solvers; every clinical and reservation action is RBAC-gated, audited, and reversible.

---

## 2. Decision Map (4 Typed, Inspectable Decisions)

| # | Decision | Input Schema → Output Type | Engine Used | Why This Approach Was Selected |
|---|---|---|---|---|
| **1** | **Unstructured Note → Structured Clinical Intake** (`POST /api/v1/copilot/triage-assist`) | `CopilotIn` (`note: str`, `incident_lat`, `incident_lon`) → `Extraction` (Pydantic-bounded vitals, specialty, blood group/units, `missing_vitals`, `guard_rejected_fields`) | **Hybrid: PII Scrub + Prompt-Guard + LLM (`Groq → Gemini`) + Deterministic EN/BN/Banglish Parser** | Natural-language triage notes mix English, Bangla, and Banglish. An LLM handles phrasing variability, while deterministic regex/negation rules fill `null`s and reject any number not literally present in the source note (`guard_against_invented_numbers`). |
| **2** | **Patient Acuity & Blood Compatibility** (`POST /api/v1/pulsescore/news2`, `GET /api/v1/pulsescore/blood-compatibility/{group}`) | `News2In` (7 physiological parameters) → `News2Out` (`score: 0..20`, `acuity`, `scale`); `BloodGroup` → compatible donor groups | **Deterministic Clinical Rules** (`backend/app/services/pulsescore.py`) | Physiological scoring (RCP NEWS2 Scales 1 & 2) and the 8×8 ABO/Rh compatibility matrix are standardized medical rules where probabilistic/LLM inference is unsafe and unnecessary. |
| **3** | **Hospital + Blood Co-Dispatch & Antibiotic Regimen** (`POST /api/v1/carematch/optimize`, `POST /api/v1/optimize`) | `FacilitySnapshot[]` + `CareRequest` → `CareMatchOut` (`OPTIMAL` / `INFEASIBLE` + `ConflictProofOut` exact MUS cores & repairs); `OptimizeRequestSpec` → `SolverResult` (`ACCESS` / `WATCH` / `RESERVE` / `NO_ANTIBIOTIC`) | **OR-Tools CP-SAT Constraint Solver** (`carematch.py`, `aware_cpsat.py`) | Multi-constraint medical allocation (staffed beds, ventilators, specialties, ABO/Rh blood, public/private tier, ETA, FEFO expiry) requires exact optimality, provable infeasibility (`sufficient_assumptions_for_infeasibility` + exact MUS enumeration), and hard clinical safety invariants (`C_ICU`, `C_VENT`, `C_SPEC`, `C_BLOOD` are never relaxed). |
| **4** | **Atomic Bed, Ventilator & Blood Reservation + Sync Conflict Merge** (`POST /api/v1/reservations`, `POST /api/v1/sync/resolve`) | `ReservationCreateIn` + `Idempotency-Key` → `ReservationOut` (`201 HELD` or `409 Conflict`); `SyncResolveIn` → server-authoritative conflict resolution | **PostgreSQL Transactional Row Locks (`FOR UPDATE`) + Advisory Locks + DB `CHECK`s** (`services/lockstep.py`, `services/sync_service.py`) | Under concurrent dispatch traffic, only ACID transactions with deterministic global lock ordering (`reservations → hospital_resources → blood_inventories`, sorted by `id`) and `pg_advisory_xact_lock` idempotency guarantee zero double-bookings. |

---

## 3. Accountability Layer

### Data Sources & System State
- **Capacity Provenance (`data_source` + `reported_at`):** Every hospital resource and blood unit count is tagged `SEED_DEMO`, `STAFF` (FacilityDesk UI), or `FEED` (`POST /api/v1/feed/v1/capacity` with scoped SHA-256 `sgf_` keys).
- **Freshness Classification:** `LIVE` (`<= 6h`), `STALE` (`> 6h`, penalized by CareMatch and surfaced in `stale_facilities`), and `DEMO` (`SEED_DEMO`).
- **Production Demo Gate (`ALLOW_DEMO_DATA_IN_PRODUCTION`):** In non-dev/test environments, CareMatch excludes `DEMO` facilities and returns `503 DEMO_DATA_BLOCKED_IN_PRODUCTION` if no live-reported facilities exist.
- **Guideline Provenance:** `AwareGuideline` stores `source_document`, `rule_version`, `effective_date`, and `review_status`.

### Permissions & Access Controls
- **7 RBAC Roles:** `dispenser`, `pharmacist`, `auditor`, `admin`, `dispatcher`, `hospital_admin`, `blood_bank_officer`.
- **Tenant & Facility Isolation:** `enforce_clinic_scope` and `enforce_facility_scope` isolate patient, dispense, triage, reservation, Copilot session, and facility mutations; cross-tenant attempts return `403`/`404` and write `*_DENIED` / `FACILITY_SCOPE_VIOLATION` entries to `audit_logs`.
- **Rate Limiting & Redis Unavailability:** Per-IP strict buckets protect login, PIN verify, feed ingestion, Copilot, LockStep reservations, and RaceLab; when `RATE_LIMIT_FAIL_CLOSED_ON_SENSITIVE=true` and Redis is unreachable, sensitive routes fail closed with `503 RATE_LIMITER_UNAVAILABLE` (otherwise tagging `X-RateLimit-Status: degraded`).

### Confidence Thresholds, Human Intervention & Escalation
- **Missing Vitals & Guard Rejections:** Copilot never imputes missing vitals; `missing_vitals` and `guard_rejected_fields` are returned to the dispatcher alongside `requires_human_approval: True`.
- **Pharmacist Escalation Gate:** `WATCH` and `RESERVE` antibiotic regimens cannot be dispensed directly by a dispenser; they enter `PENDING_APPROVAL` and require pharmacist review/approval.
- **No-AI Fallback:** If Groq/Gemini keys are absent, fail, or fail hallucination/PII checks, Copilot and Steward Agent fall back deterministically (`DETERMINISTIC_FALLBACK_CARDS`).

### Recovery & Undo Mechanisms
- **Reservation Cancellation & Expiry Sweeper:** Any `HELD` / `CONFIRMED` / `EN_ROUTE` reservation can be transitioned to `CANCELLED` (atomically restoring ICU, ventilator, and blood stock), and the background LockStep sweeper (`FOR UPDATE SKIP LOCKED`, every 30s) expires timed-out holds automatically.
- **Dispense Voiding:** `POST /api/v1/dispenses/{id}/void` transitions a dispense to `VOIDED` and restores batch inventory.
- **Offline Sync Conflict Workbench:** HTTP `409` stock/version conflicts in `SyncSafe` never silently overwrite; users resolve explicitly (`KEEP_SERVER`, `RETRY_WITH_SERVER_VERSION`, or `DISCARD`).

---

## 4. Testing Evidence

Full automated verification results on the current codebase:
- **Backend (`pytest`):** `174 passed in 23.30s` (`backend/tests/`).
- **Frontend (`tsc --noEmit && npm run lint && npm run build`):** `0` TypeScript errors, `0` ESLint errors/warnings, `23/23` Next.js routes built.
- **WCAG 2.2 AA & Layout E2E (`frontend/tests/e2e/wcag22_routes.spec.ts`):** `2 passed (29.6s)` across all 9 primary routes (`wcag22aa`, zero critical/serious Axe violations, zero horizontal overflow at `390×844` and `1440×900`).

### 12+ Representative Test Cases (Including 6 Failure-Oriented Cases)

| # | Test Case (File :: Function) | Type | What It Verifies |
|---|---|---|---|
| 1 | `test_critical_care.py :: test_farmgate_infeasible_returns_exact_mus_and_split_repair` | Core + Failure | Farmgate obstetric emergency returns exact MUS cores (`[ICU, BLOOD, PUBLIC, ETA]`, `[VENT, BLOOD, PUBLIC, ETA]`) and valid split co-dispatch repair without relaxing safety rules. |
| 2 | `test_lockstep.py :: test_25_concurrent_requests_for_the_final_bed` | Failure / Concurrency | 25 simultaneous HTTP reservation requests for 1 ICU bed yield `1×201`, `24×409`, `0` beds left, and `0` double bookings. |
| 3 | `test_lockstep.py :: test_opposing_split_dispatches_never_deadlock` | Concurrency | 10 opposing cross-facility bed+blood dispatches complete deadlock-free under global lock ordering. |
| 4 | `test_lockstep.py :: test_idempotent_replay_and_payload_tamper_409` | Failure / Recovery | Replaying the same `Idempotency-Key` returns `X-Idempotent-Replay: true`; tampering payload returns `409 IDEMPOTENCY_KEY_CONFLICT`. |
| 5 | `test_lockstep.py :: test_sweeper_releases_expired_holds` | Recovery | Expired `HELD` reservations are transitioned to `EXPIRED` and bed/blood counts are restored. |
| 6 | `test_copilot.py :: test_copilot_blocks_prompt_injection` | Failure / Security | Prompt-injection instructions in triage notes are blocked with `422 PROMPT_INJECTION_BLOCKED`. |
| 7 | `test_copilot.py :: test_copilot_scrubs_identifiers_before_storing` | Privacy | Phone numbers, NIDs, and patient names are scrubbed before `AgentSession.redacted_note` persistence. |
| 8 | `test_steward_agent.py :: test_hallucination_guard_allows_only_solver_approved_drugs` | Failure / AI Safety | Counseling mentioning any antibiotic outside the CP-SAT solver output is rejected and replaced with deterministic fallback. |
| 9 | `test_security_hardening.py :: test_cross_clinic_admin_auditor_cannot_read_other_clinic_carematch_reservations_or_copilot` | Failure / AuthZ | Cross-clinic `admin` and `auditor` requests to `/carematch/{id}`, `/reservations/{id}`, and `/copilot/sessions/{id}` return `404`. |
| 10 | `test_security_hardening.py :: test_production_demo_gate_and_guideline_provenance` | Safety Gate | Production CareMatch blocks simulated `SEED_DEMO` facilities with `503 DEMO_DATA_BLOCKED_IN_PRODUCTION` when `ALLOW_DEMO_DATA_IN_PRODUCTION=false`. |
| 11 | `test_telemetry_lakehouse.py :: test_telemetry_readiness_and_rate_limit_fail_closed` | Failure / Ops | Redis outage triggers `X-RateLimit-Status: degraded` by default and `503 RATE_LIMITER_UNAVAILABLE` when `RATE_LIMIT_FAIL_CLOSED_ON_SENSITIVE=true`. |
| 12 | `wcag22_routes.spec.ts` (Playwright + Axe) | Accessibility | All 9 primary routes pass WCAG 2.2 AA (`critical`/`serious` = 0) at `390×844` and `1440×900`. |

### Recorded Example: Catching & Overriding an Incorrect AI Decision
In `backend/tests/test_copilot.py :: test_copilot_uses_llm_but_guards_invented_numbers`:
1. **Input:** Farmgate obstetric emergency note (`FARMGATE_EN`: `BP 84`, `SpO2 89`).
2. **Incorrect AI Output:** The mocked LLM (`fake-model`) hallucinates normal vitals (`spo2: 99`, `systolic_bp: 120`), which would falsely suppress the NEWS2 emergency score.
3. **System Interception:** `guard_against_invented_numbers` verifies every numeric field against numbers literally present in the scrubbed note, rejects `{"spo2", "systolic_bp"}`, records `guard_rejected_fields: ["spo2", "systolic_bp"]` in the tool trace, and restores `systolic_bp = 84` and `spo2 = 89` from the deterministic parser — preserving the true high-acuity dispatch recommendation and `requires_human_approval: true`.

---

## 5. Team & Submission Checklist (`studentchakra.com/hackathons/2`)

- **Technologies Used:** FastAPI, Python 3.12, SQLAlchemy Async, PostgreSQL 16, Alembic, Redis / Upstash, OR-Tools CP-SAT, Next.js 16, React 19, TypeScript, Tailwind CSS, Serwist PWA, Dexie (IndexedDB), MapLibre GL, Groq / Gemini APIs, Playwright + Axe.
- **Team Members:** *[Fill in your student team member names, university, and roles before submitting on StudentChakra]*
- **Live Deployment Link:** *[Deploy via `render.yaml` + Vercel or record local full-stack walkthrough if submitting prototype]*
- **Recorded Demo Video:** *[Record 2–4 min walkthrough covering `/dispatch` Farmgate ConflictProof + LockStep hold, Copilot hallucination/injection guard, `/race-lab`, and `/dashboard/analytics` — see `video/` Remotion assets for reference]*
