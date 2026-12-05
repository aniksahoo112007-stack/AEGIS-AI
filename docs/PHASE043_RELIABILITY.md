# AEGIS AI Phase 04.3 — reliability architecture and recovery

Latest follow-up: the operator reported 183/187 passing focused backend tests. The four failures received targeted fixture/expectation corrections with stronger assertions; production source remains unchanged. Post-patch retest is PENDING and no executor check ran. See [PHASE043_REGRESSION_RESOLUTION.md](PHASE043_REGRESSION_RESOLUTION.md) and artifacts/phase043-regression-resolution/01-targeted-regression-source.zip. Earlier verification statements below describe the original implementation execution.


5 December 2026. **Source implementation saved. Production/live acceptance PENDING. No executable verification was performed under the existing telemetry restriction.**

## A. Execution audit and confirmed findings

Read AGENTS, prior implementation reports and latest Hub recovery notes, then traced Copilot start -> authenticated REST -> current institution/subject authorization -> durable admission/idempotency/leases -> Guardian -> agent model call -> gateway/provider serialization -> decoding/validation -> tool -> fenced transactional finish -> saved practice retrieval/recovery. A pre-modification source checkpoint was saved.

Confirmed source defects/weaknesses:

1. One universal generation object made practice questions and evaluation feedback optional/nullable, although downstream consumers require them. The previous Examiner guard rejected missing questions late but could not influence generation or provider acceptance. Recovery tasks could similarly be absent/empty before proposal tooling.
2. Groq's strict response schema and the same large schema embedded in user content duplicated irrelevant task fields. The Cloudflare JSON-object prompt also described every task's optional sections rather than only the requested task.
3. OpenAI-compatible decoding threw before returning RawCompletion on truncation, refusal and bad JSON. Thus a valid envelope's returned model and token usage could disappear from failed-attempt provenance. Unknown metadata on HTTP errors still cannot legitimately be invented.
4. Generic AI_OUTPUT_VALIDATION_FAILED covered constraints, citations and safety, and could trigger provider-wide failure counting. An output constraint is not proof that the provider's transport is down. Blindly retrying unsafe output could also attempt to force acceptance.
5. Workflow output-token configuration limited a nominal per-call allowance, but lacked one explicit shared reservation counter for every actual failed/fallback transport and potential correction. The old fixed division/cap could starve longer practice outputs and reasoning while increasing every timeout would unnecessarily slow short tasks.
6. Saved evaluation recovery returned the original terminal run. It preserved idempotency but could never create a safe new evaluation for the same immutable answers.
7. User-facing execution messages exposed generic infrastructure errors and had no ledger event identifying entry into persistence. Quota failure text still named Gemini even for other providers.

User-reported observations (not new executor passes): both active providers perform live inference; both have passed structured probes; fallback has completed workflows; Groq has intermittent validation failures; Cloudflare can exceed 15 seconds; actual practice/history records exist. The exact content/field behind each historical failure remains UNKNOWN. Reduced schema/token pressure is a justified source-level improvement, not a measured post-patch success claim.

## Before and after

| Boundary | Earlier behavior | Phase 04.3 source behavior |
| --- | --- | --- |
| Generation | Universal nullable sections | Purpose-specific mandatory task fields |
| Groq strict prompt | Schema duplicated in prompt and response format | Task schema in response format; JSON-object routes get needed schema guidance |
| Cloudflare | Universal prompt/optional sections | Concise task instruction and task schema, existing declared JSON-object mode preserved |
| Provider success | Generic contract could pass without required task payload | Task contract, citations and safety must pass first |
| Decode failures | Known model/usage often lost | Safe envelope metadata retained without rejected content |
| Recovery calls | No admitted targeted correction | At most one recorded safe correction, after eligible alternatives and within shared ceilings |
| Circuit | Task failure could imply provider-wide outage | Contract/content failures degrade observation; transport/protocol failures retain circuit protection |
| Evaluation recovery | Reattach terminal run only | Explicit bounded new execution linked to unchanged submission |
| UI | Raw/generic failure messages | Actual-event stages, plain-language status, expandable diagnostics, safe retry/history actions |

