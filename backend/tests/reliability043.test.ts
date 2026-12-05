import { describe, expect, it, vi } from 'vitest';
import type { ProviderAttempt } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import { UniversalGateway, createGateway } from '../src/services/ai/gateway.js';
import { ProviderError, type AIInput } from '../src/services/ai/contracts.js';
import { taskWireSchema, taskOutputSchema, taskBudget } from '../src/services/ai/task-contracts.js';
import { openAITransport, cloudflareTransport, validateOutput, type ProviderAdapter, type RawCompletion } from '../src/services/ai/transports.js';

const base = () => ({ summary: 'Review recorded evidence; causes are unknown.', evidenceIds: ['e001'], uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true });
const question = () => ({ prompt: 'Explain how a Python function returns a value.', referenceAnswer: 'Return sends the computed value to its caller.', rubric: 'Credit an explanation of the returned value.' });
function result(purpose: AIInput['purpose']) { return { ...base(), ...(purpose === 'practice' ? { questions: [question()] } : purpose === 'evaluate' ? { practiceFeedback: { score: 80, feedback: 'Review how the returned value reaches its caller.' } } : purpose === 'recovery' || purpose === 'intervention' ? { tasks: [{ title: 'Review evidence', rationale: 'Use the cited recorded assessment.', evidenceIds: ['e001'], priority: 'normal', minutes: 15, completionCriteria: 'Write one evidence-linked question.' }] } : {}) }; }
const input = (purpose: AIInput['purpose'] = 'practice'): AIInput => ({ dataClass: 'synthetic', institutionId: 'synthetic-institution', subjectRef: 'synthetic-subject', purpose, topic: 'Python functions', evidence: [{ id: 'e001', metric: 'scorePercent', value: 24 }], ...(purpose === 'evaluate' ? { practiceResponses: [{ prompt: question().prompt, referenceAnswer: question().referenceAnswer, rubric: question().rubric, response: 'A return statement sends a value to its caller.' }] } : {}) });
const env = () => parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare', AI_TIMEOUT_MS: '15000', AI_WORKFLOW_TIMEOUT_MS: '45000', AI_WORKFLOW_MAX_CALLS: '3', AI_CIRCUIT_COOLDOWN_MS: '100', AI_MAX_RETRIES: '0' });
const completion = (purpose: AIInput['purpose'] = 'practice'): RawCompletion => ({ output: result(purpose), actualModel: 'configured-model', upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } });
const adapter = (id: 'groq' | 'cloudflare', complete: ProviderAdapter['complete']): ProviderAdapter => ({ id, configured: true, enabled: true, approved: true, missing: [], models: [{ id: 'configured-model', structured: 'json_schema', freeEligible: true }], complete: vi.fn(complete), connectivity: async () => undefined });

