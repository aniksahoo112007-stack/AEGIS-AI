# Phase 04.2 Cloudflare structured-output compatibility

5 December 2026. **Targeted source patch saved; new executable verification and full Cloudflare acceptance remain pending.**

## Recovered state and confirmed observations

The existing workspace, AGENTS, implementation reports, Phase 04.1 recovery checkpoint, current transports, gateway contracts, tests, configuration and installed Zod conversion declarations were inspected. Existing valid source was preserved; no older checkpoint was restored. The user reports Groq minimal inference, structured compatibility and Student Copilot Evidence Review are working. Cloudflare minimal inference passed; its AEGIS structured diagnostic returned `AI_INVALID_REQUEST`, actual upstream HTTP 400, one transport attempt and 440 ms latency. These are user-reported local results, not new executor checks.

The user's independent native Cloudflare request returned a structured `message` object using a bare `response_format.json_schema`. It also exposed serialized completion content, token usage, approximately 3.916 neurons and a returned model alias `@cf/meta/llama-3.3-70b-json`. Current configured Cloudflare model remains `@cf/meta/llama-3.3-70b-instruct-fp8-fast`; this fix does not replace it with the returned alias. The environment already selects auto routing in the requested order `groq,cloudflare,gemini,openrouter,local`; no environment edit was necessary. Its synthetic-only data policy and existing designated synthetic institution are preserved.

## Findings and limits on root-cause attribution

The old Cloudflare adapter **already used a bare schema**, unlike Groq's `{name, strict, schema}` wrapper. An incorrect envelope wrapper is therefore not an established cause of this HTTP 400. The old request instead reused the entire Groq-oriented `wireSchema`, generated with a newer dialect declaration and required nullable fields for sections that the AEGIS contract makes optional. The successful direct request demonstrated a much smaller schema; it did not test those nested, nullable and literal constraints. This is a provider-compatibility risk, not proof of a particular unsupported keyword.

The old response parser accepted `result.response` but did not support completion-only responses or record returned model metadata and actual successful HTTP status. Those are established source defects. The new adapter normalizes these shapes while retaining strict gateway validation.

Cloudflare's official [JSON mode documentation](https://developers.cloudflare.com/workers-ai/features/json-mode/) and its [native provider implementation](https://github.com/cloudflare/ai/blob/main/packages/workers-ai-provider/src/utils.ts) specify a bare schema. The documentation cautions that complex tasks/schemas may fail and that JSON mode does not support streaming. The configured model's [parameter documentation](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) supports native `max_tokens`. These primary sources were read; no authenticated API request was made.

The exact rejected schema keyword/combination remains **unconfirmed**, because the sanitized AEGIS diagnostic did not preserve the full rejected provider response and a live full-schema retest was not performed. This report does not claim that `$schema`, `const`, nested schemas or numeric/string bounds are categorically unsupported by Cloudflare. The patch removes avoidable representation differences without removing the actual validation constraints. Full acceptance requires a successful real full-schema response and authorized workflow verification.

## Targeted implementation

All transport changes are inside `cloudflareTransport` in the existing transport module:

- Generate a separate schema from the unchanged `agentOutputSchema`, using draft-07 and inlined nested schemas. Omit the dialect declaration from the native payload. Represent literals with semantically equivalent singleton enums. Retain all field types, nested structures, required base fields, optional task sections, bounds, patterns and closed-object constraints. Do not modify the shared/Groq `wireSchema`.
- Keep the native request shape `{type:'json_schema', json_schema:<bare schema>}`. Never add Groq's name/strict/schema wrapper. Use the same Cloudflare-specific schema in prompt guidance and the response format.
- Keep the existing native `max_tokens` bound and cancellation signal; explicitly request `stream:false`. No reasoning parameters, automatic retry, schema downgrade, larger workflow budget or provider-independent retry budget were added. Explicit `json_object` capability remains available only when already configured; a failed schema request never silently switches modes.
- Accept native `result.response` objects and JSON strings. When the native response is absent/null, accept serialized `result.choices[0].message.content`. A present malformed response is rejected rather than replaced with more convenient completion data.
- Honor refusal/content-filter and non-stop finish metadata even when a convenience object is present. Malformed/failed envelopes are rejected. Existing bounded JSON decoding remains in place.
- Normalize actually returned `result.model` or top-level `model`, actual HTTP status and reported prompt/completion/total token counts. Missing model or usage fields remain unknown. Returned aliases are metadata, not configuration or permission changes.
- Preserve the existing HTTP classifier. HTTP 400 remains `AI_INVALID_REQUEST`, HTTP 429 remains rate-limit/quota classification and HTTP 503 remains provider-unavailable. Parsing failures after an actual HTTP 200 record that actual status rather than fabricate 400/429. No raw provider error body, token or account identifier is published through errors.
- Keep strict backend Zod, citation and privacy validation unchanged. A syntactically valid object containing invented citations, invalid fields or out-of-range values is still rejected by the gateway.

