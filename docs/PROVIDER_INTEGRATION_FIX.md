# Phase 04.1 critical provider integration fix

5 December 2026. Source changes saved; runtime acceptance **PENDING**.

## Findings and evidence

The existing workspace, AGENTS instructions, prior reports/checkpoints, installed package metadata, gateway, workflow repository, REST routes and browser clients were inspected. Newer valid work was preserved. One temporary executor transport disconnect was recovered without restoring older source. No dependencies were installed and no Firebase command or provider inference was executed.

The user's independent Groq request using `openai/gpt-oss-20b` returned `Hello AEGIS`; their independent Gemini request returned HTTP 503. These are user-reported observations. A successful text request does not establish native structured-output compatibility or successful AEGIS orchestration.

Source inspection established these defects:

1. `UniversalGateway.diagnose` used `AI_RATE_LIMIT` for its own 30-second per-provider diagnostic cooldown, before calling either inference or connectivity transports. A connectivity check followed immediately by inference could therefore show the same apparent provider error for both providers without sending inference upstream.
2. When no transport was attempted because a circuit was open, diagnostics substituted the circuit's old `lastFailure`. An earlier upstream 429 could be reported again even though the new request never reached that provider.
3. Student readiness filtered display-state names. An expired open circuit retained the display state `circuit_open`, while only an actual admitted request could move it to a recovery probe. Readiness could therefore exclude an otherwise eligible recovery route. Successful diagnostics were not an explicit original prerequisite; the defect was the coupling to display state.
4. The saved environment explicitly selected `AI_PROVIDER=gemini`. Its order also put Gemini first. An explicit provider selection does not use the other providers just because they are allowlisted.
5. The saved data policy is `synthetic_only`, with no synthetic institution designated. Configured credentials and free-policy eligibility do not authorize processing academic evidence externally. This is a legitimate remaining policy block, preserved by the fix.
6. Diagnostic completion invalidated only administrator metadata. Copilot configuration used the default two-minute cache and no mount/focus refresh. Its unavailable state could outlive a recovered route.
7. The REST client discarded every HTTP 429 body, hiding the distinction between internal durable admission failures and provider failures. The durable diagnostic limiter also grouped active concurrency and the two-starts-per-minute quota into one code.
8. Minimal inference used 24 output tokens with no GPT-OSS reasoning controls. This was a compatibility/length risk, **not evidence that it caused the reported rate-limit errors**. Groq requests used the older `max_tokens` parameter.

Old records do not contain sufficient transport provenance to retrospectively assign every user-reported failure to a particular branch. The pre-dispatch internal error is proven by source inspection; actual historical upstream HTTP status is not inferred from the old generic code.

## Request paths

Administrator: Provider Operations confirmation -> authenticated `PATCH /api/v1/admin/ai/providers/diagnose` -> global REST limiter and current administrator authorization -> `WorkflowRepository.diagnoseProvider` -> durable operation replay/conflict checks -> per-administrator/shared admission transaction and lease -> `UniversalGateway.diagnose` -> local diagnostic cooldown -> selected-provider policy/circuit/attempt/deadline checks -> Groq transport -> `POST https://api.groq.com/openai/v1/chat/completions` -> bounded decode and strict validation -> sanitized persisted result -> released lease -> query invalidation.

Connectivity checks use the provider's metadata endpoint instead of completion. Connectivity is never recorded as successful inference or strict structured compatibility. The diagnostic targets only its selected provider and permits one inference transport; it does not silently fail over to another provider.

Student: authenticated `GET /api/v1/ai/configuration` -> current role/profile and server routing/cost/privacy/probe eligibility -> Copilot explanation. An explicit `PATCH /api/v1/ai/runs` passes current ownership/classroom/subject authorization, durable idempotency/deduplication, start/concurrency admission and evidence guards -> bounded orchestration -> `AIProvider.generate`/`UniversalGateway.execute` -> approved provider policy/circuit checks -> Groq transport -> output/citation/privacy validation -> durable attempt/event/result publication. Readiness does not replace any execution-time authorization or policy check.

The ordinary REST limiter returns `RATE_LIMITED`; workflow start-window admission returns `AI_RATE_LIMITED`, active workflow admission returns `AI_BUSY`, and provider budget exhaustion remains `AI_BUDGET_EXHAUSTED`. None proves an upstream HTTP 429. Existing limits remain enabled.

## Targeted changes

