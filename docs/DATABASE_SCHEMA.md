## Phase 04.1 additive provider metadata - 4 December 2026

Existing records are not migrated or reset. agentWorkflowRuns gains a bounded providerAttempts array. Attempt metadata includes an opaque trace ID, agent/provider, configured/actual model, upstream when returned, status, times, latency, safe error/reason, remaining budget and reported usage. It never stores prompts, private response bodies, hidden reasoning or keys. A new index exemption avoids indexing this large array. New backend-only aiProviderDiagnostics stores institution/owner-bound operation hash, kind/provider, admitted/completed status and safe result. It uses direct document lookups, not an unbounded list API.

Existing agentExecutionBudgets documents enforce shared workflow/diagnostic admission, with a separate administrator diagnostic start window. Provider circuit/health state and bounded same-workflow provider preferences remain process-local, not falsely described as durable shared state. Client Firestore academic access remains denied by the existing rules. No production rules/index deployment, database reset, emulator restart, seed or cleanup of the user's normal project was performed. Integration uses the separate demo-aegis-phase041-test namespace on the existing service processes; approval review blocked the run before a complete result. Any partial test fixtures belong to that isolated project.

## Phase 04 additive collections - 4 December 2026

No existing academic record schema, demonstration data or Firebase client permission was replaced. New backend-only collections:

| Collection | Purpose |
| --- | --- |
| agentWorkflowRuns | Institution/owner-scoped command, bounded status, source guards/fingerprint, safe public result and usage |
| agentWorkflowEvents | Ordered public action timeline by run/owner/institution; no prompts or hidden reasoning |
| agentWorkflowIdempotency | Actor/institution/operation binding and request hash |
| agentActiveRequests | Temporary semantic duplicate mapping with expiry |
| agentExecutionBudgets | Transactional per-user/global leases and per-user start window |
| agentProposals | Recovery/intervention advisory drafts, sources, scope, revision and decision status |
| agentApprovalDecisions | Immutable review operation metadata and stale-cancel decisions |
| agentPracticeDrafts | Owner-only non-official questions without reference answers |
| agentPracticeSecrets | Backend-private answer keys/rubrics; never directly readable by Firebase clients |
| agentPracticeAttempts | One owned response/evaluation child run and post-evaluation answer review |

The global admission document contains only run IDs/expiries and is intentionally shared, rather than institution-specific. All other lookup paths enforce institution and owner/current academic scope. Additive composite indexes cover scoped run history, events, Student/Faculty proposal views and status counts. Index exemptions avoid indexing large private command/result/rubric payloads. Index/rule production provisioning is NOT performed in this execution. No retention job/TTL policy is deployed; storage lifecycle needs institutional policy before production. Existing immutable auditLogs receives safe agent lifecycle/review actions.

## Current Phase 02 data extension — 4 December 2026

The original Phase 01 schema below is historical where superseded here. All academic client reads/writes remain denied. The Admin-backed API rechecks current authorization and referenced record scope.

| Collection | Identity / additional fields | Write boundary |
| --- | --- | --- |
| departments | name, unique uppercase code, status, revision | Institution admin; code immutable; active-reference archive checks |
| classrooms | Existing fields + academicYear, section, revision | Admin; active same-institution department/faculty |
| subjects | Existing fields + code, facultyIds, departmentId, revision | Admin; same classroom department and assigned active faculty |
| enrollments | Existing unique IDs reused; otherwise SHA-256(institution,classroom,student); revision | Admin; Student must already have trusted institutional membership |
| attendanceSessions | SHA-256(institution,classroom,subject,date,session), records[], recordedBy, revision | Faculty assigned to classroom AND subject |
| attendanceRecords | New IDs SHA-256(sessionId,studentId); optional sessionId/revision | Official transactional writer; legacy IDs valid |
| attendanceRevisions | SHA-256(sessionId,oldRevision), prior session + correction metadata | Append-only server history |
| assessments | Existing fields + createdBy/revision; legacy reads default null/0 | Owning assigned faculty; draft→published→closed |
| assessmentAttempts | Deterministic new IDs; unique legacy IDs reused; feedback/revision | Owning faculty; marks bounded by assessment maximum |
| assessmentResultRevisions | SHA-256(resultId,oldRevision), prior result + correction metadata | Append-only server history |
| personalGoals | Student owner, title/kind/subjectId/target/progress/targetDate/status/revision | Own Student; no official record writes |
| academicSupportNotes | Classroom/subject/Student/faculty IDs, observation/action/follow-up/status, author_private, revision | Author with current assignment and enrollment |
| academicOperations | SHA-256(institution,actor,operationId), fingerprint, prior result | Server-only durable replay ledger; no automatic TTL |
| academicUniqueCodes | SHA-256(institution,collection,uppercaseCode), targetId | Transactional reservation; archived codes not reused |
| auditLogs | Existing fields + requestId/result/field-name summary | Append-only; safe scoped admin read; no payload contents |

