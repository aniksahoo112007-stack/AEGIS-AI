## Phase 04.1 provider gateway extension - 4 December 2026

Existing versioned academic API contracts and authorization remain. New administrator-only endpoints:

| Method and path (prefix /api/v1) | Purpose |
| --- | --- |
| GET /admin/ai/providers | Safe provider configuration/capabilities, process-local observed health/circuits, priority and policy |
| PATCH /admin/ai/providers/diagnose | Strict {operationId, provider, kind}; kind connectivity/inference/structured; explicit synthetic diagnostic |

No endpoint accepts credentials, inference URLs, cost/privacy edits or arbitrary models. Provider IDs are allowlisted enums. Current active administrator/institution authorization is required. Diagnostics are idempotent, admit at most two starts per administrator/minute and one active diagnostic per administrator, share global execution leases and have an additional one-per-provider/30-second process-local limit. Connectivity and inference are distinct; an inference diagnostic never sends student evidence. Responses contain safe status/category/time/model metadata only.

GET /ai/configuration adds routingReady, an eligibility indication that does not prove live provider health. Workflow detail adds providerAttempts with agent, provider, configured/returned model, optional actual upstream, state, timing, sanitized failure/fallback/skip reason, usage and remaining budgets. Existing providerMode remains the selected/recorded provider, now supports all registered providers; skipped routes are distinguished from genuine attempted transports. Public events include provider_attempt_started/succeeded/failed, provider_skipped and provider_failover. Existing run/history/proposal/practice contracts remain backward readable with defaults. No automatic real-to-Mock fallback exists.

## Phase 04 workflow API - 4 December 2026

All following paths have prefix /api/v1, the original verified Firebase bearer-token gateway, current profile/claim checks and strict request validation. PATCH is retained to match the existing allowed API methods. No arbitrary prompt/tool endpoint exists. Successful starts return 202 and a persisted run; the initial HTTP response is not the lifetime of the execution.

| Role | Method and path | Contract |
| --- | --- | --- |
| Student / Faculty | GET /ai/configuration | Safe provider mode/model, enabled flag and bounded limits |
| Student / Faculty | PATCH /ai/runs | operationId UUID; supported workflow; optional authorized subject; explicit topic/scenario; Faculty selection when needed |
| Student / Faculty | GET /ai/runs?limit=10&after=... | Own execution ledger, bounded pages with server-issued cursor; current scope rechecked |
| Student / Faculty | GET /ai/runs/:id | Own current-authorized run, ordered public events and validated result; no private practice keys |
| Student / Faculty | PATCH /ai/runs/:id/cancel | Empty object; cancel an active owned execution |
| Student / Faculty | GET /ai/proposals | Student own voluntary plans; Faculty requires classroomId, studentId and subjectId |
| Student / Faculty | GET /ai/proposals/:id | Current-authorized advisory proposal |
| Student / Faculty | PATCH /ai/proposals/:id/decision | operationId, expectedRevision, accept/decline (Student), approve/reject (Faculty), or cancel |
| Student | GET /ai/practice/:id | Owned non-official questions; answers/rubrics only after completed submission evaluation |
| Student | PATCH /ai/practice/:id/submit | operationId, answers [{questionId,response}]; returns separately admitted evaluation run |
| Administrator | GET /admin/ai/operations | Institution aggregates only; latest-100-run sample, proposal counts, recorded usage/duration |

Supported workflow names: evidence_review, attendance_recovery, performance_scenario, recovery_plan, practice, practice_evaluation and faculty_support. Prefer the practice submit endpoint for owned evaluation. Attendance requires scenario {target, remaining: integer or null, commitment}; all future schedules are hypothetical. Weighted marks require an authorized subjectId and performance {score, maximum}; existing point totals supply the baseline. Practice requires an explicit topic and allows introductory/intermediate/advanced difficulty. Faculty selection is {classroomId,studentId} and is independently authorized; Students cannot use it to override ownership.