- Keep the 30-second diagnostic cooldown, two administrator starts/minute, one active diagnostic per administrator, shared global admission, workflow limits and immutable operation replay. Internal cooldown now returns `AI_DIAGNOSTIC_COOLDOWN`, origin `internal`, zero transport attempts, no upstream status and remaining wait time. Durable quota and busy-slot failures have distinct codes and messages saying no upstream request was dispatched.
- Attach optional, backward-compatible origin/transport-attempt/HTTP-status/retry metadata to diagnostic results and provider attempt records. Actual HTTP 503 stays `AI_PROVIDER_UNAVAILABLE`; actual 429 stays `AI_RATE_LIMIT` or quota classification as appropriate. Old results remain unknown where provenance was not recorded.
- Report fresh diagnostic attempt failures rather than old circuit history. A single diagnostic attempt exhausting its budget retains its actual recorded upstream failure. Circuit skips have zero attempts and no invented HTTP response. Authentication quarantine remains enforced and has operator-action guidance rather than misleading cooldown-only guidance.
- Add non-mutating `probeEligible` metadata, respecting credential quarantine, active recovery leases and cooldown expiry. The actual gateway still permits only one half-open probe. Readiness accepts an eligible expired circuit, including an idle half-open state after cancellation, without declaring it healthy or requiring a prior successful diagnostic. Active probe exclusion remains enforced.
- Save only these two authorized environment routing changes: `AI_PROVIDER=auto` and `AI_PROVIDER_ORDER=groq,gemini,openrouter,cloudflare,local`. Use that order in defaults and the example configuration as well. Preserve every key/model/approval/privacy/cost setting and all other environment bytes. Explicit provider modes continue to honor their single-provider contract.
- For Groq, use `max_completion_tokens`. For the two exact GPT-OSS models, request `reasoning_effort=low` and `include_reasoning=false`; do not combine it with `reasoning_format`. Minimal inference is bounded to 256 output tokens; structured diagnostics use 1000, both still clamped by the existing gateway/workflow limits. Existing workflow token/deadline budgets are unchanged.
- Keep native `response_format.type=json_schema`, strict schema, required fields, closed objects and nullable optional sections, followed by the unchanged strict AEGIS output and citation validator. No tools, streaming, relaxed parsing, paid activation or mock fallback were added.
- Administrator cards show local cooldown and diagnostic provenance, disable new checks until the provider cooldown expires and re-enable using one cleaned-up display timer, without provider polling. Diagnostic completion invalidates provider metadata and Copilot configuration in that client.
- Copilot configuration alone uses 15-second freshness, mount/focus refresh and manual refresh. Display actionable configuration/cost/privacy/circuit reasons while retaining deterministic academic tools. Separate browser windows refresh through focus/manual refresh; no cross-window cache synchronization is claimed.
- Decode only allowlisted internal diagnostic admission errors in an HTTP 429 JSON body, bounded to 100 ms, 8192 bytes and the existing request signal. Retain generic header-driven fallback for other paths, HTML, stalled/oversized/unrecognized responses; no mutation retries were introduced.

Groq-first routing means a healthy eligible Groq route is attempted before Gemini and Gemini cannot spend workflow budget first. Real failed attempts still consume the shared budget; no provider is granted an independent retry budget. Existing preference for a validated provider within the same workflow is preserved for later agent stages.

## Direct request comparison

| Property | User's successful direct request | Saved AEGIS Groq request |
| --- | --- | --- |
| Endpoint/model | Groq chat completions, `openai/gpt-oss-20b` | Same endpoint and configured model; keys unchanged |
| Authentication | Direct key configured by user | Existing server-side Bearer authorization; never sent in prompts/browser metadata |
| Content | `Reply with only Hello AEGIS` | Minimal diagnostic requests `READY`; workflows send de-identified authorized evidence aliases |
| Output format | Plain text | Minimal diagnostic: plain text; academic/structured diagnostic: native strict JSON schema plus local validation |
| Token/reasoning controls | Not supplied in the reported example | Bounded `max_completion_tokens`; exact GPT-OSS models use low reasoning effort and omit reasoning output |
| Other options | Not established by the report | Existing temperature 0.1, `stream=false`, no model tools, redirects rejected |
| Timeouts/cancellation | Independent PowerShell request | Existing per-attempt timeout, one shared workflow deadline and combined abort signals |
| Admission | No AEGIS admission | REST, durable admission, local diagnostic cooldown and circuit policy before transport |
| Result evidence | User saw `Hello AEGIS` | New runtime requests not executed here; mock regression source added, unexecuted |

