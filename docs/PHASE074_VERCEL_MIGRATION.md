# Phase 07.4 â€” Vercel backend preparation

8 December 2026. **Source implementation only; deployment and production acceptance pending.**

## Preservation baseline and recovered state

Actual working branch: `vercel-backend-migration`. Baseline commit: `2d359502b80fd587cc5028c2bb8767424413f597`.
Initial working tree contained only an operator modification to `firebase.json` (BOM/CSP Render origin). It is preserved, not part of this implementation. No branch switch, restore, reset, stash, commit, push or deployment occurred.

Recovery: `artifacts/phase074/baseline.json`, `01-before.zip`, `02-implementation.json` / `.zip`, and `03-final.json` / `.zip`. Archives contain source, not environment secrets. Resume newer working source rather than restoring an archive wholesale.

## Confirmed source findings versus hypotheses

1. `WorkflowRepository.start` previously started process-local promises after returning HTTP 202, without a serverless request-lifetime hook. This is incompatible with reliable post-response execution on Vercel. It does **not** establish the cause of a particular Render expiration.
2. Governance reads were unnecessarily sequential: institution then policy, profiles, each subject, each classroom, four independent source queries, topics, then assessments per classroom. Authorization is repeated before dispatch intentionally; removing it or caching grants across requests would be unsafe. The patch reduces independent read round trips while preserving all checks and query bounds.
3. Every authenticated request previously opened a profile transaction, even when no write was needed. Ordinary access now uses a fresh strongly-consistent read; the ready-onboarding transition still rereads and writes transactionally. Revoked tokens, roles, institution, status, password change and session floors remain checked.
4. Existing `server.ts` owns a TCP listener, eager readiness checks and shutdown handlers. A separate Vercel composition root avoids importing that listener and makes readiness an explicit endpoint rather than a multi-service cold-start prerequisite. Authenticated requests still perform real revoked-token verification and current profile checks.
5. Workflow timers and lease/provider deadlines bound the **whole** execution, including authorization, Firestore events and persistence. Fast provider inference alone does not establish enough remaining workflow time. Increasing a workflow timeout does not remove those IO costs or the independent HTTP/client timeouts.
6. Vercel's official Node builder does not use the normal project build script for traditional `api/` functions. It invokes `vercel-build` before tracing dependencies. The new backend-only hook is necessary so compiled shared/backend imports exist; the static project Build Command is explicitly empty to avoid the ordinary frontend build. A function-specific install command enforces `npm ci --include=dev` for that builder.
7. The frontend API client defaults to a 12-second request timeout. A reported 4â€“12-second GET is close to that boundary. Copilot already polls only active executions; no source evidence justified rewriting query caching/polling. Frontend remains unchanged.

Render cold starts/CPU contention, Firestore physical region, provider queueing and network latency remain hypotheses. No production traces were queried. The operator's reported GET 4â€“12 seconds, Cloudflare 1510 ms and expiration after changing 45 to 90 seconds are observations supplied by the operator, not measurements obtained in this execution.

## Execution architecture

- `api/index.mjs` imports the compiled backend and passes the official `@vercel/functions` `waitUntil` hook to `createServerlessHandler`.
- Lazy initialization is shared across concurrent cold requests and reused while warm; failed initialization can be retried on a later request. Configuration errors return sanitized 503 responses and never log credential exceptions.
- `AsyncLocalStorage` keeps lifetime hooks and generated request IDs separate across concurrent Fluid requests. Local/Render has no hook and retains its existing execution behavior.
- Only the transactionally admitted **fresh** run registers its complete execution/cleanup promise. Duplicate requests and reads do not restart work. Retention-hook exceptions abort and settle the execution before reporting 503.
- Firestore remains the authority for idempotency, request deduplication, per-user/shared admission, leases, immutable practice submissions, evaluation identities, cancellation and transactional completion. Nothing new writes official attendance/grades or reclassifies data.
- A cancellation on another instance is durable, but cannot instantly abort the original instance's in-flight network request. Subsequent authorization/state checks and the completion transaction prevent publication. Provider timeouts remain bounded.
- `waitUntil` extends execution after response only within the function duration. It is **not a queue, durable worker, automatic retry or guaranteed completion**. Instance termination leaves inspectable leases; existing detail/recovery flows mark expiry and require explicit safe recovery. No polling GET automatically redispatches inference.

No provider deadlines, task-specific contracts, routing/fallback, retry/correction, token/call limits, circuit algorithms, protected-value filters, free-only gates or institutional approval requirements changed.

## Performance changes and diagnostics

Independent governance reads use ordered batches of at most eight, and the four independent source collections are queried together. Institution/policy and workflow display metadata reads run concurrently. There is no cross-request authorization cache, stale grant reuse or relaxed query limit.

Structured logs have only fixed `stage`, numeric `durationMs`, `outcome` and server-generated `requestId`. Stages: `authentication`, `authorization`, `evidence_retrieval`, `governance_authorization`, `provider_inference`, `validation`, `transactional_persistence`. No academic content, UID, name, email, token, credential, answer key, raw model response or hidden reasoning is recorded.

`provider_inference` times the whole gateway call, including admitted fallback, callbacks and provider-output acceptance. `validation` times the additional orchestration model/citation/safety validation. Use the existing persisted per-attempt latency/HTTP/validation metadata to separate individual transports. Nested stage durations overlap; do not sum them as exclusive wall time. Persistence measures the result transaction, not every event/lease transaction. Best-effort log failures do not alter application outcomes.

## Exact Vercel project settings

Create a **separate backend project** on the existing free Hobby account. Do not import/deploy the frontend project or modify Render.

