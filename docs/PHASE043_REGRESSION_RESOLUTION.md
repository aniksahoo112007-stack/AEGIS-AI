# Phase 04.3 targeted regression resolution - 5 December 2026

Status: targeted test/fixture corrections saved; operator retest PENDING. No executable verification was performed by the executor. Production code, contracts, provider prompts/transports/routing, models, environment, dependency versions and all budgets are unchanged in this follow-up.

## Operator-reported baseline

The operator reported six backend suites: 187 total / 183 passed / 4 failed. Reliability043 27/27, gateway 50/50, Groq validation 9/9, Cloudflare 28/28, Cloudflare reliability 14/16, workflows 55/57. These are supplied operator results from BEFORE this patch, not executor results or proof of the corrected source passing. New strict unknown-field and reservation-provenance regression cases are written, unexecuted.

## Confirmed findings and targeted changes

| Failure | Source cause | Correction |
| --- | --- | --- |
| Cloudflare nested task diagnostic | Fixture passed tasks to purpose diagnostic. Its strict task-specific schema correctly reports root unrecognized_keys before considering a recovery-only nested field. | Set fixture purpose recovery and use matching synthetic evidence/citations. Keep exact tasks.[].minutes / too_big and content-sanitization assertions. Add a separate diagnostic unknown-field rejection regression. |
| Cloudflare max_tokens | Gateway taskBudget diagnostic caps the requested 1000 at 700. This is the documented policy, not unintended token loss. | Expect 700. Keep HTTP200, validation origin, exact safe issue, JSON-object mode, one transport and diagnostic privacy assertions. |
| Missing practice questions | Test still expected provider success followed by late AI_EXAMINER_OUTPUT, although Phase04.3 practice generation requires questions at gateway acceptance. It also configured an eligible Cloudflare secondary without mocking its complete transport. | Isolate the Groq/correction path with fixture-only allowlist groq, mock both providers, assert no secondary dispatch and two rejected Groq attempts with one safe correction. Preserve no-tool/no-draft/no-secret assertions and strengthen accounting, safe provenance and official-record isolation checks. |
| Null practice questions | Native-null normalization omits questions, then the mandatory practice schema rejects it as missing_required. The same stale downstream expectation and unisolated fallback applied. | Apply the same rejection/correction assertions independently to the null fixture. No question fabrication or schema relaxation. |

## Full failure and budget trace

1. Workflow authorization, Guardian evidence retrieval and durable model reservation occur normally. The unchanged practice allowance is 1800 per transport inside shared total3600 and max3 attempts.
2. validateOutput normalizes optional native nulls, then validates taskOutputSchema(practice). Both absent and null questions fail before provider_attempt_succeeded, model_completed or createPracticeAssessmentDraft.
3. The gateway records HTTP200/validation-origin AI_OUTPUT_VALIDATION_FAILED with contract / questions / missing_required. No raw response is stored. The safe report is the provider-output diagnostic, not toolValidation: no tool has accepted or even received the draft.
4. An eligible initial contract failure queues at most one correction after independent alternatives. Each actual dispatch reserves its own output cap. The old fixture left Cloudflare eligible and on its real fetch path with synthetic credentials, so it could consume the second 1800 reservation before the queued correction. The supplied failure output does not establish the exact Cloudflare transport error or deadline timing; do not invent it.
5. The guarded correction then cannot dispatch with no reservation remaining (or insufficient remaining deadline). AI_BUDGET_EXHAUSTED describes the terminal resource guard; preceding contract failures remain in durable providerAttempts. There is no evidence of an uncounted third call or lost per-attempt validation report. This aggregate error is not a downstream tool-input rejection.
6. The repaired isolated fixtures permit only mocked Groq. Initial rejection plus one rejected correction consumes two calls/3600 reserved tokens; candidate exhaustion returns existing aggregate AI_ALL_PROVIDERS_UNAVAILABLE. Tests require BOTH exact contract reports, not just that aggregate code. No provider success, draft tool call, private persistence or official-record mutation can count as passing.
7. An additional fully mocked two-provider case deliberately returns invalid output from both routes. It verifies the genuine budget-exhausted terminal state, two failed provider reports in order, two calls,3600 reservation, no third/correction dispatch, and no draft/secret or successful model/workflow result. This preserves accurate resource-exhaustion semantics rather than relabeling all failures.

The recorded output limits are conservative reservations, not measured usage or billed tokens. Existing reported usage remains separate. No global timeout/token changes, hidden retries, unknown-field allowances or production gateway changes were made.

## Files changed in this follow-up

- backend/tests/cloudflare-reliability.test.ts
- backend/tests/workflows.test.ts
- AGENTS.md
- docs/PHASE043_RELIABILITY.md
- docs/PHASE043_REGRESSION_RESOLUTION.md (this report)
- docs/IMPLEMENTATION_REPORT.md
- docs/IMPLEMENTATION_REPORT.txt

Recovery artifacts are under artifacts/phase043-regression-resolution. Baseline 00-pre-fix-source.zip predates these edits; 01-targeted-regression-source.zip contains the current affected source/docs and unchanged investigated execution source, layered over the prior full Phase04.3 checkpoint. Compare newer working files before restoration. source-manifest.json and preservation-status.json record saved-source integrity, not executable correctness.

## Actual verification and remaining limitations

Performed: source tracing/review; read-only comparison against baseline; environment/lockfile/Vite and inspected production-file SHA preservation; checkpoint CRC/hash checks. No compiler, lint, test, build, integration, emulator, browser or live inference command ran. No Firebase command, dependency install, credential/environment edit, push, deployment or Phase05.

Remaining blocker: operator execution of corrected suites. No claim of 187/187 or any post-patch passing result. Full earlier integration and Phase04.3 acceptance remain pending. Historical exact Cloudflare fallback error in the failing test is unknown without its attempt trace; new fixtures eliminate accidental external transport rather than guessing that error.

The existing automatic-review rejection concerned unapproved Visual Studio telemetry with an unverified payload. The user kept verification blocked. No rejected check, indirect substitute or telemetry bypass was executed.

## Exact focused operator retest

For the operator's own reviewed Windows terminal; these commands were NOT executed here. Shared code was not changed by this patch; retain the existing shared build used in the reported run.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/cloudflare-reliability.test.ts tests/workflows.test.ts tests/reliability043.test.ts tests/gateway.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts
```

Retest all six focused suites to check the four corrections and preserve coverage of the previously passing provider/reliability behavior. Capture complete failures and affected attempt counters if any remain. No emulator reset, seeding, live provider calls or previously rejected integration helper is needed for these mocked/unit suites.
