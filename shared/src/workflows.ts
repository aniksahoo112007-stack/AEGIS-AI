import { dataGovernanceStatusSchema } from './data-governance.js';
import { z } from 'zod';
import { providerIdSchema, providerSelectionSchema, providerAttemptSchema } from './ai-gateway.js';
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const reference = z.array(id).max(50);
export const workflowEvidenceGroupSchema = z.object({ id, metric: z.enum(['attendancePercent', 'scorePercent', 'assessmentCompletion', 'topicMastery']), value: z.number().min(0).max(100), sourceIds: z.array(id).max(1000), label: z.string().max(160), subjectAlias: z.string().regex(/^s\d{3}$/).optional(), observedAt: z.iso.datetime().optional(), kind: z.enum(['attendance', 'assessment', 'subject_performance', 'topic_mastery', 'completion']).optional() });
export const workflowKindSchema = z.enum(['evidence_review', 'attendance_recovery', 'performance_scenario', 'recovery_plan', 'practice', 'practice_evaluation', 'faculty_support']);
export const workflowStateSchema = z.enum(['queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'expired']);
export const academicFindingSchema = z.strictObject({ kind: z.enum(['observed', 'derived', 'possible', 'unknown', 'investigate']), text: z.string().min(1).max(600), evidenceIds: reference });
export const recoveryTaskSchema = z.strictObject({ title: z.string().min(3).max(160), rationale: z.string().min(3).max(600), evidenceIds: reference.min(1), priority: z.enum(['normal', 'high']), minutes: z.number().int().min(5).max(60), completionCriteria: z.string().min(3).max(300) });
export const privatePracticeQuestionSchema = z.strictObject({ prompt: z.string().min(10).max(900), referenceAnswer: z.string().min(3).max(1000), rubric: z.string().min(3).max(800) });
export const practiceAssessmentDraftSchema = z.strictObject({ questions: z.array(privatePracticeQuestionSchema).min(1).max(3) });
export const toolInputValidationSchema = z.object({ tool: z.string().max(80), boundary: z.enum(['tool_input', 'examiner_output']), issues: z.array(z.object({ path: z.string().max(160), code: z.enum(['missing_required', 'invalid_type', 'invalid_value', 'too_small', 'too_big', 'invalid_format', 'unrecognized_keys', 'invalid_union', 'invalid_input']) })).min(1).max(12) });
export const workflowStartSchema = z.strictObject({
  operationId: z.uuid(), workflow: workflowKindSchema, subjectId: id.optional(),
  selection: z.strictObject({ classroomId: id, studentId: id }).optional(),
  topic: z.string().trim().min(2).max(120).optional(), difficulty: z.enum(['introductory', 'intermediate', 'advanced']).default('introductory'),
  practiceId: id.optional(), responses: z.array(z.strictObject({ questionId: id, response: z.string().trim().min(1).max(2000) })).min(1).max(3).optional(),
  scenario: z.strictObject({ target: z.number().positive().max(100), remaining: z.number().int().min(0).max(10000).nullable(), commitment: z.number().min(0).max(100) }).optional(),
  performance: z.strictObject({ score: z.number().nonnegative(), maximum: z.number().positive().max(10000) }).refine(v => v.score <= v.maximum, 'Hypothetical marks cannot exceed the maximum').optional(),
}).refine(value => value.workflow !== 'attendance_recovery' || !!value.scenario, 'Attendance scenarios require explicit assumptions')
  .refine(value => value.workflow === 'performance_scenario' ? !!value.subjectId && !!value.performance : !value.performance, 'Performance scenarios require an authorized subject and hypothetical marks')
  .refine(value => value.workflow === 'practice_evaluation' ? !!value.practiceId && !!value.responses : !value.practiceId && !value.responses, 'Practice evaluation requires an owned assessment and responses')
  .refine(value => value.workflow !== 'practice' || !!value.topic, 'Select an explicit topic for practice')
  .refine(value => value.workflow !== 'faculty_support' || (!!value.selection && !!value.subjectId), 'Faculty support requires a classroom, student and assigned subject');
export type WorkflowStart = z.infer<typeof workflowStartSchema>;
export const workflowEventSchema = z.object({
  id, sequence: z.number().int().positive(), at: z.iso.datetime(), type: z.enum(['provider_attempt_started', 'provider_attempt_succeeded', 'provider_attempt_failed', 'provider_skipped', 'provider_failover', 'workflow_started', 'persistence_started', 'agent_started', 'tool_requested', 'tool_validated', 'tool_completed', 'model_completed', 'validation_failed', 'agent_completed', 'approval_required', 'workflow_completed', 'workflow_failed', 'workflow_cancelled', 'workflow_expired']),
  agent: z.enum(['guardian', 'diagnostic', 'prediction', 'recovery', 'examiner', 'intervention']).nullable(), tool: z.string().max(80).nullable(), message: z.string().max(400),
  toolValidation: toolInputValidationSchema.optional(),
});
export const publicAgentResultSchema = z.object({
  agent: z.enum(['guardian', 'diagnostic', 'prediction', 'recovery', 'examiner', 'intervention']),
  summary: z.string().max(2000), evidenceIds: reference, limitations: z.array(z.string().max(600)).max(15),
  findings: z.array(academicFindingSchema).max(10).default([]), recommendations: z.array(z.string().max(500)).max(10).default([]),
});
export const workflowResultSchema = z.object({
  agents: z.array(publicAgentResultSchema).max(6),
  calculation: z.object({ requiredConsecutive: z.number().nullable(), projected: z.number().nullable(), maximum: z.number().nullable(), impossible: z.boolean(), scheduleKnown: z.boolean(), assumptions: z.string() }).nullable(),
  performanceScenario: z.object({ current: z.number().nullable(), projected: z.number(), assumptions: z.string() }).nullable().default(null),
  proposalId: id.nullable(), practiceId: id.nullable(),
});
export const workflowRunSchema = z.object({
  id, workflow: workflowKindSchema, status: workflowStateSchema, providerMode: z.enum(['deterministic', ...providerIdSchema.options]),
  providerAttempts: z.array(providerAttemptSchema.extend({ agent: z.string().max(30) })).max(40).default([]),
  scope: z.object({ student: z.string().max(100), classroom: z.string().max(100).nullable(), subject: z.string().max(100).nullable() }).optional(),
  model: z.string().nullable(), createdAt: z.iso.datetime(), startedAt: z.iso.datetime().nullable(), completedAt: z.iso.datetime().nullable(),
  leaseExpiresAt: z.iso.datetime(), evidenceFingerprint: z.string(), evidenceIds: reference,
  evidenceGroups: z.array(workflowEvidenceGroupSchema).max(50).default([]),
  selectedAgents: z.array(z.string()).max(6), eventCount: z.number().int().nonnegative(),
  usage: z.object({ reservedOutputTokens: z.number().int().nonnegative().default(0), tools: z.number().int().nonnegative(), modelRequests: z.number().int().nonnegative(), modelAttempts: z.number().int().nonnegative(), reservedAttempts: z.number().int().nonnegative(), reportedInputTokens: z.number().int().nonnegative().nullable(), reportedOutputTokens: z.number().int().nonnegative().nullable(), reportedTotalTokens: z.number().int().nonnegative().nullable(), usageComplete: z.boolean(), durationMs: z.number().int().nonnegative().nullable() }),
  result: workflowResultSchema.nullable(), error: z.object({ code: z.string(), message: z.string().max(500), toolValidation: toolInputValidationSchema.optional() }).nullable(),
});
export type WorkflowRun = z.infer<typeof workflowRunSchema>;
export const workflowDetailSchema = z.object({ run: workflowRunSchema, events: z.array(workflowEventSchema).max(100) });
export const workflowPageSchema = z.object({ items: z.array(workflowRunSchema).max(50), nextCursor: id.nullable() });
export const proposalSchema = z.object({
  id, runId: id, kind: z.enum(['recovery', 'intervention']), studentId: id, subjectId: id.nullable(), classroomId: id.nullable(),
  objective: z.string().max(2000), tasks: z.array(recoveryTaskSchema).max(6), evidenceIds: reference,
  assumptions: z.array(z.string()).max(15), status: z.enum(['draft', 'awaiting_review', 'accepted', 'declined', 'approved', 'rejected', 'cancelled']), revision: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(), decidedAt: z.iso.datetime().nullable(), providerMode: providerIdSchema,
});
export const proposalPageSchema = z.object({ items: z.array(proposalSchema).max(50), nextCursor: id.nullable() });
export const workflowDecisionSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative(), decision: z.enum(['accept', 'decline', 'approve', 'reject', 'cancel']) });
export const practicePublicSchema = z.object({
  id, runId: id, topic: z.string(), difficulty: z.string(), providerMode: providerIdSchema, official: z.literal(false),
  questions: z.array(z.object({ id, prompt: z.string() })).min(1).max(3), submitted: z.boolean(),
  evaluation: z.object({ score: z.number().min(0).max(100).nullable(), feedback: z.string().max(2000), limitations: z.array(z.string()), answers: z.array(z.object({ questionId: id, response: z.string(), referenceAnswer: z.string(), rubric: z.string() })).max(3) }).nullable(),
  createdAt: z.string().optional(), subjectId: id.nullable().optional(),
  status: z.enum(['unattempted', 'pending', 'failed', 'evaluated']).default('unattempted'),
  submission: z.object({ runId: id, createdAt: z.string(), leaseExpiresAt: z.string(), canRetry: z.boolean().default(false), retryCount: z.number().int().min(0).max(2).default(0), answers: z.array(z.object({ questionId: id, response: z.string().max(2000) })).max(3), error: z.string().max(500).nullable() }).nullable().default(null),
});
export const practiceHistoryQuerySchema = z.strictObject({ after: id.optional(), limit: z.coerce.number().int().min(1).max(50).default(12), topic: z.string().max(120).optional(), subjectId: id.optional(), difficulty: z.enum(['introductory', 'intermediate', 'advanced']).optional() });
export const practiceHistorySchema = z.object({ items: z.array(practicePublicSchema.omit({ questions: true, evaluation: true, submission: true })).max(50), nextCursor: id.nullable(), limited: z.boolean(), scope: z.string(), counts: z.object({ generated: z.number(), evaluated: z.number(), pending: z.number(), failed: z.number(), unattempted: z.number() }), subjects: z.array(z.object({ id, name: z.string() })).max(100) });
export const practiceSubmitSchema = z.strictObject({ operationId: z.uuid(), answers: z.array(z.strictObject({ questionId: id, response: z.string().trim().min(1).max(2000) })).min(1).max(3) }).refine(v => new Set(v.answers.map(a => a.questionId)).size === v.answers.length, 'Duplicate question response');
export const agentOperationsSchema = z.object({ measuredAt: z.iso.datetime(), provider: providerSelectionSchema, configuredModel: z.string().nullable(), enabled: z.boolean(), sampleLimit: z.number(), limited: z.boolean(), counts: z.record(workflowStateSchema, z.number().int().nonnegative()), quotaFailures: z.number(), meanRecordedDurationMs: z.number().nullable(), reportedTokens: z.number().nullable(), usageComplete: z.boolean(), proposalCounts: z.record(z.string(), z.number()), limitations: z.array(z.string()) });
export const agentConfigurationSchema = z.object({ provider: providerSelectionSchema, model: z.string().nullable(), enabled: z.boolean(), routingReady: z.boolean().default(false), unavailableReasons: z.array(z.string().max(300)).max(10).default([]), maxCalls: z.number(), maxTools: z.number(), timeoutMs: z.number(), maxConcurrentPerUser: z.literal(2), governance: dataGovernanceStatusSchema.optional() });
