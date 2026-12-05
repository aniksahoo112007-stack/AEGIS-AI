## Phase 04.1 provider security - 4 December 2026

External routing requires server approval, compatible capabilities, free-only/cost eligibility and an applicable data policy. Official paid providers are disabled by default; real provider failures never become Mock. Institutional external processing is denied until approved; synthetic classification requires a server-maintained institution allowlist. Compact payloads omit explicit owner/institution/run IDs and private Faculty notes. Recognizable credentials/emails, known protected values and configured secrets are rejected before dispatch. This is not a general anonymizer or a semantic-truth guarantee; the latest privacy guard changes remain unverified because final checks were blocked.

Current token/role/institution/subject/enrollment/source guards run throughout orchestration, including provider attempt callbacks. Model output cannot execute arbitrary tools or official writes. Administrator diagnostics have strict input, current administrator authorization, shared admission, operation replay protection and synthetic-only content. No frontend key editor or arbitrary inference URL exists. Local endpoints are restricted to loopback and redirects are rejected. Safe telemetry excludes raw confidential prompts and keys. Circuit/health state is process-local; production still needs coordinated controls and existing general HTTP rate limiting remains process-local.

Automatic approval review detected an unapproved Visual Studio telemetry endpoint during integration/final verification with an unverified payload. The user chose to keep verification blocked. Do not rerun or indirectly invoke those commands to evade review. No unknown-telemetry consent is implied by Phase 04.1 authorization.

## Phase 04 security extension - 4 December 2026

Workflow ownership, current institutional scope, role/assignment/enrollment and source/policy revisions are checked server-side throughout execution and review. Agent actions are read/calculate/propose only; advisory acceptance does not authorize an external communication or official academic change. Client Firestore reads/writes to all new collections remain denied. Answer keys stay backend-private until the owner's completed practice evaluation. Shared transactional admission, bounded retries/attempts/tools/deadlines, safe events and explicit mock mode are implemented. No credentials were added to the frontend or logs. Read WORKFLOW_SECURITY.md for threat boundaries and production limitations; schema/citation checks are not a guarantee of semantic truth or complete prompt-injection resistance.

## Phase 02 security extension — 4 December 2026

These are implemented source protections; genuine Firestore/rules/browser verification remains pending. Token verification with checkRevoked=true, claims/profile matching, Student-only new profiles, trusted provisioning and deny-by-default rules are unchanged.

- Student snapshots accept no target UID; own goal writes derive owner/institution from the authenticated principal. Strict schemas reject privileged metadata overrides.
- Faculty need current classroom AND subject assignment. Grading also needs assessment ownership; referenced students must be valid enrollments. Private notes are author-only and access is removed with subject assignment.
- Admin academic configuration/enrollment remains institution-scoped; the web cannot grant roles or institution membership. Codes have durable uniqueness reservations. Archival/reassociation refuses unsafe changes to referenced evidence.
- Write authorization/reference/revision reads occur before transaction writes. Durable operation fingerprints deduplicate retries and reject changed key reuse. Data/history/audit/ledger commit together. No client can mutate these histories or audit records.
- Audit output is a safe allowlist and contains no note/feedback/request-body contents, credentials or tokens. Legacy trusted-operator labels are supported. No audit modification API exists.
- Additional rules tests deny all-role client access to new goals/sessions/revisions/ledger/uniqueness/notes collections. Rules themselves were not weakened. Tests currently fail at emulator setup, so their presence does not establish deployed enforcement.
- Shared/browser modules import no Admin SDK or secrets. Mock mode needs no Gemini key. No live provider, external communication or cloud action was added.
- Seed validates loopback demo-* mode, preserves existing auth/edits and creates missing fixtures. Frontend emulator config is development-only; production guard remains enabled.
- Existing body/rate/time limits, CORS, request IDs, safe errors and shutdown behavior remain. Production shared rate limiting, retention/export/deletion and operational monitoring still need work. Do not expire idempotency ledgers without a reviewed replay policy.

Observations describe evidence, not validated risk labels or disciplinary recommendations. No autonomous intervention is exposed. Phase 03, public deployment, paid provisioning and remote push still require explicit authorization.

Transient refresh failures retain previously loaded records; authorization failures (401/403) hide academic content instead. Frontend regression tests verify both behaviors.


---

# Security and privacy boundaries

## Identity and authorization

Firebase Authentication owns passwords and session persistence. The API verifies Firebase ID tokens using `verifyIdToken(token, true)` (including revocation/disabled checks) and never accepts uid/role/institution from an untrusted request body. On first access the user repository creates a Student profile with no institution. Elevated claims do not elevate a missing profile. Role and institution must match the active trusted profile on every request.

