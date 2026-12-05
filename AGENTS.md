# AEGIS AI development instructions


## Latest Phase 04.2 reliability recovery — 5 December 2026

The user authorizes the final Cloudflare-only reliability investigation. The reported HTTP 200/AI_OUTPUT_VALIDATION_FAILED/validation-origin failure reached backend contract/citation/safety validation; the historical exact field remains unknown. Source adds sanitized classification (only canonical paths and enum codes, no raw text/values/unknown keys), optional Cloudflare-only failure metadata propagation and Administrator rendering, plus explicit Cloudflare JSON-contract prompt guidance. Shared DTO/gateway edits only carry this optional metadata; Groq transport/schema/parser/validator remain byte-preserved. No automatic correction was added: zero new attempts, no hidden call outside shared call/token/deadline accounting. Existing circuit/retry limits are unchanged.

New cloudflare-reliability.test.ts regressions are UNEXECUTED. Prior telemetry rejection/user keep-blocked decision still forbids npm checks or indirect bypass. No live inference, Firebase operations, dependencies, credentials, environment or provider-order changes. See docs/CLOUDFLARE_RELIABILITY_FIX.md. Latest checkpoint artifacts/phase042-reliability/milestone02-reliability-source.zip plus manifests supersedes prior recovery paths. Earlier acceptance and full integration remain pending. Do not start Phase 05.

## Purpose and phase

Build an educational intelligence system that helps institutions offer earlier academic support. Team Zero Recoil; tagline: Predict. Prevent. Recover. The user explicitly authorized Phase 04 on 4 December 2026 through Pasted text(5).txt: bounded multi-agent orchestration and Gemini integration. Preserve all working Phase 01–03 functionality, manual evidence snapshots and academic records. Implement typed allowlisted tools, durable execution state, bounded costs, evidence-grounded outputs and human review; no automatic external communications or consequential academic changes. Support indices remain advisory heuristics. Do not start Phase 05 automatically.

Phase 04 historical source/checkpoints and local results are preserved. Phase 04.2 Cloudflare compatibility is explicitly authorized. The user reports Groq minimal inference, structured compatibility and Student Copilot Evidence Review now work; preserve that working integration. Current runtime configuration already has AI_PROVIDER_ORDER=groq,cloudflare,gemini,openrouter,local. Preserve the entire environment, keys, models, permissions, approvals and cost/privacy policy. Latest executor verification remains blocked by automatic review and the user decision below; do not claim full acceptance. Multi-instance production still needs shared gateway limits and operational review.

## Phase 04.1 authorization - 4 December 2026

The user explicitly authorizes Universal Multi-Provider AI Gateway, intelligent failover and offline resilience from the complete 1,023-line Pasted text(6).txt. Preserve all Phase 01-04 source, current environment secrets and database records. Implement incrementally, verify failover with mocked transports before live inference, and save recovery checkpoints. API keys will be configured manually afterward; do not run live inference, enable paid providers, overwrite existing keys or start Phase 05. Provider routing must enforce explicit server approval, free-only cost policy, data-handling policy, strict output/citation validation and one shared workflow attempt/deadline budget. Configuration is not proof of live provider health. Existing phase acceptance limitations remain pending.

## Conventions and boundaries

Phase 04.2 boundary (5 December 2026): restrict inference changes to the Cloudflare-specific adapter. Never disable Groq, modify its transport/schema/reasoning/parser, key, model, permissions or first-place priority to test Cloudflare. The actual environment already has the requested order; only defaults/example order were aligned. Add Cloudflare mocked request/response and Groq isolation/fallback regression source, preserve existing Groq tests, and keep strict backend Zod/citation/privacy validation. Cloudflare's simple direct JSON success does not prove compatibility with the complete AEGIS schema. No npm verification, live inference, telemetry bypass, dependency reinstall, emulator reset/restart/reseed, push, deployment, paid activation or Phase 05 is authorized by this fix.

- Use strict TypeScript, ESM, React, Vite, Zod, and TanStack Query. No `any` or bypassing type checks to pass a build.
- `shared` contains browser-safe schemas and contracts; never import Firebase Admin, Node-only dependencies, or secrets there.
- `frontend` uses Firebase Authentication and the REST API for academic data. No direct academic Firestore reads/writes.
- `backend` composes Express routes, validation, repositories and AI providers. Keep authorization explicit at every repository boundary.
- Write concrete functionality and tests. Avoid empty placeholder files, generic CRUD generators, or speculative abstractions.
- Preserve unrelated files. Never push, deploy, or provision paid resources without explicit user authorization.