Metadata createdAt/updatedAt uses trusted API-server ISO UTC values. Domain class dates and assessment deadlines are separate inputs. All consequential academic/configuration writes have atomic audit and replay records. Corrections keep prior data. Existing strict legacy attendance/result/classroom/enrollment schemas accept the explicit new optional fields.

Metrics are read-time source projections: attendance=present/(present+absent), excused separate, missing denominator=null. Completion counts unique submitted/graded attempts among published/closed assessments. Subject performance=graded marks/maximum marks. Duplicate/inconsistent official results raise EVIDENCE_CONFLICT. The old digitalTwins/{uid} snapshot is not recomputed and is not the new UI's metric source.

Student evidence caps: 10 active classrooms; 100 subjects/goals/mastery rows; 1000 attendance/results/assessments. Truncation is explicit. Rosters cap at 100; directory pages cap at 50. Institutions use filtered count aggregation. New composite definitions correspond to actual implemented queries; default document-ID ordering is implicit. Index deployment NOT RUN.

Migration is additive on loopback demo-* only: preserve existing users/claims/edited documents, add absent synthetic assignment/ownership fields and missing fixtures. Production migration NOT RUN. Legacy duplicate results/enrollments or missing owner relationships need trusted reconciliation, never silent deletion. No cascade/delete endpoint was introduced.


---

# Firestore schema and access model

Firestore collections are top-level and carry `institutionId` wherever a record is institutional. Do not use broad collection scans and filter results after fetching. Phase 01 repositories implement users, classrooms/enrollments, institutional metadata and Digital Twin reads; the other entities are documented contracts for later ingestion and agent phases.

## Common conventions

Every domain document has a path ID mirrored in `id` (string, 1–128 URL-safe characters), `createdAt` and `updatedAt` (trusted ISO UTC datetime strings). Institutional records require `institutionId` (existing institution id), `synthetic` (boolean), and an entity-specific status. `users.institutionId` may be null until trusted provisioning. Audit events are append-only and have only `createdAt`; their document id supplies identity. Foreign keys must refer to the same institution and be validated by the future write service. No cascade deletion is currently exposed.

Owners below are logical ownership, not write authority. Every client write is denied. All direct academic reads are denied; authorized REST services mediate reads with Firebase Admin. Only `users/{ownUid}` has a client get permission, with active-profile/matching-claims checks; client list is denied. Current staff summaries do not expose individual student academic records. Future permissions in this table describe requirements, not permissions already granted.

Notation: `s` string, `id` document reference string, `dt` ISO UTC datetime, `date` ISO calendar date, `n` number, `b` boolean, `[]` array, `?` optional, `null` explicitly allowed. Required fields are all listed fields unless marked optional. Each institutional row includes the common fields above.

