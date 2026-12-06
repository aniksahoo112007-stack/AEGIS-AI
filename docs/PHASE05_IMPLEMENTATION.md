# AEGIS AI Phase 05 - Predictive Intelligence and Academic Future Simulation

6 December 2026 (Asia/Calcutta). Team Zero Recoil - Predict. Prevent. Recover. Demonstration target: 11 December 2026.

**Source milestones A-F saved. Phase05 acceptance PENDING. All new compiler/lint/unit/integration/build/browser checks remain UNEXECUTED under the existing telemetry/executor restriction.** No provider inference, database operation, dependency install, commit, push or deployment was performed.

## A. Preflight, reuse and authorization

Read AGENTS.md, both implementation reports, Phase04.3 reliability/regression reports and recovery notes. Inspected the local main branch/working tree, shared academic/intelligence/workflow DTOs, attendance math, existing scenario tools, Guardian/Diagnostic/Recovery/Intervention orchestration, server academic/Twin authorization, Student/Faculty/Administrator pages, Practice Hub, chart components, design tokens, Firestore rules/index definitions and package scripts. Initial tracked worktree was clean; the existing untracked aegis-data-backup directory was left untouched. No remote GitHub state was fetched or changed. MilestoneA-pre-implementation.zip captures the source before application edits.

Existing functionality reused:

- attendanceMetrics and recoverAttendance exclude excused sessions and already calculate consecutive recovery.
- The frozen calculatePerformanceScenario tool uses total earned / actual maximum points, not equal assessment percentages. Phase05 extends that same formula to multiple assumptions and tests agreement with the existing tool without editing it.
- calculateIntelligence already provides subject observations, configured evidence windows, deterioration/missed-work rules and institution support policies. Phase05 derives an explainable presentation from those signals rather than replacing the risk engine or inventing a new probability score.
- Twin current() provides institution/role/enrollment/subject guards and a source fingerprint. Predictive reads reuse it, then recheck policy and authorization/evidence guards.
- Faculty roster/classroom intelligence already loads bounded assigned-subject evidence. Added warning detail uses the same in-memory snapshots; no per-student forecast request fan-out.
- Existing administrator saved-snapshot aggregation and minimum-group suppression are retained. Added coverage fields contain only aggregate counts and policy thresholds.
- Existing EvidenceChart/EvidenceBars, accessible RecordTable, AcademicFrame, Query caching, shell/command palette and semantic light/dark tokens are reused. Charts gain a backwards-compatible hypothetical label rather than claiming assumed bars are recorded history.
- Optional explanation/planning links use the existing Copilot and voluntary approval workflow. No new AI purpose, provider contract, plan infrastructure or automatic action was introduced.

Current evidence DTOs have no verified future timetable, semester horizon, institutional overall-attendance aggregation policy or official assessment-weight fields. These cannot be invented. Baselines explicitly report missing schedule/weight policy. Student ratios across loaded classes are labelled a recorded class ratio, not an official institutional aggregate. Official final weighted-course forecasts remain underdetermined. The generic mathematical engine supports explicitly supplied weights, but the current live adapter exposes only the existing authorized points evidence.

The operator reported successful live Groq practice generation/evaluation, natural Cloudflare fallback, bounded correction and a GitHub checkpoint. Those observations are recorded as operator reports, not new executor results or full acceptance. Last supplied focused test count remains the pre-regression-repair 183/187; no corrected-suite result was supplied here. Full earlier integration and Phase04.3 acceptance remain pending.

## B. Shared deterministic architecture and contracts

New shared/src/predictive.ts exports FORECAST_VERSION5.0.0, strict attendanceForecastInputSchema, forecastMarkSchema, performanceForecastInputSchema, predictiveBaselineSchema, forecastRiskSchema and pure calculation/build functions. No forecasting function imports a provider, clock, database, browser storage or external API. Runtime number validation rejects NaN/infinity, negative counts, fractional classes, invalid targets, scores above maximums and duplicate assessment references.

Attendance inputs: A attended, C conducted (0 <= A <= C <=1,000,000), R hypothetical remaining classes (null or integer0..1000), B expected absences (integer0..R), t target in (0,100]. No actual future timetable is inferred. Attendance baseline counts are computed from authorized records before supplying the pure engine.