```mermaid
flowchart TD
  A["Authorized evidence and immutable submission"] --> B["Purpose-specific contract and prompt"]
  B --> C["Admitted provider attempt"]
  C --> D{"Envelope, JSON, contract, citations and safety"}
  D -->|"Accepted"| E["Tool and authorization-fenced transaction"]
  D -->|"Eligible failure, budget remains"| F["Approved fallback or one safe correction"]
  F --> C
  D -->|"Unsafe or budget exhausted"| G["Durable failure, saved records retained"]
  E --> H["Workflow completed and owned result retrieval"]
```

The loop is bounded by transport count, conservative token reservations, deadline, circuits and one correction flag. No adapter performs hidden retries.

## B. Purpose contracts and provider strategies

New backend/src/services/ai/task-contracts.ts composes authoritative shared schemas; public AgentOutput remains compatible.

| Purpose | Mandatory generation payload beyond common fields | Provider output ceiling | Groq timeout | Cloudflare timeout |
| --- | --- | --- | --- | --- |
| diagnostic / Evidence Review | No unrelated fields; findings optional | 700 tokens | Existing 15 s | Existing 15 s |
| practice | questions: 1-3 strict prompt/referenceAnswer/rubric objects | 1800 tokens | Existing 15 s | Bounded 25 s |
| evaluate | practiceFeedback with advisory score/null and feedback | 1800 tokens | Existing 15 s | Bounded 25 s |
| recovery / intervention | summary >=3 characters, tasks: 1-6 matching proposal tooling | 1800 tokens | Existing 15 s | Existing 15 s |
| Attendance / hypothetical marks | Deterministic calculation, no model contract | No inference | No inference | No inference |

Common fields remain summary, evidenceIds, uncertainty, recommendations and boolean true requiresHumanApproval. Relevant original bounds, closed objects, citation and safety checks remain authoritative. Practice prompts prefer one concise question within the existing 1-3 contract; MCQs, model-generated IDs and irrelevant recovery/evaluation fields are not requested. Accepted practice output cannot omit questions; accepted evaluation cannot omit feedback; accepted proposal output must satisfy the downstream required task count and objective length.

Evaluation returns aggregate advisory feedback only, with no model-supplied question IDs or replacement reference answers. The server already requires the exact authorized question-ID set at submission and maps the evaluation to those original server-held questions, immutable answers and private rubrics. Any invented output question-ID/answer fields violate the strict task contract. Keys remain private until successful authorized evaluation finalization.

Groq retains the configured key/model, endpoint, strict native schema mechanism, low GPT-OSS reasoning effort and omitted reasoning output. Only optional task-relevant fields become nullable to satisfy strict all-properties-required mode; mandatory questions/feedback/tasks never do. The working Cloudflare JSON-object capability is preserved; no configuration was switched to native schema. It receives the compact task schema/instructions needed for JSON-object generation. A declared native-schema branch remains available without being automatically enabled or certified. Explicit unspecified-purpose legacy callers retain their compatibility schema. Inactive optional adapters were not newly activated or live-certified.

