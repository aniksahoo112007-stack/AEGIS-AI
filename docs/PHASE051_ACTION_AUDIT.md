# Phase05.1 functional inventory and action audit

Both complete directives were read: functional479 lines and UI405 lines. Source inspection started from the current main working tree with Phase05 changes and its test-only floating comparison correction intact. Existing user backup was not inspected/modified. No runtime verification occurred.

## Confirmed source causes before changes

| Area/action | Preflight classification | Confirmed path and change |
| --- | --- | --- |
| Department create/edit/archive | Implemented, runtime not established | InstitutionManagement -> PATCH/admin/departments/:id -> configurationWrite; immutable codes, revision/idempotency and reference guards retained. Success now identifies the saved row and refreshes dependent academic queries. |
| Classroom create/edit/assign | Implemented, runtime not established | Same canonical classrooms record/departmentId/facultyIds; safe subject/enrollment archival guards retained. Directory and relationship search now continue through bounded scoped windows. |
| Subject save | Incorrect client associations possible | Independent department/faculty selectors could violate saveSubject's classroom department/subset checks. Department is now derived from an authorized classroom lookup; faculty selection restricted to its members. Server still rejects mismatched/foreign refs, with actionable relationship codes. |
| Bootstrap subject without existing faculty | Missing setup state | Input required at least one teacher although canonical record allows zero. Authorized administrators may now create an unassigned subject, then provision/assign faculty. Faculty access still requires BOTH classroom and subject membership. |
| Student/Faculty creation | Missing from admin portal | UserDirectory was read-only; trusted CLI required an existing active verified Auth identity. New Student/Faculty-only trusted Admin saga and UI fill this gap; existing accounts/admin-role migration still remain outside this endpoint. |
| Email verification after provisioning | Old screen inaccessible | New role home routes bypassed Dashboard.tsx's verification screen. Protected role routes now show a verification action for actual unverified accounts, and assignment guidance for actual null-institution profiles. No email/role bypass. |
| Cross-session academic navigation | Stale-cache risk | createQueryClient set refetchOnMount false and120s staleTime. Academic roots now revalidate on mount; stale academic queries revalidate on focus. No polling or AI invalidation. Manual refresh remains supported. |
| Faculty header Refresh | Child refresh incomplete | FacultyIntelligence only refetched the classroom directory; child summary/Twin/predictive queries were separate. Explicit refresh now invalidates the active user's academic roots. |
| Attendance/grade propagation | Backend canonical/revision writes implemented | Existing validated attendance/assessment writes and evidenceInvalidation retained; successful frontend mutations now invalidate academic caches including predictive baselines once, without duplicate invalidation sequences. |
| Early Warning filters/search/pages | Source implemented, clarity limited | Existing local authorized filters/page limits retained. Buttons now give named student/subject context, compact recovery and explicit advanced math instead of embedding the whole Student Lab. |
| Evidence expansion | Implemented | Native details keep actual factors/thresholds/source references. No fabricated signals or inferred personal traits. |
| Faculty intelligence/support navigation | Lost selection context | Selected classroom/student/subject now travel through URLs into existing authorized views; backend guards still validate every read/write. Opening Copilot never starts inference. |
| Attendance session submission/corrections | Implemented, runtime pending | Confirmation, immutable operation retry, reason/revision validation and current assignments retained. No implicit resubmission. |
| Assessment creation/publish/grading | Implemented, runtime pending | Existing canonical repositories, state transitions, numeric bounds, batch grading and audit kept. |
| Support notes | Implemented, author-private | Existing API and ownership/assignment checks retained; selected student/subject prefilled from explicit navigation only. |
| Intervention proposal | Existing authorized workflow | Contextual link selects faculty_support only. Separate Start/approval actions remain required. |
| Student records/Twin/What-if | Implemented; freshness dependent on reads | Same canonical records, fingerprint/revision invalidation and local scenario math; revalidation and explicit refresh expose authorized changes. No scenario writes. |
| Practice Hub/results/recovery | Existing implementation preserved | No practice collections/keys/evaluation contracts changed. Regression checks remain required. |
| Admin role grants | Intentionally restricted | No administrator option in web provisioning schema. Existing IAM CLI remains trusted boundary. |
| Unassigned teacher operations | Correctly restricted | Empty subject assignment allowed as setup, not permission. Faculty tools remain restricted until actual canonical membership exists. |
| Groq blank summary | Separate observed provider rejection | Source investigation and a mocked regression recorded separately; frozen AI infrastructure is not modified. |

## Synchronization policy

Within a session: accepted entity/account/attendance/grade mutations invalidate only user-scoped academic roots and active dependent selectors. Across sessions: normal academic navigation revalidates current server evidence; explicit Refresh checks immediately; focus revalidates stale queries. There is NO realtime subscription or continuous polling claim. AI execution/history/configuration caches are not swept by this academic helper.

## Acceptance status

Every classification above describes source/observed symptoms, not a passing browser test. Button handlers, endpoints and guards are traced; actual administrator-created-entity lifecycle, authentication/onboarding, synchronization, responsive rendering and automated suites remain unexecuted under the existing verification restriction. Phase06 is not authorized.

## Final recovery review additions

| Action | Source classification | Trace and remaining verification |
| --- | --- | --- |
| Manage classroom roster | Previously IDs only; named read added | Classroom directory Manage roster link -> enrollment view retains classroom query context -> explicit Inspect named roster -> administrator route -> existing scoped roster repository. No automatic roster or AI requests before inspection. Actual UI acceptance pending. |
| Resume account with changed trusted claims | Confirmed source guard gap repaired | Retained provisioning marker alone no longer authorizes overwriting a changed role/institution. Identity conflicts are terminal for automatic recovery and require trusted reconciliation. Mocked regression source only. |
| Local setup action | Guarded and audited | Owner/institution/emulator checks -> SDK action -> loopback/port/userinfo checks -> renewed authorization + metadata-only audit -> action returned in response only. No link/code persistence or delivery claim. |
| Collapsed essential controls | Missing accessible labels repaired | Command navigation/About/Sign out retain aria-label/title when text spans are hidden. Added sr-only rule and non-clipped focus outline. Browser/assistive verification pending. |
| Subject classroom lookup retry | Missing error recovery repaired | Failed owned classroom read now offers Refresh selected classroom. Save remains blocked without a verified association. No authorization bypass. |
| Student contextual assistance | Explicit navigation only | Performance/practice links select existing Copilot workflow. Existing separate Start action and all frozen provider guards remain. |
| Technical event density | Progressive disclosure | Actual agent selection/results stay visible; technical architecture explanation and recorded event list can be explicitly expanded. No fabricated progress or hidden failure state. |

Recovery inspected current Git status/diff, surviving files and checkpoints; older source was not restored. Process CIM access was denied; permitted process names showed no running Node/Java/Python at that inspection, not proof of emulator health. All application checks remain unexecuted.
