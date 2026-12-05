import { taskWireSchema } from '../src/services/ai/task-contracts.js';
import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import { UniversalGateway, createGateway } from '../src/services/ai/gateway.js';
import { ProviderError, type AIInput } from '../src/services/ai/contracts.js';
import { createAIProvider } from '../src/services/ai/provider.js';
import { openAITransport, geminiAdapterTransport, cloudflareTransport, validateOutput } from '../src/services/ai/transports.js';
import { z } from 'zod';
import type { ProviderAdapter, RawCompletion } from '../src/services/ai/transports.js';
import type { ProviderId, ProviderAttempt } from '@aegis/shared';

const input: AIInput = { institutionId: 'synthetic-institution', subjectRef: 'synthetic-student', dataClass: 'synthetic', purpose: 'diagnostic', evidence: [{ id: 'e001', metric: 'scorePercent', value: 24 }] };
const output = () => ({ summary: 'The recorded result merits review; causes are unknown.', evidenceIds: ['e001'], uncertainty: 'conditional', recommendations: ['Review recorded feedback.'], requiresHumanApproval: true });
const completion = (): RawCompletion => ({ output: output(), actualModel: null, upstream: null, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
function adapter(id: ProviderId, complete: ProviderAdapter['complete'] = async () => completion()): ProviderAdapter { return { id, configured: true, approved: true, enabled: true, missing: [], models: [{ id: `configured-${id}`, structured: 'json_schema', freeEligible: true }], complete: vi.fn(complete), connectivity: vi.fn(async () => undefined) }; }
const environment = (values: Record<string, string> = {}) => parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'gemini,groq', AI_TIMEOUT_MS: '60', AI_WORKFLOW_TIMEOUT_MS: '500', AI_MIN_ATTEMPT_MS: '10', AI_COMPLETION_RESERVE_MS: '10', AI_CIRCUIT_COOLDOWN_MS: '100', ...values });
describe('Phase 04.1 initial mocked cross-provider gateway', () => {
  it('keeps a successful Gemini request on its primary provider', async () => {
    const a = adapter('gemini'), b = adapter('groq'), gateway = new UniversalGateway(environment(), [a, b]);
    const result = await gateway.generate(input); expect(result.mode).toBe('gemini'); expect(result.metrics.attempts).toBe(1); expect(b.complete).not.toHaveBeenCalled();
  });
  it('fails over from an actual bounded Gemini timeout to a successful Groq transport', async () => {
    let primarySignal: AbortSignal | undefined;
    const a = adapter('gemini', async request => { primarySignal = request.signal; return new Promise(() => undefined); }), b = adapter('groq'), traces: ProviderAttempt[] = [];
    const gateway = new UniversalGateway(environment(), [a, b]);
    const result = await gateway.generate(input, undefined, { maxAttempts: 2, maxOutputTokens: 600, onAttempt: async event => { traces.push(event); } });
    expect(result.mode).toBe('groq'); expect(result.metrics.attempts).toBe(2); expect(primarySignal?.aborted).toBe(true);
    expect(traces.map(t => [t.provider, t.state])).toEqual([['gemini', 'started'], ['gemini', 'failed'], ['groq', 'started'], ['groq', 'succeeded']]);
    expect(traces[1]?.error).toBe('AI_TIMEOUT'); expect(traces[2]?.reason).toBe('AI_TIMEOUT');
  });
  it('prefers the same workflow’s validated alternative for its next bounded agent stage', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_TIMEOUT', true); }), b = adapter('groq'), gateway = new UniversalGateway(environment(), [a, b]);
    const scoped = { ...input, requestScope: 'same-durable-workflow' };
    expect((await gateway.generate(scoped)).mode).toBe('groq');
    expect((await gateway.generate(scoped, undefined, { maxAttempts: 1, maxOutputTokens: 600 })).mode).toBe('groq');
    expect(a.complete).toHaveBeenCalledTimes(1); expect(b.complete).toHaveBeenCalledTimes(2);
  });
  it('skips unconfigured providers without network requests', async () => {
    const gateway = createGateway(environment()); await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 0 });
    expect(gateway.describe().providers.every(p => !p.configured)).toBe(true);
  });
  it('rejects duplicate registry entries', () => { expect(() => new UniversalGateway(environment(), [adapter('gemini'), adapter('gemini')])).toThrow('Invalid or duplicate'); });
  it('does not use another provider after cancellation', async () => {
    const controller = new AbortController(), b = adapter('groq'), a = adapter('gemini', async () => { controller.abort(); throw new ProviderError('AI_NETWORK_ERROR', true); });
    await expect(new UniversalGateway(environment(), [a, b]).generate(input, controller.signal)).rejects.toMatchObject({ code: 'AI_CANCELLED' }); expect(b.complete).not.toHaveBeenCalled();
  });
  it('stops at the shared transport budget', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_NETWORK_ERROR', true); }), b = adapter('groq');
    await expect(new UniversalGateway(environment(), [a, b]).generate(input, undefined, { maxAttempts: 1, maxOutputTokens: 600 })).rejects.toMatchObject({ code: 'AI_BUDGET_EXHAUSTED', attempts: 1 }); expect(b.complete).not.toHaveBeenCalled();
  });
  it('rejects invalid citations on a fallback as strictly as on a primary', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_TIMEOUT', true); }), b = adapter('groq', async () => ({ ...completion(), output: { ...output(), evidenceIds: ['fabricated'] } }));
    const gateway = new UniversalGateway(environment(), [a, b]); await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }); expect(gateway.describe().providers.find(p => p.id === 'groq')?.lastFailure).toBe('AI_OUTPUT_VALIDATION_FAILED');
  });
  it('never switches providers to bypass a safety restriction', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_SAFETY_BLOCKED', false); }), b = adapter('groq');
    await expect(new UniversalGateway(environment(), [a, b]).generate(input)).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED' }); expect(b.complete).not.toHaveBeenCalled();
  });
  it('moves quota and Retry-After failures to another eligible provider without early retry', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_QUOTA_EXHAUSTED', true, 60000); }), b = adapter('groq'), gateway = new UniversalGateway(environment(), [a, b]);
    expect((await gateway.generate(input)).mode).toBe('groq'); expect((await gateway.generate(input)).mode).toBe('groq');
    expect(a.complete).toHaveBeenCalledTimes(1); expect(gateway.describe().providers[0]).toMatchObject({ state: 'quota_exhausted', circuit: 'open' });
  });
  it('quarantines invalid credentials instead of retrying them', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_AUTH_ERROR', false); }), b = adapter('groq'), gateway = new UniversalGateway(environment(), [a, b]);
    await gateway.generate(input); await gateway.generate(input); expect(a.complete).toHaveBeenCalledTimes(1); expect(gateway.describe().providers[0]?.state).toBe('unavailable');
  });
  it('opens a circuit at the configured threshold and skips it during cooldown', async () => {
    const a = adapter('gemini', async () => { throw new ProviderError('AI_NETWORK_ERROR', true); }), b = adapter('groq'), gateway = new UniversalGateway(environment(), [a, b]);
    await gateway.generate(input); expect(gateway.describe().providers[0]?.circuit).toBe('closed');
    await gateway.generate(input); expect(gateway.describe().providers[0]?.circuit).toBe('open');
    await gateway.generate(input); expect(a.complete).toHaveBeenCalledTimes(2);
  });
  it('allows only one half-open recovery probe across concurrent workflows', async () => {
    let now = Date.now(), calls = 0, release: (value: RawCompletion) => void = () => undefined, entered: () => void = () => undefined;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const a = adapter('gemini', async () => { if (++calls === 1) throw new ProviderError('AI_NETWORK_ERROR', true); entered(); return new Promise<RawCompletion>(resolve => { release = resolve; }); }), b = adapter('groq');
    const gateway = new UniversalGateway(environment({ AI_CIRCUIT_THRESHOLD: '1' }), [a, b], () => now);
    await gateway.generate(input); now += 101;
    const first = gateway.generate(input); await started;
    expect(gateway.describe().providers[0]?.circuit).toBe('half_open');
    const second = await gateway.generate(input); expect(second.mode).toBe('groq'); expect(calls).toBe(2);
    release(completion()); expect((await first).mode).toBe('gemini'); expect(gateway.describe().providers[0]).toMatchObject({ circuit: 'closed', failures: 0, state: 'healthy' });
  });
  it('skips incompatible model capabilities without consuming an attempt', async () => {
    const a = adapter('gemini'), b = adapter('groq'); a.models[0]!.structured = 'none';
    const result = await new UniversalGateway(environment(), [a, b]).generate(input);
    expect(result.mode).toBe('groq'); expect(result.metrics.attempts).toBe(1); expect(a.complete).not.toHaveBeenCalled();
  });
  it('uses an explicitly selected provider without unrelated fallback', async () => {
    const a = adapter('gemini'), b = adapter('groq');
    expect((await new UniversalGateway(environment({ AI_PROVIDER: 'groq' }), [a, b]).generate(input)).mode).toBe('groq'); expect(a.complete).not.toHaveBeenCalled();
  });
  it('blocks unapproved external providers and unapproved institutional data', async () => {
    const a = adapter('gemini'), b = adapter('groq'); a.approved = false;
    const gateway = new UniversalGateway(environment(), [a, b]);
    await expect(gateway.generate({ ...input, dataClass: 'institutional' })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 0 });
    expect(a.complete).not.toHaveBeenCalled(); expect(b.complete).not.toHaveBeenCalled();
  });
  it('rejects recognizable emails, credential strings and protected names before any provider dispatch', async () => {
    const a = adapter('gemini'), gateway = new UniversalGateway(environment(), [a]);
    for (const topic of ['student@example.test', 'password=supersecretvalue', 'Bearer eyJlongsyntheticpayloadtoken.abc.def', 'Study plan for Anik Test']) await expect(gateway.generate({ ...input, topic, protectedValues: ['Anik Test'] })).rejects.toMatchObject({ code: 'AI_PRIVACY_POLICY' });
    expect(a.complete).not.toHaveBeenCalled();
  });
  it('blocks a configured secret pasted in task context without echoing it', async () => {
    const secret = 'synthetic-private-key-value', a = adapter('gemini');
    await expect(new UniversalGateway(environment(), [a], Date.now, [secret]).generate({ ...input, topic: secret })).rejects.toMatchObject({ code: 'AI_PRIVACY_POLICY' }); expect(a.complete).not.toHaveBeenCalled();
  });
  it('rejects billable models in free-only mode even when allowlisted', async () => {
    const a = adapter('deepseek'); a.models[0]!.freeEligible = false;
    await expect(new UniversalGateway(environment({ AI_PROVIDER: 'deepseek' }), [a]).generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 0 }); expect(a.complete).not.toHaveBeenCalled();
  });
  it('does not register official DeepSeek or xAI as free, or enable them by default', () => {
    const gateway = createGateway(environment({ DEEPSEEK_API_KEY: 'synthetic-deepseek', DEEPSEEK_MODEL: 'configured-model', XAI_API_KEY: 'synthetic-xai', XAI_MODEL: 'configured-model', AI_FREE_MODELS: 'deepseek:configured-model,xai:configured-model', AI_FREE_TIER_CONFIRMED: 'deepseek,xai' }));
    for (const id of ['deepseek', 'xai']) { const p = gateway.describe().providers.find(p => p.id === id); expect(p?.enabled).toBe(false); expect(p?.models[0]?.freeEligible).toBe(false); }
  });
  it('allows explicit local inference without external institutional approval', async () => {
    const a = adapter('local');
    expect((await new UniversalGateway(environment({ AI_PROVIDER: 'local' }), [a]).generate({ ...input, dataClass: 'institutional' })).mode).toBe('local');
  });
  it('reports an unavailable local server without pretending to work offline', async () => {
    const a = adapter('local', async () => { throw new TypeError('Connection refused with sensitive details'); });
    const gateway = new UniversalGateway(environment({ AI_PROVIDER: 'local', AI_MAX_RETRIES: '0' }), [a]);
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }); expect(gateway.describe().providers[0]?.lastFailure).toBe('AI_NETWORK_ERROR');
    expect(JSON.stringify(gateway.describe())).not.toContain('sensitive details');
  });
  it('restricts local endpoints to loopback and rejects URL credentials/redirect targets', () => {
    for (const url of ['https://unapproved.example/v1', 'http://169.254.169.254/v1', 'http://user:secret@127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1?target=elsewhere']) expect(() => environment({ LOCAL_AI_BASE_URL: url })).toThrow('Local AI requires');
    expect(environment({ LOCAL_AI_BASE_URL: 'http://127.0.0.1:1234/v1' }).LOCAL_AI_BASE_URL).toBe('http://127.0.0.1:1234/v1');
  });
  it('honors the total deadline even with unused transport attempts', async () => {
    let now = Date.now(); const start = now, b = adapter('groq'), a = adapter('gemini', async () => { now += 100; throw new ProviderError('AI_TIMEOUT', true); });
    await expect(new UniversalGateway(environment(), [a, b], () => now).generate(input, undefined, { deadlineAt: start + 50, maxAttempts: 3, maxOutputTokens: 600 })).rejects.toMatchObject({ code: 'AI_BUDGET_EXHAUSTED', attempts: 1 }); expect(b.complete).not.toHaveBeenCalled();
  });
  it('does not turn a persistence/authorization failure into cross-provider dispatch', async () => {
    const a = adapter('gemini'), b = adapter('groq'), blocked = new Error('Authorization boundary changed');
    await expect(new UniversalGateway(environment(), [a, b]).generate(input, undefined, { maxAttempts: 2, maxOutputTokens: 600, onAttempt: async attempt => { if (attempt.state === 'succeeded') throw blocked; } })).rejects.toBe(blocked); expect(b.complete).not.toHaveBeenCalled();
  });
  it('keeps explicit mock mode separate and does not silently use mock after real failures', async () => {
    const provider = createAIProvider(environment({ AI_PROVIDER: 'mock' })); expect((await provider.generate(input)).mode).toBe('mock');
    await expect(createGateway(environment()).generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
  });
  it('does not call anything when all provider credentials are optional and missing', async () => { const gateway = createGateway(environment()); expect(gateway.describe().providers).toHaveLength(7); expect(gateway.describe().providers.every(p => p.state === 'not_configured')).toBe(true); });
  it('does not call a paid OpenRouter model in strict free-only configuration', async () => {
    const complete = vi.fn(async () => completion()), gateway = createGateway(environment({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'synthetic-only', OPENROUTER_MODEL: 'vendor/paid-model', OPENROUTER_MODEL_ALLOWLIST: 'vendor/paid-model', OPENROUTER_UPSTREAM_ALLOWLIST: 'approved-upstream', AI_PROVIDER_ALLOWLIST: 'openrouter', AI_JSON_SCHEMA_MODELS: 'openrouter:vendor/paid-model' }), { openrouter: { complete, connectivity: async () => undefined } });
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE', attempts: 0 }); expect(complete).not.toHaveBeenCalled();
  });
  it('keeps connectivity distinct from generation and rate limits explicit diagnostics', async () => {
    const a = adapter('gemini'), gateway = new UniversalGateway(environment(), [a]);
    const result = await gateway.diagnose({ operationId: crypto.randomUUID(), provider: 'gemini', kind: 'connectivity' });
    expect(result.success).toBe(true); expect(a.complete).not.toHaveBeenCalled(); expect(gateway.describe().providers[0]?.state).toBe('configured_untested');
    expect(await gateway.diagnose({ operationId: crypto.randomUUID(), provider: 'gemini', kind: 'inference' })).toMatchObject({ success: false, error: 'AI_DIAGNOSTIC_COOLDOWN', errorOrigin: 'internal', transportAttempts: 0, upstreamStatus: null });
    expect(a.connectivity).toHaveBeenCalledTimes(1); expect(a.complete).not.toHaveBeenCalled();
  });
  it('does not report an old upstream 429 when a new diagnostic only encounters an open circuit', async () => {
    const a = adapter('groq', async () => { const error = new ProviderError('AI_RATE_LIMIT', true, 60000); error.upstreamStatus = 429; error.errorOrigin = 'upstream'; throw error; });
    const gateway = new UniversalGateway(environment({ AI_PROVIDER: 'groq', AI_MAX_RETRIES: '0' }), [a]);
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
    expect(await gateway.diagnose({ operationId: crypto.randomUUID(), provider: 'groq', kind: 'inference' })).toMatchObject({ success: false, error: 'AI_CIRCUIT_OPEN', errorOrigin: 'circuit', transportAttempts: 0, upstreamStatus: null });
    expect(a.complete).toHaveBeenCalledTimes(1);
  });
  it('exposes an expired circuit as probe eligible without claiming health or requiring a diagnostic', async () => {
    let now = Date.now();
    const a = adapter('groq', async () => { throw new ProviderError('AI_PROVIDER_UNAVAILABLE', true); });
    const gateway = new UniversalGateway(environment({ AI_PROVIDER: 'groq', AI_MAX_RETRIES: '0', AI_CIRCUIT_THRESHOLD: '1' }), [a], () => now);
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
    expect(gateway.describe().providers[0]).toMatchObject({ circuit: 'open', probeEligible: false, structuredVerified: false });
    now += 101;
    expect(gateway.describe().providers[0]).toMatchObject({ state: 'circuit_open', probeEligible: true, structuredVerified: false, lastSuccessAt: null });
    expect(a.complete).toHaveBeenCalledTimes(1); expect(a.connectivity).not.toHaveBeenCalled();
  });
  it('keeps a cancelled half-open recovery eligible for a later bounded probe', async () => {
    let now = Date.now(), calls = 0; const controller = new AbortController();
    const a = adapter('groq', async () => { if (++calls === 1) throw new ProviderError('AI_NETWORK_ERROR', true); if (calls === 2) { controller.abort(); throw new ProviderError('AI_CANCELLED', false); } return completion(); });
    const gateway = new UniversalGateway(environment({ AI_PROVIDER: 'groq', AI_MAX_RETRIES: '0', AI_CIRCUIT_THRESHOLD: '1' }), [a], () => now);
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }); now += 101;
    await expect(gateway.generate(input, controller.signal)).rejects.toMatchObject({ code: 'AI_CANCELLED' });
    expect(gateway.describe().providers[0]).toMatchObject({ state: 'recovering', circuit: 'half_open', probeEligible: true });
    expect((await gateway.generate(input)).mode).toBe('groq'); expect(a.complete).toHaveBeenCalledTimes(3);
    expect(gateway.describe().providers[0]).toMatchObject({ circuit: 'closed', probeEligible: true });
  });
  it('redacts raw errors and returned secrets from operational telemetry', async () => {
    const secret = 'synthetic-secret-never-publish', a = adapter('gemini', async () => { throw new Error(`URL contains ${secret}`); });
    const gateway = new UniversalGateway(environment({ AI_MAX_RETRIES: '0' }), [a], Date.now, [secret]);
    await expect(gateway.generate(input)).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }); expect(JSON.stringify(gateway.describe())).not.toContain(secret);
    const b = adapter('groq', async () => ({ ...completion(), output: { ...output(), summary: secret } }));
    await expect(new UniversalGateway(environment(), [b], Date.now, [secret]).generate(input)).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED' });
  });
});

