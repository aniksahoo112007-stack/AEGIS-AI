# Targeted Groq validation investigation

5 December 2026. Source patch saved. Executable verification and full acceptance PENDING.

## Confirmed source findings

The user reports both providers operational and automatic fallback completing Practice Assessment and Evidence Review. Current key-free environment inspection confirms Groq then Cloudflare, 15000 ms transport timeout, 45000 ms workflow timeout, maximum 3 attempts. The complete environment was preserved, not edited. These successful live workflows are user-reported results, not fresh executor verification.

1. Backend validateOutput groups schema/type/bound constraints, blank summary, missing/unknown citations and unsafe output into AI_OUTPUT_VALIDATION_FAILED. A later configured-secret guard uses the same code. Groq had no sanitized detail because gateway classification was explicitly limited to Cloudflare. Thus fast inference/valid structured JSON did not establish evidence or safety acceptance, and historical failure codes cannot identify the exact field.
2. A new attempt's reason field contained the previous failed attempt code. The success event spread that initial attempt object without clearing reason. Its actual error was already null. Mission Control rendered error ?? reason as an unlabelled failure message. This explains successful Cloudflare attempts displaying AI_OUTPUT_VALIDATION_FAILED as if it were their own error. This is confirmed source-level provenance/presentation ambiguity, not evidence of Cloudflare validation failure.
3. Workflow persistence replaces an attempt by ID with its latest event rather than merging another provider's failure object. Successful circuit handling clears that provider's lastFailure. No cross-provider validation/error-object merge was found in those paths. Earlier failed attempts remain legitimate immutable history.

## Changes

- Reuse the existing sanitized classifier for Groq and Cloudflare after authoritative structured-output rejection. Generalize its exported name to providerOutputValidation while retaining the cloudflareValidation compatibility export. Acceptance logic is unchanged.
- Groq failures now expose optional validation.stage and safe issues[].path/code through provider attempts, existing administrator diagnostic results and Mission Control failed-attempt details. Classification distinguishes contract constraints, citations and output-safety/secret rejection. It records neither raw Zod messages/values nor unknown key names, academic content, aliases, credentials or hidden reasoning. Arrays use [] and unrecognized path names use *. Maximum twelve issues.
- Success explicitly clears error and reason. A separate optional fallbackReason records the preceding failure code only as provenance. Fresh success events contain no failure validation report, error origin or retry metadata. Failure details remain on their own failed attempt.
- Mission Control labels successful attempts as having no own failure, and separately labels fallback context. It also understands historical success records with reason populated, without rewriting stored records. Validation details render only for failed rows.
- No provider prompt edits were made: exact live Groq rejection fields are not yet known, so there is no evidence supporting a particular prompt change. Collect the newly sanitized result first. No transport/schema/parser, Cloudflare adapter, inference request, model, credential or output validation changes were made.

The shared schema edit is a backward-compatible optional fallbackReason field. Gateway edits only extend post-rejection diagnostic classification and correct attempt provenance. They do not change routing order, attempts, token reservation, deadlines, retries, circuits, authorization, privacy, citations or strict acceptance.

## Confirmed versus unconfirmed

Confirmed: missing Groq instrumentation and the success reason/UI ambiguity above. User-reported: successful failover workflows and recurrent fast Groq validation failures. Unconfirmed: which exact contract/citation/safety field caused those historical live Groq failures; whether future safe issues will show a consistent pattern. No raw response was fetched or retained to guess the answer. JSON parsing, refusal and truncation have other adapter error paths; Groq transport parsing is intentionally unchanged, and this patch does not invent a more specific subtype for ambiguous adapter errors. Backend AI_OUTPUT_VALIDATION_FAILED with a decoded completion now gets concrete safe classification. HTTP 200 and validation origin are retained.

## Verification

New backend/tests/groq-validation.test.ts covers Groq contract/type/value rejection, unknown/missing citations, unsafe/secret output redaction, administrator detail propagation, healthy primary success and successful Cloudflare fallback without inherited error metadata. Two frontend tests cover historical fallback context and safe Groq failed-row detail. Existing transport/backend regression source is preserved; no checks ran.

All new typecheck, lint, tests, production build, integration, browser and live API checks are NOT RUN/BLOCKED. The previous automatic approval rejection for unapproved Visual Studio telemetry and the user's keep-verification-blocked decision remain binding. Neither rejected npm run check / npm run test:integration:providers nor indirect equivalents, telemetry workarounds or alternate integration helpers were attempted. Source/archive hashes are preservation evidence only, not executable correctness.

For the user's own reviewed local terminal, pending commands are listed below. They are not certified telemetry-free and are not permission to bypass the restriction through this executor:

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/groq-validation.test.ts tests/gateway.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

After approved local verification/loading the source, use a fresh normal Groq structured diagnostic or authorized workflow after existing cooldown/start limits. Inspect only the sanitized validation stage/path/code on Groq's failed row or administrator result. On fallback success, inspect its own no-failure status and separately labelled prior-attempt context. Never disable a working provider or change budgets to force a result. Old operation IDs replay their immutable old results; historical missing diagnostics cannot be reconstructed by this source patch. No Firebase restart/reset/reseed is needed.

## Preservation, files and recovery

Modified: backend/src/services/ai/cloudflare-validation.ts and gateway.ts; shared/src/ai-gateway.ts; frontend/src/components/AgentMissionControl.tsx; frontend/src/test/agents.test.tsx (two additive cases); AGENTS.md; both implementation reports. Created: backend/tests/groq-validation.test.ts and this report. Entire backend/src/services/ai/transports.ts, actual environment, installed dependency versions/lockfile, working Vite and existing provider/backend tests are preserved. No database or Firebase commands, dependency installation, push/deploy, paid services or Phase 05.

Recovery folder: artifacts/groq-validation. Preflight source precedes changes; milestone02-source.zip is the incremental final patch checkpoint with source-manifest.json, RECOVERY_STATUS.md, preservation-status.json and verification-status.json. It excludes environment/secrets/dependencies/emulator data and is not a database backup. Preserve newer valid work rather than restoring older files unnecessarily.

Remaining blockers: actual live Groq field-level rejection still unknown until a fresh sanitized observation; all new executable checks and UI rendering unverified; full earlier phase integration/acceptance remains pending. Provider-specific prompt changes are deliberately deferred until justified by evidence.