Groq's official [structured-output documentation](https://console.groq.com/docs/structured-outputs) lists `openai/gpt-oss-20b` for strict mode, with all fields required and `additionalProperties=false`. [Reasoning documentation](https://console.groq.com/docs/reasoning) describes the GPT-OSS controls, and the [API reference](https://console.groq.com/docs/api-reference) recommends `max_completion_tokens`. Source was reviewed against these requirements and mocked wire-contract assertions were added. Live native schema acceptance remains unverified; the direct plain-text success does not prove it.

## Diagnostic interpretation

| Result | Source | Upstream request for that result? | Action |
| --- | --- | --- | --- |
| `AI_DIAGNOSTIC_COOLDOWN` | Internal 30-second provider diagnostic window | No | Wait for the displayed retry deadline and use a fresh check |
| `AI_DIAGNOSTIC_RATE_LIMIT` | Durable two-starts/minute administrator quota; API HTTP 429 | No | Wait for the indicated remaining window |
| `AI_DIAGNOSTIC_BUSY` | Active administrator diagnostic/shared slots; API HTTP 429 | No | Wait for the current execution/lease to finish |
| `AI_CIRCUIT_OPEN`, origin circuit | Circuit/probe admission | No | Honor the circuit cooldown; a successful diagnostic is not required before an eligible recovery probe |
| `AI_AUTH_ERROR`, origin circuit, zero attempts | Existing credential quarantine | No new request | Operator review of server credentials/configuration; do not wait forever for cooldown |
| `AI_RATE_LIMIT`, origin upstream, HTTP 429 | Actual HTTP response | Yes | Honor provider Retry-After; approved workflow fallback remains bounded |
| `AI_PROVIDER_UNAVAILABLE`, origin upstream, HTTP 503 | Actual HTTP response | Yes | Provider unavailable; auto workflows may try another approved provider |
| Origin transport, no HTTP status | Network/timeout/transport issue | Transport invoked; HTTP response not established | Review the stated transport failure; do not infer an HTTP status |
| Origin policy, zero attempts | Approval/cost/privacy/capability | No | Review the relevant server policy without bypassing it |

A completed operation ID replays its immutable saved diagnostic, including a cooldown failure. Retrying a lost response must retain its operation ID; a new check after cooldown uses a fresh ID through the normal buttons. Old results are not rewritten. The administrator quota covers all providers and kinds together, so rapidly checking both providers can exhaust it even if no account-level upstream quota is exhausted.

## Verification status

Eighteen focused regression cases were added across gateway, workflow, client-native and UI tests. Coverage includes zero-dispatch cooldowns, stale circuit failures, expired-circuit readiness, actual upstream 429 versus 503, native GPT-OSS JSON wire contracts and headers, minimal text inference, a durable Groq-first Student evidence workflow, data-policy gating, diagnostic quota/busy admission, readiness cache invalidation, displayed provenance and bounded 429 decoding. Existing cooldown and HTTP-classification assertions were strengthened; the older Gemini-first recovery scenario now explicitly pins that test's intended order.

**Every new/updated test is UNEXECUTED.** No typecheck, lint, test, build, integration, browser or live provider result is claimed for these changes. No equivalent indirect commands, telemetry disabling or transport workarounds were used to evade the prior rejection.

Automatic approval review previously rejected `npm run check` and `npm run test:integration:providers` because they triggered traffic to an unapproved Visual Studio telemetry endpoint whose payload had not been verified safe. The user explicitly kept verification blocked and reiterated that decision. Those checks remain blocked; their names are not instructions to rerun them. Earlier 245 passing Phase 04.1 tests and earlier typecheck/lint apply to an older source state and do not verify this fix. Full Phase 01/02 integration acceptance and full later-phase acceptance remain pending.

Filesystem inspection confirms that reversing only the two routing substitutions recreates the original environment hash, proving all other environment bytes including API keys are preserved. Lockfile and frontend Vite hashes match this fix's preflight. Archive/file hashing verifies checkpoint integrity only, not program correctness. No fresh database comparison was performed; no database, seeding or emulator lifecycle command was issued.