Neuron measurements are not fields in the shared token-usage ledger. To protect the verified Groq/shared contracts, this fix does not add a new shared billing schema or map neurons into tokens, money or a fabricated cost. Reported token counts and actual model identifiers are supported; persisted/displayed neuron accounting remains a limitation.

## Before/after request comparison

| Property | Successful direct request | Earlier AEGIS Cloudflare | Saved Cloudflare patch |
| --- | --- | --- | --- |
| Schema envelope | Native bare object schema | Native bare object schema | Same native bare shape |
| Schema scope | Single required message | Full shared Groq-oriented schema | Full AEGIS contract with native optional sections and equivalent literal enums |
| Dialect/references | None shown | Default generated dialect metadata | Draft-07 conversion, no dialect annotation, nested schemas inlined |
| Backend validation | Not established by direct request | Strict AEGIS Zod and citations | Same strict validator, byte-preserved |
| Token parameter | Not specified in supplied excerpt | Native `max_tokens` | Same native bounded parameter |
| Streaming | Non-streaming response observed | Relied on native default | Explicit `stream:false` |
| Response support | Object plus serialized completion | Native response only | Object, JSON string, completion fallback when native field absent |
| Metadata | User observed model/usage | Actual model/status not recorded | Actually returned model/status and token counts; missing values unknown |
| Acceptance | Simple JSON demonstrated | Full structured diagnostic failed | New source is unexecuted; full acceptance pending |

## Groq regression protection

The entire source prefix before `export function cloudflareTransport` matches the preflight SHA-256 hash. That prefix includes `openAITransport`, Groq's headers/body/reasoning/parser, its generated `wireSchema`, common JSON/error handling and the backend output/privacy/citation validation functions. The universal gateway, provider contracts and existing Groq/workflow regression files also match preflight hashes. No shared transport implementation was changed to achieve Cloudflare compatibility.

The complete current `backend/.env` is byte-identical to preflight, preserving every key, model, permission/allowlist, cost/privacy setting and the existing Groq-first order. The only configuration edits align the default order and example file with the user's already-configured `groq,cloudflare,gemini,openrouter,local`; Groq remains first. Lockfile and Vite hashes also match. No dependency install, Firebase operation, push or deployment was performed.

New mocked regression source adds cross-provider assertions: Cloudflare schema generation must not mutate Groq's schema; a healthy Groq route must complete without calling Cloudflare; a mocked Groq HTTP 503 can use Cloudflare second within the same shared attempt budget; and a subsequent Groq request retains its exact strict wrapper, completion-token parameter, reasoning controls, headers and response normalization. These assertions are written but **not executed**. Source-byte preservation is established; executable regression success is not claimed.

## Actual verification status

`backend/tests/cloudflare.test.ts` adds focused mocked coverage for native request construction, nested constraints, optional fields, response variants, model/token/status metadata, minimal inference, declared capabilities, refusals/truncation, malformed responses, HTTP errors, citation rejection, Groq priority and bounded fallback. Existing tests were preserved without modification.

No compiler, lint, test, build, integration, browser or live inference check was executed for Phase 04.2. Previous automatic review rejected `npm run check` and `npm run test:integration:providers` because of unapproved Visual Studio telemetry with an unverified payload. The user chose to keep verification blocked and explicitly preserved that boundary. No rejected check, indirect equivalent, telemetry disabling or integration-helper substitute was attempted.

Filesystem/source inspection and hashes establish preservation and checkpoint integrity only. They are not TypeScript, runtime or full-schema verification. Full Phase 01/02 integration acceptance and later full phase acceptance remain pending. The user's verified working Groq flows are recorded separately from these blocked executor checks.

