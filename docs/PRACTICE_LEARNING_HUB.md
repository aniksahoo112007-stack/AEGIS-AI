# Practice & Learning Hub implementation

5 December 2026. Source saved; executable verification and full acceptance PENDING.

## Investigation

Existing generation writes agentPracticeDrafts with public questions and separate agentPracticeSecrets with reference answers/rubrics. Submission records responses and a linked evaluation run in agentPracticeAttempts before the evaluation finishes. Draft.submitted becomes true only after evaluation succeeds. The old GET /ai/practice/:id returned evaluation only when completed and provided neither saved answers nor pending/failed state. The Copilot-only panel relied on that flag and local navigation state, so a recorded but unfinished submission could still look editable and resubmission returned AI_PRACTICE_SUBMITTED. Existing same-answer/operation replay returned the original run, including a terminal failure, not a new evaluation.

No actual Firebase records were queried by the executor. The user's persisted records and successful provider/failover observations are user-reported; the source explains the retrieval/UI gap but does not establish how many current evaluations are completed, pending or failed.

## Implementation

- Student-only lazy /app/student/learning navigation page, also automatically included in authorized command navigation. It shows real scoped generated/evaluated/pending/failed/unattempted counts, chronological cards, topic/subject/difficulty filters, provider/date attribution, pagination, Continue Practice, View Submission, View Result and Generate New Practice.
- Counts derive from actual currently authorized saved drafts and linked execution records, never invented scores. The catalog is intentionally bounded to the newest 1000 drafts; limited/scope labels explicitly disclose that bound. Counts precede filters; older records outside that window are a remaining limitation. Each history request is bounded, caches by user/filter/cursor and joins actual saved records rather than estimating failure states. Large-catalog performance is unverified; joins can involve many reads.
- New authorized GET /ai/practice list endpoint and optional response metadata extend existing DTOs without modifying AI validation contracts. Existing GET /ai/practice/:id now restores explicit state, saved responses, linked evaluation run/lease and safe error text. It checks current draft owner/institution/student and academic scope, then separately checks attempt owner/institution/practice ID and linked owned practice-evaluation run. History skips records no longer in current scope and otherwise propagates errors rather than fabricate emptiness.
- Any saved attempt locks the form immediately, regardless of evaluation success. Evaluated results require the original draft/attempt completion boundary and a completed linked run. Pending/failed responses remain readable to the owner, while answer keys and rubrics remain hidden. Retrieval/history never query agentPracticeSecrets. The existing final evaluation result is exposed only after its original boundary.
- Shared SavedPractice component is used by Hub and Copilot, avoiding a duplicate generation/submission system. Selected practice IDs live in the Hub URL, so reload/navigation reconstructs state from the backend. Logout clears existing user-scoped cache; next login can reopen saved history through current authorization.
- Copilot generation is reused via /app/student/copilot?workflow=practice, and completed Copilot views link to the Hub. Generation is not duplicated. Submission invalidates practice/history/execution queries. Lost-response retries retain the same captured operation ID, and backend idempotency forbids alternate/duplicate submissions.
- POST-like PATCH /ai/practice/:id/recover reattaches through the existing original operation ID and stored responses. It returns the original run without creating a submission, changing answers, reopening forms, resetting leases or consuming an unrecorded AI retry. Pending executions can be reattached/refreshed; terminal failures cannot be restarted by this action. Those students retain their saved answers and can explicitly generate new practice. Safe resumption of a terminated provider execution is NOT implemented or claimed.
- Pending detail polling is user-ID scoped, stops on errors/terminal state and is capped by the saved lease deadline. History does not poll; filters apply explicitly rather than fetch on every keystroke. Loaded data is retained on transient errors and hidden on authorization denial. Responsive cards reuse existing theme/panel tokens with mobile grids, labelled controls, status text, loading/empty/error states and read-only response wrapping.

## Security and preservation