Client profile updates have a strict Zod allowlist. A single Firestore transaction updates the profile and records action/field names in `auditLogs`; it does not duplicate academic goals or email in logs. Profiles and audit rows cannot be edited by any Firebase client. The access CLI creates an audit record before setting custom claims, then revokes sessions. If either step fails, DB/claims mismatch fails closed; rerun the trusted CLI to repair it. IAM operators themselves are trusted and must be individually accountable.

All direct academic Firestore reads and every client write are denied, including administrator clients. The browser uses the REST gateway. Admin SDK bypasses rules: student reads are uid-bound, staff classroom queries include institution and assignment, and every returned twin checks institution/owner. Default rules also deny future collections. Widening these permissions requires tested explicit scope checks and rules changes.

## Environment isolation and secrets

Both emulator hosts must be loopback, the project must begin `demo-`, and `NODE_ENV=production` rejects emulator mode. Real Firebase mode rejects all emulator host settings and demo project IDs. The seed refuses real mode. Frontend ordinary builds reject emulator mode; an explicit `--mode demo` build is local only. Public Firebase web identifiers are configuration, not server secrets. Gemini API keys and service-account credentials must stay server-side.

Use Application Default Credentials in production through a dedicated Cloud Run service identity. Prefer short-lived IAM credentials to downloaded service-account keys. `.gitignore`/`.dockerignore` exclude environment files, common credential filenames, private keys, logs and build output. Secret scanning and human review remain required before any future remote push. No remote push, deployment or resource creation is authorized by the Phase 01 implementation request.

## HTTP and browser protections

Helmet, strict CORS, bounded JSON bodies, process/request deadlines, rate limits, no-store responses, safe error envelopes and random request IDs form the HTTP boundary. Logs contain method, request id, status, duration and known error codes only; no tokens, request bodies, prompts, emails or academic records are logged. React escapes profile text. Firebase Hosting configuration adds CSP, frame restrictions and content-type protection. Production CORS must use exact HTTPS origins.

The web SDK persists authentication in browser storage. Tokens are not manually copied into localStorage. Shared devices should sign out after use. No custom cookie session is used, so cookie-based CSRF does not authorize bearer API requests. Firebase popup/authorized-domain setup and production hosting headers require real-browser verification before release.

## Academic data and AI

Minimize data collected. Keep institution records, interpretations and synthetic fixtures clearly separated. Do not use incomplete records to label a student permanently. The twin stores evidence completeness and not-evaluated/insufficient-data states; the seed supplies no risk score. Forecasts must remain conditional with limitations made visible.

The AI interface accepts numeric allowlisted metrics plus evidence references, strips institution/subject identifiers before the transport, validates structured output and evidence references, and requires human approval for recommendations. It exposes no tools, code execution or database access. Prompt restrictions are defense in depth, not a guarantee. Future agents need authorization outside the model, a durable run ledger, constrained tools, prompt-injection testing and audited approvals. Never send contact details, academic goals, free-form student notes or unnecessary PII to the provider.

## Operational work before production

Replace per-process limits/deduplication with shared durable infrastructure before multi-instance agent execution. Define retention/deletion/appeal procedures with the institution, backup/restore policy, access review, incident response, budget limits, and monitored error alerts. Current client APIs intentionally provide no student-data deletion/export workflow. Review actual applicable privacy requirements with the institution before processing real records. These operational policies are not claimed complete by this source implementation.

## Phase 03 boundaries and verification

The intelligence layer preserves Firebase revocation verification, active current-profile matching, institutional isolation, Student self-only access and explicit Faculty classroom/subject assignments. Faculty intelligence excludes voluntary goals and author-private support notes. Saved history is filtered by the current subject-set signature, preventing historical aggregate disclosure after assignment loss. All new academic collections remain denied to Firebase clients, including Administrator clients.

Official write transactions update source guards without invoking intelligence generation. Reconciliation checks source guards, current policy and authorization transactionally. Operation IDs prevent duplicate derived writes/audits; existing official optimistic revisions and correction reasons remain required, including the new batch grading UI. No AI-generated code, unrestricted database operation, autonomous external communication, authentication bypass or elevated client provisioning was added.

Installed google-gax attempted metadata credential discovery during initial emulator integration. Automatic approval review stopped that request. Explicit emulator `universeDomain: googleapis.com` avoids the discovery path in the installed SDK while preserving loopback emulator routing; production ADC remains unchanged. A subsequent local integration run passed all 20 tests. No metadata access approval or production credential access was requested.

Small saved support groups are suppressed; this is not a live institutional risk census. Faculty acknowledgements remain view-scoped. Full Phase 01/02 manual integration acceptance and full Phase 03 acceptance remain pending despite passing automated tests and live read-only role API smoke checks.
