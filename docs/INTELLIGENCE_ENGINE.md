# Academic Digital Twin intelligence engine

Phase 03 increment, 4 December 2026. Engine version **3.0.1**. This is an explainable deterministic evidence engine, not a validated prediction model or an autonomous agent.

## Boundaries

Firebase ID tokens, revocation and current active server profiles remain authoritative. The Student endpoint accepts no student identifier: its evidence belongs to the authenticated uid. Faculty views require the current classroom assignment, active student enrollment and explicit subject assignments. Personal goals and private faculty support notes are excluded from Faculty intelligence. Administrator distribution queries remain institution-scoped and disclose no individual snapshots.

The shared engine receives already authorized source records. It performs no database, network, provider or AI calls. It returns facts and deterministic metrics separately from heuristic support observations and voluntary self-reported goals. Topic estimates are shown only when existing records contain valid supporting evidence references.

## Calculation and persistence

`shared/src/intelligence.ts` defines strict browser-safe contracts and pure calculations. `backend/src/repositories/intelligence.ts` manages current evidence previews, policy revisions, saved snapshots, signal lifecycle and operation IDs. `CommandCenterRepository` supplies authorized source evidence and atomic source invalidation.

GET intelligence is read-only. It calculates current evidence and verifies the saved source fingerprint, including source contents, engine, complete policy and elapsed-deadline state. A mismatching saved snapshot is explicitly stale; its old metrics are not returned as current. The current preview remains usable before saving. A configured policy is preserved verbatim in newly generated snapshots; unconfigured demonstration defaults have policy version 0, and stored institution policies start at version 1.

An explicit PATCH reconciliation saves the derived snapshot. Attendance and grade writes increment revisions for affected students only. Goal/enrollment changes increment that student's revision; assessment and classroom/subject configuration changes increment affected classroom revisions. These revision writes occur in the same transaction as official records. No intelligence/provider generation runs inside official write transactions.

Reconciliation reads source guards before aggregation, performs a bounded confirmation read, then checks the guards, policy and current authorization in its transaction. Official writes through the repository therefore conflict with concurrent stale reconciliation. Trusted out-of-band imports must also maintain these revision contracts; ordinary GET fingerprint validation additionally detects changed record contents. No durable background reconciliation worker is exposed in this increment.

Snapshot identity separates a student's full view from each faculty member's classroom view. A subject-set signature further isolates saved history: losing a subject assignment cannot expose historical aggregates from that previously authorized subject. Old history remains stored but is withheld from the changed scope. Faculty acknowledgements are view-scoped; they are not a shared institution-wide intervention state.

## Observations and lifecycle

Supported types: low attendance, below configured attendance requirement, recent attendance decline, repeated recent absences, low weighted marks, a single unusually low result, comparable-window performance decline and elapsed deadlines without attempts. Every observation includes metric, threshold, source identifiers/dates, policy/engine versions, evaluation time, limitations and an advisory next step. Neither zero marks nor personal causes are invented.

Signals are active or acknowledged in current snapshots. Reconciliation preserves an acknowledgement only while its evidence, metric, threshold and policy match. Disappearing observations are retained in immutable history as resolved; removed evidence, scope changes, incomplete evidence or policy changes prevent unsupported resolution and produce supersession/withheld history as appropriate. Acknowledgements and reconciliations create audit events. Durable operation IDs prevent duplicate history/audit writes on replay. There is no automatic external communication, booking, grade change or AI execution.

## Limits

- Student evidence: up to ten active classrooms, 100 subjects and bounded source arrays. Faculty classroom summaries scan at most 1,000 rows in each source family, within explicit assigned subjects and the active roster.
- Incomplete evidence cannot produce an overall support index. Missing values remain null.
- Saved snapshot payloads over 800,000 UTF-8 bytes are rejected before the Firestore document limit; official evidence stays available.
- History returns the newest 50 records in the current subject-set scope. Forward pagination of older intelligence history is pending.
- Administrator support distribution inspects at most 100 saved Student snapshots. It is a saved-evidence sample with unverified per-student source freshness, not a live institutional census or departmental support ranking. Small category groups are suppressed.
- Actual rendered UI/responsive checks are blocked by native browser startup/navigation failures in this executor. Component and API verification is separate from rendered visual acceptance.

See ACADEMIC_METRICS.md, SUPPORT_POLICY.md and IMPLEMENTATION_REPORT.md for formulas, actual verification and pending acceptance.