| Collection / canonical document ID | Required entity fields and types | Owner / relationships | Status enum | Read policy via backend / write policy |
| --- | --- | --- | --- | --- |
| `users/{firebaseUid}` | email:s\|null, displayName:s, role:student\|faculty\|administrator, institutionId:id\|null, academicGoal:s, theme:dark\|light | Auth uid; optional institution membership | active, suspended | Own profile only; trusted CLI manages access; API changes name/goal/theme only |
| `institutions/{id}` | name:s | Institution | active, archived | Own institution metadata; trusted operator writes |
| `departments/{id}` | name:s | institutionId | active, archived | Own institution; future authorized administrator writes |
| `classrooms/{id}` | departmentId:id, name:s, facultyIds:id[] | Department, explicit faculty assignments | active, archived | Own enrollment / assigned faculty / institution admin; trusted writes |
| `subjects/{id}` | classroomId:id, name:s | Classroom | active, archived | Same classroom scope; future faculty/admin service writes |
| `enrollments/{studentId_classroomId}` | studentId:id, classroomId:id | Unique student/classroom membership | active, completed, withdrawn | Student own / assigned faculty / institution admin; trusted writes |
| `attendanceRecords/{id}` | studentId:id, classroomId:id, subjectId:id, date:date, recordedBy:id | Student, classroom, subject, verified recorder | present, absent, excused | Own or authorized classroom staff in future record API; students never write |
| `assessments/{id}` | classroomId:id, subjectId:id, title:s, maxScore:n, dueAt:dt | Classroom/subject | draft, published, closed, archived | Classroom scope; published-only for students in future API |
| `assessmentAttempts/{id}` | studentId:id, classroomId:id, assessmentId:id, subjectId:id, score:n, maxScore:n, gradedBy:id\|null | Assessment and submitting student | submitted, graded | Student own / assigned grading staff; no client score edits |
| `learningTopics/{id}` | subjectId:id, title:s, prerequisiteIds:id[] | Subject | active, archived | Classroom scope; authorized content writers in future |
| `studentTopicMastery/{studentId_topicId}` | studentId:id, classroomId:id, topicId:id, percentage:n\|null, evidenceIds:id[], evaluatedAt:dt | Student and topic evidence | insufficient_data, available, stale | Own/authorized staff in future; derived-service writes only |
| `digitalTwins/{studentId}` | studentId:id, verified:map, interpretation:map, completeness:map, lastSyncedAt:dt | One canonical twin per student | interpretation.status below | Current API: own twin only; future trusted synchronization writes |
| `riskAssessments/{id}` | studentId:id, classroomId:id, evidenceIds:id[], methodVersion:s, conditionalFactors:s[], uncertainty:s, generatedByRunId:id | Student, evidence, agent run | insufficient_data, conditional, reviewed, superseded | Future own/assigned staff; derived trusted service, never student-write |
| `recoveryPlans/{id}` | studentId:id, classroomId:id, goal:s, evidenceIds:id[], approvedBy:id\|null, generatedByRunId:id\|null | Student and human-approved plan | proposed, approved, active, completed, cancelled | Future own/assigned staff; human authorization to activate |
| `recoveryTasks/{id}` | planId:id, studentId:id, classroomId:id, title:s, dueAt:dt, completedAt:dt\|null | Recovery plan | proposed, pending, completed, cancelled | Future constrained completion updates by owner; no arbitrary plan modification |
| `facultyInterventions/{id}` | studentId:id, classroomId:id, facultyId:id, type:s, reasonEvidenceIds:id[], approvedBy:id\|null | Student and assigned faculty | proposed, approved, in_progress, completed, rejected | Future authorized assigned faculty/admin; action requires approval |
| `agentRuns/{id}` | studentId:id, initiatedBy:id, agentNames:s[], budget:map, usage:map, idempotencyKey:s, errorCode:s\|null | Institution and authorized initiator | queued, running, succeeded, failed, timed_out, awaiting_approval, cancelled | Future scoped trace views; trusted execution service writes |
| `agentExecutionEvents/{id}` | runId:id, agent:s, status:s, sequence:n, code:s? | Agent run | same execution statuses | Future scoped, sanitized run traces; append-only trusted writes |
| `notifications/{id}` | recipientId:id, title:s, read:b, sourceRef:id\|null, expiresAt:dt? | Individual recipient | pending, delivered, failed, expired | Future recipient-only read/mark-read; delivery service creates |
| `auditLogs/{autoId}` | actorId:s, institutionId:id\|null, action:s, targetId:id, createdAt:dt; targetType:s?, fields:s[]?, role:s? | Actor, target, institution | append-only (no mutable status) | No current client/REST read API; audited trusted operations only |
| `systemSettings/{id}` | key:s, value:validated map, visibility:server\|institution | Institution; global settings may use null only in a separately designed namespace | active, archived | No current client API; trusted service reads; approved operator writes |

Common `updatedAt`, `synthetic` and entity-specific status are not required for audit/event append-only rows. The `systemSettings/health` readiness read may target a missing document; it checks transport availability, not existence. No secret values should be stored in this collection; use Secret Manager.

## Implemented validation