429 AI_BUSY / AI_RATE_LIMITED are explicit manual-retry conditions. 409 protects operation reuse, already-reviewed/altered submissions and changed academic evidence. A stale proposal is cancelled rather than approved. Provider timeout/quota/invalid-output states are stored in the run and never silently use mock fallback. Status polling stops on failures/terminal states/lease expiry. Results are advisory and no endpoint exposes academic writes, email or calendar actions to agents.

## Phase 02 API extension — 4 December 2026

This section is current and supersedes earlier Phase 01 statements that these APIs are future work. All paths have prefix /api/v1 and require the original verified Firebase bearer-token gateway. Responses retain success/data or success/error plus requestId. Strict payloads cannot set actor, institution, author, role or audit metadata.

| Role | Method and path | Operation |
| --- | --- | --- |
| Student | GET /student/academics | Own scoped subjects/attendance/assessments/results/goals/topic evidence/freshness; no target UID |
| Student | PATCH /student/goals/:goalId | Own goal create/edit/complete |
| Faculty | GET /faculty/classrooms | Assigned active classroom pages |
| Faculty | GET /faculty/classrooms/:classroomId/roster | Authorized subject and Student roster |
| Faculty | GET /faculty/classrooms/:classroomId/attendance | Own session pages |
| Faculty | PATCH /faculty/attendance/sessions | Attendance creation or audited correction |
| Faculty | GET /faculty/classrooms/:classroomId/assessments | Owned assessments/results |
| Faculty | PATCH /faculty/assessments/:assessmentId | Create/edit draft, publish, close |
| Faculty | PATCH /faculty/assessment-results | Marks/feedback recording or correction |
| Faculty | GET /faculty/classrooms/:classroomId/students/:studentId | Permitted individual academic evidence |
| Faculty | GET /faculty/classrooms/:classroomId/support-notes | Author-private note pages |
| Faculty | PATCH /faculty/support-notes/:id | Own observation/action/follow-up/status |
| Admin | GET /admin/academics/overview | Institution aggregates/configured metadata |
| Admin | GET /admin/classrooms | Active classroom summaries |
| Admin | GET /admin/directory/departments | Full department management pages |
| Admin | GET /admin/directory/classrooms | Full classroom management pages |
| Admin | GET /admin/directory/subjects | Full subject management pages |
| Admin | PATCH /admin/departments/:id | Create/edit/safely archive department |
| Admin | PATCH /admin/classrooms/:id | Classroom/year/section/department/faculty |
| Admin | PATCH /admin/subjects/:id | Subject/code/department/classroom/faculty |
| Admin | GET /admin/users | Read-only institutional user directory |
| Admin | GET /admin/classrooms/:classroomId/enrollments | Enrollment pages/revisions |
| Admin | PATCH /admin/enrollments | Unique existing-Student enrollment/status |
| Admin | GET /admin/audit | Immutable safe audit pages |

Pagination query: limit integer 1–50, default 20; optional after document ID and search ≤80 characters. Search is within each page, ordered by document ID, not global full-text search. User directory additionally accepts role=student|faculty|administrator and status=active|suspended. Unknown query fields are rejected. Student overview accepts no query fields and reports bounded evidence/truncation.

All writes carry operationId UUID, plus expectedRevision for an existing record. New records omit expectedRevision. Exact replay returns the original result with replayed=true; changed key reuse returns 409. Success data is {id,revision,replayed}. Data/history/ledger/audit commit atomically. Requests remain capped at 16 KiB and applicable bulk lists at 100 distinct students.

Goal body: {operationId,expectedRevision?,goal:{title,kind:attendance|subject|study,subjectId:null|id,target,progress,targetDate:null|date,status:active|completed|archived}}. Progress is personal/self-recorded, never an official academic mutation.

