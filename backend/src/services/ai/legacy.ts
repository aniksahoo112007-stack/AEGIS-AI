import { createHash } from 'node:crypto';
import { z } from 'zod';
import { agentOutputSchema } from '@aegis/shared';
import { logger } from '../../utils/logger.js';

import { aiInputSchema, ProviderError, type AIInput, type AIResult, type AIProvider, type ProviderBudget } from './contracts.js';
export class MockAIProvider implements AIProvider {
  async generate(raw: AIInput, signal?: AbortSignal): Promise<AIResult> {
    const input = aiInputSchema.parse(raw); signal?.throwIfAborted();
    if (input.purpose) {
      const ids = input.evidence.map(e => e.id), selected = ids.slice(0, 3);
      const topic = input.topic ?? 'the selected academic topic';
      return { mode: 'mock', model: 'deterministic-local-mock', metrics: { durationMs: 0, attempts: 0 }, output: agentOutputSchema.parse({
        summary: input.purpose === 'practice' ? `MOCK practice on the explicitly selected topic: ${topic}. Not an official examination.` : 'MOCK: Deterministic demonstration of an evidence-grounded support workflow. No generative model was called.',
        evidenceIds: ids, uncertainty: ids.length ? 'conditional' : 'insufficient_data', recommendations: ['Review the authorized evidence and recorded feedback before deciding on voluntary support.'], requiresHumanApproval: true,
        findings: input.evidence.slice(0, 8).map(e => ({ kind: 'derived', text: `${e.metric}: ${e.value.toFixed(2)}%. This describes recorded evidence and does not establish a cause.`, evidenceIds: [e.id] })),
        ...(input.purpose === 'recovery' || input.purpose === 'intervention' ? { tasks: selected.length ? [{ title: input.purpose === 'intervention' ? 'Offer an optional academic evidence review' : 'Review recorded evidence and feedback', rationale: 'Use the available evidence to select the next voluntary step; no topic gap or personal cause has been inferred.', evidenceIds: selected, priority: 'normal', minutes: 15, completionCriteria: 'Review the source records and identify one question to discuss with assigned faculty.' }] : [] } : {}),
        ...(input.purpose === 'practice' ? { questions: [{ prompt: `Explain a key concept in ${topic}, give a worked example, and discuss one limitation or edge case.`, referenceAnswer: 'A clear definition, a logically correct example and an appropriate limitation. This mock rubric is not a validated subject assessment.', rubric: 'Review conceptual clarity, the example and the stated limitation. Mock mode does not judge semantic correctness.' }] } : {}),
        ...(input.purpose === 'evaluate' ? { practiceFeedback: { score: null, feedback: 'MOCK: Your response was saved. Semantic correctness was not assessed; compare it with the disclosed rubric or request faculty feedback.' } } : {}),
      }) };
    }
    return {
      mode: 'mock', model: 'deterministic-local-mock', metrics: { durationMs: 0, attempts: 0 },
      output: agentOutputSchema.parse({
        summary: input.evidence.length ? 'MOCK: Evidence received. A qualified educator should review context before any action.' : 'MOCK: No academic evidence supplied. No conclusion can be drawn.',
        evidenceIds: input.evidence.map(e => e.id), uncertainty: input.evidence.length ? 'conditional' : 'insufficient_data',
        recommendations: ['Review verified academic records with the student.'], requiresHumanApproval: true,
      }),
    };
  }
}
export type GeminiTransport = (model: string, input: AIInput, signal: AbortSignal, maxOutputTokens?: number) => Promise<unknown>;
export class GeminiAIProvider implements AIProvider {
  private pending = new Map<string, Promise<AIResult>>();
  constructor(private options: { model: string; fallback?: string; timeoutMs: number; retries: number }, private transport: GeminiTransport) {}
  generate(raw: AIInput, signal?: AbortSignal, budget?: ProviderBudget): Promise<AIResult> {
    const input = aiInputSchema.parse(raw);
    const key = createHash('sha256').update(JSON.stringify({ input, budget })).digest('hex');
    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.pending.size >= 4) return Promise.reject(new ProviderError('AI_BUSY', true));
    const work = this.execute(input, signal, budget).finally(() => { this.pending.delete(key); });
    this.pending.set(key, work);
    return work;
  }
  private async execute(input: AIInput, external?: AbortSignal, budget?: ProviderBudget): Promise<AIResult> {
    const started = Date.now();
    const controller = new AbortController();
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal;
    let attempts = 0;
    const work = async (): Promise<AIResult> => {
      const retries = Math.min(this.options.retries, Math.max(0, (budget?.maxAttempts ?? 3) - 1));
      for (let index = 0; index <= retries; index++) {
        signal.throwIfAborted(); attempts++;
        const model = index > 0 && this.options.fallback ? this.options.fallback : this.options.model;
        try {
          const raw = await this.transport(model, input, signal, budget?.maxOutputTokens ?? 1200);
          const envelope = z.object({ aegisProviderEnvelope: z.literal(true), output: z.unknown(), usage: z.object({ inputTokens: z.number().nullable(), outputTokens: z.number().nullable(), totalTokens: z.number().nullable() }) }).safeParse(raw);
          const parsed = agentOutputSchema.safeParse(envelope.success ? envelope.data.output : raw);
          const cited = parsed.success ? [...parsed.data.evidenceIds, ...(parsed.data.findings ?? []).flatMap(f => f.evidenceIds), ...(parsed.data.tasks ?? []).flatMap(t => t.evidenceIds)] : [];
          if (!parsed.success || cited.some(id => !input.evidence.some(e => e.id === id)) || parsed.data.findings?.some(f => ['observed', 'derived', 'possible', 'investigate'].includes(f.kind) && !f.evidenceIds.length)) throw new ProviderError('AI_INVALID_OUTPUT', false);
          return { mode: 'gemini', model, output: parsed.data, metrics: { durationMs: Date.now() - started, attempts, ...(envelope.success ? { usage: envelope.data.usage } : {}) } };
        } catch (error) {
          if (signal.aborted) throw new ProviderError(external?.aborted ? 'AI_CANCELLED' : 'AI_TIMEOUT', false);
          const failure = error instanceof ProviderError ? error : new ProviderError('AI_NETWORK_ERROR', true);
          if (!failure.retryable || index === retries) throw failure;
          const delay = Math.max(failure.retryAfterMs, 500 * 2 ** index + Math.random() * 250);
          // Never retry earlier than Retry-After; if it exceeds the budget, return the quota error.
          if (Date.now() - started + delay >= this.options.timeoutMs) throw failure;
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => { clearTimeout(timer); reject(new ProviderError('AI_CANCELLED', false)); };
            const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, delay);
            signal.addEventListener('abort', onAbort, { once: true });
          });
        }
      }
      throw new ProviderError('AI_BUDGET_EXHAUSTED', false);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abortListener: (() => void) | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new ProviderError('AI_TIMEOUT', false)); }, this.options.timeoutMs);
      abortListener = () => reject(new ProviderError('AI_CANCELLED', false));
      external?.addEventListener('abort', abortListener, { once: true });
    });
    try { return await Promise.race([work(), deadline]); }
    catch (error) {
      const failure = error instanceof ProviderError ? error : new ProviderError(signal.aborted ? external?.aborted ? 'AI_CANCELLED' : 'AI_TIMEOUT' : 'AI_PROVIDER_ERROR', false);
      failure.attempts = attempts;
      throw failure;
    }
    finally {
      clearTimeout(timer);
      if (abortListener) external?.removeEventListener('abort', abortListener);
      logger.info({ mode: 'gemini', attempts, durationMs: Date.now() - started }, 'AI execution completed');
    }
  }
}
