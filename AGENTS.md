# AEGIS AI development instructions

## Purpose and phase

Build an educational intelligence system that helps institutions offer earlier academic support. Team Zero Recoil; tagline: Predict. Prevent. Recover. The user explicitly authorized Phase 04 on 4 December 2026 through Pasted text(5).txt: bounded multi-agent orchestration and Gemini integration. Preserve all working Phase 01–03 functionality, manual evidence snapshots and academic records. Implement typed allowlisted tools, durable execution state, bounded costs, evidence-grounded outputs and human review; no automatic external communications or consequential academic changes. Support indices remain advisory heuristics. Do not start Phase 05 automatically.

Phase 04 historical source/checkpoints and local results are preserved. Phase 04.1 is currently authorized; the user has manually configured Gemini and Groq since the earlier mock-only report. Preserve keys, models, approvals and cost/privacy policy. On 5 December 2026 the user explicitly requested Groq primary and Gemini secondary; only AI_PROVIDER=auto and AI_PROVIDER_ORDER=groq,gemini,openrouter,cloudflare,local were changed in backend/.env. Latest verification remains blocked by automatic review and the user decision below; do not claim full acceptance. Multi-instance production still needs shared gateway limits and operational review.

## Phase 04.1 authorization - 4 December 2026

The user explicitly authorizes Universal Multi-Provider AI Gateway, intelligent failover and offline resilience from the complete 1,023-line Pasted text(6).txt. Preserve all Phase 01-04 source, current environment secrets and database records. Implement incrementally, verify failover with mocked transports before live inference, and save recovery checkpoints. API keys will be configured manually afterward; do not run live inference, enable paid providers, overwrite existing keys or start Phase 05. Provider routing must enforce explicit server approval, free-only cost policy, data-handling policy, strict output/citation validation and one shared workflow attempt/deadline budget. Configuration is not proof of live provider health. Existing phase acceptance limitations remain pending.

## Conventions and boundaries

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

Phase 04.1 source implements the Universal Multi-Provider AI Gateway and seven configurable inference adapters plus explicit Mock, approved capability/cost/privacy routing, bounded failover, circuits, durable provider attempt metadata, Administrator Provider Operations/diagnostics and Copilot/Mission Control updates. The 5 December targeted provider fix adds truthful diagnostic origins/attempt counts/HTTP status, distinct internal admission errors, eligible expired-circuit recovery, actionable readiness and cache refresh, and bounded GPT-OSS request parameters. Only the two authorized routing lines in backend/.env changed; other environment bytes including every key, the lockfile and Vite configuration are preserved. No Firebase reset/reseed/restart occurred. See docs/PROVIDER_INTEGRATION_FIX.md and docs/IMPLEMENTATION_REPORT.md.

Earlier Phase 04.1 ordinary tests passed: 182 backend, 25 native and 38 frontend (245 total); initial gateway suite 40/40. Earlier typecheck/lint passed. Automatic approval review then blocked isolated integration and final verification for unapproved Visual Studio telemetry with an unverified payload. The user explicitly chose Keep verification blocked and reiterated it for this fix. Do not rerun npm run check or npm run test:integration:providers, use indirect variants or disable telemetry to evade the rejection without an explicit updated authorization/approved telemetry review. No npm checks, live provider inference or browser execution were performed for the 5 December fix. Eighteen new regression cases were added, existing cooldown and HTTP-status assertions were updated, and the pre-existing Gemini-first fallback test now pins its intended order. All are UNEXECUTED, as are the earlier latest privacy/preference changes and three tests. Phase 04.1 production build and live end-to-end Copilot acceptance remain unverified.

Current recovery point: artifacts/phase041-provider-fix/milestone02-provider-fix-source.zip, source-manifest.json, RECOVERY_STATUS.md, verification-status.json and preservation-status.json. The preflight and milestone01 archives preserve the earlier state; do not restore over newer valid work. Source checkpoints are not database backups. The earlier read-only normal-project baseline recorded 73 records/12 collections; no new database inspection or post-comparison is claimed. Preserve all existing services and records. Current AI_DATA_POLICY=synthetic_only and the empty synthetic-institution allowlist legitimately block external processing of academic evidence. Do not approve institutional processing or mark existing records synthetic to manufacture readiness. A genuine synthetic demo institution requires explicit operator designation plus existing synthetic-profile eligibility. The user's direct Groq success and Gemini HTTP 503 are user-reported, not new executor verification. Full Phase 01-04.1 acceptance remains pending. Do not start Phase 05.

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

Continue authorized Phase 04.1 recovery and documentation while honoring the current keep-verification-blocked decision and pending earlier phase acceptance; never restore older files unnecessarily or reset the database. Do not start Phase 05 automatically. Preserve all Phase 01/02 security and reliability protections. New academic data remains REST-only, institution-scoped and denied to Firebase clients. Do not fabricate provider activity, student data, evidence, actor names or operational health. Future agents need provenance, bounded budgets, durable idempotency, retention/monitoring and human approval for consequential external actions; never execute generated code or unrestricted database operations.