## Exact local verification steps

These commands are **pending instructions for the user's own reviewed local terminal**, not permission to run blocked checks through this executor. Their telemetry behavior is not certified safe by source inspection. Retain the existing restriction until verification is performed under the user's approved local controls. Do not install packages or reset/reseed/restart Firebase to run them.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/cloudflare.test.ts tests/gateway.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

The focused tests mock all provider transports/fetch calls and contain only synthetic credentials/evidence. That does not certify executor telemetry, which is why none was run here. The separately rejected provider integration command remains blocked; no alternate emulator helper is proposed as a bypass.

For source-only local inspection, the following avoids provider requests and emulator writes:

```powershell
git --no-optional-locks diff -- backend/src/services/ai/transports.ts backend/tests/cloudflare.test.ts backend/src/config/env.ts backend/.env.example
Get-FileHash -LiteralPath '.\package-lock.json', '.\frontend\vite.config.ts' -Algorithm SHA256
```

After local verification, ensure the backend application loads the saved source; use the existing watcher or reload only the backend application if needed. Existing commands are `npm run dev -w @aegis/backend` and `npm run dev -w @aegis/frontend` in separate terminals with shared already built. None was executed here. Leave running Firebase emulators and existing records intact.

Live acceptance steps, performed by the user when appropriate:

1. Keep Groq enabled and first. Confirm the provider view still shows the existing Groq configuration and requested order; never edit keys/models/permissions or force a real failure to test failover.
2. Respect the existing diagnostic windows: at most two administrator starts/minute and 30 seconds between checks for the same provider. Wait a full administrator start window after prior checks before a new diagnostic. Use fresh operation IDs through the normal buttons; replaying an old operation repeats its immutable old result.
3. Recheck Groq minimal/structured operation and Evidence Review as regression acceptance, recording actual local results. These remain user actions, not background execution.
4. Run Cloudflare Structured compatibility directly after the relevant start/cooldown window. Record actual status, attempt count, model and token usage. A new success would verify acceptance of the full supplied schema for that synthetic diagnostic, not every workflow outcome.
5. Verify an authorized full Cloudflare evidence workflow only through a legitimate bounded route. Do not disable Groq or demote it to force production failover. The mocked tests exercise controlled secondary routing without disrupting the working primary; real Cloudflare workflow acceptance remains pending until actually observed.
6. If HTTP 400 persists, retain Groq unchanged and capture only sanitized provider error code/message and schema/request shape for further diagnosis. Exclude tokens, account/institution/student identifiers and academic content. Do not weaken output validation or claim full Cloudflare compatibility based on the simple message test.

## Files and recovery

| File | Change |
| --- | --- |
| `backend/src/services/ai/transports.ts` | Only the Cloudflare function: schema, request and response normalization |
| `backend/src/config/env.ts` | Default lower-priority order aligned; Groq remains first |
| `backend/.env.example` | Same example order; actual environment untouched |
| `backend/tests/cloudflare.test.ts` | New mocked native and Groq regression source |
| `AGENTS.md` | Phase 04.2 scope, Groq protection and actual status |
| `docs/IMPLEMENTATION_REPORT.md`, `docs/IMPLEMENTATION_REPORT.txt` | Current findings/status prepended; earlier reports preserved |
| `docs/CLOUDFLARE_COMPATIBILITY_FIX.md` | Detailed comparison, limits and local verification steps |

Recovery folder: `artifacts/phase042-cloudflare/`. Preflight source archive precedes all edits; milestone01 saves the isolated adapter; milestone02 saves the full latest source/tests/docs plus source hash manifest, recovery status, preservation status and verification status. Real environment files, credentials, emulator records, dependencies/build output and private preservation metadata are excluded. These are source checkpoints, not database backups; never restore an older snapshot over newer valid work unnecessarily.

Remaining limitations: exact rejected full-schema feature unknown; new regressions/strict checks/build/integration unexecuted; real full-schema/full-workflow Cloudflare acceptance and browser verification pending; neuron persistence not added. Verified Groq remains the protected primary. No Phase 05, paid activation, key change, dependency reinstall, Firebase reset/reseed/restart, push or automatic deployment occurred.
