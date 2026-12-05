# Academic metrics and evidence semantics

All calculations use authorized persisted records. Display rounding does not rewrite official marks or attendance.

| Metric | Definition |
| --- | --- |
| Conducted classes | Present + absent; excused records are excluded |
| Attendance | Present / conducted × 100; null with no conducted evidence |
| Weighted marks | Sum of earned graded marks / sum of their maximum marks × 100 |
| Completion | Unique recorded submitted/graded attempts among published/closed assessments |
| Missed deadline | Published/closed deadline elapsed without a recorded attempt; no zero mark is inferred |
| Upcoming | Unattempted published/closed assessment with a future deadline |
| Submitted | Attempt exists but grading is pending; excluded from weighted marks |
| Topic estimate | Existing recorded estimate with supporting authorized evidence; never synthesized |
| Goals | Voluntary self-reported progress, excluded from institutional support scoring |

Draft/archived assessments and inactive subject/classroom scope do not enter current Student intelligence. Active enrollment is required; withdrawn/completed enrollment never grants current access. Duplicate/conflicting official results fail closed or are excluded from derived eligible evidence according to the existing source boundary; they are never averaged into an invented grade.

## Chronology

Attendance uses class dates. Assessment charts use an elapsed academic deadline, otherwise the actual result update timestamp with an explicit date-source label. Document identifiers are only stable display tie-breakers; tied timestamps cannot establish the latest anomalous assessment or split a comparable assessment window. Attendance boundary-date sessions are grouped together, rather than inventing a same-day ordering. Comparisons do not normalize assessment difficulty or explain personal causes.

Default sustained-decline windows require three recent and four preceding graded assessments. The single-result comparison separately requires at least three prior results and a distinct latest event timestamp. Insufficient history does not become a trend.

## Verified regressions

- 19/22 attendance = 86.363636…%; after one additional absence, 19/23 = 82.608695…%.
- Python marks 92, 90, 88 and 85 yield 355/400 = 88.75%. Adding 24 yields 379/500 = 75.8%, a 12.95 percentage-point aggregate decrease. One unusually low result is distinguished from sustained decline.
- To reach a target T below 100 after P present of N conducted classes, additional consecutive attendance is max(0, ceil((T×N − 100×P)/(100−T))). The existing zero-history convention requires one first class. A finite 100% cumulative recovery after an absence is impossible.
- From 19/22, a 90% target needs eight consecutive attended classes. With 20 remaining classes, the maximum is 39/42 = 92.857142…%; a 95% target is impossible within that schedule but needs 38 consecutive classes if additional classes were available.
- Conditional commitment C over R entered future classes uses floor(R×C/100) future attended classes. The simulation is hypothetical, not a timetable or prediction. The calculator's initial 80% example is explicitly a personal simulation input, never a universal institutional requirement.

## Advisory support index

Attendance component = max(0, warning threshold − attendance%) / max(warning threshold,1) × 100. Performance uses the analogous low-performance threshold deficit. Completion component = elapsed missing attempts / (recorded completed attempts + elapsed missing attempts) × 100. Upcoming unattempted work is not penalized.

The weighted sum requires sufficient attendance, graded assessments and completion evidence, even when a component weight is zero. Missing/truncated evidence yields null and `insufficient_evidence`. The advisory index alone is rounded to eight decimal places before inclusive category comparisons, preventing binary floating-point noise at exact thresholds. Raw source metrics retain their precision.

Categories are current configurable monitoring heuristics, not failure probabilities, causal diagnoses or permanent student labels. Individual evidence observations can warrant attention even when the aggregate index is routine monitoring.
