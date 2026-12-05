import { z } from 'zod';
import { recoverAttendance, recoveryTaskSchema, privatePracticeQuestionSchema, intelligenceSnapshotSchema, signalSchema, subjectIntelligenceSchema, academicAttendanceSchema, workflowEvidenceGroupSchema, type WorkflowStart } from '@aegis/shared';
import type { Principal } from '../middleware/auth.js';
import type { z as Zod } from 'zod';
import { ApiError } from '../utils/errors.js';

export interface AgentToolContext {
  actor: Principal; request: WorkflowStart; snapshot: Zod.infer<typeof intelligenceSnapshotSchema>;
  groups: Zod.infer<typeof workflowEvidenceGroupSchema>[]; signal: AbortSignal;
  reauthorize(): Promise<void>;
  practiceEvidence?(): Promise<{ prompt: string; referenceAnswer: string; rubric: string; response: string }[]>;
}
interface ToolDefinition { name: string; description: string; input: z.ZodType; output: z.ZodType; permissions: Principal['role'][]; scope: 'authenticated_academic_evidence'; effect: 'read' | 'calculate' | 'propose'; timeoutMs: number; execute(input: unknown, context: AgentToolContext): Promise<unknown> }
function tool<I, O>(name: string, description: string, input: z.ZodType<I>, output: z.ZodType<O>, effect: ToolDefinition['effect'], execute: (input: I, context: AgentToolContext) => O | Promise<O>, permissions: Principal['role'][] = ['student', 'faculty']): ToolDefinition {
  return { name, description, input, output, permissions, scope: 'authenticated_academic_evidence', effect, timeoutMs: 2000,
    execute: async (value, context) => output.parse(await execute(input.parse(value), context)) };
}
const empty = z.strictObject({});
const attendanceScenario = z.strictObject({ target: z.number().positive().max(100), remaining: z.number().int().min(0).max(10000).nullable(), commitment: z.number().min(0).max(100) });
const calculation = z.object({ requiredConsecutive: z.number().nullable(), projected: z.number().nullable(), maximum: z.number().nullable(), impossible: z.boolean(), scheduleKnown: z.boolean() });
const proposal = z.strictObject({ objective: z.string().min(3).max(2000), tasks: z.array(recoveryTaskSchema).min(1).max(6) });
const privatePracticeEvidence = z.array(z.strictObject({ prompt: z.string().max(900), referenceAnswer: z.string().max(1000), rubric: z.string().max(800), response: z.string().min(1).max(2000) })).min(1).max(3);
function selectedSubjects(context: AgentToolContext) { return context.snapshot.subjects.filter(s => !context.request.subjectId || s.id === context.request.subjectId); }
const definitions = [
  tool('getStudentAcademicEvidence', 'Read de-identified evidence groups and their authorized provenance.', empty, z.array(workflowEvidenceGroupSchema).max(50), 'read', (_input, context) => context.groups),
  tool('getAcademicDigitalTwin', 'Read the currently authorized deterministic Twin.', empty, intelligenceSnapshotSchema, 'read', (_input, context) => context.snapshot),
  tool('getSubjectPerformance', 'Read only subjects in the server-established scope.', empty, z.array(subjectIntelligenceSchema).max(100), 'read', (_input, context) => selectedSubjects(context)),
  tool('getAttendanceHistory', 'Read authorized class-date evidence.', empty, z.array(academicAttendanceSchema).max(1000), 'read', (_input, context) => context.snapshot.attendanceEvidence.filter(r => !context.request.subjectId || r.subjectId === context.request.subjectId)),
  tool('getAssessmentHistory', 'Read recorded marks chronologically; never private faculty notes.', empty, z.array(subjectIntelligenceSchema.shape.assessmentHistory.element).max(1000), 'read', (_input, context) => selectedSubjects(context).flatMap(s => s.assessmentHistory)),
  tool('getAvailableTopicEvidence', 'Read existing supported topic estimates without inferring missing mastery.', empty, intelligenceSnapshotSchema.shape.topicMastery, 'read', (_input, context) => context.snapshot.topicMastery.filter(t => !context.request.subjectId || t.subjectId === context.request.subjectId)),
  tool('getSupportObservations', 'Read evidence-linked heuristic support observations.', empty, z.array(signalSchema), 'read', (_input, context) => context.snapshot.signals.filter(s => !context.request.subjectId || s.subjectId === context.request.subjectId)),
  tool('calculateAttendanceRecovery', 'Calculate a conditional hypothetical schedule from official counts.', attendanceScenario, calculation, 'calculate', (input, context) => {
    const records = context.snapshot.attendanceEvidence.filter(r => !context.request.subjectId || r.subjectId === context.request.subjectId);
    const attended = records.filter(r => r.status === 'present').length, conducted = records.filter(r => r.status !== 'excused').length;
    return recoverAttendance({ attended, conducted, ...input });
  }),
  tool('calculatePerformanceScenario', 'Calculate a hypothetical score without writing official results.', z.strictObject({ score: z.number().nonnegative(), maximum: z.number().positive().max(10000) }).refine(i => i.score <= i.maximum), z.object({ current: z.number().nullable(), projected: z.number(), assumptions: z.string() }), 'calculate', (input, context) => {
    const history = selectedSubjects(context).flatMap(s => s.assessmentHistory), marks = history.reduce((n, r) => n + r.score, 0), maximum = history.reduce((n, r) => n + r.maxScore, 0);
    return { current: maximum ? marks / maximum * 100 : null, projected: (marks + input.score) / (maximum + input.maximum) * 100, assumptions: 'Hypothetical additional assessment, unchanged existing marks and the supplied maximum. No official result is changed.' };
  }),
  tool('createRecoveryPlanProposal', 'Validate a voluntary draft; persistence occurs only in the fenced run commit.', proposal, proposal, 'propose', input => input, ['student']),
  tool('createInterventionProposal', 'Validate an advisory proposal for scoped faculty review; no external action.', proposal, proposal, 'propose', input => input, ['faculty']),
  tool('createPracticeAssessmentDraft', 'Validate private answer/rubric data before creating a non-official assessment.', z.strictObject({ questions: z.array(privatePracticeQuestionSchema).min(1).max(3) }), z.strictObject({ questions: z.array(privatePracticeQuestionSchema).min(1).max(3) }), 'propose', input => input, ['student']),
  tool('getPracticeEvaluationEvidence', 'Read an owned submitted response and server-held rubric for evaluation only.', empty, privatePracticeEvidence, 'read', async (_input, context) => {
    if (context.request.workflow !== 'practice_evaluation' || !context.practiceEvidence) throw new ApiError(403, 'AGENT_TOOL_FORBIDDEN', 'A private rubric is available only for its owned practice evaluation.');
    return context.practiceEvidence();
  }, ['student']),
];
export const agentToolRegistry = new Map(definitions.map(definition => [definition.name, definition]));
export async function executeAgentTool(name: string, input: unknown, context: AgentToolContext) {
  const definition = agentToolRegistry.get(name);
  if (!definition) throw new ApiError(400, 'UNKNOWN_AGENT_TOOL', 'This tool is not allowed.');
  if (!definition.permissions.includes(context.actor.role)) throw new ApiError(403, 'AGENT_TOOL_FORBIDDEN', 'This tool is unavailable for your role.');
  context.signal.throwIfAborted(); await context.reauthorize();
  const parsed = definition.input.safeParse(input);
  if (!parsed.success) throw new ApiError(400, 'AGENT_TOOL_INPUT', 'The tool input is invalid.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([definition.execute(parsed.data, context), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new ApiError(504, 'AGENT_TOOL_TIMEOUT', 'The evidence tool timed out.')), definition.timeoutMs); })]);
  } finally { clearTimeout(timer); }
}
