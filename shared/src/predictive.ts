import { z } from 'zod';
import { attendanceMetrics, recoverAttendance, type AcademicOverview } from './academic.js';
import type { IntelligenceSnapshot, SupportPolicy } from './intelligence.js';

export const FORECAST_VERSION = '5.0.0';
const count = z.number().int().min(0).max(1000000);
const percentage = z.number().min(0).max(100);
const target = percentage.positive();
export const attendanceForecastInputSchema = z.strictObject({
  attended: count, conducted: count, remaining: count.max(1000).nullable(), expectedAbsences: count.max(1000), target,
}).refine(v => v.attended <= v.conducted, 'Present classes cannot exceed conducted classes')
  .refine(v => v.remaining === null ? v.expectedAbsences === 0 : v.expectedAbsences <= v.remaining, 'Absences must fit the selected horizon');
const ceil = (n: number) => Math.ceil(n - 1e-10);
const ratio = (present: number, conducted: number) => conducted > 0 ? present / conducted * 100 : null;
/** No provider, clock, storage or future schedule dependency. Absences-first is an explicit conservative scenario ordering. */
export function forecastAttendance(raw: z.input<typeof attendanceForecastInputSchema>) {
  const v = attendanceForecastInputSchema.parse(raw);
  const recovery = recoverAttendance({ attended: v.attended, conducted: v.conducted, remaining: v.remaining, target: v.target, commitment: 100 });
  const current = ratio(v.attended, v.conducted);
  // Reuse the existing consecutive-class calculation; normalize only floating-point boundary noise.
  let requiredConsecutive = recovery.requiredConsecutive;
  if (requiredConsecutive !== null && requiredConsecutive > 0 && v.conducted > 0 && 100 * (v.attended + requiredConsecutive - 1) + 1e-9 >= v.target * (v.conducted + requiredConsecutive - 1)) requiredConsecutive--;
  const consecutiveLimit = requiredConsecutive === null ? 'impossible_target' as const : Number.isSafeInteger(requiredConsecutive) ? 'none' as const : 'outside_exact_integer_range' as const;
  if (consecutiveLimit === 'outside_exact_integer_range') requiredConsecutive = null;
  const horizon = v.remaining;
  const projected = horizon === null ? null : ratio(v.attended + horizon - v.expectedAbsences, v.conducted + horizon);
  const best = horizon === null ? null : ratio(v.attended + horizon, v.conducted + horizon);
  const minimumFuturePresent = horizon === null || v.conducted + horizon === 0 ? null : Math.max(0, ceil((v.target * (v.conducted + horizon) - 100 * v.attended) / 100));
  const feasible = minimumFuturePresent === null || horizon === null ? null : minimumFuturePresent <= horizon;
  const maxAbsences = feasible && horizon !== null && minimumFuturePresent !== null ? horizon - minimumFuturePresent : null;
  const steps = horizon === null ? [] : [...new Set([0, ...Array.from({ length: Math.min(horizon, 120) }, (_, i) => Math.ceil((i + 1) * horizon / Math.min(horizon, 120)))])];
  const trajectory = steps.map(classes => ({ classes, selected: ratio(v.attended + Math.max(0, classes - v.expectedAbsences), v.conducted + classes), best: ratio(v.attended + classes, v.conducted + classes) }));
  return { current, projected, best, requiredConsecutive, consecutiveLimit, minimumFuturePresent, maxAbsences, feasible,
    selectedMeetsTarget: projected === null ? null : projected + 1e-9 >= v.target,
    state: current === null || projected === null ? 'insufficient_data' as const : feasible ? 'conditional' as const : 'infeasible' as const,
    trajectory, assumptions: ['Future class counts are hypothetical unless independently verified against an authorized timetable.', 'Expected absences occur first in the selected trajectory; their actual timing is unknown.', 'Excused sessions are excluded before these counts are supplied. No official records change.'] };
}

export const forecastMarkSchema = z.strictObject({ id: z.string().min(1).max(128), score: z.number().min(0).max(10000), maxScore: z.number().positive().max(10000), weight: z.number().min(0).max(100).nullable() })
  .refine(v => v.score <= v.maxScore, 'Marks cannot exceed the actual maximum');
export const performanceForecastInputSchema = z.strictObject({
  mode: z.enum(['points', 'weighted', 'unknown']), recorded: z.array(forecastMarkSchema).max(1000), future: z.array(forecastMarkSchema).max(10), target,
}).refine(v => new Set([...v.recorded, ...v.future].map(r => r.id)).size === v.recorded.length + v.future.length, 'Assessment references must be distinct')
  .refine(v => v.mode !== 'points' || [...v.recorded, ...v.future].every(r => r.weight === null), 'Known explicit weights cannot be discarded by points mode');
