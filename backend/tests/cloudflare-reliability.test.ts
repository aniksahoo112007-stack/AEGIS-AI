import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import { createGateway } from '../src/services/ai/gateway.js';
import { cloudflareValidation } from '../src/services/ai/cloudflare-validation.js';
import { cloudflareTransport, type TransportRequest } from '../src/services/ai/transports.js';
import type { ProviderAttempt } from '@aegis/shared';
import { z } from 'zod';

const model = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const input: TransportRequest['input'] = { institutionId: 'synthetic-institution', subjectRef: 'synthetic-student', dataClass: 'synthetic', purpose: 'diagnostic', evidence: [] };
const valid = () => ({ summary: 'No evidence was supplied.', evidenceIds: [], uncertainty: 'insufficient_data', recommendations: [], requiresHumanApproval: true });
const environment = () => parseEnv({ ...localEnv, AI_PROVIDER: 'cloudflare', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-token', CLOUDFLARE_AI_MODEL: model, AI_PROVIDER_ALLOWLIST: 'cloudflare', AI_FREE_MODELS: `cloudflare:${model}`, AI_FREE_TIER_CONFIRMED: 'cloudflare', AI_JSON_OBJECT_MODELS: `cloudflare:${model}`, AI_TIMEOUT_MS: '1000', AI_MAX_RETRIES: '0' });
const request = (): TransportRequest => ({ input, model: { id: model, structured: 'json_object', freeEligible: true }, signal: new AbortController().signal, maxOutputTokens: 1000, capability: 'structured_academic' });

describe('Cloudflare final reliability: sanitized failure diagnostics and no hidden correction', () => {
  it.each([
    { output: { ...valid(), summary: undefined }, path: 'summary', code: 'missing_required' },
    { output: { ...valid(), evidenceIds: {} }, path: 'evidenceIds', code: 'invalid_type' },
    { output: { ...valid(), uncertainty: 'certain' }, path: 'uncertainty', code: 'invalid_value' },
    { output: { ...valid(), summary: 'x'.repeat(2001) }, path: 'summary', code: 'too_big' },
    { output: { ...valid(), summary: '  ' }, path: 'summary', code: 'empty_summary' },
  ])('reports only safe path/code for $path/$code', ({ output, path, code }) => {
    expect(cloudflareValidation(output, input)).toMatchObject({ stage: 'contract', issues: expect.arrayContaining([{ path, code }]) });
  });
  it('never exposes unknown property names or invalid values in Zod diagnostics', () => {
    const secret = 'synthetic-sensitive-value';
    const report = cloudflareValidation({ ...valid(), requiresHumanApproval: secret, [secret]: secret }, input);
    expect(JSON.stringify(report)).not.toContain(secret); expect(report.issues.every(issue => Object.keys(issue).sort().join(',') === 'code,path')).toBe(true);
  });
  it('separates invented and missing citations without recording alias values', () => {
    expect(cloudflareValidation({ ...valid(), evidenceIds: ['synthetic-private-alias'] }, input)).toEqual({ stage: 'citations', issues: [{ path: 'evidenceIds', code: 'unknown_evidence' }] });
    expect(cloudflareValidation(valid(), { ...input, evidence: [{ id: 'e001', metric: 'scorePercent', value: 24 }] })).toEqual({ stage: 'citations', issues: [{ path: 'evidenceIds', code: 'missing_evidence' }] });
  });
  it('records a safe nested path for an out-of-range task without task content', () => {
    const report = cloudflareValidation({ ...valid(), evidenceIds: ['e001'], tasks: [{ title: 'Review feedback', rationale: 'Review recorded evidence.', evidenceIds: ['e001'], priority: 'normal', minutes: 100, completionCriteria: 'Write one question.' }] }, { ...input, purpose: 'recovery', evidence: [{ id: 'e001', metric: 'scorePercent', value: 24 }] });
    expect(report).toMatchObject({ stage: 'contract', issues: [{ path: 'tasks.[].minutes', code: 'too_big' }] }); expect(JSON.stringify(report)).not.toContain('Review feedback');
  });
  it('continues rejecting recovery-only fields in the strict diagnostic contract', () => {
    expect(cloudflareValidation({ ...valid(), tasks: [] }, input)).toEqual({ stage: 'contract', issues: [{ path: '$', code: 'unrecognized_keys' }] });
  });
  it('reports safety rejection without reproducing unsafe output content', () => {
    const report = cloudflareValidation({ ...valid(), summary: 'https://synthetic-private.example/path' }, input);
    expect(report).toEqual({ stage: 'safety', issues: [{ path: '$', code: 'unsafe_output' }] });
    expect(JSON.stringify(report)).not.toContain('synthetic-private');
  });
  it('keeps actual HTTP 200 and validation origin, emits safe issues and makes no correction beyond the one-attempt diagnostic budget', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true, result: { response: { ...valid(), requiresHumanApproval: 'true' } } })); vi.stubGlobal('fetch', fetcher);
    try {
      const result = await createGateway(environment()).diagnose({ operationId: crypto.randomUUID(), provider: 'cloudflare', kind: 'structured' });
      expect(result).toMatchObject({ success: false, error: 'AI_OUTPUT_VALIDATION_FAILED', errorOrigin: 'validation', upstreamStatus: 200, transportAttempts: 1, validation: { stage: 'contract', issues: [{ path: 'requiresHumanApproval', code: 'invalid_value' }] } });
      expect(fetcher).toHaveBeenCalledTimes(1);
      const [, options] = z.tuple([z.string(), z.object({ body: z.string() })]).parse(fetcher.mock.calls[0]);
      expect(JSON.parse(options.body)).toMatchObject({ max_tokens: 700, response_format: { type: 'json_object' } });
      expect(options.body).toContain('No markdown'); expect(options.body).toContain('boolean true'); expect(options.body).not.toContain('synthetic-student');
    } finally { vi.unstubAllGlobals(); }
  });
  it('accepts a valid JSON-object completion without a second call', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true, result: { response: valid() } })); vi.stubGlobal('fetch', fetcher);
    try { expect((await createGateway(environment()).generate(input, undefined, { maxAttempts: 1, maxOutputTokens: 1000 })).output).toEqual(valid()); expect(fetcher).toHaveBeenCalledTimes(1); } finally { vi.unstubAllGlobals(); }
  });
  it('keeps Groq generation free of Cloudflare validation metadata or additional calls', async () => {
    const fetcher = vi.fn(async () => Response.json({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(valid()) } }] })); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(parseEnv({ ...localEnv, AI_PROVIDER: 'groq', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_TIER_CONFIRMED: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b' })), events: ProviderAttempt[] = [];
      expect((await gateway.generate(input, undefined, { maxAttempts: 1, maxOutputTokens: 1000, onAttempt: async event => { events.push(event); } })).mode).toBe('groq');
      expect(events.every(event => event.validation === undefined)).toBe(true); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([
    { response: 'not JSON', finish: 'stop', stage: 'json', code: 'AI_INVALID_RESPONSE' },
    { response: valid(), finish: 'length', stage: 'truncation', code: 'AI_INVALID_RESPONSE' },
    { response: valid(), finish: 'content_filter', stage: 'refusal', code: 'AI_SAFETY_BLOCKED' },
  ])('distinguishes $stage from contract/citation rejection without correction', async ({ response, finish, stage, code }) => {
    const fetcher = vi.fn(async () => Response.json({ success: true, result: { response, choices: [{ finish_reason: finish, message: { content: '{}' } }] } })); vi.stubGlobal('fetch', fetcher);
    try { await expect(cloudflareTransport('synthetic-account', 'synthetic-token').complete(request())).rejects.toMatchObject({ code, upstreamStatus: 200, validation: { stage } }); expect(fetcher).toHaveBeenCalledTimes(1); } finally { vi.unstubAllGlobals(); }
  });
  it('persists sanitized citation diagnostics on the existing attempt event without accepting the output', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true, result: { response: { ...valid(), evidenceIds: ['invented-private-alias'] } } })); vi.stubGlobal('fetch', fetcher);
    try {
      const attempts: ProviderAttempt[] = [];
      await expect(createGateway(environment()).generate(input, undefined, { maxAttempts: 1, maxOutputTokens: 1000, onAttempt: async event => { attempts.push(event); } })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
      expect(attempts.find(event => event.state === 'failed')).toMatchObject({ error: 'AI_OUTPUT_VALIDATION_FAILED', upstreamStatus: 200, validation: { stage: 'citations' } });
      expect(JSON.stringify(attempts)).not.toContain('invented-private-alias'); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