Installed metadata was inspected without loading provider clients or installing packages: TypeScript 6.0.3, Zod 4.6.7, Vitest 5.1.2, TanStack Query 5.108.4, Vite 8.4.1, Express 4.22.3, React 19.3.1 and Firebase Admin 14.5.1. No dependency or lockfile edit was needed. Browser rendering remains unverified.

## Local operator follow-up

The pending standard local verification commands are listed for the user's own reviewed Windows terminal. They were **not run here** and are **not certified telemetry-free**. Do not execute them through the restricted executor or treat this list as authorization to bypass the rejected checks. Telemetry clearance/user-controlled local execution is still needed before claiming results.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run typecheck
npm run lint
npm test
npm run build
```

There is no new approved emulator integration command in this fix. Both rejected checks remain blocked, and other integration helpers were not used as substitutes. Do not start/reset/reseed emulators to verify this change.

Safe source-only local inspection can use:

```powershell
git --no-optional-locks diff --stat
Get-FileHash -LiteralPath '.\package-lock.json', '.\frontend\vite.config.ts' -Algorithm SHA256
```

Existing startup commands, after local verification/configuration review, are `npm run dev -w @aegis/backend` and `npm run dev -w @aegis/frontend` in separate terminals, with a previously built `@aegis/shared`. The existing combined command is `npm run dev`. None was executed here. Ensure the backend actually loads the saved source/environment; an existing watcher may reload source, otherwise reload only the application backend when appropriate. Leave Firebase Authentication/Firestore emulators and their records intact.

For a controlled first Groq acceptance, wait at least one full administrator start window after prior diagnostics, select Groq **Minimal inference directly**, and inspect actual origin/attempt/HTTP-status metadata. A preliminary connectivity check is unnecessary. After another start window, use Structured compatibility to validate real native JSON-schema behavior. Finally, use Student Evidence Review only after the applicable data-handling policy has been legitimately approved. No successful live Copilot outcome is claimed until that sequence actually completes.

For a genuine synthetic demo institution, the server must explicitly designate its existing institution ID in `AI_SYNTHETIC_INSTITUTIONS`, and the existing account must already have the required synthetic flag. Do not relabel real records, overwrite data or approve institutional processing simply to make readiness green. Real institutional processing requires the established explicit data-policy approval. No institution identifiers or privacy settings were changed by this fix.

## Modified files and recovery

| Files | Purpose |
| --- | --- |
| `shared/src/ai-gateway.ts`, `shared/src/workflows.ts` | Optional diagnostic/attempt/status provenance and readiness reasons |
| `backend/src/services/ai/contracts.ts`, `gateway.ts`, `transports.ts` | Error provenance, cooldown/circuit truth, bounded Groq request compatibility |
| `backend/src/repositories/workflows.ts` | Distinct durable admission and policy-aware recoverable readiness |
| `backend/src/config/env.ts`, `backend/.env.example` | Groq-first default order |
| `backend/.env` | Only two authorized routing changes; keys excluded from checkpoints |
| `frontend/src/pages/ProviderOperations.tsx`, `AgentCopilot.tsx` | Actionable diagnostics/readiness and cache/timer behavior |
| `frontend/src/services/api-client.ts` | Bounded allowlisted internal diagnostic 429 details |
| `backend/tests/gateway.test.ts`, `workflows.test.ts`, `recovery-smoke.ts` | Mock/native regression source; unexecuted |
| `frontend/src/test/providers.test.tsx`, `agents.test.tsx` | UI regression source; unexecuted |
| `AGENTS.md`, `docs/IMPLEMENTATION_REPORT.md`, `docs/IMPLEMENTATION_REPORT.txt`, this report | Current authorization, findings, actual status and recovery |

Recovery folder: `artifacts/phase041-provider-fix/`. Preflight archives preserve the preceding source; milestone01 saved routing/diagnostics/readiness; milestone02 saves the completed targeted patch and reports with a hash manifest, recovery notes and verification/preservation status. These are source-only checkpoints, not database backups, and exclude environment secrets. Do not restore an older milestone over valid newer work.

Remaining blockers: unexecuted strict checks/regressions/build/integration; unresolved executor telemetry approval; legitimate external-evidence data-policy approval; real Groq structured inference and end-to-end Copilot acceptance; browser verification. Existing process-local gateway health/probe limits and multi-instance operational caveats remain. No Phase 05, public deployment, paid provisioning, push, dependency reinstall or emulator reset/reseed/restart occurred.
