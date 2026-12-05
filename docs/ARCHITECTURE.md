## Phase 04.1 approved multi-provider gateway - 4 December 2026

The existing AIProvider boundary now routes through a universal registry, eligibility policies, bounded failover and process-local circuits. Gemini/Cloudflare keep native transports; Groq/OpenRouter/DeepSeek/xAI/local share the OpenAI-compatible transport. Explicit Mock remains separate. Durable academic workflow admission, source guards and final write transactions remain authoritative. Administrator provider operations and explicit synthetic diagnostics extend the existing role shell. Safe provider-attempt metadata extends the ledger without exposing academic conversations to administrators. Read AI_PROVIDER_GATEWAY.md and PROVIDER_FAILOVER.md. Latest verification is blocked by automatic review and the user's explicit keep-blocked decision; no full Phase 04.1 acceptance or Phase 05 start is claimed.

## Phase 04 architecture extension - 4 December 2026

Existing React/Vite, TanStack Query, Express, Firebase Auth/Firestore and deterministic Twin architecture is preserved. A bounded application-level multi-agent graph now uses typed tools and the existing mock/Gemini provider behind the authenticated REST boundary. Firestore transactions add durable run/idempotency/event/proposal/practice state and shared user/global admission limits. New lazy Student/Faculty Copilot and Administrator operations pages extend the Phase 03 shell. See AGENT_ARCHITECTURE.md, AGENT_TOOLS.md and WORKFLOW_SECURITY.md for execution/security details. Real Gemini, emulator integration from this execution and rendered UI acceptance remain unverified. Phase 05 is excluded.

## Phase 02 connected architecture — current extension

Explicit authorization: 4 December 2026. Earlier Phase 01-only statements below are historical where superseded here.

StudentCenter provides overview/subjects/attendance/assessments/goals/twin evidence. FacultyCenter composes attendance, FacultyAssessments and FacultySupport for an authorized classroom. AdministratorCenter, InstitutionManagement and UserDirectory provide scoped aggregates, configuration, enrollment, safe audits and read-only users. Existing Landing/AuthPage/Profile/providers/theme/Vite configuration are preserved.

Existing Express authentication/limits run before the explicit new command-center router. Shared schema parsing and role guards precede CommandCenterRepository. The repository checks current authoritative profile/institution at every boundary and both classroom/subject assignment for faculty. Write transactions include access/reference/revision reads, data/history/ledger/audit writes. FirestoreAcademicStore is a bounded IO/count/transaction adapter, not an arbitrary query endpoint. Its typed memory test double enforces read-before-write ordering and atomic rollback but does not replace genuine Firestore integration.

Shared academic arithmetic is deterministic and browser-safe. No Gemini invocation, agent workflow or automated consequential action was added. New Student/Twin metrics read current source evidence, not the stale legacy materialized twin. Source IDs, freshness, missing evidence and truncation are explicit; personal progress is separate from verified marks.

Same-user mutations invalidate UID-scoped queries. Other users explicitly refresh. Existing two-minute freshness, bounded retries/Retry-After, identity-change cancellation/cache clearing, one auth subscription and no mutation auto-retry remain. No polling/realtime listener was introduced. Manual retry preserves the operation UUID; durable fingerprints protect writes even after an ambiguous client timeout.

Actual integration/browser verification remains pending: localhost EACCES blocks this executor. Authenticated local Phase 01 flows were separately reported successful by the user. Do not begin Phase 03 automatically.

Transient refresh failures retain previously loaded records; authorization failures (401/403) hide academic content instead. Frontend regression tests verify both behaviors.


---

# Phase 01 architecture

The browser authenticates with Firebase, obtains a Firebase ID token, then calls the Express REST gateway. The gateway verifies signature/expiry/revocation using Firebase Admin, loads the active server profile, checks role/institution consistency, and uses an institution-scoped repository. Firestore client rules are independently closed to academic access. There is no user-controlled institution or target-student argument on the current API.

```mermaid
flowchart TD
  U["React workspace"] --> A["Firebase Authentication"]
  U --> Q["Query cache and API client"]
  Q --> G["Express REST gateway"]
  G --> V["Token, role and scope validation"]
  V --> R["Scoped repositories"]
  R --> D["Firestore"]
  P["Future agent service"] --> I["AI provider contract"]
  I --> M["Explicit local mock"]
  I --> J["Configured Gemini adapter"]
```