describe('Provider HTTP adapters with mocked fetch only', () => {
  const request = { model: { id: 'configured-model', structured: 'json_schema' as const, freeEligible: true }, input, signal: new AbortController().signal, maxOutputTokens: 600, capability: 'structured_academic' as const };
  const envelope = () => ({ model: 'configured-model', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output()) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
  it.each(['groq', 'deepseek', 'xai', 'local'] as const)('normalizes %s completion/usage without transmitting account identifiers', async provider => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(envelope()))); vi.stubGlobal('fetch', fetcher);
    try {
      const result = await openAITransport({ provider, baseURL: 'http://127.0.0.1:1234/v1', key: 'synthetic-key' }).complete(request);
      expect(result.usage?.totalTokens).toBe(15); const call = z.tuple([z.string(), z.object({ body: z.string(), redirect: z.literal('error') })]).parse(fetcher.mock.calls[0]);
      expect(call[1].body).not.toMatch(/synthetic-institution|synthetic-student|synthetic-key/);
      expect(z.object({ response_format: z.object({ json_schema: z.object({ strict: z.literal(true) }) }) }).parse(JSON.parse(call[1].body)).response_format.json_schema.strict).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
  it('pins OpenRouter to one approved upstream with zero price caps and no provider fallback', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...envelope(), provider: 'approved-upstream' }))); vi.stubGlobal('fetch', fetcher);
    try {
      await openAITransport({ provider: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', upstream: 'approved-upstream', freeOnly: true }).complete(request);
      const call = z.tuple([z.string(), z.object({ body: z.string() })]).parse(fetcher.mock.calls[0]);
      expect(z.object({ provider: z.object({ allow_fallbacks: z.literal(false), only: z.array(z.string()), zdr: z.literal(true), max_price: z.object({ prompt: z.literal(0), completion: z.literal(0) }) }) }).parse(JSON.parse(call[1].body)).provider.only).toEqual(['approved-upstream']);
    } finally { vi.unstubAllGlobals(); }
  });
  it('normalizes native Gemini structured responses and actual usage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ modelVersion: 'configured-model', candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output()) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }))));
    try { expect((await geminiAdapterTransport('synthetic-key').complete(request)).usage?.totalTokens).toBe(15); } finally { vi.unstubAllGlobals(); }
  });
  it('normalizes Cloudflare native response objects without invented model or usage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, result: { response: output() } }))));
    try { const result = await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request); expect(result.actualModel).toBeNull(); expect(result.usage).toBeNull(); expect(result.output).toEqual(output()); } finally { vi.unstubAllGlobals(); }
  });
  it.each([[401, 'AI_AUTH_ERROR'], [403, 'AI_PERMISSION_DENIED'], [404, 'AI_MODEL_UNAVAILABLE'], [429, 'AI_RATE_LIMIT'], [503, 'AI_PROVIDER_UNAVAILABLE']] as const)('classifies HTTP %s without exposing response secrets', async (status, code) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('secret-provider-body', { status, headers: { 'retry-after': '60' } })));
    try { await expect(openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1' }).complete(request)).rejects.toMatchObject({ code, upstreamStatus: status, errorOrigin: 'upstream' }); } finally { vi.unstubAllGlobals(); }
  });
  it.each([[429, 'AI_RATE_LIMIT'], [503, 'AI_PROVIDER_UNAVAILABLE']] as const)('reports actual HTTP %s distinctly through the diagnostic gateway', async (status, error) => {
    const fetcher = vi.fn(async () => new Response('{}', { status, headers: { 'retry-after': '60' } })); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(environment({ AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,gemini', GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_TIER_CONFIRMED: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b' }));
      expect(await gateway.diagnose({ operationId: crypto.randomUUID(), provider: 'groq', kind: 'inference' })).toMatchObject({ success: false, error, errorOrigin: 'upstream', transportAttempts: 1, upstreamStatus: status, retryAfterMs: 60000 });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('uses GPT-OSS completion limits and native strict JSON schema without exposing reasoning or account identifiers', async () => {
    const nativeOutput = { ...output(), findings: null, tasks: null, questions: null, practiceFeedback: null };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...envelope(), choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(nativeOutput) } }] }))); vi.stubGlobal('fetch', fetcher);
    try {
      const completion = await openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1', key: 'synthetic-key' }).complete({ ...request, model: { ...request.model, id: 'openai/gpt-oss-20b' } });
      expect(validateOutput(completion.output, input)).toEqual(output());
      const call = z.tuple([z.string(), z.object({ method: z.literal('POST'), headers: z.object({ Authorization: z.literal('Bearer synthetic-key'), 'Content-Type': z.literal('application/json') }), signal: z.instanceof(AbortSignal), redirect: z.literal('error'), body: z.string() })]).parse(fetcher.mock.calls[0]);
      expect(call[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
      const body = z.object({ model: z.literal('openai/gpt-oss-20b'), max_completion_tokens: z.literal(600), reasoning_effort: z.literal('low'), include_reasoning: z.literal(false), stream: z.literal(false), response_format: z.object({ type: z.literal('json_schema'), json_schema: z.object({ strict: z.literal(true), schema: z.unknown() }) }) }).parse(JSON.parse(call[1].body));
      expect(call[1].body).not.toMatch(/"max_tokens"|"reasoning_format"|synthetic-institution|synthetic-student/);
      expect(body.response_format.json_schema.schema).toEqual(taskWireSchema('diagnostic', false));
      const inspect = (value: unknown): void => {
        if (Array.isArray(value)) { value.forEach(inspect); return; }
        const object = z.record(z.string(), z.unknown()).safeParse(value); if (!object.success) return;
        if (object.data.type === 'object') {
          expect(object.data.additionalProperties).toBe(false);
          const properties = z.record(z.string(), z.unknown()).parse(object.data.properties);
          expect(z.array(z.string()).parse(object.data.required).sort()).toEqual(Object.keys(properties).sort());
        }
        Object.values(object.data).forEach(inspect);
      };
      inspect(body.response_format.json_schema.schema);
    } finally { vi.unstubAllGlobals(); }
  });
  it('makes minimal Groq inference a bounded text request without structured-output parameters', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...envelope(), model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: 'READY' } }] }))); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(environment({ GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_TIER_CONFIRMED: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b' }));
      expect(await gateway.diagnose({ operationId: crypto.randomUUID(), provider: 'groq', kind: 'inference' })).toMatchObject({ success: true, transportAttempts: 1, upstreamStatus: 200, actualModel: 'openai/gpt-oss-20b' });
      const call = z.tuple([z.string(), z.object({ body: z.string() })]).parse(fetcher.mock.calls[0]);
      expect(JSON.parse(call[1].body)).toMatchObject({ max_completion_tokens: 256, reasoning_effort: 'low', include_reasoning: false });
      expect(call[1].body).not.toContain('response_format'); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('treats a model refusal as terminal rather than invalid JSON eligible for safety bypass', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { refusal: 'Refused', content: null } }] }))));
    try { await expect(openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1' }).complete(request)).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED' }); } finally { vi.unstubAllGlobals(); }
  });
});