## Security requirements

- Verify Firebase ID tokens and revocation. Compare role and institution claims to the current active server profile; fail closed on mismatch.
- New profiles are always Student with no institution; never copy elevated claims into a newly created profile.
- Access provisioning is a trusted IAM-authenticated CLI process. Audit it; revoke sessions afterward.
- All academic queries require institution scope. Student snapshots use authenticated uid only. Faculty queries also require explicit classroom assignment.
- Profile changes accept only the shared strict allowlist. Never allow client edits to roles, institution, academic results, interpretations, or audit logs.
- All Firestore client writes and academic reads are denied. The Admin SDK bypasses rules, so repository authorization is essential.
- No secrets in git, VITE variables, logs, prompts, frontend bundles, screenshots, or error responses. Never store passwords outside Firebase Auth.
- Seed only demo-* emulator projects on loopback. Production rejects emulator hosts; ordinary production web builds reject emulator mode.
- Do not send unnecessary identifying data to Gemini. Provider input is de-identified metrics and evidence ids. Treat output and prompt data as untrusted.

## Reliability requirements

- Use stable query keys scoped to user; clear query cache on identity change/sign-out. A single auth subscription must return cleanup.
- No polling/refetch loops, render-triggered requests, unbounded retries, or duplicate listeners. Queries use 2-minute freshness and no focus/reconnect/mount refetch by default. Copilot readiness alone uses 15-second freshness, explicit mount/focus refresh and diagnostic invalidation to avoid stale eligibility; it does not poll.
- Never retry 401/403 indefinitely. A stale token can refresh once, then sign out on persistent 401. Honor Retry-After or leave a manual retry when it exceeds the automatic budget.
- Preserve loaded data on refresh error and distinguish empty from unavailable. Mutations do not auto-retry.
- Keep structured request IDs, safe errors, redacted metadata logging, limits, timeouts, and shutdown behavior.
- Gemini retries, fallback, deadlines, deduplication and concurrency are bounded. Real provider failure must never silently switch to mock data.
- Multi-instance production requires a shared rate limiter and durable AI idempotency/run ledger before agent workflows are exposed.

## Required verification

