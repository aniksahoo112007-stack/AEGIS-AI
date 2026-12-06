import { z } from 'zod';
import { academicOverviewSchema, attendanceMetrics, type AcademicOverview } from './academic.js';
import { forecastRiskSchema } from './predictive.js';

export const INTELLIGENCE_ENGINE_VERSION = '3.0.1';
const percentage = z.number().min(0).max(100);
export const supportPolicySchema = z.strictObject({
  version: z.number().int().nonnegative(), name: z.string().trim().min(3).max(100),
  attendanceRequirement: percentage.nullable(), attendanceWarning: percentage,
  lowPerformance: percentage, significantDrop: percentage,
  minimumAttendance: z.number().int().min(1).max(100), minimumGrades: z.number().int().min(2).max(100),
  recentWindow: z.number().int().min(2).max(30), historicalWindow: z.number().int().min(3).max(100),
  repeatedAbsences: z.number().int().min(2).max(30), minimumGroupSize: z.number().int().min(5).max(100),
  weights: z.strictObject({ attendance: z.number().min(0).max(1), performance: z.number().min(0).max(1), completion: z.number().min(0).max(1) }),
  boundaries: z.strictObject({ watch: percentage, elevated: percentage, priority: percentage }),
}).refine(p => Math.abs(p.weights.attendance + p.weights.performance + p.weights.completion - 1) < 1e-8, 'Weights must sum to one')
  .refine(p => p.repeatedAbsences <= p.recentWindow, 'Repeated absence count cannot exceed the recent window')
  .refine(p => p.boundaries.watch < p.boundaries.elevated && p.boundaries.elevated < p.boundaries.priority, 'Category boundaries must increase');