Primary documentation reviewed: [Groq structured outputs](https://console.groq.com/docs/structured-outputs), [Groq reasoning](https://console.groq.com/docs/reasoning), [Cloudflare JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/). These support provider-specific schema shapes/controls; they do not prove the new complete AEGIS payloads work live.

## C. Layered validation and metadata

HTTP response, envelope, JSON, task contract, citations, safety, tool validation and transactional completion remain distinct. Actual HTTP 200 can carry an invalid task result; it is never rewritten as an upstream 429. Groq/Cloudflare known model/usage/status metadata survives valid-envelope decode rejection. Missing metadata remains unknown. Raw outputs, failed generations, student content, credentials and hidden reasoning are not persisted in failure diagnostics.

Malformed JSON, malformed envelopes, length truncation, explicit refusal/content filtering, task constraints, citations and safety have safe stage/path/code metadata. Unsupported tool/finish envelopes are not labelled length truncation. Explicit upstream JSON-validation errors get a generic safe contract-stage issue, without claiming a missing model/usage or inventing an exact field. Existing allowlisted paths/codes, unknown-key masking and twelve-issue bound remain.

Raw safety/known-secret checks run before correction eligibility, including malformed objects, so a structural error cannot hide unsafe content and trigger regeneration. The existing safety predicate is reused rather than weakened. All corrections receive original authorized minimal input plus safe issues only, never the rejected response. Every accepted output still passes task, canonical DTO, citation, privacy and safety validation before provider_attempt_succeeded. Downstream scope/evidence/lease conflicts remain separate failures; they cannot publish a fabricated workflow success.

## Correction, fallback and circuit policy

Groq remains the general first route, Cloudflare second. Current same-workflow preference for a previously validated alternative is retained; no unmeasured persistent task-provider preference was added. Independent provider primary routes precede the queued correction. At most one targeted correction candidate may be admitted for ordinary contract, JSON or length-truncation failure. It consumes a real attempt, gets a new recorded attempt ID/correction flag and output ceiling, and passes full original validation. It may be skipped when count/tokens/deadline/circuit policy leaves no room.

No correction is scheduled for citations, unsafe output, refusal, authorization/privacy/cost failures or rate-limit failures. Eligible provider fallback can handle ordinary failures; unsafe/refused output terminates rather than switching providers to force acceptance. Retry-After, cancellation, global/per-user admission and recovery-probe locks are preserved. Explicit provider modes retain their bounded original candidate policy; there is no unrestricted fallback outside the selected policy.

Task contract/citation/content-format failures no longer increment provider-wide transport-failure thresholds. They retain a degraded observation and do not imply health. Network/timeouts, actual service errors, rate/quota events and malformed response envelopes still receive circuit protection. An open circuit still gates dispatch, its recovery probe remains bounded, credential quarantine remains enforced, and only actual validated success clears failures. Circuit/probe health remains process-local; shared workflow admission remains durable. Distributed circuit coordination/production worker infrastructure is still a limitation, not silently provisioned.

## Task budgets and accounting

The actual environment remains byte-identical: 15000 ms configured attempt timeout, 45000 ms workflow deadline, maximum 3 transports, existing output-token ceiling (3600), free-only approval and synthetic-data policy. No global timeout or token setting was increased.

For practice/evaluation Cloudflare alone, task timeout is min(25000, 2*configuredTimeout, configuredTimeout+10000), additionally clamped to the remaining execution deadline. At the current configuration this permits 25 seconds for the observed slower task family. Evidence and Groq timeouts remain 15 seconds. Administrator metadata/table derives the exact task ceilings from the same dispatch policy. Simple probes keep their existing single-call diagnostic cutoff; a generic structured probe does not certify every task.

Every dispatched attempt conservatively reserves its requested output-token maximum. Across a logical request and workflow, initial calls, failures, fallback and correction share the existing total ceiling. Actual provider-reported tokens are recorded separately; reservations are not billed usage or invented cost. Unused logical reservations are released on known outcomes, and explicit Mock makes zero real-token reservations. Recovery-plan sequencing reserves room for its later proposal call. Cancellation/deadline/count/token exhaustion prevents another dispatch. Practice can use a larger individual response within the same overall ceiling; consequently two 1800-token reservations can exhaust the 3600-token budget even if the three-attempt count ceiling has not been reached. Three attempts are a maximum, not a promise of a third under exhausted token/time quotas.

The asynchronous creation request still returns a queued run instead of holding an HTTP request through inference. Worker timeout remains 45 seconds, with the existing completion reserve and lease padding; transaction fencing prevents stale workers overwriting terminal/newer execution. Reasoning deadlines and persistence/network wall latency are distinct. No hard ceiling or rate limit was removed.

## D. Durable evaluation recovery and idempotency

The original agentPracticeAttempts record remains the canonical immutable submission: ownership/institution, responses, responseHash and original createdAt are preserved. An explicitly requested retry uses a fresh operation UUID and workflow execution identity, records agentPracticeEvaluationRuns, appends bounded evaluationRuns and updates only its current evaluation pointer/status. Earlier failed workflow records remain intact.

Admission transaction rechecks current ownership, scope, evidence, original response hash, latest evaluation pointer, prior state/reason, retry count and shared concurrency/start limits. Concurrent recovery operations coalesce onto the active/latest execution; operation aliases are persisted so a lost coalesced response cannot later create another retry. Finalization already requires the current attempt.runId to match its worker and commits the owned evaluation/draft result transactionally. A stale old worker cannot finalize the newer evaluation.

At most two explicit retries follow the original evaluation (three execution identities total). Each has the normal per-execution transport/token/deadline ceilings and fresh admission; there is no automatic background evaluation loop. Pending/completed requests reattach rather than duplicate. Finalized submissions never reopen, alternate answers remain prohibited and clients cannot supply a recovery bypass flag. Privacy/safety/auth/cost/approval/quarantine/evidence failures remain nonrecoverable, including recorded blocked reasons hidden behind an aggregate provider error. A failed or expired execution with an eligible transient/contract reason may be explicitly retried. Academic changes can still block recovery through existing evidence guards.

The existing recovery endpoint accepts an optional operationId. Old empty-body callers retain reattachment-only behavior; the new UI supplies and preserves a stable UUID for an explicit retry. Lost-response retry reuses it. No answer-key endpoint or unrestricted Firestore client access was added. The new private evaluation-run ledger is accessed by server-controlled IDs and remains covered by client-deny rules.

On a process interruption, saved runs/answers survive. The current executor is still process-local: reconnect can expire an abandoned lease and admit an explicit eligible retry; it does not reconstruct an in-memory continuation or claim automatic durable queue processing. A production shared worker/queue remains future operational work, not a provisioned paid service.

## E. Graceful degradation and user experience

Mission Control uses actual events for preparing evidence, generating practice, validating, alternative service use and entering persistence. A real persistence_started event precedes the fenced save; completed only follows successful transaction. A failed-attempt event alone does not claim fallback has started; admitted corrections are identified separately from fallback. No fake percentages, invented provider activity or success animations were introduced. Ordinary failures show plain language and return-to-history guidance; authorized technical details remain expandable, including validation, correction and reservation provenance. Administrator diagnostics are not hidden, and quota wording is provider-neutral.

SavedPractice retains locked submitted answers and completed results. Eligible failed evaluation shows Retry saved evaluation; pending executions reconnect, terminal/nonrecoverable states give safe next steps. The same captured recovery operation is reused on response loss. Forms remain locked during recorded submissions. Existing request deduplication, user-scoped caches, bounded polling, cancellation and stop-on-error behavior remain. Records, deterministic attendance/marks calculations, saved Twin/results/history/plans do not require a live external provider and are not replaced by mock inference.

## F. Regression source and acceptance status

Added backend/tests/reliability043.test.ts covers actual adapter serialization/validation with synthetic mocked fetch for both providers and every purpose; missing questions/feedback; safe correction success/failure; alternative-first fallback; unsafe/citation behavior; Groq truncation/JSON/envelope/refusal model/usage preservation; safety-first handling of malformed output; cancellation/deadline/token ceilings; transport circuits/recovery; both-provider timeout/rate-limit/service failure; bounded stalled transport; and task budget metadata. Existing shared workflow tests add immutable-answer retries, concurrent coalescing, idempotency, successful finalization, retry caps, private answer boundaries, abandoned-run expiry/reconnect and ownership/institution denial. UI regression covers lost recovery response with the same UUID. Earlier relevant fixtures/assertions were aligned to mandatory purpose contracts and terminal safety rejection rather than weakened or removed.

ALL these tests are WRITTEN, UNEXECUTED. No typecheck, lint, test, production build, emulator integration, browser/rendering or live provider check was performed. Source review, preservation hashes and archive CRC are the only actual verification here and establish saved-source integrity only. No old test totals are counted as passes for this source.

Prior automatic approval review rejected npm run check and npm run test:integration:providers for unapproved Visual Studio telemetry with an unverified payload. The user explicitly kept verification blocked. No rejected command, indirect equivalent, telemetry disabling or alternate integration-helper bypass was attempted. The source must pass reviewed local shared/backend/frontend verification before being treated as an accepted loaded implementation.

## Reviewed local commands (pending operator execution)

For the operator's own reviewed Windows terminal only. Listing these is not an executor bypass or telemetry-free certification; do not run under the blocked executor policy.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/reliability043.test.ts tests/workflows.test.ts tests/gateway.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts
npm run test -w @aegis/frontend -- src/test/practice-hub.test.tsx src/test/agents.test.tsx src/test/providers.test.tsx
npm run typecheck
npm run lint
npm test
npm run build
```

The separately rejected integration command remains blocked. No Firebase reset/reseed/restart or substitute integration helper is proposed. Production live acceptance requires the shared build/API/UI to actually load reviewed code; no startup or deployment command was issued here.

## Controlled acceptance checklist and measurable criteria

First require all reviewed mocked/unit/strict checks above to pass; source presence alone is insufficient. Then use existing synthetic-authorized accounts/records and normal UI controls. Do not damage credentials, force real outages, change cost policy or repeatedly consume quota to obtain a green result. Space operator-driven probes within admission/Retry-After limits and stop after repeat unexplained failures.

| Flow | Operator observation required | Result this execution |
| --- | --- | --- |
| Evidence Review | Correct scope/citations; no irrelevant practice fields; completed or truthful safe failure | NOT RUN |
| Attendance Recovery | Exact deterministic calculation; zero provider attempts even when AI unavailable | NOT RUN |
| Hypothetical marks | Correct recorded/hypothetical weighted arithmetic; official marks unchanged | NOT RUN |
| Voluntary recovery plan | Required cited tasks, awaiting human review, no external/official effects | NOT RUN |
| Practice generation | Required real questions; private keys absent from public draft; tool/save/workflow completion | NOT RUN |
| Practice submission | One immutable response set; pending view locked and refresh-safe | NOT RUN |
| Practice evaluation | Feedback required; server IDs/answers unchanged; keys visible only after owned completion | NOT RUN |
| Saved result | Refresh/navigation/relogin reopens same authorized result; other owner/institution denied | NOT RUN |
| Fallback/correction | Use mocked fault fixtures; live fallback only if naturally observed, no deliberate credential failure | NOT RUN |
| Recoverable retry | Explicit fresh UUID, same answers, linked new run, prior failure preserved, no concurrent second evaluation | NOT RUN |

Record the workflow/run reference, task, provider attempts/stages/HTTP status, reported latency, reservation/usage, final workflow state and saved-record identity separately. Do not include raw academic responses or keys in operator notes. Proposed demonstration acceptance: all mocked fault cases pass; at least three spaced successful ordinary executions for Evidence Review and Practice/evaluation across a quota-reviewed session; deterministic scenarios always match math with zero inference; every injected failure stays within count/token/deadline limits; no duplicate draft/submission/evaluation; cross-scope denial and official-record preservation verified. One live success is not a reliability guarantee. No observed rate or latency percentile is claimed without measurements.

## Changed files and checkpoints

Application: backend/src/services/ai/task-contracts.ts (new); transports.ts, gateway.ts, contracts.ts, cloudflare-validation.ts; backend/src/repositories/workflows.ts; backend/src/routes/agent-workflows.ts; shared/src/ai-gateway.ts and workflows.ts; frontend/src/components/AgentMissionControl.tsx and SavedPractice.tsx; frontend/src/pages/ProviderOperations.tsx.

Regressions: backend/tests/reliability043.test.ts (new); workflows.test.ts, gateway.test.ts, cloudflare.test.ts, cloudflare-reliability.test.ts, groq-validation.test.ts; frontend/src/test/practice-hub.test.tsx. Documentation: AGENTS.md, both IMPLEMENTATION_REPORT files and this report. No dependency/lockfile/Vite or environment edit.

Recovery folder artifacts/phase043 contains milestoneA-preflight-source.zip, milestoneB-contracts-source.zip, milestoneC-budgeted-recovery-source.zip, milestoneD-evaluation-recovery-source.zip, milestoneE-execution-ux-source.zip and milestoneF-reliability-source.zip with source-manifest.json, RECOVERY_STATUS.md, preservation-status.json and verification-status.json. Earlier milestone archives are incremental historical points; F contains the final source. Real environment files, credentials, database/emulator exports, dependencies, generated builds and git internals are excluded. Source checkpoints are not database backups; never restore an older snapshot over valid newer edits unnecessarily.

## Remaining limitations

Compiler, lint, unit/fault/integration, browser, responsive/light/dark and live acceptance are unexecuted/blocked. New full task-schema provider compatibility, task timeout policy and concurrency behavior need actual verification before production acceptance. Historical exact invalid payloads remain unknown. Conservative output reservations can stop before three transports. Circuit/probe state and worker continuations remain process-local; no distributed queue or shared circuit service was provisioned. The existing bounded 1000-draft Hub/catalog joins and production index availability/performance remain unverified. Provider account free-tier status remains an operator policy declaration, not a billing guarantee. Existing Firebase records were not queried or compared in this execution; no database command was issued. Full Phase 01/02 integration and later phase acceptance remain pending. No Phase 05, dependency install, new active provider, paid activation, public deploy or push occurred.
