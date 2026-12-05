# Phase 04.2 final Cloudflare reliability patch

5 December 2026. Source saved; acceptance PENDING. No executable verification performed.

## Findings

The user reports a previous live JSON-object diagnostic PASS (HTTP 200, 8077 ms), followed by HTTP 200, one attempt, 3446 ms, AI_OUTPUT_VALIDATION_FAILED with origin validation. In the inspected code this means a decoded completion reached the authoritative backend output/secret validation. Malformed completion JSON, refusal and truncation use different adapter errors. Contract fields/types/bounds, missing/unknown citations, empty summary and output safety/secret checks all previously collapsed into the reported generic failure. The exact historical failing field cannot be recovered without retained issue metadata; no raw provider/academic response was collected to guess it. Intermittent valid JSON is not proof of a valid AEGIS contract.

## Changes

- Cloudflare-only prompt guidance explicitly requires exactly one JSON object, the five base fields, boolean true human approval, correct arrays/enums, supplied evidence aliases only, and omission of irrelevant optional sections. With no evidence, it directs empty citations/recommendations and insufficient_data. Existing schema, privacy fences and authoritative Zod/citation/safety validator are unchanged. No type coercion, citation repair, JSON fence stripping, fabricated evidence or silent mock fallback was added.
- New cloudflare-validation.ts classifies actual rejected outputs into contract, citations or safety. It mirrors only classification after an authoritative rejection, not acceptance. Up to 12 safe issues record only canonical field paths and enum error codes. Missing fields, invalid types/values/formats, bounds, empty summaries, unknown/missing citations and safety rejection are distinguished. Array indices become [] and unknown path names become *. No Zod messages, raw inputs, unknown key names, aliases, expected/received values or provider text are stored. Safety/secret rejection reports only a generic root issue.
- The Cloudflare adapter separately attaches safe JSON/envelope/refusal/truncation stages, retaining actual HTTP status and existing error codes. Backend contract/citation rejection remains HTTP 200 with AI_OUTPUT_VALIDATION_FAILED and validation origin.
- Optional backward-compatible validation metadata is carried through ProviderError, provider attempt records and diagnostic results. The gateway attaches it only to Cloudflare failures. Authorized Provider Operations renders the stage and path/code list. These small shared DTO/gateway changes are necessary to persist/display Cloudflare diagnostics; Groq requests, parser, schema and validation behavior are untouched.

## Correction decision and budgets

No automatic correction attempt was added (zero new attempts). The current administrator diagnostic deliberately permits one transport. The adapter has no shared call/token reservation interface; a hidden second fetch would misreport transport count and could exceed shared workflow budgets. Preserving this boundary is preferable to an unaccounted retry. Existing gateway retry/failover/circuit logic remains unchanged and bounded by its original budget; no new correction allowance is granted. The new regression source asserts one fetch for invalid/valid one-attempt requests and no correction for refusal/truncation/JSON errors. Failed citations/safety checks are never bypassed. No circuit reset, threshold change or forced retry was added.

## Preservation and tests

The entire environment is byte-preserved, including keys, models, cost/privacy approvals and Groq-first order. The original byte prefix before cloudflareTransport is preserved, including Groq and common transport/schema/parser/output-validation functions. No existing tests were edited. Lockfile and Vite match preflight. No dependency/provider installation, Firebase read/write/lifecycle command, seeding, push, deployment or paid activation occurred.

New backend/tests/cloudflare-reliability.test.ts covers required fields, wrong types/enums, bounds, blank summary, unknown-property/value redaction, nested paths, citations, safety, valid JSON-object generation, HTTP 200 validation provenance, malformed JSON, refusal/truncation, bounded one-attempt behavior and Groq isolation. All new and existing executable checks remain UNEXECUTED for this patch. Tests are written source, not passes. Hash/archive comparisons verify source preservation only. Historical and user-reported results are not converted into fresh compiler/runtime acceptance.

Prior automatic review rejected npm run check and npm run test:integration:providers for unapproved Visual Studio telemetry with an unverified payload. The user kept verification blocked. Neither rejected check nor indirect variants, telemetry disabling or alternate integration helpers were attempted. No live API call or browser verification was performed.

## Exact local follow-up

The following are pending commands for the user's own reviewed terminal, not permission to bypass the executor restriction and not a telemetry-free certification:

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/cloudflare-reliability.test.ts tests/cloudflare.test.ts tests/gateway.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

After approved local checks and loading the backend/UI changes, leave Groq enabled and first. Wait for existing circuit/diagnostic cooldown and administrator start windows, then run a fresh Cloudflare structured diagnostic through normal authorized controls. A completed old operation ID replays its old immutable result. Inspect validation.stage and issues[].path/code if it fails; share only those safe details, never raw content or keys. HTTP 200 is transport success, not contract acceptance. Do not force a circuit reset, disable Groq or increase budgets to obtain a green result. Existing Firebase emulators and records must remain intact.

## Files and recovery

Modified: shared/src/ai-gateway.ts; backend/src/services/ai/contracts.ts, gateway.ts and the Cloudflare function in transports.ts; frontend/src/pages/ProviderOperations.tsx; AGENTS.md and both implementation reports. Created: backend/src/services/ai/cloudflare-validation.ts; backend/tests/cloudflare-reliability.test.ts; this report.

Recovery: artifacts/phase042-reliability/preflight-source.zip and milestone02-reliability-source.zip with source-manifest.json, preservation-status.json, verification-status.json and RECOVERY_STATUS.md. Environment/secrets/dependencies/emulator data are excluded. These are source checkpoints, not database backups; preserve newer work instead of restoring older snapshots unnecessarily.

Remaining limitations: historical exact invalid field unknown; prompt consistency and safe diagnostic rendering not runtime verified; all new checks/build/integration/live acceptance pending; no automatic correction implemented. Full earlier phase integration acceptance remains pending. No Phase 05.