| Setting | Value |
| --- | --- |
| Framework preset | Other (`framework: null`) |
| Root directory | Repository root (`.`), not `backend` |
| Node.js | 24.x; existing root engine `>=24 <25` |
| Fluid Compute | Enabled (`fluid: true`) |
| Function region | Mumbai, `bom1` only |
| Function | `api/index.mjs` |
| Function maximum duration | 180 seconds |
| Install (project and function) | `npm ci --include=dev` |
| Project Build Command override | Empty string (skip static/frontend build) |
| API build hook | `vercel-build` -> `npm run build:vercel` -> shared + backend runtime only |
| Output directory | `vercel-static` (empty; no frontend assets) |
| Routes | Catch-all to `/api/index`, preserving `/health`, `/ready`, `/api/v1/...` |

180 seconds is below the documented Hobby Fluid maximum of 300 seconds. It provides a bounded host envelope around existing HTTP admission (maximum 60 seconds), workflow (maximum 90 seconds) and cleanup; application deadlines are **not increased**. Network stalls/termination can still exhaust it. Leave Hobby memory/CPU defaults; do not add paid regions, failover, queues, billing or plans. Hobby quotas and noncommercial usage terms still apply; this is not unlimited compute.

`.vercelignore` excludes frontend sources/assets/build, exported authentication/academic backups, emulator data, logs, certificates and secret files. The frontend workspace **manifest is retained** for lockfile-consistent monorepo installation; installing workspace dependencies does not build or serve the frontend. A dedicated `backend/tsconfig.vercel.json` compiles only runtime source with all existing strict checks. Only compiled backend source, its root package metadata and shared output are explicitly included in the function bundle; test/script outputs and stale local builds are excluded from upload. Inspect the generated bundle before upload.

## Environment variables (names only; no secret values)

Configure server-only values in the **new backend project**, scoped only to the intended deployment environments. Do not copy secrets into Git, CLI arguments, screenshots or `VITE_*` variables. Do not attach production credentials to untrusted preview branches/forks.

- `NODE_ENV=production`, `FIREBASE_MODE=production`, `FIREBASE_CLOUD_APPROVED=true`.
- `FIREBASE_PROJECT_ID`, `FIREBASE_CREDENTIAL_PROJECT_ID` (exact matching project), `FIREBASE_WEB_API_KEY`.
- **New:** `FIREBASE_SERVICE_ACCOUNT_JSON`: raw JSON service account with matching `project_id`, `client_email`, valid PEM `private_key`, `type=service_account`. Store via Vercel's server environment-secret UI. Literal escaped newlines are normalized; full JSON stays private. Use an existing approved least-privilege service identity; do not grant Owner/Editor or create keys without operator review. Firebase Auth operations and Firestore access need their existing approved IAM permissions.
- Without the new variable, existing local/Render Application Default Credentials continue unchanged (`GOOGLE_APPLICATION_CREDENTIALS` where already configured). A local ADC filesystem path is not portable to Vercel. No new Google/Firebase IAM deployments were performed. Never set emulator hosts on Vercel.
- `CORS_ORIGINS`: existing exact authorized frontend origins, no wildcard. `APP_BASE_URL`: existing trusted public frontend origin for Firebase/Brevo links, **not the new API URL**.
- `TRUST_PROXY_HOPS=1` only for direct Vercel-managed ingress; verify the client IP boundary before acceptance. Do not use unlimited trust or blindly trust extra proxy hops. Existing Render/local settings are untouched.
- Preserve existing `REQUEST_TIMEOUT_MS`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `ACCOUNT_PASSWORD_MIN_LENGTH`.
- Preserve `AI_PROVIDER`, `AI_PROVIDER_ORDER`, `AI_PROVIDER_ALLOWLIST`, `AI_FREE_ONLY`, `AI_ALLOW_PAID`, `AI_FREE_MODELS`, `AI_FREE_TIER_CONFIRMED`, `AI_JSON_SCHEMA_MODELS`, `AI_JSON_OBJECT_MODELS`.
- Preserve `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_FALLBACK_MODEL` (if configured), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_AI_MODEL`. Groq remains primary and Cloudflare secondary. No new providers enabled.
- Preserve `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_WORKFLOWS_ENABLED`, `AI_WORKFLOW_TIMEOUT_MS`, `AI_WORKFLOW_MAX_CALLS`, `AI_WORKFLOW_MAX_TOOLS`, `AI_WORKFLOW_MAX_OUTPUT_TOKENS`, `AI_WORKFLOW_CONCURRENCY`, `AI_WORKFLOW_REQUESTS_PER_MINUTE`, `AI_MIN_ATTEMPT_MS`, `AI_COMPLETION_RESERVE_MS`, `AI_CIRCUIT_THRESHOLD`, `AI_CIRCUIT_COOLDOWN_MS`.
- Preserve `AI_DATA_POLICY`, `AI_SYNTHETIC_INSTITUTIONS`, `AI_INSTITUTIONAL_APPROVED_INSTITUTIONS`, `AI_GOVERNANCE_OPERATORS` and actual persisted approvals. A different API host does not authorize real-data inference.
- Preserve `EMAIL_ENABLED`, `EMAIL_LIVE_APPROVED`, `EMAIL_APPROVED_RECIPIENTS`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`. Onboarding's database-backed recipient eligibility remains unchanged. Never test live sends without separate authorization.

Do not set `FIREBASE_AUTH_EMULATOR_HOST` or `FIRESTORE_EMULATOR_HOST` in the cloud project. No actual environment, credentials, HTTPS files, rules or indexes were edited.

## Changed files

- New deployment files: `api/index.mjs`, `vercel.json`, `.vercelignore`, `vercel-static/.gitkeep`.
- New runtime/diagnostic files: `backend/src/runtime.ts`, `backend/src/serverless.ts`, `backend/src/utils/execution-context.ts`, `backend/src/config/service-account.ts`.
- Targeted runtime changes: `backend/src/app.ts`, `backend/src/config/env.ts`, `backend/src/config/firebase.ts`, `backend/src/middleware/auth.ts`, `backend/src/repositories/users.ts`, `backend/src/repositories/workflows.ts`, `backend/src/services/institution-governance.ts`.
- Regression source: new `backend/tests/serverless.test.ts`, `backend/tests/firebase-serverless.test.ts`; extended `backend/tests/workflows.test.ts`, `backend/tests/data-governance.test.ts`, `backend/tests/recovery-smoke.ts`.
- Build/records: `.gitignore`, `backend/package.json`, `backend/tsconfig.vercel.json`, `package.json`, `package-lock.json`, `AGENTS.md`, this report.