/** Points ratio or normalized explicit weights across included evidence, never an invented final course grade. */
export function forecastPerformance(raw: z.input<typeof performanceForecastInputSchema>) {
  const v = performanceForecastInputSchema.parse(raw), all = [...v.recorded, ...v.future];
  const unavailable = v.mode === 'unknown' || (v.mode === 'weighted' && (all.some(r => r.weight === null) || all.reduce((n, r) => n + (r.weight ?? 0), 0) > 100 + 1e-9));
  const units = (r: z.infer<typeof forecastMarkSchema>) => v.mode === 'weighted' ? r.weight ?? 0 : r.maxScore;
  const earned = (r: z.infer<typeof forecastMarkSchema>) => v.mode === 'weighted' ? r.score / r.maxScore * units(r) : r.score;
  const knownUnits = v.recorded.reduce((n, r) => n + units(r), 0), futureUnits = v.future.reduce((n, r) => n + units(r), 0);
  const knownEarned = v.recorded.reduce((n, r) => n + earned(r), 0), projectedEarned = knownEarned + v.future.reduce((n, r) => n + earned(r), 0);
  const current = unavailable ? null : ratio(knownEarned, knownUnits), projected = unavailable ? null : ratio(projectedEarned, knownUnits + futureUnits);
  const best = unavailable ? null : ratio(knownEarned + futureUnits, knownUnits + futureUnits);
  const requiredFuturePercent = unavailable || futureUnits === 0 ? null : Math.max(0, (v.target / 100 * (knownUnits + futureUnits) - knownEarned) / futureUnits * 100);
  const feasible = best === null ? null : best + 1e-9 >= v.target;
  return { current, projected, best, requiredFuturePercent, feasible, selectedMeetsTarget: projected === null ? null : projected + 1e-9 >= v.target,
    state: unavailable || current === null ? 'insufficient_data' as const : feasible ? 'conditional' as const : 'infeasible' as const,
    basis: v.mode, recordedUnits: unavailable ? null : knownUnits, futureUnits: unavailable ? null : futureUnits,
    limitations: unavailable ? ['Grading policy or required weights are missing or inconsistent. No equal weights are invented.'] : [v.mode === 'points' ? 'Raw points aggregate only; it is not an institution-certified weighted final grade.' : 'Explicit weight-normalized aggregate across included assessments only; omitted course components are unknown.', 'Future marks are assumptions, not official results. No historical trend or probability is invented.'] };
}