After successful dependency installation run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run test:integration`. Add focused authorization/rules tests when widening data access. Never disable tests or TypeScript to obtain green output. Verify browser flows and responsive layouts when a browser/runtime is available. Commit the resolved lockfile only after peer compatibility is checked. Report exact checks and failures.

## Current implementation status

Phase 04.2 saves a Cloudflare-only native schema derived from the unchanged AEGIS contract: draft-07 without dialect metadata, inlined nested schemas, equivalent singleton enums for literals, original optional sections and retained bounds/patterns/closed objects. Native bare response_format is preserved; no unsupported-keyword cause is claimed proven. Response parsing supports native objects, JSON strings and absent-native-response completion fallback, with refusal/truncation checks and reported model/token/HTTP metadata. Token parameters stay native max_tokens; streaming is explicitly false. Backend output/citation/privacy checks, all shared gateway/contracts and every byte before cloudflareTransport in transports.ts are preserved. See docs/CLOUDFLARE_COMPATIBILITY_FIX.md and docs/IMPLEMENTATION_REPORT.md.

Earlier Phase 04.1 ordinary tests passed: 182 backend, 25 native and 38 frontend (245 total); initial gateway suite 40/40. Earlier typecheck/lint passed. Automatic approval review then blocked isolated integration and final verification for unapproved Visual Studio telemetry with an unverified payload. The user explicitly chose Keep verification blocked and reiterated it for Phase 04.2. Do not rerun npm run check or npm run test:integration:providers, use indirect variants or disable telemetry to evade the rejection without an explicit updated authorization/approved telemetry review. Phase 04.2 regression source in backend/tests/cloudflare.test.ts is UNEXECUTED; no new compiler, lint, test, build, integration, browser or live provider result is claimed. Previous Phase 04.1 latest source/regressions also remain unexecuted by the executor. The user's newer successful Groq/Cloudflare-minimal checks are user-reported local results, distinct from full integration acceptance.

Current recovery point: artifacts/phase042-cloudflare/milestone02-cloudflare-source.zip, source-manifest.json, RECOVERY_STATUS.md, verification-status.json and preservation-status.json. Preflight/milestone01 and the prior Phase 04.1 archives remain available; never restore them over newer valid work unnecessarily. Source checkpoints are not database backups. The entire current backend/.env, existing Groq tests, shared transport prefix, gateway/contracts, lockfile and Vite match preflight hashes. The current synthetic-only policy has one designated institution; preserve the user's configuration without disclosing its identifier or modifying records. No new database inspection/comparison or Firebase lifecycle command occurred. Exact cause of the reported Cloudflare HTTP 400 and real full-schema/workflow compatibility remain unverified. Shared usage records support tokens, not Cloudflare neuron billing measurements; do not convert neurons into token counts or fabricate cost. Full Phase 01/02 integration and later full phase acceptance remain pending. Do not start Phase 05.

### Historical Phase 04 verification

Phase 04 authorization is current. Recovered and completed the saved bounded workflow graph, thirteen allowlisted tools, durable run/event/idempotency/lease/admission ledger, six agent roles, evidence/policy fences, Student voluntary-plan decisions, assigned-Faculty advisory approvals, private practice generation/evaluation, Student/Faculty Copilot and Administrator aggregate operations. Provider mode remains mock and real credentials were not configured. All academic/external effects remain unavailable to agents. See docs/IMPLEMENTATION_REPORT.md, docs/AGENT_ARCHITECTURE.md and docs/WORKFLOW_SECURITY.md.

Actual local verification: strict typecheck PASS; lint PASS; npm test PASS (139 backend Vitest, 25 native regressions, 33 frontend tests); production build PASS with the existing large entry warning; installed dependency tree PASS. Lockfile and Vite hashes match the original values. The isolated integration command timed out before test emulator ports were accessible; no new emulator integration PASS is claimed. Browser rendering/responsive screenshots and actual Gemini are unverified. Full Phase 01/02/03/04 acceptance remains pending.

The source recovery point is artifacts/phase04/milestone04-verified-source.zip with its hash manifest, RECOVERY_STATUS.md, local check logs and integration-status.json. No older restore, database reset, reseed, dependency installation/downgrade, push, public deployment or paid provisioning occurred. Normal demo records were not accessible for a fresh live recheck. Preserve all newer source and user-created records. Do not start Phase 05.

### Historical Phase 03 verification

Phase 03 and the complete premium UI addendum were explicitly authorized on 4 December 2026. Recovery confirmed the saved Phase 02 source, source archive and Phase 03 authorization paragraph; no engine/UI code had been saved before disconnection. The current increment adds deterministic Twin intelligence, versioned support policies, scoped signal lifecycle/history, transactional affected-source invalidation and explicit reconciliation, faculty classroom intelligence/batch grading, administrator saved-evidence sampling, chronological audit activity and the premium UI system. See docs/IMPLEMENTATION_REPORT.md and docs/INTELLIGENCE_ENGINE.md.

Actual local checks: typecheck/lint/build PASS; npm test PASS (111 backend Vitest, 25 native regression checks, 25 frontend); running-emulator integration PASS 20/20. Real emulator password logins and authorized APIs passed for all three roles. Original demo Student evidence stayed unchanged at 19/23 attendance; original 355/400 -> 379/500 marks regression is covered. Six separate create-missing Phase 03 lab scenarios were added and verified without overwriting existing records/accounts. Lockfile and Vite configuration remain byte-identical; no dependency installation/downgrade occurred.

Initial SDK metadata discovery was blocked by automatic review. Explicit emulator universe configuration eliminated that discovery path; production ADC is unchanged. Native browser review failed (Edge navigation timeout, Chrome crash-server startup failure); no rendered screenshots or responsive/light/dark visual acceptance is claimed. Full Phase 01/02 integration acceptance and full Phase 03 acceptance remain pending.

Remaining scope: actual rendered review, live institution/department support cohorts beyond the explicitly bounded saved sample, durable background reconciliation, shared cross-view acknowledgement semantics and older intelligence-history pagination. Snapshot history must remain subject-set scoped after access changes. Unconfigured demonstration policy is version 0, stored policies start at 1. Support indices are advisory, never probabilities or permanent student labels.

## Future development

Continue authorized Phase 04.2 recovery and documentation while honoring the current keep-verification-blocked decision, verified working Groq protection and pending earlier phase acceptance; never restore older files unnecessarily or reset the database. Do not start Phase 05 automatically. Preserve all Phase 01/02 security and reliability protections. New academic data remains REST-only, institution-scoped and denied to Firebase clients. Do not fabricate provider activity, student data, evidence, actor names or operational health. Future agents need provenance, bounded budgets, durable idempotency, retention/monitoring and human approval for consequential external actions; never execute generated code or unrestricted database operations.