export type SupportPolicy = z.infer<typeof supportPolicySchema>;
export const DEFAULT_SUPPORT_POLICY: SupportPolicy = supportPolicySchema.parse({
  version: 0, name: 'Demonstration support heuristics', attendanceRequirement: null, attendanceWarning: 75,
  lowPerformance: 50, significantDrop: 20, minimumAttendance: 5, minimumGrades: 3,
  recentWindow: 3, historicalWindow: 4, repeatedAbsences: 3, minimumGroupSize: 5,
  weights: { attendance: 0.35, performance: 0.45, completion: 0.2 }, boundaries: { watch: 20, elevated: 45, priority: 70 },
});
export const signalSchema = z.object({
  key: z.string(), type: z.enum(['low_attendance', 'attendance_margin', 'attendance_decline', 'repeated_absence', 'low_performance', 'single_low_result', 'performance_decline', 'missed_deadline']),
  subjectId: z.string(), title: z.string(), explanation: z.string(), recommendation: z.string(),
  observed: z.number(), threshold: z.number(), evidenceIds: z.array(z.string()), evidenceAt: z.array(z.string()),
  limitations: z.array(z.string()), engineVersion: z.string(), policyVersion: z.number(), evaluatedAt: z.string(),
  status: z.enum(['active', 'acknowledged', 'resolved', 'superseded']).default('active'),
  acknowledgedAt: z.string().nullable().default(null), acknowledgedBy: z.string().nullable().default(null),
});
export type SupportSignal = z.infer<typeof signalSchema>;
export const subjectIntelligenceSchema = z.object({
  id: z.string(), name: z.string(), attendance: z.number().nullable(), conducted: z.number(),
  performance: z.number().nullable(), graded: z.number(), completed: z.number(), total: z.number(), missed: z.number(), pending: z.number(),
  recentPerformance: z.number().nullable(), historicalPerformance: z.number().nullable(), performanceChange: z.number().nullable(),
  assessmentHistory: z.array(z.object({ id: z.string(), title: z.string(), at: z.string(), percentage: z.number(), score: z.number(), maxScore: z.number(), dateSource: z.enum(['deadline', 'record_updated']) })),
});
export const intelligenceSnapshotSchema = z.object({
  engineVersion: z.string(), policyVersion: z.number(), evaluatedAt: z.string(), sourceFreshness: z.string().nullable(),
  policyDefinition: supportPolicySchema.optional(),
  source: z.literal('deterministic_authorized_evidence'), incomplete: z.boolean(), limitations: z.array(z.string()),
  attendance: academicOverviewSchema.shape.attendance, subjects: z.array(subjectIntelligenceSchema),
  attendanceEvidence: academicOverviewSchema.shape.attendanceRecords.default([]),
  supportIndex: z.number().nullable(), category: z.enum(['routine_monitoring', 'watch', 'elevated_support', 'priority_review', 'insufficient_evidence']),
  components: z.object({ attendance: z.number().nullable(), performance: z.number().nullable(), completion: z.number().nullable() }),
  signals: z.array(signalSchema), goals: academicOverviewSchema.shape.goals, topicMastery: academicOverviewSchema.shape.topicMastery,
  evidenceIds: z.array(z.string()),
});
export type IntelligenceSnapshot = z.infer<typeof intelligenceSnapshotSchema>;
export const twinResponseSchema = z.object({
  snapshot: intelligenceSnapshotSchema, policy: supportPolicySchema,
  fingerprint: z.string(), persisted: z.boolean(), savedAt: z.string().nullable(), stale: z.boolean(),
  history: z.array(z.object({ id: z.string(), at: z.string(), description: z.string(), fingerprint: z.string(),
    changes: z.array(z.object({ metric: z.string(), before: z.number().nullable(), after: z.number().nullable() })).default([]), resolvedSignals: z.array(signalSchema).default([]),
  })),
});
export const policyWriteSchema = z.strictObject({ operationId: z.uuid(), expectedVersion: z.number().int().nonnegative(), policy: supportPolicySchema.refine(policy => policy.version > 0, 'Stored policies start at version 1') });
export const reconcileSchema = z.strictObject({ operationId: z.uuid() });
export const acknowledgeSchema = z.strictObject({ operationId: z.uuid(), signalKey: z.string().min(1).max(200), fingerprint: z.string().length(64) });
export const policyResponseSchema = z.object({ policy: supportPolicySchema, configured: z.boolean(), updatedAt: z.string().nullable() });
export const institutionalIntelligenceSchema = z.object({
  measuredAt: z.string(), savedSnapshots: z.number(), eligibleSnapshots: z.number(), minimumGroupSize: z.number(),
  currentPolicyVersion: z.number(), latestSavedAt: z.string().nullable(), limited: z.boolean(),
  categories: z.array(z.object({ category: intelligenceSnapshotSchema.shape.category, count: z.number().nullable() })),
  limitations: z.array(z.string()),
  forecastCoverage: z.object({ attendanceEvidence: z.number().nullable(), assessmentEvidence: z.number().nullable(), incompleteWindows: z.number().nullable(), missingTimestamps: z.number().nullable(), reconciliation: z.literal('not_performed') }).optional(),
  forecastPolicy: z.object({ name: z.string(), configured: z.boolean(), attendanceRequirement: percentage.nullable(), attendanceWarning: percentage, lowPerformance: percentage }).optional(),
});
export const facultyClassIntelligenceSchema = z.object({
  measuredAt: z.string(), classroomId: z.string(), limited: z.boolean(), pendingGrades: z.number(),
  subjects: z.array(z.object({ id: z.string(), name: z.string(), attendance: z.number().nullable(), performance: z.number().nullable(), graded: z.number() })),
  students: z.array(z.object({ id: z.string(), displayName: z.string(), attendance: z.number().nullable(), performance: z.number().nullable(), category: intelligenceSnapshotSchema.shape.category, evidenceComplete: z.boolean(), signals: z.array(z.object({ type: signalSchema.shape.type, subjectId: z.string() })), forecast: z.array(forecastRiskSchema).optional() })),
  limitations: z.array(z.string()),
});

const weighted = (rows: readonly { score: number; maxScore: number }[]) => rows.length ? rows.reduce((n, r) => n + r.score, 0) / rows.reduce((n, r) => n + r.maxScore, 0) * 100 : null;
const decline = (current: number | null, previous: number | null) => current === null || previous === null ? null : current - previous;

