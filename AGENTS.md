# AEGIS AI development instructions

## Purpose and phase

Build an educational intelligence system that helps institutions offer earlier academic support. Team Zero Recoil; tagline: Predict. Prevent. Recover. Phase 01 is foundation only. Do not represent risk estimates as scientifically validated predictions, fabricate student data, or implement advanced agents prematurely.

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
- No polling/refetch loops, render-triggered requests, unbounded retries, or duplicate listeners. Queries use 2-minute freshness and no focus/reconnect/mount refetch by default.
- Never retry 401/403 indefinitely. A stale token can refresh once, then sign out on persistent 401. Honor Retry-After or leave a manual retry when it exceeds the automatic budget.
- Preserve loaded data on refresh error and distinguish empty from unavailable. Mutations do not auto-retry.
- Keep structured request IDs, safe errors, redacted metadata logging, limits, timeouts, and shutdown behavior.
- Gemini retries, fallback, deadlines, deduplication and concurrency are bounded. Real provider failure must never silently switch to mock data.
- Multi-instance production requires a shared rate limiter and durable AI idempotency/run ledger before agent workflows are exposed.

## Required verification

After successful dependency installation run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run test:integration`. Add focused authorization/rules tests when widening data access. Never disable tests or TypeScript to obtain green output. Verify browser flows and responsive layouts when a browser/runtime is available. Commit the resolved lockfile only after peer compatibility is checked. Report exact checks and failures.

## Current implementation status

Phase 01 TypeScript repair (3 December 2026) preserved the installed dependencies, lockfile and working frontend Vite configuration. All five compiler diagnostics were repaired without suppressions: use application-owned requestSignal instead of Node's readonly signal, complete decoded-token fixtures, and real stalled response streams instead of overwriting readonly json. Express 4 async routes explicitly forward rejections to safe error middleware. The optional verifier now uses ESM (scripts/verify-offline.mjs); lint rules remain enabled.

Actual checks: npm run typecheck, npm run lint and npm run build PASS. npm ls --all --offline reports no dependency tree errors. Frontend Vitest: 14 passed; backend environment/provider Vitest: 17 passed; native in-process smoke/regression suites: 49 passed (including 25 recovery tests). These groups overlap and must not be added as unique coverage. npm test still exits 1: all 24 Supertest API cases fail at localhost connect EACCES before reaching application assertions. Do not replace or skip these transport tests to claim acceptance. npm run test:integration with direct JDK 21 fails before tests: emulator hub 127.0.0.1:4400 is not reachable within 60000ms. Browser preview also times out. Vite reports one non-fatal chunk-size warning. Full Auth/Firestore/rules/browser integration, live Gemini, deployment and institutional data processing remain unverified. Phase 01 is not accepted, and Phase 02 has not started. See docs/IMPLEMENTATION_REPORT.md and its .txt copy for evidence and remaining gates.

## Future development

Do not start Phase 02 automatically. Future agents must reference evidence, communicate uncertainty, obey time/token/call budgets, and emit traceable run events. Tool contracts are read/propose only by default. External communication and consequential academic actions require authorization and human approval. Never execute AI-generated code or unrestricted database operations. Add provenance, pagination, atomic/durable idempotency, human approval state transitions, retention policy and operational monitoring before live workflows.
