# Phase05.2 architecture and control audit

Full774-line directive read. Existing main tree/Phase05.1 recovery preserved; pre-modification zip saved. Prior reports/source fixtures are not runtime acceptance. No executable verification, cloud account action or email was run.

## Confirmed source findings

- Subject/room write guards, facultyStudent, roster subject lists, grading and workflowAccess already require active classroom AND subject membership. The reported all-subject access is not proven globally: seeded assignments/data could contribute; do not equate classroom visibility with teaching permission.
- sessions() returned authored classroom attendance history without checking current subject membership. Fixed current active institution/classroom/subject/faculty filtering before response, with current actor/classroom recheck. Existing pagination remains bounded and can have an empty filtered page with continuation.
- Existing mandatory account setup only concerns email; there is no server-enforced first-personal-password boundary. New trusted profile fields and global guard are required, without changing frozen agent infrastructure.
- The trusted CLI requires an existing institution and account; a fresh institution bootstrap is missing.
- No Brevo service or approved delivery gate exists; add isolated server transport disabled by default.
- Calm Phase05.1 tokens exist, but glass surface/elevation/compositional design is missing; reuse shared components and meaningful real-data layouts.

## Faculty authorization matrix

| Operation | Current required authority | Repair/status |
| --- | --- | --- |
| Classroom directory | Verified active profile + institution + classroom.facultyIds | Existing, preserves identity-level assignment view |
| Named roster | Same classroom membership; subjects separately filtered by facultyIds | Identity/enrollment only; no unrelated marks |
| Subject selector | Active subject in active assigned classroom, subject.facultyIds | Existing explicit canonical predicate |
| Attendance write/correct | Same plus immutable actor/session/revision/roster | Existing strong writer guards |
| Attendance history | Same current subject predicate | Confirmed gap repaired; old authored rows no longer grant permission |
| Assessments/publish/grade | Same subject predicate and createdBy/expected revision | Existing, preserved |
| Student facts/Twin/predictive/early warning | Current assigned subject list, institution/student enrollment | Existing scoped facts; derived fingerprints rechecked |
| Support notes | Current assigned subject plus author-private record | Existing, preserved |
| Copilot/proposals | Current workflowAccess/subject list/evidence guards | Frozen workflow uses canonical authorization port, preserved |
| Exports | No academic export endpoint exists | No fake export control introduced |
| Mandatory setup account | Setup/status/sign-out only | Global HTTP guard and current repository profile fence implemented |

Source controls reviewed below. Browser/functional verification remains pending.

## Completed source control audit (not browser acceptance)

| Surface/control | Interaction and guarded effect | Classification / repair |
| --- | --- | --- |
| Login/register/Google | Existing Firebase SDK -> token verification -> canonical safe student bootstrap | Implemented; no client-selected role, no new admin registration |
| Forgot password | Explicit public recovery request -> verified address resolution -> approved email gate | Repaired legacy automatic/default mail path; neutral response, no local anonymous reset link |
| Initial password form | Current proof -> durable operation -> Firebase password update/revision -> revoke -> server setup state | New implemented source; denied academic/profile actions until completion |
| Confirm saved password change | Current signed-in identity -> existing bound dispatched operation -> changed Firebase revision | Implemented bounded recovery; cannot accept a client boolean |
| Verify email/action page | Explicit request -> approved mail or labelled local action -> Firebase applyActionCode | Repaired technical JSON-link UX; no false emailVerified flag |
| Add Student/Faculty | Strict transient submission -> canonical persisted request without password -> saga/assignments | Implemented; clear credentials after request, never email or retrieve them |
| Resume account | Same original operation -> existing saga -> current refs/claims | Implemented; never silently replaces an existing password |
| Replace unused credential | Explicit acknowledged action -> same owned profile -> required-setup guard -> revoke/new floor | Implemented only before personal setup; finalized personal password protected |
| Suspend/restore account | Confirmation -> current admin/institution -> fail-closed profile+Auth saga -> audit | Previously missing, implemented; ordinary administrators cannot manage admin roles |
| Institution name | Owned settings -> strict name/revision -> idempotent transaction | Missing configuration repair; immutable ownership preserved |
| Departments/classrooms/subjects | Existing name selectors -> strict refs -> revision/idempotency -> scoped cache invalidation | Implemented; no manually typed Firestore reference required |
| Enrollments/named roster | Existing canonical enrollment command or explicit roster read | Implemented; no private academic evidence in identity roster |
| Faculty subject choice/attendance/history | Assigned subject set -> current room+subject authorization -> confirmed session transaction/history filter | Implemented; history revocation gap fixed |
| Assessment publication/grading | Existing explicit state/revision/rubric controls -> authorized subject writes | Preserved; no official marks changed by scenarios/practice |
| Early Warning search/filter/page/details | Local current-authorized rows -> named recovery/evidence views | Implemented local actions; no AI requests from filters |
| Twin nodes/evidence/history/refresh | Authorized current source/fingerprint -> local selected panel, explicit reconciliation | Preserved; no invented chart metrics |
| Predictive sliders/comparisons/reset | Local shared deterministic math with cached authorized baseline | Preserved, zero provider or database writes from interaction |
| Practice history/continue/submission/results/recovery | Existing owned saved APIs and immutable response/evaluation boundaries | Preserved frozen workflow behavior; live acceptance still pending |
| Copilot Start/cancel/approval/retry | Existing explicit durable workflow/controller gates and budgets | Preserved; real records remain restricted by synthetic-data policy |
| Notifications | Existing supported observations only | No invented activity or unrestricted search added |
| Theme/collapse/mobile drawer/command palette/profile/sign out | Existing local state and role routes; explicit Firebase sign-out | Preserved with improved glass treatment, accessible labels and cache purge on confirmed auth denial |
| Operational health | Config + actual source aggregates; no fake uptime/provider health | Display-only where measurement unavailable, labelled truthfully |

Static scan found no href="#", empty onClick handler or matching coming-soon/placeholder-action pattern in production TSX. This is a limited text scan, NOT a proof that every rendered control works. Runtime/browser/dead-control acceptance remains unexecuted. No unrelated export or health feature was fabricated.

Cross-session changes use normal navigation, explicit Refresh and existing bounded academic revalidation; no realtime claim or new polling. Confirmed auth/profile401/403 now hides the workspace and purges private caches; transient failures preserve valid loaded data. Subject-specific denial continues to hide its evidence view.
