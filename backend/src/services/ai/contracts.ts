import { z } from 'zod';
import { academicFindingSchema, type AgentOutput, type ProviderId, type ProviderAttempt, type providerValidationSchema, type providerOperationsSchema, type providerDiagnosticRequestSchema, type providerDiagnosticResultSchema } from '@aegis/shared';
export const aiInputSchema = z.strictObject({
  dataClass: z.enum(['synthetic','institutional']).optional(),
  protectedValues: z.array(z.string().max(320)).max(10).optional(),
  institutionId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  subjectRef: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  requestScope: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  purpose: z.enum(['diagnostic', 'recovery', 'practice', 'evaluate', 'intervention']).optional(),
  topic: z.string().min(2).max(120).optional(), difficulty: z.enum(['introductory', 'intermediate', 'advanced']).optional(),
  analysis: z.array(academicFindingSchema).max(10).optional(),
  goals: z.array(z.strictObject({ kind: z.enum(['attendance', 'subject', 'study']), target: z.number(), progress: z.number() })).max(10).optional(),
  practiceResponses: z.array(z.strictObject({ prompt: z.string().max(900), referenceAnswer: z.string().max(1000), rubric: z.string().max(800), response: z.string().max(2000) })).max(3).optional(),
  evidence: z.array(z.strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    metric: z.enum(['attendancePercent', 'scorePercent', 'assessmentCompletion', 'topicMastery']),
    value: z.number().min(0).max(100),
    subjectAlias: z.string().regex(/^s\d{3}$/).optional(), observedAt: z.iso.datetime().optional(), kind: z.enum(['attendance', 'assessment', 'subject_performance', 'topic_mastery', 'completion']).optional(),
  })).max(50),
});
export type AIInput = z.infer<typeof aiInputSchema>;
export interface AIResult { mode: ProviderId; model: string; output: AgentOutput; metrics: { durationMs: number; attempts: number; attemptsRecorded?: boolean; reservedOutputTokens?: number; usage?: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } } }
export interface ProviderBudget { maxAttempts: number; maxOutputTokens: number; deadlineAt?: number; maxTotalOutputTokens?: number; attemptOffset?: number; onAttempt?(attempt: ProviderAttempt): Promise<void> }
export interface AIProvider {
  describe?(): z.infer<typeof providerOperationsSchema>;
  diagnose?(command: z.infer<typeof providerDiagnosticRequestSchema>, signal?: AbortSignal): Promise<z.infer<typeof providerDiagnosticResultSchema>>;
  generate(input: AIInput, signal?: AbortSignal, budget?: ProviderBudget): Promise<AIResult> }
export class ProviderError extends Error {
  attempts?: number;
  attemptsRecorded?: boolean;
  reservedOutputTokens?: number;
  responseMetadata?: { actualModel: string | null; upstream: string | null; httpStatus: number; usage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } | null };
  upstreamStatus?: number;
  validation?: z.infer<typeof providerValidationSchema>;
  errorOrigin?: 'upstream' | 'transport' | 'policy' | 'internal';
  constructor(public code: string, public retryable: boolean, public retryAfterMs = 0) { super(code); }
}
export function retryAfterMs(value: string | null, now = Date.now()): number {
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}