All endpoints are student-role protected; list scope and detail ownership come from authenticated server identity, not caller-supplied student/institution identifiers. Existing authorization and subject access guards remain active. No unrestricted client Firestore queries or private answer-key endpoint was added. Reference answers/rubrics remain separated until authorized completed evaluation. Official marks, attendance, assessments and verified mastery are untouched.

Groq/Cloudflare transport code, model/key/configuration, prompts, gateway, circuits, routing and validation contracts are unchanged, as is the complete environment with its existing timeouts and execution budget. No dependencies were installed, no application rebuild or executable check was run, and no Firebase reset/reseed/delete/lifecycle command, push/deploy or Phase 05 occurred. Lockfile and Vite remain unchanged.

A composite agentPracticeDrafts index (institutionId, ownerId, createdAt descending) was added as a definition only. It was not deployed or applied through emulator lifecycle commands. A runtime missing-index error must be resolved through the operator's existing approved local index workflow; no automatic provisioning is claimed.

## Regression source and actual status

Backend additions cover reopening through a fresh repository, saved evaluated results/responses, user and institution denial, private history, identical recovery IDs, duplicate submission protection, pending then cancelled evaluation retaining locked responses and private keys, real counts/filtering/pagination and corrupted attempt ownership. Frontend additions cover pending/failed remount persistence, evaluated feedback rendering, no editable finalized form, revoked ownership and Hub URL selection/generation link.

ALL new tests are UNEXECUTED. No typecheck, lint, test, build, integration, live provider, actual database or browser/rendering/responsive check was performed. Source/archive integrity checks do not establish runtime correctness. Earlier full integration acceptance remains pending.

The prior automatic review rejected npm run check and npm run test:integration:providers for unapproved Visual Studio telemetry with an unverified payload. The user's keep-verification-blocked decision remains binding. No rejected check, indirect equivalent, telemetry disabling or alternate integration helper was attempted.

## Exact pending local verification

For the user's own reviewed terminal only, not an executor bypass and not certified telemetry-free:

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/workflows.test.ts
npm run test -w @aegis/frontend -- src/test/practice-hub.test.tsx src/test/agents.test.tsx
npm run typecheck
npm run lint
npm test
npm run build
```

These are listed, not executed; the user explicitly prohibited an application rebuild during this execution. No alternate emulator verification command is proposed. After approved local verification/source loading, open /app/student/learning, inspect real counts/status, reopen a saved URL after refresh/login, submit once, reopen during/after evaluation and confirm saved results. Confirm private reference answers remain absent before completed evaluation, finalized forms are locked, duplicate/recovery requests retain their original run and official records remain unchanged. Verify dark/light and representative mobile/tablet/desktop widths in a browser. None of these manual steps was performed here.

## Files and recovery

Modified: shared/src/workflows.ts; backend/src/repositories/workflows.ts; backend/src/routes/agent-workflows.ts; firebase/firestore.indexes.json; frontend/src/pages/AgentCopilot.tsx; frontend/src/app/Router.tsx; frontend/src/layouts/IntelligenceShell.tsx; frontend/src/agents.css; backend/tests/workflows.test.ts; AGENTS.md and both implementation reports.
Created: frontend/src/pages/PracticeLearningHub.tsx; frontend/src/components/SavedPractice.tsx; frontend/src/test/practice-hub.test.tsx; this report.

Recovery: artifacts/practice-hub/preflight-source.zip, milestone01-hub-source.zip, milestone02-learning-hub-source.zip, source-manifest.json, preservation-status.json, verification-status.json and RECOVERY_STATUS.md. Incremental source snapshots exclude actual environment/credentials/database records/dependencies; they are not database backups. Do not restore older files over valid newer work.

Remaining limitations: new code/tests/build and browser verification pending/blocked; local index availability unverified; history bounded to newest 1000 scoped drafts with disclosed counts; larger-catalog read performance unverified; terminal evaluation recovery is reattachment/read-only review, not fresh evaluation/resubmission. No live acceptance, full integration pass or Phase 05 is claimed.
