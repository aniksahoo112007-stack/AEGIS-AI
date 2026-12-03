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