Formulas, before display rounding:

- Current =100A/C, undefined when C=0.
- Selected horizon =100(A+R-B)/(C+R), undefined for unknown R or zero total classes.
- Best =100(A+R)/(C+R).
- Minimum future present =max(0, ceil(t(C+R)/100-A)). A result above R means infeasible.
- Maximum allowable absences =R-minimum future present only when feasible; otherwise undefined.
- Earliest consecutive recovery reuses recoverAttendance: ceil((tC-100A)/(100-t)) when below target and t<100. Already reached =>0; zero prior classes requires a first attended class; exact100% cannot be restored after a prior absence.
- A tiny arithmetic tolerance normalizes floating-point boundary noise; no fractional class counts are returned. Counts beyond JavaScript's exact integer range are explicitly unavailable, not presented as exact. Feasibility is never decided from rounded UI percentages.

Trajectory assumptions: future absences occur FIRST, a labelled conservative ordering rather than invented historical or predicted timing. Best and selected curves use the same endpoint formulas as the metrics. Up to121 sampled integer class counts bound rendering for horizons up to1000. Unknown/zero denominators have missing-data states, not invented zero percent. No recorded baseline remains insufficient_data even if a supplied future scenario is mathematically calculable.

Performance inputs: actual recorded score/maximum pairs, up to10 hypothetical assessment pairs, personal target and explicit calculation mode. Known assessment maxima are read-only in the UI. Additional hypothetical maxima start blank and must be supplied. Ungraded/submitted work is not turned into zero marks or duplicated as an existing graded result.

For raw points E earned, M recorded maximum, F included future maximum, S assumed future earned:

- Current =100E/M; selected =100(E+S)/(M+F); best =100(E+F)/(M+F).
- Minimum future percentage =max(0,100*(t(M+F)/100-E)/F), undefined without future maximums. More than100% means impossible within those included opportunities.
- Explicit-weight mode uses sum(weight*score/maxScore)/sum(weight), normalized across included components; zero-weight components do not contribute. Missing required weights, inconsistent total weight above100, missing policy or zero total weight yields insufficient evidence. Points mode rejects silently discarding supplied weights. No equal weights are invented.

No result is a trained-ML forecast, failure probability or certified final course grade. No future trend is extrapolated merely from a few recorded marks. Existing rule-based deterioration observations are preserved separately.

## C. Student What-if Lab

Route /app/student/predictive is lazy-loaded under the existing student ProtectedRoute and appears in sidebar/authorized command palette. Features:

- Authorized subject selector, recorded class baseline, recorded marks/source references, policy status, latest scope source timestamp and source fingerprint.
- Hypothetical class horizon, integer absences number/slider, personal attendance target, required class counts, allowable absences and honest feasibility.
- Existing ungraded assessment selection using actual maximum marks; additional hypothetical assessments; multiple assumed marks and a personal points target.
- Reactive attendance trajectories and recorded-versus-hypothetical points comparison with labelled legends, fixed percentage scale, target line and tabular alternatives. Percentages are rounded for display; calculations remain unrounded.
- Best-case, attendance-target-oriented and user-selected paths, plus up to3 named temporary comparisons with their assumptions. A target-oriented attendance path uses the minimum required attendance; performance reports the required future points percentage instead of fabricating a guaranteed score.
- Reset-to-baseline, source-change reset, current support observations and links to Twin/existing Copilot. No storage survives reload: this is explicitly temporary, not a broken saved-scenario feature.

Controls recompute locally; only page load/manual refresh retrieves a baseline. No timer, AI readiness check or inference request occurs. User/scope/fingerprint React keys clear temporary state after identity/scope/source changes. Query keys include authenticated uid and selection; caching/request deduplication are retained. Transient errors retain loaded records, while401/403 hides cached evidence immediately on the denial response. Refresh rechecks current server authority and evidence.

An incomplete server evidence window withholds full-record projections rather than presenting partial ratios as a complete academic forecast. Missing subject/grade/schedule evidence has explicit empty/insufficient states. Recorded/assumed data, deterministic rules and optional AI planning are labelled separately.

## D. Recovery paths and explainable indicators

