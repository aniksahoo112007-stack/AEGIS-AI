# Targeted Examiner and Practice Assessment draft fix

5 December 2026. Source implementation saved; all new executable verification and end-to-end acceptance remain PENDING.

## Confirmed root cause

The reported runtime sequence is provider success and general model/evidence validation, followed by examiner/createPracticeAssessmentDraft failing AI_TOOL_INPUT. In the inspected source the orchestration passes exactly `{questions: output.questions}`. The generic agentOutputSchema permits questions to be absent; the provider normalizer also treats an optional questions:null as omission. In contrast, the draft tool requires questions to be an array with one to three strict privatePracticeQuestionSchema objects.

Both boundaries already use the SAME per-question schema (prompt 10-900 characters, referenceAnswer 3-1000, rubric 3-800) and the same one-to-three count when questions are present. The orchestration does not add any other input properties. Therefore a present, generally validated questions array cannot acquire a new per-item/type/count error at this mapping. The concrete contract gap compatible with the reported path is the required **questions field missing/undefined** at the tool boundary. Historical records do not distinguish original omission from a normalized null, and no raw model response was recovered to claim that distinction. If a different source revision was running, its new sanitized result is needed to diagnose it separately.

| Model output shape | General AI contract | Original draft tool |
| --- | --- | --- |
| No questions (including normalized optional null) | Allowed | Rejected: questions required |
| One to three valid private questions | Allowed | Allowed |
| Empty/four-question array, bad item type/length, extra item keys | Rejected before validated model completion | Also rejected |

This is an application contract boundary defect after successful inference. It does not establish a Cloudflare transport failure or the separate Groq Examiner rejection cause.

## Execution path and constraints

An authenticated practice request establishes owner/institution, optional authorized subject and explicit topic, plus difficulty (introductory/intermediate/advanced) from the workflow command. Guardian obtains scoped evidence; Examiner reads available topic evidence; the bounded provider call uses purpose practice. Provider validation checks generic output and citations. Repository validation repeats its generic contract/evidence/safety checks. Previously it marked model_completed and then mapped the possibly absent questions into the strict draft tool. The tool validates only a private draft; it does not persist data. The final transactional finish rechecks current authorization, evidence fingerprint/guards and lease, then atomically creates the private practice records and completes the workflow.

Current practice questions are free-text prompts with private reference answers and rubrics. There are no multiple-choice question-type/options/correct-answer-ID fields in this contract; adding those keys is invalid, not a supported format to coerce. Difficulty, topic and subject scope belong to the authorized command, not generated question metadata. No evidence-reference field exists on individual questions; top-level AI evidence aliases are validated by the existing provider/repository checks. No new academic evidence or questions are fabricated.

Practice IDs are server hashes; question IDs are server-generated question-1..3. The public draft contains only IDs/prompts and metadata. Reference answers/rubrics reside separately in agentPracticeSecrets. Public Examiner summaries deliberately do not copy raw model question/answer content. An owned submission requires exactly one response for every server question ID, is idempotent, prevents alternate resubmission, loads the server rubric for evaluation and exposes the owned reviewed reference answers only after submission/evaluation. Official assessments, grades, attendance and mastery are not written.

## Implemented fix

- Add practiceAssessmentDraftSchema as the single strict shared draft contract. Both tool input/output and the orchestrator's returned draft parse use it. Its constraints are identical to the previous tool schema; nothing was weakened.
- After generic model validation, enforce that required draft contract only for purpose practice, before model_completed or draft-tool invocation. A missing questions field now fails with AI_EXAMINER_OUTPUT and safe questions/missing_required metadata, not a misleading late AI_TOOL_INPUT. No draft/secrets are persisted for that failure. Evidence Review still permits ordinary interpretations without practice questions.
- Add toolInputFailure/ToolInputValidationError to classify tool input and Examiner-output failures. Reports contain only tool name, boundary, up to 12 canonical field paths and allowlisted codes. Arrays use [], unknown names become *, and no Zod messages, offending values, expected/received content, keys, answers/rubrics, student identifiers or credentials are recorded. No repair/coercion or answer invention occurs.
- Persist safe reports on validation_failed workflow events and the owned run error. Render safe paths/codes on Mission Control. Existing direct executor AGENT_TOOL_INPUT and orchestrator AI_TOOL_INPUT codes remain for actual invalid tool inputs; authorization and tool permissions are unchanged.
- Keep provider inference success separate from workflow success. A generic provider success event remains truthful even when the Examiner contract subsequently fails; only transactional finish produces workflow_completed.

