# Development roadmap

## Phase 01 acceptance gates

The source foundation is written. Do not accept the phase until dependency installation resolves stable mutually compatible versions, a lockfile is produced, strict type checks/lint/tests/builds pass, emulators start, rules/API integration passes, and browser authentication/navigation is exercised. Current verification status is recorded separately; source presence is not integration verification.

Review production environment isolation, authorize/configure any real external services separately, then verify signed Firebase tokens, exact CORS/Hosting headers, scoped queries and production indexes in the intended environment. No live provider or deployment is claimed verified.

## Phase 02 proposal — do not start automatically

Introduce an authorized, validated academic ingestion service for attendance and assessments. Verify same-institution relationships, enrollment, faculty assignment, duplicate-record semantics and audit trails. Add pagination/aggregation before expanding dashboard scale. Recompute twins deterministically from verified source records with revisions, provenance, denominator definitions, timestamps and completeness/staleness indicators.

Begin with deterministic Guardian checks grounded in declared institution policies. Expose evidence, threshold configuration and uncertainty. Do not equate a threshold with a scientifically validated failure prediction or permanent student label.

## Later work, after explicit scope approval

Design a durable orchestration ledger with idempotency keys, conditional agent routing, bounded calls/tokens/time, cancellable transports and trace events. Add scoped tools and distributed concurrency/rate controls before introducing expensive AI endpoints. Diagnostic, prediction and recovery agents should share justified context rather than making six unconditional provider calls.

Recovery and intervention proposals need authenticated human approval, clear state transitions, audit records and student appeal/correction processes. External communications require separate approval and a trusted delivery service. Adaptive/voice exams require assessment integrity, microphone consent, accessibility and data retention decisions before implementation.

Establish backups, retention, access review, monitoring, operational budgets and incident response before processing real institutional data. Production release needs institution approval and a successful security/quality review. Do not deploy or start Phase 02 automatically.