forecastRisk derives subject observations from the existing deterministic snapshot and configured policy. It retains observed values, thresholds, evidence IDs, next actions, missing evidence, evaluation time and the latest loaded-scope source timestamp. A scope timestamp does not certify every row's freshness.

Classification is transparent: incomplete source =>insufficient_data; observations across at least2 of attendance/performance/completion =>multiple_factors; any supported observation in one domain =>attention; no observations plus enough configured attendance/grade evidence =>no_observation; otherwise insufficient_data. Repeated observations in one domain do not inflate the concurrent-domain class. No new opaque composite score, protected attribute, inferred motivation or consequence is introduced. Existing institutional support-index rules are unchanged.

Configured attendance requirements determine the consecutive recovery count, when available. Horizon feasibility is not fabricated for faculty when no verified remaining schedule exists: the scoped Lab lets a faculty member explicitly supply a hypothetical horizon. Institutional target0 is already satisfied; an unconfigured target remains unknown. Insufficient opportunities appear in the mathematical selected-horizon result, not as a manufactured scheduled-risk signal.

Voluntary plans remain in the frozen existing approval flow. Opening Copilot does not automatically send the Lab's assumptions or authorize any intervention. No student contact, penalty, official write or approval occurs from the simulator.

## E. Faculty and administrator integration

Faculty /app/faculty/early-warning extends the current classroom selector and authorization. Existing GET faculty classroom intelligence adds optional per-student forecast detail, computed from already loaded assigned evidence. The UI supports assigned-subject, support category and student-name filters, subject distributions,20-row local pagination, factor/threshold/evidence inspection, freshness and explicit recovery inspection. Filters do not refetch each student's records. Selecting a student explicitly loads an independently authorized scoped baseline. Existing student intelligence, author-private support notes and proposal workflows are linked, not duplicated.

Administrator /app/administrator/intelligence adds current policy thresholds and optional forecastCoverage to the existing institution-scoped saved-snapshot response. Counts describe eligible saved snapshots reaching configured attendance minimums, at least one subject reaching graded-evidence minimums, incomplete windows and missing timestamps. Counts below minimumGroupSize remain suppressed. No names, private practice responses/keys or support-note content is added. This remains a bounded100-snapshot saved sample, not an institutional forecast census. Source reconciliation is explicitly not_performed; timestamps alone do not prove freshness or current completeness.

## APIs, database and authorization

New authenticated GET endpoints (prefix /api/v1):

| Endpoint | Authority and behavior |
| --- | --- |
| /student/predictive | Student identity comes from principal only; strict empty query rejects ownership/institution injection. Current active enrollment/subject scope and policy checked. |
| /faculty/classrooms/:classroomId/students/:studentId/predictive | Faculty role, active institution, explicit classroom assignment, enrolled target and currently assigned subjects checked; no unrestricted student search. |

Existing /faculty/classrooms/:classroomId/intelligence and /admin/intelligence gain optional additive response fields. Existing public AI DTOs and agent contracts are untouched. Additional guards detect a revision/permission change during baseline assembly; a conflict requires refresh. No hypothetical value is accepted as an official database mutation.

All scenarios/comparisons are ephemeral. NO collections, writes, Firestore rule changes, index additions or index deployment are needed. Existing client-deny academic rules remain. No actual academic database was queried during implementation; official preservation assertions are written unit tests, not a claim of live record comparison.

## Design, performance and directly affected static findings

Reuse established light/dark semantic tokens and existing accessible form/table/frame/chart components. Local responsive grid changes at1024/600px, min-width0 chart/table containers,44px inputs and wrapping controls target360/390/768/1024/1440/1920px. SVGs have names/descriptions, charts have text alternatives, and layouts use native keyboard controls with existing focus styles. No continuous animation or external assets were introduced. Expensive chart code uses the existing lazy path; obsolete manualChunks remains absent and Vite is unchanged.

No browser rendering, screenshots, contrast audit or actual viewport verification was executed. JSDOM regression source exercises controls, not geometric layout; its ResizeObserver stub deliberately supplies no pretend browser measurements. Real responsive/theme/keyboard acceptance is pending.