Shared strict Zod schemas validate profiles, classrooms, enrollments, attendance, attempts, twins and profile updates. Required numeric percentages are 0–100; attempts require maxScore > 0 and 0 ≤ score ≤ maxScore. Faculty arrays are bounded to 30. Dates/datetimes are ISO validated. Profile names are trimmed 2–80 characters and goals at most 240. Unknown profile/record fields are rejected by strict schemas. Future write services must additionally verify reference existence, same-institution relationships, membership and immutable field rules within transactions. Merely validating a schema is not authorization.

## Digital Twin document

```typescript
{
  id: string; institutionId: string; studentId: string;
  createdAt: string; updatedAt: string; synthetic: boolean;
  verified: {
    attendancePercent: number | null;
    subjects: { subject: string; percentage: number }[];
    assessmentsCompleted: number; assessmentsTotal: number;
    topicMastery: { topic: string; percentage: number; evidenceIds: string[] }[];
    trends: { period: string; attendance: number; performance: number }[];
    activeRecoveryPlanIds: string[];
  };
  interpretation: {
    status: 'not_evaluated' | 'insufficient_data' | 'available';
    indicators: string[]; generatedByRunId: string | null;
  };
  completeness: {
    attendance: boolean; assessments: boolean; topics: boolean; missing: string[];
  };
  lastSyncedAt: string;
}
```

`verified` denotes records supplied by the trusted academic data layer, not AI assertions. `synthetic:true` overrides any implication of a real institutional record. The current seed derives attendance and subject scores from its own synthetic source records. No synchronization engine is exposed yet; the snapshot will not update automatically if source records are modified. Next phase must add source revisions, provenance/evidence references for every aggregate, denominator rules, consistent recomputation and stale detection. Academic goals are owned by the profile and can be joined into a future twin view without mixing them with institution-verified facts.

## Indexes

`firebase/firestore.indexes.json` defines the indexes actually needed by Phase 01:

| Collection | Fields |
| --- | --- |
| classrooms | institutionId ASC, status ASC |
| classrooms | institutionId ASC, status ASC, facultyIds ARRAY_CONTAINS |
| enrollments | institutionId ASC, studentId ASC, status ASC |
| enrollments | institutionId ASC, classroomId ASC, status ASC |

Direct document lookups need no composite index. Default single-field indexes support the trusted audit-test actor lookup. `users.academicGoal` and future event payloads are excluded from indexing to reduce unnecessary sensitive indexing.

Before future endpoints are added, plan and deploy indexes for attendance `(institutionId, classroomId, studentId, date DESC)`, attempts `(institutionId, studentId, status, createdAt DESC)`, mastery `(institutionId, studentId, topicId)`, risk/recovery/interventions `(institutionId, studentId, status, updatedAt DESC)`, agent runs `(institutionId, studentId, createdAt DESC)`, events `(institutionId, runId, sequence)`, notifications `(institutionId, recipientId, read, createdAt DESC)`, and audit `(institutionId, createdAt DESC)`. These speculative indexes are documented rather than deployed. The emulator does not prove that production composite indexes exist; validate them in the approved production setup.

## Additive Phase 03 collections

| Collection | Purpose and scope |
| --- | --- |
| academicEvidenceRevisions | Transactional per-institution/student source revision; affected students only |
| academicEvidenceScopes | Transactional per-institution/classroom revision for assessment/configuration changes |
| academicIntelligence | Derived Student or Faculty-view snapshot, source fingerprint/revisions, subject-set signature, policy/engine and freshness |
| intelligenceHistory | Immutable scoped measured changes, signal resolutions/supersessions and acknowledgements |
| intelligenceOperations | Durable operation IDs for reconciliation, acknowledgements and policy writes |
| supportPolicies | Current institution policy; demonstration fallback version 0 is not silently stored |
| supportPolicyRevisions | Immutable configured policy versions, starting at 1 |

Existing official attendance, assessments, results, goals, profiles, private faculty notes and audit records remain authoritative. Snapshot GETs never overwrite official evidence. Original legacy digitalTwin records are preserved. Client academic read/write rules remain deny-all. New indexes support chronological scoped history/audit filters and saved-evidence samples; no production index deployment was performed.

The separate `npm run seed:phase03` creates missing, explicitly synthetic `phase03-*` laboratory fixtures only and rejects conflicting existing scope/claims. It was executed successfully for six new scenarios without overwriting the existing demonstration records. It does not fabricate saved signal transition history; resolution is tested through real transitions in tests.
