import { providerSelectionSchema } from './ai-gateway.js';
import { z } from 'zod';
export * from './account-security.js';
export * from './account-email.js';
export * from './data-governance.js';
export * from './academic.js';
export * from './intelligence.js';
export * from './predictive.js';
export * from './provisioning.js';
export * from './workflows.js';
import { academicFindingSchema, recoveryTaskSchema, privatePracticeQuestionSchema } from './workflows.js';

export const roleSchema = z.enum(['student', 'faculty', 'administrator']);
export type Role = z.infer<typeof roleSchema>;
export const idSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
export const timestampSchema = z.iso.datetime();
export const profilePatchSchema = z.strictObject({
  displayName: z.string().trim().min(2).max(80),
  academicGoal: z.string().trim().max(240).optional(),
  theme: z.enum(['dark', 'light']).optional(),
});
export type ProfilePatch = z.infer<typeof profilePatchSchema>;
export const userSchema = z.strictObject({
  id: idSchema, email: z.email().nullable(), displayName: z.string().max(80),
  role: roleSchema, institutionId: idSchema.nullable(),
  status: z.enum(['active', 'suspended']), academicGoal: z.string().max(240),
  theme: z.enum(['dark', 'light']), synthetic: z.boolean(),
  createdAt: timestampSchema, updatedAt: timestampSchema,
  institutionIdentifier: z.string().max(40).optional(), departmentId: idSchema.optional(),
  onboarding: z.enum(['setup_required', 'ready']).optional(), provisioningOperation: idSchema.optional(),
  deletionOperation: z.string().regex(/^[a-f0-9]{64}$/).optional(), passwordChangeRequired: z.boolean().optional(), sessionAfter: z.number().int().nonnegative().optional(),
});
export type UserProfile = z.infer<typeof userSchema>;
export const scopedFields = {
  id: idSchema, institutionId: idSchema, createdAt: timestampSchema,
  updatedAt: timestampSchema, synthetic: z.boolean(),
};
export const classroomSchema = z.strictObject({
  ...scopedFields, departmentId: idSchema, name: z.string().min(1).max(100),
  facultyIds: z.array(idSchema).max(30), status: z.enum(['active', 'archived']),
  academicYear: z.string().max(20).optional(), semester: z.string().max(30).optional(), section: z.string().max(30).optional(), revision: z.number().int().nonnegative().optional(),
});
export type Classroom = z.infer<typeof classroomSchema>;
export const enrollmentSchema = z.strictObject({
  ...scopedFields, studentId: idSchema, classroomId: idSchema,
  status: z.enum(['active', 'completed', 'withdrawn']),
  revision: z.number().int().nonnegative().optional(),
});
export const attendanceSchema = z.strictObject({
  ...scopedFields, studentId: idSchema, classroomId: idSchema, subjectId: idSchema,
  date: z.iso.date(), status: z.enum(['present', 'absent', 'excused']), recordedBy: idSchema,
  sessionId: idSchema.optional(), revision: z.number().int().nonnegative().optional(),
});
export const assessmentAttemptSchema = z.strictObject({
  ...scopedFields, studentId: idSchema, classroomId: idSchema, assessmentId: idSchema,
  subjectId: idSchema, score: z.number().min(0), maxScore: z.number().positive(),
  status: z.enum(['submitted', 'graded']), gradedBy: idSchema.nullable(),
  feedback: z.string().max(1000).optional(), revision: z.number().int().nonnegative().optional(),
}).refine(v => v.score <= v.maxScore, 'Score exceeds maximum');
export const digitalTwinSchema = z.strictObject({
  ...scopedFields, studentId: idSchema,
  verified: z.object({
    attendancePercent: z.number().min(0).max(100).nullable(),
    subjects: z.array(z.object({ subject: z.string().max(100), percentage: z.number().min(0).max(100) })).max(60),
    assessmentsCompleted: z.number().int().nonnegative(), assessmentsTotal: z.number().int().nonnegative(),
    topicMastery: z.array(z.object({ topic: z.string(), percentage: z.number().min(0).max(100), evidenceIds: z.array(idSchema) })),
    trends: z.array(z.object({ period: z.string(), attendance: z.number().min(0).max(100), performance: z.number().min(0).max(100) })),
    activeRecoveryPlanIds: z.array(idSchema),
  }),
  interpretation: z.object({ status: z.enum(['not_evaluated', 'insufficient_data', 'available']), indicators: z.array(z.string()), generatedByRunId: idSchema.nullable() }),
  completeness: z.object({ attendance: z.boolean(), assessments: z.boolean(), topics: z.boolean(), missing: z.array(z.string()) }),
  lastSyncedAt: timestampSchema,
}).refine(v => v.id === v.studentId, 'Twin ID must match its student').refine(v => v.verified.assessmentsCompleted <= v.verified.assessmentsTotal, 'Completed assessments cannot exceed total');
export type DigitalTwin = z.infer<typeof digitalTwinSchema>;
export const dashboardSchema = z.object({
  mode: z.enum(['emulator', 'production']), aiMode: providerSelectionSchema,
  role: roleSchema, institutionName: z.string().nullable(),
  twin: digitalTwinSchema.nullable(),
  classrooms: z.array(classroomSchema), studentCount: z.number().int().nonnegative(),
  enrollmentCount: z.number().int().nonnegative(),
  countsLimited: z.boolean(), notifications: z.array(z.object({ id: idSchema, title: z.string(), read: z.boolean() })),
});
export type Dashboard = z.infer<typeof dashboardSchema>;
export const meSchema = z.object({ profile: userSchema, emailVerified: z.boolean(), mode: z.enum(['emulator', 'production']) });
export type Me = z.infer<typeof meSchema>;
export type ApiResponse<T> = { success: true; data: T; requestId: string } | { success: false; error: { code: string; message: string }; requestId: string };