A provider that omits required practice questions still cannot complete a practice workflow. It is now rejected at the correct Examiner boundary with a concrete diagnosis. This patch does not promise to manufacture a valid draft from a generic interpretation, introduce hidden model retries or change provider/failover infrastructure. A new explicit request after reviewing the safe error may be needed. Provider requests/prompts/schemas and all generation budgets remain unchanged under the user's preservation requirement.

## Separate Groq failure

Groq's earlier AI_OUTPUT_VALIDATION_FAILED occurred upstream of this tool boundary. The available runtime evidence does not identify its exact sanitized field/path/code. Contract, citations and output-safety checks remain possible branches, but no particular cause is asserted. The new regression's deliberately invalid Groq boolean is synthetic test stimulus ONLY, not an explanation of the user's Groq incident. Existing Groq diagnostic classification remains available for a fresh permitted observation.

## Regression coverage (written, UNEXECUTED)

Added tests in backend/tests/workflows.test.ts reuse the existing in-memory academic fixture and real repository/gateway/tool paths, with mocked provider transports:

- Valid Groq practice generation through Examiner, strict draft tool, fenced persistence and completed workflow.
- Valid Cloudflare generation while preserving Groq-first fixture priority (the synthetic Groq adapter is unconfigured for that case only).
- Deliberately invalid synthetic Groq output, automatic Cloudflare fallback, validated practice creation and owned evaluation/submission within each workflow's existing budget.
- Public versus private answer-key/rubric separation, server question IDs, wrong-owner denial, submission replay and unchanged official academic records.
- Missing and normalized-null questions rejected before draft-tool dispatch/persistence, while preserving the earlier provider-success event.
- Empty/four-question arrays, wrong reference-answer type, unsupported options/client IDs and short rubric rejected by strict tool validation, with content-free diagnostics.
- Generic Evidence Review without questions still completes; no practice artifacts are created.

No tests, compiler, lint, build, integration, browser or live API check ran. The existing telemetry approval restriction remains binding. Neither rejected npm run check / npm run test:integration:providers nor indirect equivalents, telemetry disabling or alternate emulator helpers were used. Source hashes/archive CRC establish saved-source preservation, not runtime correctness. Full earlier-phase integration acceptance remains pending.

## Preservation

The complete AI transport module, gateway, provider contracts/configuration and actual environment are unchanged. Groq/Cloudflare credentials, models, routing, 15000 ms transport timeout, 45000 ms workflow deadline, three-attempt budget, circuits and strict provider validation are preserved. No provider dependency, official academic record, Firebase lifecycle or data operation, seeding, push/deployment or Phase 05 occurred. Lockfile and Vite are unchanged. The repository change is a purpose-specific Examiner contract check plus safe tool diagnostics, not a provider-gateway rewrite.

## Exact local verification steps

These commands are pending for the user's own reviewed local terminal, not an executor bypass or telemetry-free certification:

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/workflows.test.ts tests/gateway.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts
npm run typecheck
npm run lint
npm test
npm run build
```

No new approved integration helper is proposed. Do not reset, restart or reseed emulators. After approved local checks/loading the backend/shared/UI source, use a new authorized Practice request. Verify all three milestones separately: provider inference, strict Examiner/draft-tool validation, and workflow_completed with a public draft. Inspect only safe toolValidation paths/codes on failures. Existing operation IDs replay their original immutable result. Submit the owned draft normally and verify reference answers are hidden before submission and official records remain unchanged. These steps have not been performed by the executor.

## Changed files and recovery

Modified: shared/src/workflows.ts; backend/src/agents/tools.ts; backend/src/repositories/workflows.ts; backend/tests/workflows.test.ts; frontend/src/components/AgentMissionControl.tsx; AGENTS.md; both implementation reports. Created: backend/src/agents/tool-validation.ts and this report.

Recovery folder artifacts/examiner-tool-fix contains preflight-source.zip, milestone01-contract-source.zip, milestone02-examiner-source.zip, source-manifest.json, preservation-status.json, verification-status.json and RECOVERY_STATUS.md. These incremental source checkpoints exclude environment/credentials/database records/dependencies and are not database backups. Never restore an older checkpoint over valid newer work unnecessarily.

Remaining limitations: new source/strict checks/regressions/UI not executed; historical omission versus normalized null unavailable; a missing-question provider response is rejected rather than repaired; separate live Groq Examiner validation cause unresolved; full end-to-end/live/integration acceptance pending. No Phase 05.