Attendance body: {operationId,classroomId,subjectId,date:YYYY-MM-DD,session,records:[{studentId,status:present|absent}],expectedRevision?,reason?}. Initial submissions cover the active roster; corrections retain original roster and require a 5–240 character reason. Future date checks currently use UTC.

Assessment body: {operationId,expectedRevision?,assessment:{classroomId,subjectId,title,dueAt:ISO,maxScore,status:draft|published|closed}}. Only draft→draft/published→closed is accepted; current owner/classroom/subject assignment is mandatory. Marks body: {operationId,assessmentId,reason?,records:[{studentId,score,feedback,expectedRevision?}]}; correction reason and current per-result revision are required when a result exists.

Configuration bodies: {operationId,expectedRevision?,value:{...}}. Department value=name/code/status; classroom=name/departmentId/academicYear/section/facultyIds/status; subject=name/code/departmentId/classroomId/facultyIds/status. Enrollment body directly contains operationId,expectedRevision?,classroomId,studentId,status (active|completed|withdrawn). No web role/institution provisioning endpoint exists.

Support body: {operationId,expectedRevision?,value:{classroomId,subjectId,studentId,observation,recommendedAction,followUpDate:null|date,status:open|follow_up|resolved}}. Visibility is server-fixed author_private.

Key errors: 400 VALIDATION_ERROR/INVALID_MARKS; existing 401 token/stale-claims handling; 403 ACADEMIC_SCOPE_DENIED; 409 REVISION_CONFLICT/IDEMPOTENCY_CONFLICT/CODE_EXISTS/ACTIVE_REFERENCES/INVALID_ASSESSMENT_TRANSITION/EVIDENCE_CONFLICT; 422 SCOPE_TOO_LARGE/CLASSROOM_TOO_LARGE. Mutations do not auto-retry. Loaded frontend data survives transient refresh errors.


---

# REST API v1

The normalized version path is `/api/v1` (the source request’s `apiv1` text omitted separators). All timestamps are ISO 8601 UTC strings. Every response includes a newly generated UUID `requestId`, also returned as `X-Request-Id`. Protected responses use `Cache-Control: no-store`.

```json
{"success":true,"data":{},"requestId":"UUID"}
```

```json
{"success":false,"error":{"code":"AUTH_REQUIRED","message":"Please sign in to continue."},"requestId":"UUID"}
```

| Method and path | Authentication | Behavior |
| --- | --- | --- |
| GET `/health` | None | Process liveness, phase, environment and AI mode; does not claim dependencies are reachable |
| GET `/ready` | None | Bounded Firestore read readiness; 503 when dependency fails |
| GET `/api/v1/auth/me` | Firebase bearer ID token | Creates a default Student profile if absent; returns profile, verified-email state and environment |
| GET `/api/v1/profile` | Firebase bearer ID token | Own profile only; no cross-user target parameter |
| PATCH `/api/v1/profile` | Firebase bearer ID token | Validates allowlist, updates own profile and writes audit metadata atomically |
| GET `/api/v1/dashboard` | Firebase bearer ID token | Own student snapshot or assigned/institution staff summary; academic data requires verified email |
| GET `/api/v1/admin/overview` | Administrator | Same scoped overview behind an explicit administrator gate |

`Authorization: Bearer <Firebase ID token>` is required for API routes. New users are Students with no institution. Mismatched access claims return 401 `CLAIMS_STALE`; the client may force-refresh once. Suspended profiles return 403. Firebase token expiry/revocation/disabled users return 401; temporary verification service failures return 503.

## Profile update

```json
{"displayName":"Alex Morgan","academicGoal":"Study Python for 30 minutes each weekday.","theme":"dark"}
```

`displayName` is required, trimmed, 2–80 characters. `academicGoal` is optional, trimmed, at most 240 characters. `theme` is optional `dark|light`; the UI theme toggle is stored locally, independently of this optional profile preference. Unknown fields cause 400, including role, institution, results, risk scores or timestamps. No generic profile-by-id endpoint exists.