The sole new direct dependency is pinned `@vercel/functions@3.12.2`, required for the official lifetime hook. Its transitive lock entries were prepared from npm registry metadata; existing locked package versions are preserved. No install was run. `npm ci`/Vercel bundling remains an operator verification gate.

## Regression coverage and actual verification

Written isolated tests cover an Express workflow completing after its HTTP202 response closes; concurrent lazy initialization; post-response retention; initialization retry/privacy; Fluid request-context isolation; fresh authentication; service-account parsing/project isolation; server credential versus ADC selection; emulator rejection; explicit readiness probes; durable execution completion; independent-instance deduplication; shared deadline; cross-instance cancellation; retention refusal; abandoned-lease expiry without redispatch; tenant/ownership denial; mocked Groq failure followed by Cloudflare success within the same budget; unchanged official grades; bounded governance concurrency/mixed-evidence denial; fresh profile reads and transaction-fenced onboarding.

**Executed:** read-only source/Git inspection, official documentation/schema and registry-metadata reads, source checkpoint/hash preservation comparison, JSON-file inspection and `git diff --check` (final result recorded below).

**NOT executed:** dependency installation, TypeScript, ESLint, Vitest, Node regression checks, build, Vercel CLI, browser/emulators, live Firebase/AI/email or deployed integration. Standing automatic-review telemetry rejection plus the operator's keep-blocked choice still prohibit these commands or indirect substitutes in this executor. Source tests are not passing-test claims. Previous phase/operator results do not establish Phase07.4 acceptance.

## Operator commands â€” not executed here

Run on the trusted operator machine only after reviewing the standing telemetry restriction and allowing the intended local verification there. Do not disable telemetry to bypass approval controls. The SDK has not been installed here; synchronize the prepared lockfile with the approved install below rather than reinstalling unnecessarily on other environments.

```powershell
Set-Location 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm ci --include=dev
npm run typecheck
npm run lint
npm run build -w @aegis/shared
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/serverless.test.ts tests/firebase-serverless.test.ts tests/workflows.test.ts tests/data-governance.test.ts tests/gateway.test.ts tests/reliability043.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts tests/managed-auth.test.ts
npm run test:regression -w @aegis/backend
npm run build:vercel
```

These filenames were inspected in the current directory; do not accidentally select live Firebase integration suites. For broader mocked unit verification use `npm exec -w @aegis/backend -- vitest run --config vitest.config.ts`; use the existing frontend test/build commands separately for regression acceptance. Do not run emulator integration helpers against production configuration.

Existing local/Render entry (unchanged), after an approved build and with privately reviewed existing cloud configuration:

```powershell
node --env-file=backend/.env.cloud backend/dist/backend/src/server.js
```

Do not start a duplicate server on an occupied port. This command connects to configured services; it is not an isolated test and was not run here.

Optional **operator-controlled** Vercel preparation/deployment, only after local checks and secret/bundle review, using an already approved Vercel CLI (no automatic CLI installation here):

```powershell
vercel link
vercel pull --yes --environment=preview
vercel build
vercel deploy --prebuilt
```

Select the separate backend Hobby project. `pull` writes private local Vercel environment files: keep them ignored and never share/stage them. Inspect `.vercel/output` for a single backend function, shared runtime files, Node24/bom1/180-second configuration and zero frontend/static HTML or backup/secret files before `deploy`. Preview deployment is still a live action; none was performed by this agent. No production promotion or frontend switch is authorized automatically.

## Manual API probes (operator only)

These contact the new backend and were not run here. Preview deployment protection may return a platform login/401 before Express; use an operator-authorized preview session/protection mechanism, never remove application authentication to work around it. Set `AEGIS_ACCEPTANCE_ID_TOKEN` privately on your own machine for an authorized fictional test account; do not paste its value into chat, command history or reports. Report only status/timing/request IDs.

```powershell
$apiBase = 'https://YOUR-BACKEND-PREVIEW.vercel.app'
Invoke-RestMethod "$apiBase/health"
Invoke-RestMethod "$apiBase/ready"
$headers = @{ Authorization = "Bearer $env:AEGIS_ACCEPTANCE_ID_TOKEN" }
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$response = Invoke-WebRequest "$apiBase/api/v1/auth/me" -Headers $headers
$clock.Stop()
[pscustomobject]@{ Status = $response.StatusCode; LatencyMs = $clock.ElapsedMilliseconds; RequestId = $response.Headers['X-Request-Id'] }
Remove-Item Env:AEGIS_ACCEPTANCE_ID_TOKEN
$headers.Clear()
```

Do not print `$response.Content` or the authorization headers. Repeat matched role-scoped probes privately and aggregate timings rather than sharing response bodies. No cloud record mutation or AI request is needed for these GET checks.

## Controlled acceptance and latency recording

1. Verify backend `/health` and `/ready`; readiness must verify token acquisition, Firestore and Auth permissions. Check Functions region/runtime/duration and logs. Invalid credentials must give sanitized failures.
2. Record one cold and at least ten warm requests to `/api/v1/auth/me`, `/dashboard` and role-specific directories with a valid privately handled Firebase token. Compare the same evidence/role on Render and Vercel. Record status, request ID, total latency, stage durations and p50/p95; do not print tokens or content. A plain health response is not a dashboard performance measurement.
3. In an explicitly authorized fictional demonstration scope only, exercise Evidence Review, practice generation, submission/evaluation and saved-result retrieval. Record each actual provider, attempt count, HTTP/validation stage, latency and final persisted status. Multiple end-to-end successes and refresh/reconnect are required; fast diagnostics alone are insufficient.
4. Repeat one identical operation concurrently and verify one durable run/submission. Cancel through a separate session/instance and confirm no late publication. Exercise existing explicit interrupted-evaluation recovery with immutable saved answers. Do not induce destructive/live provider failures; use mocked transports for failover and termination fault injection.
5. Confirm suspended/revoked/cross-institution access is denied, mandatory password change and genuine email verification remain required, mixed/unauthorized evidence is blocked before external dispatch, free-only routing remains enforced, and no official records change.
6. Keep the existing public frontend on Render. Browser testing against a Vercel API needs a separately reviewed test-client origin/CSP configuration. Current `firebase.json` CSP and public `VITE_API_BASE_URL` remain untouched; authorizing a later API switch must address both exact CSP `connect-src` and the frontend API base, followed by a separate frontend rebuild/deploy approval.