export const forecastRiskSchema = z.object({
  subjectId: z.string(), name: z.string(), classification: z.enum(['insufficient_data', 'no_observation', 'attention', 'multiple_factors']),
  attendance: percentage.nullable(), conducted: count, requiredConsecutive: z.number().int().nonnegative().nullable(), target: percentage.nullable(),
  consecutiveLimit: z.enum(['none', 'impossible_target', 'outside_exact_integer_range']).optional(),
  factors: z.array(z.object({ domain: z.enum(['attendance', 'performance', 'completion']), title: z.string(), explanation: z.string(), nextAction: z.string(), observed: z.number(), threshold: z.number(), evidenceIds: z.array(z.string()) })),
  missing: z.array(z.string()), evaluatedAt: z.string(), sourceFreshness: z.string().nullable(),
});
export function forecastRisk(snapshot: IntelligenceSnapshot, policy: SupportPolicy) {
  return snapshot.subjects.map(subject => {
    const factors = snapshot.signals.filter(s => s.subjectId === subject.id && !['resolved', 'superseded'].includes(s.status)).map(s => ({ domain: s.type === 'missed_deadline' ? 'completion' as const : ['low_performance', 'single_low_result', 'performance_decline'].includes(s.type) ? 'performance' as const : 'attendance' as const, title: s.title, explanation: s.explanation, nextAction: s.recommendation, observed: s.observed, threshold: s.threshold, evidenceIds: s.evidenceIds }));
    const domains = new Set(factors.map(factor => factor.domain));
    const rows = snapshot.attendanceEvidence.filter(r => r.subjectId === subject.id), attendance = attendanceMetrics(rows);
    const missing = [...(attendance.conducted < policy.minimumAttendance ? ['Attendance below configured minimum evidence count.'] : []), ...(subject.graded < policy.minimumGrades ? ['Graded work below configured minimum evidence count.'] : []), ...(snapshot.incomplete ? ['Source window is incomplete.'] : []), 'Verified future class schedule and official assessment weights are unavailable.'];
    const requirement = policy.attendanceRequirement;
    const recovery = requirement === null || requirement === 0 ? null : forecastAttendance({ attended: attendance.present, conducted: attendance.conducted, remaining: null, expectedAbsences: 0, target: requirement });
    return forecastRiskSchema.parse({ subjectId: subject.id, name: subject.name, classification: snapshot.incomplete ? 'insufficient_data' : domains.size > 1 ? 'multiple_factors' : factors.length ? 'attention' : attendance.conducted < policy.minimumAttendance || subject.graded < policy.minimumGrades ? 'insufficient_data' : 'no_observation',
      attendance: attendance.percentage, conducted: attendance.conducted, target: requirement,
      requiredConsecutive: requirement === null ? null : requirement === 0 ? 0 : recovery?.requiredConsecutive ?? null, consecutiveLimit: recovery?.consecutiveLimit ?? 'none',
      factors, missing, evaluatedAt: snapshot.evaluatedAt, sourceFreshness: snapshot.sourceFreshness });
  });
}
export const predictiveBaselineSchema = z.object({
  version: z.literal(FORECAST_VERSION), fingerprint: z.string(), calculatedAt: z.iso.datetime(), sourceFreshness: z.string().nullable(), complete: z.boolean(),
  policy: z.object({ name: z.string(), version: z.number(), configured: z.boolean(), attendanceRequirement: percentage.nullable(), attendanceWarning: percentage, lowPerformance: percentage }),
  overall: z.object({ present: count, conducted: count, percentage: percentage.nullable(), aggregation: z.literal('recorded_class_ratio_not_official_policy') }),
  subjects: z.array(z.object({ id: z.string(), name: z.string(), present: count, conducted: count, excused: count, scheduledRemaining: z.null(), gradingBasis: z.literal('recorded_points_only'),
    recorded: z.array(forecastMarkSchema), pending: z.array(z.object({ id: z.string(), title: z.string(), maxScore: z.number(), dueAt: z.string() })), risk: forecastRiskSchema })),
  limitations: z.array(z.string()),
});
export type PredictiveBaseline = z.infer<typeof predictiveBaselineSchema>;
export function buildPredictiveBaseline(data: AcademicOverview, snapshot: IntelligenceSnapshot, policy: SupportPolicy, fingerprint: string, configured: boolean): PredictiveBaseline {
  const risks = forecastRisk(snapshot, policy), overall = attendanceMetrics(data.attendanceRecords);
  return predictiveBaselineSchema.parse({ version: FORECAST_VERSION, fingerprint, calculatedAt: snapshot.evaluatedAt, sourceFreshness: snapshot.sourceFreshness, complete: !data.truncated,
    policy: { name: policy.name, version: policy.version, configured, attendanceRequirement: policy.attendanceRequirement, attendanceWarning: policy.attendanceWarning, lowPerformance: policy.lowPerformance },
    overall: { present: overall.present, conducted: overall.conducted, percentage: overall.percentage, aggregation: 'recorded_class_ratio_not_official_policy' },
    subjects: data.subjects.map(subject => {
      const attendance = attendanceMetrics(data.attendanceRecords.filter(r => r.subjectId === subject.id)), assessments = data.assessments.filter(a => a.subjectId === subject.id && ['published', 'closed'].includes(a.status));
      const results = data.results.filter(r => r.subjectId === subject.id && r.status === 'graded' && assessments.some(a => a.id === r.assessmentId && a.maxScore === r.maxScore));
      return { id: subject.id, name: subject.name, present: attendance.present, conducted: attendance.conducted, excused: attendance.excused, scheduledRemaining: null, gradingBasis: 'recorded_points_only',
        recorded: results.map(r => ({ id: r.assessmentId, score: r.score, maxScore: r.maxScore, weight: null })),
        pending: assessments.filter(a => !results.some(r => r.assessmentId === a.id)).map(a => ({ id: a.id, title: a.title, maxScore: a.maxScore, dueAt: a.dueAt })), risk: risks.find(r => r.subjectId === subject.id) };
    }), limitations: ['Deterministic conditional mathematics, not trained ML, failure probabilities or certified final grades.', 'No verified timetable, semester horizon, official attendance aggregation or course-weight policy is available in the current records.', 'Future classes and marks must be explicitly supplied assumptions. Pending/submitted work is not invented zero marks.', ...(data.truncated ? ['Evidence window is incomplete: displayed ratios describe only the loaded window, not complete academic totals.'] : [])] });
}