// Future agents exchange evidence references and de-identified metrics, never executable code.
export const agentNames = ['guardian', 'diagnostic', 'prediction', 'recovery', 'examiner', 'intervention'] as const;
export type AgentName = typeof agentNames[number];
export const agentOutputSchema = z.strictObject({
  summary: z.string().max(2000), evidenceIds: z.array(idSchema).max(50),
  uncertainty: z.enum(['insufficient_data', 'conditional']),
  recommendations: z.array(z.string().max(500)).max(10), requiresHumanApproval: z.literal(true),
  findings: z.array(academicFindingSchema).max(10).optional(),
  tasks: z.array(recoveryTaskSchema).max(6).optional(),
  questions: z.array(privatePracticeQuestionSchema).min(1).max(3).optional(),
  practiceFeedback: z.strictObject({ score: z.number().min(0).max(100).nullable(), feedback: z.string().min(3).max(2000) }).optional(),
});
export type AgentOutput = z.infer<typeof agentOutputSchema>;
export interface AgentInput {
  runId: string; institutionId: string; subjectRef: string;
  evidence: { id: string; metric: string; value: number }[];
  budget: { maxCalls: number; maxTokens: number; timeoutMs: number };
}
export type ExecutionStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'awaiting_approval' | 'cancelled';
export interface ToolContract<I, O> {
  name: string; input: z.ZodType<I>; output: z.ZodType<O>;
  effect: 'read' | 'propose'; requiresApproval: boolean;
  execute(input: I, context: { actorId: string; institutionId: string; signal: AbortSignal }): Promise<O>;
}
export interface AgentDefinition {
  name: AgentName; shouldRun(input: AgentInput): boolean;
  execute(input: AgentInput, signal: AbortSignal): Promise<AgentOutput>;
}
export interface ExecutionEvent {
  id: string; runId: string; institutionId: string; agent: AgentName;
  status: ExecutionStatus; at: string; code?: string;
}

export * from './ai-gateway.js';

export * from './deletion.js';