Suggested acceptance gates: zero failures in focused mocked/security regressions; correct compiled bundle; warm authenticated GET p95 below the unchanged 12-second client timeout and materially better than the matched Render baseline; at least five authorized practice generation/evaluation/retrieval cycles completed within configured deadlines, without duplicate drafts/submissions or integrity/privacy changes. These are proposed gates, not observed results or an SLA.

## Remaining limitations and rollback

- No measured improvement or deployed success yet. Build/lockfile/bundle/SDK/runtime compatibility and actual Hobby availability remain unverified locally and on Vercel.
- Firestore region is unknown. Mumbai cannot guarantee proximity to that database. No database migration is proposed.
- Process-local HTTP rate-limit buckets and provider circuits/observations remain instance-local and reset on cold start. Durable workflow/diagnostic admission still protects those operations across instances; this does not make all HTTP limits globally shared. Operator review is required before claiming general multi-instance production acceptance. No security check was disabled or relaxed.
- `waitUntil` cannot survive process termination, guarantee completion, provide exactly-once external inference or turn an already submitted provider request into a resumable transaction. Existing bounded leases/recovery retain history and prevent duplicate publication.
- Free Hobby/function/provider/Firebase quotas can still exhaust. No billing or paid service was enabled. Platform and provider outages remain possible.
- Existing workflows still make multiple authorization/event transactions by design. Further deduplication must preserve fresh revocation and transaction fences; no speculative cache was added. Frontend response timeouts remain unchanged.
- Operator account/IAM/secret setup, actual Vercel preview, protected endpoint tests and end-to-end browser acceptance remain blockers. No frontend hosting change, Firestore rules/index deployment, key creation/rotation or public cutover occurred.

Rollback needs **no data rollback**: retain the public frontend's existing Render API URL/CSP and existing Render deployment. If an operator later tests Vercel unsuccessfully, stop using that test URL and disable/delete only the new Vercel project through a separate reviewed action. Do not delete records or restore old database/source snapshots. If source rollback is needed, review only this phase's diff against the saved baseline; preserve the pre-existing `firebase.json` change and any newer operator work. No automatic Git revert/reset is prescribed.

## Official references checked