/** Pure deterministic calculations. No provider calls, goals, or private notes affect support scoring. */
export function calculateIntelligence(input: AcademicOverview, policyInput: SupportPolicy, evaluatedAt: string): IntelligenceSnapshot {
  const data = academicOverviewSchema.parse(input), policy = supportPolicySchema.parse(policyInput);
  z.iso.datetime().parse(evaluatedAt);
  const now = Date.parse(evaluatedAt), signals: SupportSignal[] = [];
  const limitations = ['Support categories are configurable demonstration heuristics, not failure probabilities.', 'Assessment difficulty and personal circumstances are not inferred.'];
  if (data.truncated) limitations.push('The evidence window is bounded; incomplete evidence cannot produce a support index.');
  if (policy.attendanceRequirement === null) limitations.push('No institutional attendance requirement has been configured.');
  const subjects = data.subjects.map(subject => {
    const attendanceRows = data.attendanceRecords.filter(r => r.subjectId === subject.id).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const attendance = attendanceMetrics(attendanceRows);
    const assessments = data.assessments.filter(a => a.subjectId === subject.id && ['published', 'closed'].includes(a.status));
    const assessmentMap = new Map(assessments.map(a => [a.id, a]));
    const results = data.results.filter(r => r.subjectId === subject.id && assessmentMap.has(r.assessmentId));
    const graded = results.filter(r => r.status === 'graded');
    const history = graded.map(r => {
      const assessment = assessmentMap.get(r.assessmentId);
      const deadlineAvailable = assessment !== undefined && Date.parse(assessment.dueAt) <= now;
      return { id: r.id, title: assessment?.title ?? 'Recorded assessment', at: deadlineAvailable ? assessment.dueAt : r.updatedAt, dateSource: deadlineAvailable ? 'deadline' as const : 'record_updated' as const, percentage: r.score / r.maxScore * 100, score: r.score, maxScore: r.maxScore };
    }).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const completedIds = new Set(results.map(r => r.assessmentId));
    const missed = assessments.filter(a => Date.parse(a.dueAt) < now && !completedIds.has(a.id));
    const pending = assessments.filter(a => Date.parse(a.dueAt) >= now && !completedIds.has(a.id)).length;
    const boundary = history.length - policy.recentWindow;
    const enoughTrend = history.length >= policy.recentWindow + policy.historicalWindow && (history[boundary]?.at ?? '') > (history[boundary - 1]?.at ?? '');
    const recent = enoughTrend ? weighted(history.slice(-policy.recentWindow)) : null;
    const historical = enoughTrend ? weighted(history.slice(-policy.recentWindow - policy.historicalWindow, -policy.recentWindow)) : null;
    const performance = weighted(graded);
    function signal(type: SupportSignal['type'], title: string, explanation: string, recommendation: string, observed: number, threshold: number, evidence: { id: string; at: string }[], extra: string[] = []) {
      signals.push(signalSchema.parse({ key: `${subject.id}:${type}`, type, subjectId: subject.id, title, explanation, recommendation, observed, threshold, evidenceIds: evidence.map(r => r.id), evidenceAt: evidence.map(r => r.at), limitations: ['Observations describe available records; they do not explain causes.', ...extra], engineVersion: INTELLIGENCE_ENGINE_VERSION, policyVersion: policy.version, evaluatedAt }));
    }
    const attendanceEvidence = attendanceRows.map(r => ({ id: r.id, at: r.date }));
    if (attendance.conducted >= policy.minimumAttendance && attendance.percentage !== null) {
      if (attendance.percentage < policy.attendanceWarning) signal('low_attendance', 'Attendance needs review', `${attendance.present}/${attendance.conducted} recorded classes attended (${attendance.percentage.toFixed(1)}%).`, 'Review the recorded attendance and explore a conditional recovery schedule.', attendance.percentage, policy.attendanceWarning, attendanceEvidence);
      if (policy.attendanceRequirement !== null && attendance.percentage >= policy.attendanceWarning && attendance.percentage < policy.attendanceRequirement) signal('attendance_margin', 'Below configured attendance requirement', 'Recorded attendance is below the institution-configured requirement.', 'Check the requirement with faculty and use the recovery calculator.', attendance.percentage, policy.attendanceRequirement, attendanceEvidence);
      const eligible = attendanceRows.filter(r => r.status !== 'excused');
      const cutoff = eligible.at(-policy.recentWindow)?.date;
      const recentRows = cutoff ? eligible.filter(r => r.date >= cutoff) : eligible;
      const preceding = cutoff ? eligible.filter(r => r.date < cutoff) : [];
      const previousCutoff = preceding.at(-policy.historicalWindow)?.date;
      const historicalRows = previousCutoff ? preceding.filter(r => r.date >= previousCutoff) : preceding;
      const recentAttendance = attendanceMetrics(recentRows);
      const priorAttendance = attendanceMetrics(historicalRows);
      const attendanceChange = decline(recentAttendance.percentage, priorAttendance.percentage);
      if (recentRows.length >= policy.recentWindow && historicalRows.length >= policy.historicalWindow && attendanceChange !== null && attendanceChange <= -policy.significantDrop) signal('attendance_decline', 'Recent attendance declined', `Recent versus preceding window changed by ${attendanceChange.toFixed(1)} percentage points.`, 'Review recent class records with faculty.', attendanceChange, -policy.significantDrop, [...historicalRows, ...recentRows].map(r => ({ id: r.id, at: r.date })), ['Same-date sessions are grouped together rather than ordered by document identifiers.']);
      // Calendar dates may contain multiple sessions; report a count, never an invented ordered streak.
      const recentAbsences = recentRows.filter(r => r.status === 'absent');
      if (recentAbsences.length >= policy.repeatedAbsences) signal('repeated_absence', 'Repeated recent absences', `${recentAbsences.length} absences in the recent ${recentRows.length} recorded classes.`, 'Check the recent attendance records and discuss available support.', recentAbsences.length, policy.repeatedAbsences, recentAbsences.map(r => ({ id: r.id, at: r.date })), ['Same-date session ordering is unavailable; boundary-date sessions are included together.']);
    }
    if (graded.length >= policy.minimumGrades && performance !== null && performance < policy.lowPerformance) signal('low_performance', 'Recorded performance needs review', `Weighted marks are ${performance.toFixed(1)}% across ${graded.length} graded assessments.`, 'Review assessment feedback with the assigned faculty.', performance, policy.lowPerformance, history);
    const latest = history.at(-1), prior = history.slice(-policy.historicalWindow - 1, -1), baseline = weighted(prior);
    if (latest && prior.length >= policy.minimumGrades && latest.at > (prior.at(-1)?.at ?? '') && baseline !== null && latest.percentage <= baseline - policy.significantDrop) signal('single_low_result', 'One result differs from recent evidence', `Latest ${latest.score}/${latest.maxScore} (${latest.percentage.toFixed(1)}%) versus prior weighted ${baseline.toFixed(2)}%; combined ${performance?.toFixed(1)}%.`, 'Review the actual feedback; consider optional practice on the assessed material.', latest.percentage, baseline - policy.significantDrop, [...prior, latest], ['A single result does not establish sustained decline.', 'Record update time is used when an assessment deadline is still in the future.']);
    const change = decline(recent, historical);
    if (change !== null && change <= -policy.significantDrop) signal('performance_decline', 'Comparable assessment windows declined', `Recent weighted ${recent?.toFixed(1)}% versus preceding ${historical?.toFixed(1)}%; change ${change.toFixed(1)} percentage points.`, 'Compare feedback across both windows with faculty.', change, -policy.significantDrop, history.slice(-policy.recentWindow - policy.historicalWindow), ['Windows compare marks, without adjusting for assessment difficulty.']);
    if (missed.length) signal('missed_deadline', 'Deadline without a recorded submission', `${missed.length} published deadlines passed without a recorded attempt.`, 'Check submission records and ask faculty about permitted next steps.', missed.length, 1, missed.map(a => ({ id: a.id, at: a.dueAt })), ['An absent attempt may reflect incomplete data; no zero mark is invented.']);
    return { id: subject.id, name: subject.name, attendance: attendance.percentage, conducted: attendance.conducted, performance, graded: graded.length, completed: completedIds.size, total: assessments.length, missed: missed.length, pending, recentPerformance: recent, historicalPerformance: historical, performanceChange: change, assessmentHistory: history };
  });
  const attendance = attendanceMetrics(data.attendanceRecords);
  const graded = data.results.filter(r => r.status === 'graded' && data.assessments.some(a => a.id === r.assessmentId && a.subjectId === r.subjectId && ['published', 'closed'].includes(a.status)));
  const performance = weighted(graded), due = subjects.reduce((sum, s) => sum + s.missed + s.completed, 0), missed = subjects.reduce((sum, s) => sum + s.missed, 0);
  const components = {
    attendance: attendance.conducted >= policy.minimumAttendance && attendance.percentage !== null ? Math.max(0, policy.attendanceWarning - attendance.percentage) / Math.max(policy.attendanceWarning, 1) * 100 : null,
    performance: graded.length >= policy.minimumGrades && performance !== null ? Math.max(0, policy.lowPerformance - performance) / Math.max(policy.lowPerformance, 1) * 100 : null,
    completion: due ? missed / due * 100 : null,
  };
  const rawIndex = data.truncated || components.attendance === null || components.performance === null || components.completion === null ? null : components.attendance * policy.weights.attendance + components.performance * policy.weights.performance + components.completion * policy.weights.completion;
  // Quantize the advisory index only; binary floating-point noise must not move an exact policy boundary.
  const index = rawIndex === null ? null : Math.round(rawIndex * 1e8) / 1e8;
  const category = index === null ? 'insufficient_evidence' : index >= policy.boundaries.priority ? 'priority_review' : index >= policy.boundaries.elevated ? 'elevated_support' : index >= policy.boundaries.watch ? 'watch' : 'routine_monitoring';
  if (index === null) limitations.push('A support index requires sufficient attendance, graded assessments and completion evidence.');
  return intelligenceSnapshotSchema.parse({ engineVersion: INTELLIGENCE_ENGINE_VERSION, policyVersion: policy.version, policyDefinition: policy, evaluatedAt, sourceFreshness: data.freshness, source: 'deterministic_authorized_evidence', incomplete: data.truncated, limitations, attendance, attendanceEvidence: data.attendanceRecords, subjects, supportIndex: index, category, components, signals, goals: data.goals, topicMastery: data.topicMastery, evidenceIds: data.evidenceIds });
}