Reviewed the provided SonarQube report.pdf issue inventory, including directly affected repository sorting and UI button guidance. New buttons use explicit type=button; the affected administrator saved-timestamp sort now has an explicit comparator. ISO timestamp comparison is not a new academic risk heuristic. No unrelated remediation was initiated. Reported seed/legacy-AI/integration-helper findings were not edited, especially frozen AI code. No deployment-blocking vulnerability was established by this targeted review; this is not a security clearance. The report's hotspot retrieval had an HTTP400 warning, so no-hotspots-retrieved is not proof of full hotspot coverage.

Performance is bounded by existing authorized query windows, at most121 trajectory points,10 hypothetical assessments and3 temporary comparisons. Faculty forecast fields add CPU/response payload to the existing bounded roster query, not new DB fan-out. Existing history/index/query performance limitations remain. No timings or render benchmarks are claimed without execution.

## F. Regression source and actual verification

New backend/tests/predictive.test.ts covers exact attendance, minimum future classes, allowable absences, unreachable/already-achieved/zero-record targets, invalid numeric inputs, fractional counts, safe-integer limits, independent small integer enumeration, chart/metric endpoints, target paths, raw-point legacy agreement, weighted/zero-weight/missing-weight behavior, multiple marks, insufficient data and invalid references/maxima. Repository/HTTP fixtures cover self identity, current faculty assignments, cross-user/institution denial, data-revision changes, configured risk boundaries/domains, aggregate suppression, private-key exclusion, official/practice write isolation and zero gateway/fetch use with AI unavailable.

New frontend/src/test/predictive.test.tsx covers local sliders/metrics/chart data without more requests, multiple assessment assumptions, comparison/reset behavior, transient loaded data versus revocation hiding, source-change clearing, empty/incomplete evidence, assigned faculty filtering and explicit scoped inspection. Existing provider, reliability, Twin, Copilot and Learning Hub tests remain unchanged and must be rerun for acceptance.

Actual work: source inspection, Git read-only inspection, archive/hash preservation, static schema/formula/authorization review, reading the supplied report. No compiler, lint, unit, integration, production build, browser or live provider checks were executed. All new tests are WRITTEN / UNEXECUTED. There are no new passing totals or live Phase05 observations. Prior operator results are not promoted to acceptance.

Automatic review previously rejected npm run check and npm run test:integration:providers for unapproved Visual Studio telemetry with an unverified payload; the operator kept verification blocked. No rejected command, indirect executable substitute or telemetry bypass was attempted. Integration helpers are not proposed as a workaround.

## Exact operator startup and verification