- [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
- [Function limits / Fluid Hobby duration](https://vercel.com/docs/functions/limitations)
- [waitUntil API and shared function lifetime](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package)
- [Vercel configuration schema](https://openapi.vercel.sh/vercel.json)
- [Regions](https://vercel.com/docs/regions)
- [Official Node builder lifecycle (API `vercel-build` / function install command)](https://github.com/vercel/vercel/blob/main/packages/node/src/build.ts)

Final source integrity review: phase tracked changes pass `git diff --check` when excluding the byte-preserved, operator-owned `firebase.json`. The full-tree check reports its pre-existing extra blank line at EOF; it was intentionally not changed. Hash comparison found no changes to frontend/CSS, AI adapters/gateway/contracts/tools, onboarding/email source, Render entry point or protected environment files. No files are staged. Existing lock entries are unchanged apart from the new root SDK declaration; fourteen new transitive/package entries were added. Executable and production acceptance remain pending.


## Phase07.4.1 — retained failover fixture repair

8 December 2026. Operator-reported local `npm test` found one failure in `backend/tests/workflows.test.ts`, “preserves Groq-to-Cloudflare failover within the retained shared attempt budget.” Received failed/deterministic/AI_ALL_PROVIDERS_UNAVAILABLE with zero model attempts. No overall passing-test count or post-repair result is inferred from that observation.

**Confirmed root cause: isolated fixture configuration.** The test populated AI_PROVIDER_ALLOWLIST, AI_FREE_TIER_CONFIRMED and structured-capability lists but omitted AI_FREE_MODELS. Its default is empty. `createGateway` in backend/src/services/ai/gateway.ts marks Groq/Cloudflare models freeEligible only when BOTH the exact provider:model entry and provider tier confirmation are present. With AI_FREE_ONLY=true and AI_ALLOW_PAID=false, policy returns cost_policy for both primary models. Skipped events occur before circuit admission, transport dispatch or started-attempt accounting; the exhausted candidate list returns AI_ALL_PROVIDERS_UNAVAILABLE. Thus zero attempts and deterministic mode correctly represent no selected transport, rather than lost waitUntil state or fabricated failure accounting.

The fixture has approved synthetic institution/evidence, configured/allowlisted adapters, declared json_schema (Groq) and json_object (Cloudflare) capability, fresh closed circuits and sufficient existing call/token/deadline ceilings. Earlier passing-intent Groq-to-Cloudflare fixtures in cloudflare.test.ts, groq-validation.test.ts, data-governance.test.ts and Examiner workflow tests already supply AI_FREE_MODELS as well as tier confirmation. Other createGateway call sites in workflows.test.ts were inspected; positive external fixtures supply model approvals, while unconfigured diagnostic fixtures intentionally test no dispatch. No additional same-defect repair was identified.

**Repair:** add only these exact synthetic approvals to the failing test's parsed gateway environment:

```text
AI_FREE_MODELS=groq:openai/gpt-oss-20b,cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast
```

This is a test fixture field, not an environment-file change or production approval. Both transports remain isolated mocks; connectivity mocks stay no-op synthetic success and do not establish live health. Groq deliberately throws AI_NETWORK_ERROR; the Cloudflare mock returns contract-valid cited output and reports 30 tokens. No hidden retry or mock production fallback was added.

All original assertions remain intact: completed/cloudflare/null error, exactly two model attempts, incomplete usage, each transport called once, one failed attempt, clean successful fallback metadata, and unchanged official fixture marks. Added assertions require free-only/paid-disabled settings; configured, approved, structured/free-eligible models and closed circuits; genuine governance/readiness; one retained promise; exactly Groq-failed then Cloudflare-succeeded persisted attempts; original network error with unknown failed usage; counts equal actual mock invocations; only the 30 reported successful tokens; and reservations within existing shared ceilings. No timeouts or budgets changed.

**Files changed for 07.4.1 only:** backend/tests/workflows.test.ts, AGENTS.md, docs/PHASE074_VERCEL_MIGRATION.md. All uncommitted Phase07.4 migration files and the pre-existing operator firebase.json modification are preserved. Recovery is artifacts/phase0741/01-before.zip, before.json, 02-repaired-source.zip and final.json; this is an incremental source checkpoint, not a database backup.

**Actual verification:** source inspection, fixture comparison, Git whitespace review and baseline hash comparisons only. No npm/node/compiler/lint/test/build/browser/live command was executed because the standing telemetry/executor restriction remains binding. The repair is saved but no passing result is claimed. This failure establishes a fixture omission; it supplies no evidence of a production gateway/runtime regression. Production Vercel/Render performance and migration acceptance remain pending.

Operator-only focused retest from the repository root on the trusted local machine, subject to the existing approval decision; do not run these through a blocked executor or disable telemetry to bypass it. No reinstall is required for this test-only change:

```powershell
npm run build -w @aegis/shared
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/workflows.test.ts -t "preserves Groq-to-Cloudflare failover within the retained shared attempt budget"
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/workflows.test.ts tests/serverless.test.ts tests/gateway.test.ts tests/cloudflare.test.ts tests/groq-validation.test.ts tests/data-governance.test.ts
npm run typecheck
npm run lint
npm test
```

All listed focused suites use isolated fixtures/mocked transports; no live integration or provider-quota test is selected. Record actual results after execution. No deployment, cloud record, frontend, CSS, secret, Render configuration or production gateway change is part of this repair.


## Phase07.4.2 — production module-loader compatibility

8 December 2026. Operator reports a successful Vercel build/deployment followed by HTTP500 FUNCTION_INVOCATION_FAILED even for GET /health. The supplied runtime stack is ERR_REQUIRE_ESM from jwks-rsa/src/utils.js requiring jose/dist/webapi/index.js. This supersedes the earlier “not deployed” status only as an operator observation; no repaired deployment or HTTP200 is claimed.

### Exact dependency evidence

| Package | Current locked version | Published latest inspected | Relevant contract |
| --- | --- | --- | --- |
| firebase-admin | 14.5.1 | 14.5.1 | Node >=22; requires jwks-rsa ^4.0.1 |
| jwks-rsa | 4.1.0 | 4.1.0 | CommonJS; requires jose ^6.1.3; Node ^20.19.0 / ^22.12.0 / >=23 |
| jose | 6.2.19 | 6.3.1 | ESM-only; current supported major is v6 |
| jose compatibility alternative | not installed/selected | v5.10.0 last v5 inspected | Dual CJS/ESM, but no longer listed for security updates |

These are exact lockfile and registry/source observations. The executor-visible node_modules tree does not expose installed manifests for these packages; no npm ls command or deployed filesystem inspection ran. Verify actual operator installation and bundled versions with the commands below. An npm ci from this unchanged lock should resolve the listed current versions; a successful clean install and artifact review remain required, not assumed executed.

The npm source archives for Admin14.5.1, JWKS4.1.0, JOSE6.2.19 and JOSE5.10.0 were downloaded into memory for source inspection and checked against registry SHA512 integrity. Selected public source/metadata is saved under artifacts/phase0742. No package was installed, executed or written into node_modules.

### Confirmed cause and repair choice

The static import graph is API index -> serverless runtime -> Firebase auth -> token-verifier -> utils/jwt -> jwks-rsa -> src/utils.js -> require('jose'). JWKS also uses JOSE decoders in its passport integration. This occurs before Express creates the /health route or the serverless initialization error handler can run. Build/typechecking alone does not exercise the deployed loader.

Node24 normally supports requiring synchronous ESM graphs. Vercel's documented default disables this interoperability. JOSE6 is ESM-only and JWKS4 relies on that Node feature. The operator stack matches this incompatibility; exact production process flags were not inspected. This is not evidence of incorrect Firebase credentials, Firestore IAM, AI failure or an inherently incompatible Node24 release.

Both linked upstream issues remain open and auth0/node-jwks-rsa PR508 (lazy dynamic imports) is unreleased in the latest published4.1.0. Upgrading Admin to its already-locked latest cannot fix this. JOSE6.3.1 is still ESM-only, so an unrelated version refresh would not remove the loader requirement.

A scoped npm override `jwks-rsa -> jose5.10.0` was evaluated. Its published require exports support the four APIs JWKS uses: importJWK, exportSPKI, decodeJwt and decodeProtectedHeader; JWKS handles both KeyObject and CryptoKey results. It could avoid the synchronous-ESM requirement without globally downgrading other JOSE consumers. However, the current JOSE security policy lists only v6 for security updates. Neither the older4.15.9 issue workaround nor5.10.0 was selected. No private fork, unpublished PR tarball, manual node_modules patch or weakened token verification was introduced.

**Chosen maintained-chain repair:** keep all dependency versions and package-lock.json unchanged; enable native require(ESM) with Vercel's documented nonsecret startup option:

```text
NODE_OPTIONS=--experimental-require-module
```

vercel.json now records this under its runtime env property. This applies to the separate Vercel backend function and is not a Render environment change. Vercel still supports this property, although it is in the legacy section and recommends Project Settings for environment management. Review/apply the same startup option in the backend project's Environment Variables settings. If NODE_OPTIONS already has legitimate flags, preserve them and merge the required flag; resolve contradictory --no-experimental-require-module settings. Do not print other values, modify secret files, remove telemetry flags or set process.env.NODE_OPTIONS inside application JavaScript: startup configuration must take effect before imports.

This restores an ordinary Node module-loading capability. It does not disable TLS, JWT algorithms/signatures, token expiry, Firebase revoked-token verification, IAM, profile status/roles, institution boundaries or governance. The existing verifyIdToken(token, true) call and all application auth code remain byte-unchanged. No new dependency, engine change, timeout, provider, retry or execution-policy change is needed.

### Security review limits

The current upstream security policy lists v6 only. Exact-version GitHub reviewed-advisory queries for jose6.2.19 and5.10.0 returned zero results during this read-only review; responses are saved in artifacts/phase0742. This is not a complete dependency audit, a future security guarantee, or a claim that unsupported v5 is maintained. No npm audit, executable scan or production cryptographic acceptance test was run. Keep normal operator security-update review; remove the compatibility option only after an upstream/runtime replacement is verified in the actual artifact.

### Regression source

New backend/tests/firebase-module-loading.test.ts runs actual Node child-process loaders when an operator executes it; Vitest's transformed imports alone could hide the defect. The positive probe takes the startup flag from the Vercel configuration, requires the real Firebase Auth/App/Firestore entrypoints, resolves JWKS/JOSE from the actual Firebase dependency location, and checks CommonJS/ESM function identity. It exercises JWKS's actual signing-key conversion with a freshly generated synthetic RSA2048 key, accepts its valid signature and rejects tampered input, and checks the JOSE APIs used by JWKS. No generated key/token is logged, persisted or submitted anywhere; only safe result/version fields are emitted. No Firebase app, credentials, OAuth request or live token verification is initialized.

A separate disabled-feature control expects ERR_REQUIRE_ESM from the current chain, reproducing Vercel's problematic loading mode even on a normal Node24 machine where the default would hide it. Child processes inherit the operator environment unchanged; the loader flag under test is the only runtime behavior selected. No telemetry disablement, skipped test, unsafe cast, authentication stub or production fallback is added. The crypto fixture checks key/API compatibility; it does not establish live Firebase login, revocation or authorization acceptance.

### Files and preservation

This repair changes only vercel.json, new backend/tests/firebase-module-loading.test.ts, AGENTS.md and this report. package.json/package-lock.json, Node24 engine, bom1, Fluid,180-second host limit, entrypoint/bundling/includeFiles/build scripts, waitUntil context/retention, Firestore fencing/recovery, performance optimizations, provider code, frontend/CSS, rules/indexes and existing Render/onboarding/email source are preserved. The operator's pre-existing .gitignore addition is untouched. No cloud, local HTTPS or secret environment file changes occurred.

Recovery: artifacts/phase0742/before.json and01-before.zip, followed by02-runtime-repair.zip and final.json. These preserve source, not database records. Never restore them over newer valid source.

### Operator verification and activation (not executed here)

All existing executor/telemetry restrictions remain binding. The following commands are for the operator's trusted local environment after its approval review; the agent did not run them or indirect substitutes. No live API, Firebase data, email or AI request occurred during this task.

```powershell
Set-Location 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm ls firebase-admin jwks-rsa jose
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/firebase-module-loading.test.ts tests/firebase-serverless.test.ts tests/serverless.test.ts tests/managed-auth.test.ts tests/data-governance.test.ts tests/workflows.test.ts
npm run typecheck
npm run lint
npm test
npm run build:vercel
node --experimental-require-module --input-type=module -e "await import('./api/index.mjs'); console.log('Backend entry imports loaded')"
```

The final import-only smoke loads the compiled entry but does not invoke its handler, create a Firebase app or assert readiness. If the installation is stale/incomplete, the operator can run `npm ci --include=dev` from the unchanged lock before the commands. A clean CI install is also an acceptance gate; no reinstall was performed here. The negative loader control is intentionally caught by the regression and should not be interpreted as a failed acceptance check.

For a build-output review, use the existing operator-controlled `vercel pull --yes --environment=preview` and `vercel build` process after privately reviewing linked project/environment scope. Do not deploy automatically. Check the generated function's runtime environment includes the startup option and the traced auth/JWKS/JOSE graph is included, with Node24/bom1/Fluid/maxDuration180 preserved. No dependency override or bundling transformation is required. The built artifact itself and Vercel's runtime application of NODE_OPTIONS remain unverified until the operator runs those checks.

In Vercel, open the **aegis-ai-api backend project only**, then Settings -> Environment Variables. Set/review NODE_OPTIONS with the documented option for Production and any intended Preview environment, preserving other legitimate options. Runtime env in vercel.json is also recorded for repeatable source deployments; never copy credentials into this file. Redeploy manually so a new process receives the startup setting. Merely updating a variable or assigning process.env after startup cannot fix an already-running process. The existing deployed code can use the Project Settings repair without any cryptographic package downgrade; do not switch the public frontend, redeploy Render or alter Firebase data.

After operator-controlled redeployment:

```powershell
$apiBase = 'https://aegis-ai-api.vercel.app'
$health = Invoke-WebRequest "$apiBase/health"
[pscustomobject]@{ Endpoint = 'health'; Status = $health.StatusCode; RequestId = $health.Headers['X-Request-Id'] }
$ready = Invoke-WebRequest "$apiBase/ready"
[pscustomobject]@{ Endpoint = 'ready'; Status = $ready.StatusCode; RequestId = $ready.Headers['X-Request-Id'] }
```

Require actual HTTP200 from **both** endpoints and absence of ERR_REQUIRE_ESM in the new deployment logs. Health200 alone does not establish credentials, IAM or auth readiness. Ready503 after the loader repair is a separate sanitized dependency/IAM/configuration problem and must remain a blocker. Then perform separately authorized managed-account login, revoked/suspended/foreign-institution denial and synthetic Copilot acceptance using the existing plan. No live acceptance result is claimed here.

**Actual results:** source/package/archive/advisory/documentation inspection only. Regression tests, clean install, typecheck, lint, build, Vercel bundling, runtime flag activation and deployed /health plus /ready checks are UNEXECUTED by this agent. No commit, push, merge, deployment, billing or paid service action occurred.

References reviewed: [Firebase issue3181](https://github.com/firebase/firebase-admin-node/issues/3181), [JWKS issue507](https://github.com/auth0/node-jwks-rsa/issues/507), [unreleased PR508](https://github.com/auth0/node-jwks-rsa/pull/508), [Vercel native ESM option](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration), [Vercel runtime env property](https://vercel.com/docs/project-configuration/vercel-json#env), [JOSE security support](https://github.com/panva/jose/security), and npm registry metadata/source integrity for the exact versions listed above.


## Phase07.4.3 — production account-email investigation and source repair

10 December2026. Operator reports the Mumbai deployment now supports authentication, Firestore and AI practice generation/evaluation. Those reports are preserved as observations, not blanket acceptance of every earlier phase. This change is limited to account-email execution and diagnostics.

### Evidence and exact limits of the diagnosis

The complete supplied logs-12968754-1796890717853.csv was read:17 event rows containing4 Sent,4 Delivered,3 First opening and6 Clicked events, all dated7 December2026. Addresses, message IDs and verification links were neither copied into this report nor logged. This export confirms the earlier local cloud-connected sends; it does not establish which later production request reached Brevo, which account/filter the later event search covered, or the error returned by a failed POST.

The current route already chains/awaits repository preparation, transport and persistence before sending its HTTP response. A routine successful response does not abandon a fire-and-forget email promise. The specific “email outcome is unconfirmed” message comes from a caught error after the old in-memory dispatched flag was set, or a saved ambiguous operation. That flag was set before calling the transport and therefore did not prove an HTTP request left the process. A subsequent HTTP429 EMAIL_COOLDOWN is generated by the application's durable admission ledger, not proof of Brevo HTTP429. Admission reserves the cooldown before link generation/dispatch; an uncertain outcome intentionally retains it to prevent duplicate mail.

Confirmed source weaknesses repaired:

- An admitted operation used the HTTP/browser AbortSignal throughout transport. Browser timeout/disconnect could abort it; work/outcome persistence had no explicit Vercel retention on that path.
- All post-entry transport/response/persistence failures collapsed into unknown without safe failure-stage/status diagnostics. A local transport configuration rejection could be mislabeled ambiguous even though fetch had not occurred.
- The Brevo payload used a64-character operation hash as IdempotencyKey, while current documentation specifies UUID idempotencyKey. New operations now persist and use one random provider UUID, keeping the existing hashed ledger ID private and unchanged in meaning. This is a verified contract mismatch, **not proof that it caused the historical unknown outcome**; a definitive Brevo400 should normally have taken the old known-rejection branch.
- A known provider acceptance could lose its persisted receipt after a transient write/acknowledgement failure. The implementation now retries receipt persistence once without another send.
- Cooldown exceptions lacked Retry-After even though the durable record held the actual wait time.

Exact original Brevo failure remains **unresolved**: the old code did not record whether it was the unchanged6-second transport deadline, network/TLS error, ambiguous upstream failure, invalid acceptance body or persistence failure. The initial read-only Vercel query required reauthentication. After the operator accepted reconnection, authentication succeeded: the historical10 December07:50-08:30 UTC query was rejected because it exceeded Hobby one-hour runtime-log retention. A latest30-minute email query (08:21:41-08:51:41 UTC) returned no matching logs. This is not proof that no earlier email request occurred; no historical failure trace was recovered. No live endpoint or Brevo API request was issued to manufacture evidence. The serverless-lifecycle contribution is a confirmed exposure, not a proven cause of a particular historical send.

### Implemented boundaries

Existing server-derived recipient ownership, institution/status/provisioning checks, mandatory password setup, genuine Firebase verification, emergency live-email gates, exact testing allowlist and neutral password-recovery responses remain in place. No arbitrary client recipient is accepted. The renderer, verification controls, shared DTOs, Firebase configuration, rules/indexes, AI and premium CSS remain unchanged.

The email route registers its entire operation with the existing request-local Vercel lifetime hook. It still awaits completion before replying; no fake queued/delivered response was added. Hook-registration failure blocks admission. Before durable admission, request cancellation still prevents dispatch. After admission, preparation/transport uses its own bounded signal derived from the **existing REQUEST_TIMEOUT_MS**, so browser cancellation cannot abort an authorized send. Brevo's existing6000ms timeout remains unchanged. This does not raise a global timeout or make waitUntil a durable queue. Final Firestore transactions use their existing SDK bounds and the host function ceiling; process termination can still leave a saved preparing/dispatching/unknown operation, which is never automatically redispatched.

New operation records include providerOperationId, a dispatch-start marker and content-free outcome diagnostics. Existing records are not migrated or replayed. Transactional admission, immutable operation identity, duplicate suppression, minimum60-second cooldown, longer provider Retry-After and maximum2 admissions/hour remain enforced. Automatic verification retains its stable once-per-account/email key, including after failures; recovery requires the existing explicit Request verification link action, which creates a new operation after the applicable cooldown/window. Refreshes and StrictMode are not hidden resend mechanisms. An explicit resend is a new, user-requested email and can produce another message if an earlier unknown attempt was accepted; it is never claimed to provide exactly-once inbox delivery.

Pre-dispatch failures and recognized definitive provider rejections produce not_sent; transport loss, HTTP408/5xx, duplicate-key responses, malformed/oversized successful responses and missing receipts remain unconfirmed. HTTP401/403/429 retain definitive rejection and Retry-After classification even if their response body cannot be decoded. Unknown/unrecognized HTTP400 bodies stay conservative. A successful201 with a validated messageId records API acceptance only. Acceptance persistence is transactional/idempotent, with at most one extra receipt-write attempt; no recovery path repeats transport.send. If persistence remains unavailable, the operation stays uncertain, not falsely delivered.

Brevo request decoding is bounded to16000 bytes under the same timeout, including response-body consumption. API authentication remains api-key, HTTPS endpoint remains https://api.brevo.com/v3/smtp/email, and redirects remain forbidden. The internal recipient authorization object is never serialized. Provider UUIDs are persisted before dispatch and are never treated as permission to bypass the application's ledger/cooldown. Brevo documents a finite idempotency TTL; the application does not depend on that TTL to replay an uncertain operation.

### Sanitized diagnostics

New email-local tracing emits started/ok/error stages: recipient_authorization, admission, firebase_action, transport, provider_response and persistence. Logs carry the server-generated requestId, measured duration, allowlisted failure category, actual upstream HTTP status where observed, and recognized provider code only. Separate terminal outcome logs are best-effort and do not alter delivery results. Nested stage timings can overlap and must not be added as exclusive durations.

No addresses, names, UID/institution identifiers, keys, tokens, URLs, oobCode, email contents, message IDs, raw exceptions or provider messages are logged. Persisted operation diagnostics use only those safe categories/statuses; receipt messageId remains private operational data, not log output. For example, transport/timeout identifies an ambiguous timeout; provider_response/upstream_rejected with status401 identifies a rejection; admission/cooldown has no upstream status and means no new dispatch. Unknown Brevo error codes are discarded rather than echoed.

### Files and regression source

Modified: backend/src/routes/account-email.ts, backend/src/repositories/account-email.ts, backend/src/services/account-email.ts, backend/tests/account-email.test.ts, AGENTS.md and this report. Created: backend/src/services/email-diagnostics.ts. No provider, workflow, shared execution-context, frontend, CSS, dependency, environment, HTTPS, Render or deployment-configuration files were modified.

Existing email assertions are preserved. The transport fixture now supplies a valid synthetic UUID and its Vitest send mock is typed to the existing MailTransport contract. New isolated tests cover HTTP/serverless retention; post-admission disconnect versus early cancellation; hook refusal; failed Firebase preparation; explicit new-operation recovery after cooldown; hourly ceilings; legacy ambiguous non-replay; network and simulated timeout ambiguity; receipt-write failures before and after commit; UUID serialization; actual provider rejection status and sanitized diagnostics; duplicate/408/5xx/invalid-success responses; stalled response bodies; and configuration rejection. Existing managed-provisioning/cross-institution/suspension/recipient and neutral-recovery coverage remains intact. Tests never initialize Firebase Admin, query live records or send email; all actions, stores and fetches are synthetic fixtures/mocks.

Recovery: artifacts/phase0743/before.json and01-before.zip, plus final.json and02-email-repair.zip. These are source checkpoints, not database backups. Never restore them over newer valid work.

### Verification and operator acceptance

**Executed by the agent:** source/Git inspection, complete supplied CSV read, official documentation review, Git whitespace and preservation hashes. **UNEXECUTED:** npm/node/compiler/lint/unit/build/browser checks, new deployment, provider requests and real delivery. Existing telemetry/executor restrictions remain binding; written tests are not passing-test claims.

Operator-only local commands, under the existing approval policy and using installed dependencies; no reinstall is required for this source-only change:

```powershell
Set-Location 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/account-email.test.ts tests/managed-auth.test.ts tests/account-security.test.ts tests/account-provisioning.test.ts tests/serverless.test.ts
npm run typecheck
npm run lint
npm test
npm run build:vercel
```

Do not execute these in a rejected executor, use indirect equivalents or disable telemetry to evade approval. No cloud/emulator integration command is necessary for these mocked checks.

After the operator reviews and manually deploys the change, a separately authorized controlled delivery test should:

1. Privately confirm the correct Vercel deployment environment has EMAIL_ENABLED, EMAIL_LIVE_APPROVED, FIREBASE_CLOUD_APPROVED, BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME and APP_BASE_URL. Do not print values or keys. The sender must be approved in the Brevo account associated with the API key; an SMTP key is not an API key. Review Brevo's existing account/IP authorization if diagnostics report401/403; do not disable security or purchase static-egress services as an automatic workaround.
2. Use one authorized provisioned test account/mailbox, complete mandatory password change and sign in afresh. Permit exactly one automatic request. Record requestId, safe stage outcome/status/category, HTTP result and ledger state; never export the link/token/address in logs shared with others.
3. Match any201 acceptance to the correct Brevo account and unrestricted relevant date window. Independently confirm Sent/Delivered events and actual receipt. An accepted API response alone is not delivery. Open the genuine Firebase action privately, refresh the session and verify academic access only after Firebase confirms email ownership and existing enrollment/authorization conditions hold.
4. Refresh/reopen another tab and confirm no automatic duplicate. During cooldown, an explicit click must give internal EMAIL_COOLDOWN plus a positive Retry-After, without a new provider transport. Do not clear or manually edit rate/operation records.
5. For a **confirmed not_sent** outcome, repair the identified provider/configuration issue privately and make one explicit new request only after Retry-After expires. For an **unknown/dispatching/legacy** outcome, inspect the mailbox and provider events before considering an explicit resend; never replay the old operation. Hourly limits remain binding. Do not deliberately induce live failures or consume quota to test them; mocked tests cover fault injection.

No live delivery result is claimed. The exact pre-repair production cause, provider sender/key/account/IP eligibility, actual transport latency and post-repair inbox/Firebase completion remain acceptance blockers. No users or academic records were changed, no ownership flag was manually set, and no commit/push/merge/deployment or paid service action occurred.

Official references: [Brevo transactional request/response](https://developers.brevo.com/reference/send-transac-email), [UUID idempotency and finite TTL](https://developers.brevo.com/docs/heterogenous-versions-batch-emails), [Vercel request lifetime retention](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Brevo rate limits](https://developers.brevo.com/docs/api-limits).
