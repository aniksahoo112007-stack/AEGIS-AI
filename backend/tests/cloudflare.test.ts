import { taskWireSchema } from '../src/services/ai/task-contracts.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ProviderAttempt } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { createGateway } from '../src/services/ai/gateway.js';
import { cloudflareTransport, openAITransport, validateOutput, wireSchema, type TransportRequest } from '../src/services/ai/transports.js';
import { localEnv } from './fixtures.js';

const configuredModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const reportedModel = '@cf/meta/llama-3.3-70b-json';
const request = (): TransportRequest => ({ model: { id: configuredModel, structured: 'json_schema', freeEligible: true }, input: { institutionId: 'synthetic-institution', subjectRef: 'synthetic-student', dataClass: 'synthetic', purpose: 'diagnostic', evidence: [{ id: 'e001', metric: 'scorePercent', value: 24 }] }, signal: new AbortController().signal, maxOutputTokens: 1000, capability: 'structured_academic' });
const output = () => ({ summary: 'Review the recorded evidence; causes are unknown.', evidenceIds: ['e001'], uncertainty: 'conditional', recommendations: ['Review recorded feedback.'], requiresHumanApproval: true });
const native = (response: unknown = output()) => ({ success: true, errors: [], result: { response } });
const callSchema = z.tuple([z.string(), z.object({ method: z.literal('POST'), headers: z.object({ Authorization: z.literal('Bearer synthetic-token'), 'Content-Type': z.literal('application/json') }), signal: z.instanceof(AbortSignal), redirect: z.literal('error'), body: z.string() })]);
const routingEnvironment = () => parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare,gemini,openrouter,local', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-token', CLOUDFLARE_AI_MODEL: configuredModel, AI_PROVIDER_ALLOWLIST: 'groq,cloudflare', AI_FREE_MODELS: `groq:openai/gpt-oss-20b,cloudflare:${configuredModel}`, AI_FREE_TIER_CONFIRMED: 'groq,cloudflare', AI_JSON_SCHEMA_MODELS: `groq:openai/gpt-oss-20b,cloudflare:${configuredModel}`, AI_MAX_RETRIES: '0', AI_TIMEOUT_MS: '1000' });
const groqEnvelope = () => ({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...output(), findings: null, tasks: null, questions: null, practiceFeedback: null }) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });

describe('Phase 04.2 Cloudflare native REST compatibility (mocked fetch only)', () => {
  it('sends a bare Cloudflare schema with nested constraints and optional sections without changing Groq schema', async () => {
    const original = JSON.stringify(wireSchema), fetcher = vi.fn(async () => Response.json(native())); vi.stubGlobal('fetch', fetcher);
    try {
      const input = request(); input.input.purpose = 'recovery'; await cloudflareTransport('synthetic-account', 'synthetic-token').complete(input);
      const [url, options] = callSchema.parse(fetcher.mock.calls[0]);
      expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/synthetic-account/ai/run/%40cf/meta/llama-3.3-70b-instruct-fp8-fast'); expect(options.signal).toBe(input.signal);
      const body = z.object({ max_tokens: z.literal(1000), stream: z.literal(false), response_format: z.object({ type: z.literal('json_schema'), json_schema: z.object({
        type: z.literal('object'), additionalProperties: z.literal(false), required: z.array(z.string()),
        properties: z.object({ summary: z.object({ maxLength: z.literal(2000) }), requiresHumanApproval: z.object({ enum: z.tuple([z.literal(true)]) }), findings: z.object({ type: z.literal('array'), maxItems: z.literal(10) }), tasks: z.object({ type: z.literal('array'), items: z.object({ additionalProperties: z.literal(false), properties: z.object({ minutes: z.object({ minimum: z.literal(5), maximum: z.literal(60) }) }) }) }) }),
      }) }) }).parse(JSON.parse(options.body));
      expect(body.response_format.json_schema.required.sort()).toEqual(['evidenceIds', 'recommendations', 'requiresHumanApproval', 'summary', 'tasks', 'uncertainty']);
      const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(options.body));
      expect(raw).not.toHaveProperty('max_completion_tokens'); expect(raw).not.toHaveProperty('reasoning_effort'); expect(raw).not.toHaveProperty('include_reasoning');
      const format = z.object({ response_format: z.object({ json_schema: z.record(z.string(), z.unknown()) }) }).parse(raw).response_format.json_schema;
      expect(format).not.toHaveProperty('schema'); expect(format).not.toHaveProperty('strict'); expect(format).not.toHaveProperty('name');
      expect(JSON.stringify(format)).not.toMatch(/"\$(?:schema|defs|ref)"|"const"/);
      expect(options.body).not.toMatch(/synthetic-institution|synthetic-student|synthetic-token/);
      expect(JSON.stringify(wireSchema)).toBe(original); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('normalizes the native object, actual model, HTTP status and reported token usage without inventing totals', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, errors: [], result: { response: output(), model: reportedModel, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output()) } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30, neurons: 3.916 } } })));
    try {
      const result = await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request());
      expect(result).toMatchObject({ output: output(), actualModel: reportedModel, upstream: null, httpStatus: 200, usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } });
      expect(validateOutput(result.output, request().input)).toEqual(output());
    } finally { vi.unstubAllGlobals(); }
  });
  it('decodes serialized JSON in result.response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(native(JSON.stringify(output())))));
    try { expect((await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).output).toEqual(output()); } finally { vi.unstubAllGlobals(); }
  });
  it.each(['absent', 'null'] as const)('uses serialized completion content when the native response is %s', async absence => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, result: { ...(absence === 'null' ? { response: null } : {}), choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output()) } }] } })));
    try { expect((await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).output).toEqual(output()); } finally { vi.unstubAllGlobals(); }
  });
  it('records a returned top-level model but leaves missing token fields unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...native(), model: reportedModel, result: { response: output(), usage: { prompt_tokens: 12, completion_tokens: null, neurons: 3.916 } } })));
    try { expect(await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).toMatchObject({ actualModel: reportedModel, usage: { inputTokens: 12, outputTokens: null, totalTokens: null } }); } finally { vi.unstubAllGlobals(); }
  });
  it('does not substitute the configured model or invent usage when neither is returned', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(native())));
    try { expect(await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).toMatchObject({ actualModel: null, usage: null }); } finally { vi.unstubAllGlobals(); }
  });
  it('keeps minimal inference a bounded text request without structured parameters', async () => {
    const fetcher = vi.fn(async () => Response.json(native('READY'))); vi.stubGlobal('fetch', fetcher);
    try {
      expect((await cloudflareTransport('synthetic-account', 'synthetic-token').complete({ ...request(), capability: 'text', maxOutputTokens: 256 })).output).toBe('READY');
      const [, options] = callSchema.parse(fetcher.mock.calls[0]);
      expect(JSON.parse(options.body)).toMatchObject({ max_tokens: 256, stream: false }); expect(options.body).not.toContain('response_format');
    } finally { vi.unstubAllGlobals(); }
  });
  it('retains explicitly declared json_object mode without retrying or silently downgrading json_schema', async () => {
    const fetcher = vi.fn(async () => Response.json(native())); vi.stubGlobal('fetch', fetcher);
    try {
      await cloudflareTransport('synthetic-account', 'synthetic-token').complete({ ...request(), model: { ...request().model, structured: 'json_object' } });
      const [, options] = callSchema.parse(fetcher.mock.calls[0]); expect(JSON.parse(options.body)).toMatchObject({ response_format: { type: 'json_object' } }); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects undeclared structured capability before network dispatch', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete({ ...request(), model: { ...request().model, structured: 'none' } })).rejects.toMatchObject({ code: 'AI_INVALID_REQUEST' }); expect(fetcher).not.toHaveBeenCalled(); } finally { vi.unstubAllGlobals(); }
  });
  it('rejects unrelated universal sections under a purpose-specific contract', async () => {
    const nested = { ...output(), findings: [{ kind: 'observed', text: 'A recorded assessment score is available.', evidenceIds: ['e001'] }], tasks: [{ title: 'Review feedback', rationale: 'Use the cited recorded result.', evidenceIds: ['e001'], priority: 'normal', minutes: 15, completionCriteria: 'Write one evidence-linked question.' }], questions: [{ prompt: 'Explain what a Python function returns.', referenceAnswer: 'A function can return a computed value.', rubric: 'Credit a clear explanation of returned values.' }], practiceFeedback: { score: null, feedback: 'The available evidence cannot establish a practice score.' } };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(native(nested))));
    try { const response = await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request()); expect(() => validateOutput(response.output, request().input)).toThrow(); } finally { vi.unstubAllGlobals(); }
  });
  it.each([[400, 'AI_INVALID_REQUEST'], [401, 'AI_AUTH_ERROR'], [429, 'AI_RATE_LIMIT'], [503, 'AI_PROVIDER_UNAVAILABLE']] as const)('keeps actual upstream HTTP %s classified without exposing the response body', async (status, code) => {
    const fetcher = vi.fn(async () => Response.json({ success: false, errors: [{ code: 5000, message: 'synthetic-secret-do-not-publish' }] }, { status, headers: { 'retry-after': '60' } })); vi.stubGlobal('fetch', fetcher);
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code, upstreamStatus: status, errorOrigin: 'upstream' }); expect(fetcher).toHaveBeenCalledTimes(1); } finally { vi.unstubAllGlobals(); }
  });
  it.each([['length', 'AI_INVALID_RESPONSE'], ['content_filter', 'AI_SAFETY_BLOCKED'], ['tool_calls', 'AI_INVALID_RESPONSE']] as const)('does not accept a convenience response when completion ends with %s', async (finish, code) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, result: { response: output(), choices: [{ finish_reason: finish, message: { content: JSON.stringify(output()) } }] } })));
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code, upstreamStatus: 200 }); } finally { vi.unstubAllGlobals(); }
  });
  it('never uses a native object to bypass explicit refusal metadata', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, result: { response: output(), choices: [{ message: { refusal: 'Refused', content: JSON.stringify(output()) } }] } })));
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code: 'AI_SAFETY_BLOCKED', upstreamStatus: 200 }); } finally { vi.unstubAllGlobals(); }
  });
  it.each([{ response: '' }, { response: 'not JSON' }, { response: 42 }, { response: [] }])('rejects malformed primary response $response without replacing it with valid choices', async ({ response }) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, result: { response, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output()) } }] } })));
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE', upstreamStatus: 200 }); } finally { vi.unstubAllGlobals(); }
  });
  it('does not treat success=false in an HTTP 200 envelope as an HTTP 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, errors: [{ code: 5000, message: 'synthetic-untrusted-error' }] })));
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE', upstreamStatus: 200, errorOrigin: 'upstream' }); } finally { vi.unstubAllGlobals(); }
  });
  it('rejects invalid citations through the real gateway validation path after Cloudflare parsing', async () => {
    const fetcher = vi.fn(async () => Response.json(native({ ...output(), evidenceIds: ['fabricated'] }))); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(parseEnv({ ...localEnv, AI_PROVIDER: 'cloudflare', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-token', CLOUDFLARE_AI_MODEL: configuredModel, AI_PROVIDER_ALLOWLIST: 'cloudflare', AI_FREE_MODELS: `cloudflare:${configuredModel}`, AI_FREE_TIER_CONFIRMED: 'cloudflare', AI_JSON_SCHEMA_MODELS: `cloudflare:${configuredModel}`, AI_MAX_RETRIES: '0', AI_TIMEOUT_MS: '1000' }));
      const traces: ProviderAttempt[] = [];
      await expect(gateway.generate(request().input, undefined, { maxAttempts: 1, maxOutputTokens: 1000, onAttempt: async event => { traces.push(event); } })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
      expect(traces.find(t => t.state === 'failed')).toMatchObject({ error: 'AI_OUTPUT_VALIDATION_FAILED', upstreamStatus: 200, errorOrigin: 'validation' }); expect(fetcher).toHaveBeenCalledTimes(1);
      expect(gateway.describe().providers.find(p => p.id === 'cloudflare')?.structuredVerified).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
  it('retains healthy Groq as the first route without invoking the Cloudflare secondary', async () => {
    const fetcher = vi.fn(async () => Response.json(groqEnvelope())); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(routingEnvironment()), result = await gateway.generate(request().input);
      expect(result).toMatchObject({ mode: 'groq', model: 'openai/gpt-oss-20b', output: output(), metrics: { attempts: 1 } });
      expect(fetcher).toHaveBeenCalledTimes(1); expect(z.tuple([z.string(), z.unknown()]).parse(fetcher.mock.calls[0])[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
      expect(gateway.describe().priority.slice(0, 3)).toEqual(['groq', 'cloudflare', 'gemini']);
    } finally { vi.unstubAllGlobals(); }
  });
  it('uses Cloudflare additively after a mocked Groq HTTP 503 within the same shared attempt budget', async () => {
    const fetcher = vi.fn(async (url: string) => url.startsWith('https://api.groq.com/') ? Response.json({}, { status: 503 }) : Response.json({ success: true, result: { response: output(), model: reportedModel, usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } } })); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(routingEnvironment()), traces: ProviderAttempt[] = [];
      const result = await gateway.generate(request().input, undefined, { maxAttempts: 2, maxOutputTokens: 1000, onAttempt: async event => { traces.push(event); } });
      expect(result).toMatchObject({ mode: 'cloudflare', model: reportedModel, output: output(), metrics: { attempts: 2, usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } } });
      expect(traces.filter(t => t.state === 'started').map(t => t.provider)).toEqual(['groq', 'cloudflare']);
      expect(traces.find(t => t.state === 'failed')).toMatchObject({ provider: 'groq', error: 'AI_PROVIDER_UNAVAILABLE', upstreamStatus: 503 });
      expect(traces.find(t => t.state === 'succeeded')).toMatchObject({ provider: 'cloudflare', actualModel: reportedModel, upstreamStatus: 200 }); expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });
  it('keeps Groq GPT-OSS headers, strict wrapper, reasoning controls, schema and response parsing unchanged after Cloudflare use', async () => {
    const before = JSON.stringify(wireSchema), fetcher = vi.fn(async () => Response.json(native())); vi.stubGlobal('fetch', fetcher);
    try {
      await cloudflareTransport('synthetic-account', 'synthetic-token').complete(request());
      fetcher.mockResolvedValueOnce(Response.json({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output()) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
      const result = await openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1', key: 'synthetic-groq-key' }).complete({ ...request(), model: { id: 'openai/gpt-oss-20b', structured: 'json_schema', freeEligible: true }, maxOutputTokens: 600 });
      const [url, options] = z.tuple([z.string(), z.object({ headers: z.object({ Authorization: z.literal('Bearer synthetic-groq-key') }), body: z.string() })]).parse(fetcher.mock.calls[1]);
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions'); expect(JSON.parse(options.body)).toMatchObject({ model: 'openai/gpt-oss-20b', max_completion_tokens: 600, reasoning_effort: 'low', include_reasoning: false, response_format: { type: 'json_schema', json_schema: { name: 'aegis_academic_output', strict: true, schema: taskWireSchema('diagnostic', false) } } });
      expect(options.body).not.toContain('"max_tokens"'); expect(JSON.stringify(wireSchema)).toBe(before);
      expect(result).toMatchObject({ output: output(), actualModel: 'openai/gpt-oss-20b', httpStatus: 200, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
    } finally { vi.unstubAllGlobals(); }
  });
});