For the operator's own reviewed Windows terminal only; NOT executed here. Existing dependencies are installed. Keep existing Firebase emulators/data running; no reset/reseed/restart command is required or issued.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
npm run build -w @aegis/shared
npm exec --workspace=@aegis/backend -- vitest run --config vitest.config.ts tests/predictive.test.ts tests/intelligence.test.ts tests/command-center.test.ts tests/reliability043.test.ts tests/gateway.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts tests/workflows.test.ts
npm run test -w @aegis/frontend -- src/test/predictive.test.tsx src/test/intelligence.test.tsx src/test/command-center.test.tsx src/test/agents.test.tsx src/test/practice-hub.test.tsx src/test/providers.test.tsx src/test/routes.test.tsx
npm run typecheck
npm run lint
npm test
npm run build
```

After operator-reviewed shared build/checks, start only the application servers when not already running:

```powershell
npm run dev
```

Root dev builds shared and starts backend/frontend, not emulators or seed scripts. Existing frontend URL http://127.0.0.1:5173; API http://127.0.0.1:5000. If application servers already run, let the operator manage only their reload; this report does not authorize killing or restarting emulators. Production build correctly retains its existing prohibition on emulator configuration; no environment change or bypass was made. Integration acceptance remains pending separate review of test effects/telemetry; no previously rejected helper or reset/reseed command is listed as a substitute.

## Operator acceptance checklist (all NOT RUN here)

1. Reviewed strict/lint/shared/backend/frontend tests and production build pass; existing Phase04.3 focused regression follow-up also passes. Keep all logs and distinguish earlier failures from new defects.
2. Student login -> What-if Lab: baseline matches actual authorized records, pending work has no fabricated marks, supplied assumptions update immediately. Drag controls repeatedly: no AI requests or repeated baseline requests. Blank horizons/grades and incomplete sources remain explicit.
3. Independently verify examples:60/100 plus18/20 =>65%, minimum18 and max2 absences;12/25 at80% requires40 consecutive classes and cannot reach80% within20 classes;355/400 plus24/100 =>75.8%. Verify100% after prior absence is infeasible, zero denominators and integer boundaries.
4. Compare best/target/selected paths and multiple marks; inspect chart tables and source IDs; reset and refresh after an authorized evidence change. Temporary comparisons clear on identity/source changes and do not create database records.
5. Faculty: choose only assigned classrooms/subjects, filter support states, inspect reasons and supply an explicitly hypothetical horizon. Unassigned classroom/student/subject and cross-institution access fail closed. Existing support workflows require separate human actions.
6. Administrator: check configured thresholds and bounded/suppressed saved-snapshot coverage. No private answers/notes/names in added aggregate fields; no claim of live freshness.
7. Test360,390,768,1024,1440,1920px in both themes; keyboard labels/focus, chart alternatives, no unintended page overflow. Capture real screenshots only after rendering can actually be inspected.
8. Verify record integrity before/after scenarios, current authentication, Twin, Copilot, Practice Hub and normal academic attendance/assessment workflows. Deterministic Lab remains usable when AI is unavailable; do not damage keys or force a provider outage to prove it.

Ready-for-acceptance requires those observations/results, not saved source alone. No runtime reliability or mathematical test pass is claimed before the suites execute.

## Files and recovery

Created: shared/src/predictive.ts; frontend/src/pages/PredictiveLab.tsx; frontend/src/components/FacultyEarlyWarning.tsx; frontend/src/predictive.css; backend/tests/predictive.test.ts; frontend/src/test/predictive.test.tsx; this report.

Modified: shared/src/index.ts and intelligence.ts; backend/src/repositories/intelligence.ts and command-center.ts; backend/src/routes/command-center.ts; frontend/src/app/Router.tsx; frontend/src/layouts/IntelligenceShell.tsx; frontend/src/pages/FacultyIntelligence.tsx and InstitutionIntelligence.tsx; frontend/src/components/AcademicUI.tsx and EvidenceBars.tsx; AGENTS.md; both IMPLEMENTATION_REPORT files. See artifacts/phase05/changed-files.json for the final inventory and preservation-status.json for hashes.

Recovery: artifacts/phase05/milestoneA-pre-implementation.zip, milestoneB-mathematics-source.zip, milestoneC-student-lab-source.zip, milestoneD-recovery-risk-source.zip, milestoneE-faculty-admin-source.zip, milestoneF-predictive-source.zip, source-manifest.json and RECOVERY_STATUS.md. Earlier archives are incremental historical points; F contains final source/docs/tests over the existing project. Never overwrite newer valid changes with an old snapshot. Real environment files, dependencies/builds, Git internals, database/emulator exports and the user's backup are excluded. Archive credential scanning distinguishes the existing Firebase demo-placeholder text from real configured credentials; the placeholder is not an API secret and no environment/source value was changed.

AI freeze checks cover backend AI adapters/gateway/contracts/task prompts, agent tools, workflow repository/routes, shared AI/workflow contracts, config/environment, package versions/lockfile and Vite. No active provider, model, deadline, token/correction/circuit/safety policy or credential was edited. Actual preservation review compared21 protected preflight files byte-for-byte: all matched. The canonical shared agent output schema source also matches after normalizing line endings; the shared index adds only the predictive export. Dependency manifest Git diff was empty. Hashes establish file preservation, not runtime compatibility of the new shared exports. Existing Firebase rules/indexes remain unchanged.

## Remaining limitations

Executable and rendered acceptance is blocked/unexecuted. No verified timetable/semester/official weight or attendance-aggregation feed is present; automatic scheduled-horizon and certified final-course forecasts are unavailable. No invented trend extrapolation, ML probabilities or automatic interventions. Scenario persistence/export is intentionally absent; comparisons are temporary. Faculty/admin evidence windows and aggregate suppression remain bounded; production payload/query/index performance is unmeasured. Source timestamps describe scope freshness, not a guarantee that every record is current. Earlier full integration and Phase04.3 acceptance remain pending. No Phase06, automatic commit, push, deploy, paid activation or dependency installation occurred.