## Dashboard DTO

Returns `mode`, `aiMode`, `role`, `institutionName|null`, `twin|null`, `classrooms[]`, `studentCount`, `enrollmentCount`, `countsLimited`, and `notifications[]`. The student twin separates verified numeric records from interpretation status/evidence. Staff endpoints return aggregate enrollment counts without individual student names or academic results. Notifications are currently empty; no delivery service is activated.

## Errors, limits and reliability

| Status | Typical codes |
| --- | --- |
| 400 | VALIDATION_ERROR, INVALID_JSON |
| 401 | AUTH_REQUIRED, AUTH_INVALID, CLAIMS_STALE |
| 403 | FORBIDDEN, ACCOUNT_SUSPENDED, EMAIL_UNVERIFIED, SCOPE_MISMATCH, ORIGIN_FORBIDDEN |
| 404 | NOT_FOUND, PROFILE_NOT_FOUND |
| 413 | BODY_TOO_LARGE |
| 429 | RATE_LIMITED (Retry-After supplied) |
| 500 | INTERNAL_ERROR (safe generic message) |
| 503 | AUTH_UNAVAILABLE, DEPENDENCY_UNAVAILABLE |
| 504 | REQUEST_TIMEOUT |

API limit defaults to 240 requests/minute per IP, with a separate profile write limit of 30 per configured window. In-memory stores are per process. CORS exposes Retry-After and X-Request-Id to the configured frontend origins; browser requests from other origins are denied. CORS is not authorization. JSON payloads are limited to 16 KiB. Successful writes must not be automatically retried after a timeout; a Firestore write may already have committed.

The future AI provider is not a public route. Future write APIs must add scoped authorization, idempotency keys, validation, approval gates, and an audit trail before exposure.

## Phase 03 intelligence endpoints

All paths below are relative to `/api/v1`. Firebase token/revocation, active current profile and institution checks remain mandatory. Student identity is derived from the authenticated uid; Faculty additionally requires current classroom and subject assignment. Mutation bodies are strict allowlists with durable UUID operation IDs. No academic Firestore client access is enabled.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /student/intelligence | Current authorized Twin, policy, saved/stale state and newest scoped history |
| PATCH | /student/intelligence/reconcile | Explicit save with `{ operationId }` |
| GET | /intelligence/policy | Applicable policy and configured/default state |
| PATCH | /admin/intelligence/policy | `{ operationId, expectedVersion, policy }`; Administrator only |
| GET | /faculty/classrooms/:classroomId/intelligence | Current assigned-subject classroom summaries and student signal filters |
| GET | /faculty/classrooms/:classroomId/students/:studentId/intelligence | Faculty-scoped Twin; no personal goals/private notes |
| PATCH | /faculty/classrooms/:classroomId/students/:studentId/intelligence/reconcile | Explicit Faculty-scoped snapshot save |
| PATCH | /faculty/classrooms/:classroomId/students/:studentId/intelligence/acknowledge | `{ operationId, signalKey, fingerprint }`; stale evidence rejected |
| GET | /admin/intelligence | Bounded saved Student evidence sample with small-group suppression |
| GET | /admin/audit | Newest-first server pagination and exact action/actor/UTC date filters |

Audit supports `limit` (1–50), opaque `after`, exact `actor`, exact `action`, ISO UTC `from`/`to`. Legacy `search` remains page-scoped; the new UI uses explicit server filters instead. Names and entity descriptions resolve only from current same-institution records. Missing labels remain identifiers. Technical keys, request identifiers and original metadata remain inspectable. Cursor scope includes institution and filters.

GET intelligence performs no writes. Snapshot history is limited to the newest 50 events in the current subject-set signature; old-history forward pagination is pending. Administrator support distribution inspects at most 100 saved Student snapshots and does not certify source freshness for every student. See IMPLEMENTATION_REPORT.md for acceptance limits.