The AI contracts are infrastructure only; no dashboard calls Gemini and no orchestration endpoint exists. A provider factory selects mock or Gemini explicitly. A future service can use shared tool/agent contracts, but must implement a durable execution ledger and approval workflow before exposing side effects.

## Boundaries and data flow

`shared` is the runtime validation contract for profiles, classrooms, enrollments, attendance, attempts, twins, dashboard responses, and agent output. `backend/src/config` validates runtime isolation before Firebase initializes. Repositories use ISO UTC strings consistently rather than returning Firestore Timestamp internals. Server-owned timestamps are generated by trusted code.

`AuthProvider` owns one cleaned-up `onIdTokenChanged` listener. TanStack Query owns `/auth/me` and dashboard state; query keys include uid and relevant role. Account changes cancel and clear cached records. UI route gates use the server profile, and the backend independently enforces access. An API outage presents a retry screen without redirecting an authenticated user in a loop.

The API client sends bearer tokens, has a 12-second request deadline, combines caller cancellation, validates envelopes and data, and refreshes rejected/stale tokens at most once. It signs out after persistent 401. Queries permit at most two retries for selected transient failures; 429 waits at least Retry-After, or does not auto-retry when it exceeds 60 seconds. Writes never auto-retry. No polling is present.

## Data scope

Students receive their own twin and active enrollment classrooms. Staff summaries include only assigned faculty classrooms or the administrator’s institution. Student counts are distinct enrollments in accessible classrooms, not all registered institution users. Each list is capped at 100 plus a sentinel; `countsLimited` discloses truncation. Pagination and aggregation services belong in the next data-ingestion phase. The staff repository currently performs one enrollment query per classroom; this is bounded but should become paginated/aggregated before large deployments.

An unassigned registration has no institution and no academic records. A trusted provisioning process must establish institution membership. Unverified users can view/edit their own basic profile but cannot access institutional academic data. The demo seed has verified synthetic accounts with trusted claims.

## Runtime and deployment

The local stack uses project `demo-aegis-ai`, Auth 9099, Firestore 8080, UI 4000, API 5000, and Vite 5173. Emulators and demo API bind only to loopback. Node 24 and JDK 21 are the target runtimes. Production API uses Application Default Credentials, HTTPS CORS allowlists, and no emulator environment. Docker builds from repository root using `backend/Dockerfile`; a lockfile is required before its `npm ci` step can succeed.

Cloud Run and Firebase Hosting configuration is prepared only. No cloud resources were created. Hosting CSP permits the documented Firebase and Cloud Run hosts; review and narrow its API origin before deployment. Production public configuration must be present to authenticate; absence produces a setup error, never an emulator fallback.

## Operational limits

The API has a 16 KiB JSON limit, request response deadline, Node header/request timeouts and 10-second shutdown grace. Firestore/Admin operations cannot all be cancelled by AbortSignal; a timed-out write may complete. Profile writes are repeat-safe field replacement plus an audit event, and never auto-retried by the client. Future consequential writes require operation IDs and a durable idempotency ledger.

Rate limiting and AI in-flight deduplication are per process, not distributed. A timeout aborts Gemini fetch; transport implementations must honor cancellation to avoid work continuing after a deadline. Duplicate callers share the first in-flight operation and its cancellation lifecycle. There is no result cache after completion. No remote AI cost is incurred by normal Phase 01 navigation.

## Phase 03 verified intelligence increment (4 December 2026)

The strict browser-safe shared evidence engine feeds Student and explicitly assigned Faculty APIs. Repository-scoped previews, transactional source revisions, explicit reconciliation, immutable policy/history/audit records and view-scoped acknowledgements extend the existing architecture. Authentication, REST-only academic access, deny-all client academic rules, rate limits, request budgets and query caching remain intact. No provider, generated code or autonomous action executes in the engine.

Current snapshots retain engine/policy versions, exact policy definition, evidence identifiers, source revision guards, freshness, deterministic metrics and explained signals. Subject-set signatures prevent historical scope leakage. Institution support distribution is explicitly a bounded saved-evidence sample, not a live census. See INTELLIGENCE_ENGINE.md for boundaries and remaining work.

The premium shell, role-specific information architecture, SVG Twin, evidence charts and recovery simulations reuse existing dependencies. Recharts loads on demand; Motion uses the existing reduced-motion policy. Native browser execution was blocked, so rendered responsiveness and visual acceptance remain pending.