describe('Phase 04.3 deterministic mocked reliability faults', () => {
  for (const provider of ['groq', 'cloudflare'] as const) for (const purpose of ['diagnostic', 'practice', 'evaluate', 'recovery', 'intervention'] as const) {
    it(`${provider} accepts the ${purpose} task and requests only its relevant mandatory fields`, async () => {
      const fetcher = vi.fn(async () => provider === 'groq' ? Response.json({ model: 'configured-model', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...result(purpose), ...(['diagnostic', 'recovery', 'intervention'].includes(purpose) ? { findings: null } : {}) }) } }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }) : Response.json({ success: true, result: { response: result(purpose), model: 'configured-model', usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } } })); vi.stubGlobal('fetch', fetcher);
      try {
        const transport = provider === 'groq' ? openAITransport({ provider, baseURL: 'https://api.groq.com/openai/v1', key: 'synthetic-key' }) : cloudflareTransport('synthetic-account', 'synthetic-token');
        const response = await transport.complete({ input: input(purpose), model: { id: 'configured-model', structured: provider === 'groq' ? 'json_schema' : 'json_object', freeEligible: true }, capability: 'structured_academic', maxOutputTokens: 1800, signal: new AbortController().signal });
        expect(validateOutput(response.output, input(purpose))).toEqual(result(purpose));
        const schema = taskWireSchema(purpose, provider === 'cloudflare');
        if (purpose === 'practice') { expect(schema.required).toContain('questions'); expect(schema.properties).not.toHaveProperty('practiceFeedback'); }
        if (purpose === 'evaluate') { expect(schema.required).toContain('practiceFeedback'); expect(schema.properties).not.toHaveProperty('questions'); }
        if (purpose === 'diagnostic') { expect(schema.properties).not.toHaveProperty('questions'); expect(schema.properties).not.toHaveProperty('tasks'); }
        expect(fetcher).toHaveBeenCalledTimes(1);
      } finally { vi.unstubAllGlobals(); }
    });
  }
  it('rejects absent/null questions and absent evaluation feedback at generation acceptance', () => {
    expect(taskOutputSchema('practice').safeParse(base()).success).toBe(false); expect(taskOutputSchema('practice').safeParse({ ...base(), questions: null }).success).toBe(false);
    expect(taskOutputSchema('evaluate').safeParse(base()).success).toBe(false);
  });
  it('records a single safe correction, with real transport and token reservations', async () => {
    const primary = adapter('groq', async request => request.correction ? completion() : { ...completion(), output: base() });
    const events: ProviderAttempt[] = [], gateway = new UniversalGateway(env(), [primary]);
    const response = await gateway.generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 900, maxTotalOutputTokens: 2700, onAttempt: async event => { events.push(event); } });
    expect(response.metrics).toMatchObject({ attempts: 2, reservedOutputTokens: 1800 }); expect(primary.complete).toHaveBeenCalledTimes(2);
    expect(events.filter(event => event.state === 'started' && event.correction)).toHaveLength(1);
    expect(gateway.describe().providers[0]?.circuit).toBe('closed');
  });
  it('stops after one failed correction even if the attempt ceiling has room', async () => {
    const primary = adapter('groq', async () => ({ ...completion(), output: base() }));
    await expect(new UniversalGateway(env(), [primary]).generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 900 })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 2 });
    expect(primary.complete).toHaveBeenCalledTimes(2);
  });
  it('falls back before correction and never labels valid Cloudflare success as a failed attempt', async () => {
    const primary = adapter('groq', async () => ({ ...completion(), output: base() })), secondary = adapter('cloudflare', async () => completion()), events: ProviderAttempt[] = [];
    const response = await new UniversalGateway(env(), [primary, secondary]).generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 1200, onAttempt: async event => { events.push(event); } });
    expect(response.mode).toBe('cloudflare'); expect(response.metrics.attempts).toBe(2);
    expect(events.find(event => event.state === 'succeeded')).toMatchObject({ provider: 'cloudflare', error: null, reason: null, fallbackReason: 'AI_OUTPUT_VALIDATION_FAILED' });
    expect(events.some(event => event.correction)).toBe(false);
  });
  it('does not correct citations or retry unsafe output to force acceptance', async () => {
    const bad = adapter('groq', async () => ({ ...completion(), output: { ...result('practice'), summary: 'https://synthetic-unsafe.example/resource' } })), alternative = adapter('cloudflare', async () => completion());
    await expect(new UniversalGateway(env(), [bad, alternative]).generate(input())).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED' }); expect(alternative.complete).not.toHaveBeenCalled();
    const citations = adapter('groq', async () => ({ ...completion(), output: { ...result('practice'), evidenceIds: ['invented'] } }));
    await expect(new UniversalGateway(env(), [citations]).generate(input())).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 1 });
    expect(citations.complete).toHaveBeenCalledTimes(1);
  });
  it('preserves model, usage, HTTP 200 and truncation stage on a Groq decode rejection', async () => {
    const fetcher = vi.fn(async () => Response.json({ model: 'configured-model', choices: [{ finish_reason: 'length', message: { content: 'private truncated text' } }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } })); vi.stubGlobal('fetch', fetcher);
    try {
      const configuration = parseEnv({ ...localEnv, AI_PROVIDER: 'groq', GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'configured-model', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_MODELS: 'groq:configured-model', AI_FREE_TIER_CONFIRMED: 'groq', AI_JSON_SCHEMA_MODELS: 'groq:configured-model', AI_MAX_RETRIES: '0' }), events: ProviderAttempt[] = [];
      await expect(createGateway(configuration).generate(input(), undefined, { maxAttempts: 1, maxOutputTokens: 900, onAttempt: async event => { events.push(event); } })).rejects.toBeDefined();
      expect(events.find(event => event.state === 'failed')).toMatchObject({ actualModel: 'configured-model', upstreamStatus: 200, validation: { stage: 'truncation' }, usage: { totalTokens: 30 } });
      expect(JSON.stringify(events)).not.toContain('private truncated text'); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('honors token/deadline/cancellation ceilings without sending another request', async () => {
    const primary = adapter('groq', async () => completion()), gateway = new UniversalGateway(env(), [primary]), controller = new AbortController(); controller.abort();
    await expect(gateway.generate(input(), controller.signal)).rejects.toMatchObject({ code: 'AI_CANCELLED', attempts: 0 });
    await expect(gateway.generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 900, deadlineAt: Date.now() - 1 })).rejects.toMatchObject({ code: 'AI_BUDGET_EXHAUSTED', attempts: 0 });
    await expect(gateway.generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 900, maxTotalOutputTokens: 99 })).rejects.toMatchObject({ code: 'AI_BUDGET_EXHAUSTED', attempts: 0 });
    expect(primary.complete).not.toHaveBeenCalled();
  });
  it.each(['json', 'envelope', 'refusal'] as const)('retains safe Groq metadata for a %s rejection', async stage => {
    const choices = stage === 'envelope' ? [] : [{ finish_reason: 'stop', message: stage === 'refusal' ? { refusal: 'private refusal content', content: null } : { content: 'private malformed JSON' } }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ model: 'configured-model', choices, usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } })));
    try {
      const transport = openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1', key: 'synthetic-key' });
      await expect(transport.complete({ input: input(), model: { id: 'configured-model', structured: 'json_schema', freeEligible: true }, capability: 'structured_academic', maxOutputTokens: 900, signal: new AbortController().signal })).rejects.toMatchObject({ validation: { stage }, responseMetadata: { actualModel: 'configured-model', httpStatus: 200, usage: { totalTokens: 30 } } });
    } finally { vi.unstubAllGlobals(); }
  });
  it('does not correct unsafe malformed output before missing-question validation', async () => {
    const primary = adapter('groq', async () => ({ ...completion(), output: { ...base(), summary: 'https://synthetic-unsafe.example' } }));
    const secondary = adapter('cloudflare', async () => completion());
    await expect(new UniversalGateway(env(), [primary, secondary]).generate(input())).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED', attempts: 1 });
    expect(primary.complete).toHaveBeenCalledTimes(1); expect(secondary.complete).not.toHaveBeenCalled();
  });
  it('opens transport circuits and permits bounded recovery after cooldown', async () => {
    let now = Date.now(), calls = 0;
    const primary = adapter('groq', async () => { if (++calls === 1) throw new ProviderError('AI_NETWORK_ERROR', true); return completion(); });
    const gateway = new UniversalGateway({ ...env(), AI_CIRCUIT_THRESHOLD: 1 }, [primary], () => now);
    await expect(gateway.generate(input())).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }); expect(gateway.describe().providers[0]?.probeEligible).toBe(false);
    now += 101; expect((await gateway.generate(input())).mode).toBe('groq'); expect(gateway.describe().providers[0]?.circuit).toBe('closed');
  });
  it('keeps Cloudflare extended task budgets bounded and evidence budgets unchanged', () => {
    expect(taskBudget('practice', 'cloudflare', 15000)).toMatchObject({ timeoutMs: 25000, outputTokens: 1800 });
    expect(taskBudget('diagnostic', 'cloudflare', 15000).timeoutMs).toBe(15000);
    expect(taskBudget('practice', 'groq', 15000).timeoutMs).toBe(15000);
  });
  it.each([['AI_TIMEOUT', 504], ['AI_RATE_LIMIT', 429], ['AI_PROVIDER_UNAVAILABLE', 503]] as const)('bounds both-provider %s failures and keeps HTTP provenance', async (code, status) => {
    const complete: ProviderAdapter['complete'] = async () => { const error = new ProviderError(code, true, 1000); error.upstreamStatus = status; error.errorOrigin = 'upstream'; throw error; };
    const primary = adapter('groq', complete), secondary = adapter('cloudflare', complete), events: ProviderAttempt[] = [];
    await expect(new UniversalGateway(env(), [primary, secondary]).generate(input(), undefined, { maxAttempts: 3, maxOutputTokens: 1000, onAttempt: async event => { events.push(event); } })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 2 });
    expect(events.filter(event => event.state === 'failed').map(event => event.upstreamStatus)).toEqual([status, status]);
    expect(events.some(event => event.correction)).toBe(false); expect(primary.complete).toHaveBeenCalledTimes(1); expect(secondary.complete).toHaveBeenCalledTimes(1);
  });
  it('aborts an actual mocked stalled transport at its bounded timer', async () => {
    let signal: AbortSignal | undefined;
    const primary = adapter('groq', async request => { signal = request.signal; return new Promise<RawCompletion>(() => undefined); });
    const configuration = { ...env(), AI_TIMEOUT_MS: 50, AI_WORKFLOW_TIMEOUT_MS: 1000, AI_MIN_ATTEMPT_MS: 10, AI_COMPLETION_RESERVE_MS: 10 };
    await expect(new UniversalGateway(configuration, [primary]).generate(input())).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 1 });
    expect(signal?.aborted).toBe(true); expect(primary.complete).toHaveBeenCalledTimes(1);
  });
});
