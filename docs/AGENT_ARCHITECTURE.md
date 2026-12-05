## Phase 04.1 gateway extension

Provider networking now lives behind UniversalGateway. Agents ask for structured academic output and retain existing tool/source/role guards and final transactions. Failover, same-workflow validated-provider preference, budgeted attempts and safe telemetry are described in AI_PROVIDER_GATEWAY.md and PROVIDER_FAILOVER.md. Official academic effects and external communications remain unavailable. Latest source verification is blocked; do not treat earlier Phase 04 results as complete Phase 04.1 acceptance.

# Phase 04 agent architecture

Implemented 4 December 2026. This describes saved source; acceptance and actual checks are recorded in IMPLEMENTATION_REPORT.md. Phase 05 has not begun.

The browser sends a strict supported workflow command to the existing authenticated REST gateway. The server derives Student identity, institution and Faculty classroom/subject scope from the current active profile and assignments. A Firestore transaction admits the run, creates the operation ledger, reserves user/global leases and persists the queued record before execution starts. Execution outlives the initial HTTP response, but has its own bounded deadline. No generated code or model-chosen arbitrary tool is executed.

| Agent | Implemented role | Model use |
| --- | --- | --- |
| Guardian | Current deterministic Twin, evidence availability, freshness, limitations and source references | None |
| Diagnostic | Evidence-linked observations/derived facts, explicitly possible explanations and unknowns | Mock or configured Gemini |
| Prediction | Attendance recovery and weighted additional-assessment arithmetic under explicit hypothetical assumptions | None |
| Recovery | Voluntary, cited tasks with proposed durations and completion criteria; Student acceptance/decline | Mock or configured Gemini |
| Examiner | Explicit-topic text practice, private reference answers/rubrics, owned response evaluation | Mock or configured Gemini |
| Intervention | Scoped Faculty advisory proposal and approve/reject/cancel review | Mock or configured Gemini |

The graph is deliberately small and sequential. Guardian runs first. Evidence review selects Diagnostic only when metrics exist. Recovery/Intervention may consume a validated Diagnostic output when support observations and the configured budget permit it, then produce a proposed plan. Practice selects Examiner, including when the user explicitly supplies a topic without recorded topic mastery. Practice evaluation is a separately admitted child workflow. Prediction performs arithmetic directly. Unselected agents remain idle in the UI. There is no cyclic agent debate or autonomous background cohort scan.

Default budgets: 30 seconds total execution, 10 seconds per provider request, at most 3 reserved attempted Gemini transports, 8 tools, 3,600 configured output tokens (at most 1,200 per provider invocation), 2 active runs per user, 4 active runs across the database and 6 new starts per user per minute. Configuration can reduce these limits. Diagnostic reserves capacity for a later required Recovery/Intervention call. Fallback/retry attempts consume the same transport budget. Mock calls consume logical invocation reservations but make zero Gemini transports. The input payload is limited to 18 KB and at most 50 compact evidence groups. Tools have a 2-second execution timeout inside the overall run deadline.

Runs, ordered events, proposals, immutable decision metadata, idempotency mappings and practice drafts/attempts are durable Firestore records. Shared admission is transactional, including across API instances. The global lease record is intentionally shared across institutions; it contains only run identifiers and expiry times. A replica does not resume another replica's abandoned model request. Expired leases become expired runs on read and never trigger automatic re-execution or repeated consequences. Normal completion/cancellation releases only that run's leases. Proposal review does not hold an execution slot.

At every tool/model boundary and final commit the server rechecks authorization. Source revision guards, the policy and a canonical authorized evidence fingerprint fence the result. A changed source prevents publication. A stale proposal is atomically cancelled before a review decision can take effect. Snapshots, official marks, attendance, verified mastery and existing demonstration data are not overwritten by agent tools.

Public results contain summaries, cited findings, voluntary recommendations, evidence references and limitations. They do not contain hidden chain-of-thought, raw prompts, answer keys or private Faculty notes. A separately owned practice submission reveals reference answers/rubrics only after its evaluation finishes. Mock practice evaluation assigns no semantic score. Administrator operations return only measured institution aggregates from a latest-100-run sample plus proposal counts, never individual conversations or response text.

Source boundaries: shared/src/workflows.ts; backend/src/agents/tools.ts; backend/src/repositories/workflows.ts; backend/src/repositories/command-center.ts; backend/src/services/ai/provider.ts; backend/src/routes/agent-workflows.ts; frontend/src/pages/AgentCopilot.tsx; frontend/src/components/AgentMissionControl.tsx; frontend/src/pages/AgentOperations.tsx.

Operational limitations: no durable job worker or automatic resumption, no distributed HTTP request limiter beyond the durable workflow-admission limit, no operational retention/TTL job, no provider billing integration and no semantic correctness guarantee. Production workflows default off and need explicit enablement, rules/index provisioning, shared gateway limits and an operational review. Nothing has been deployed.
