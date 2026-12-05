import { describe, expect, it, vi } from 'vitest';
import type { ProviderAttempt } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import { createGateway } from '../src/services/ai/gateway.js';

const valid = () => ({ summary: 'Review recorded evidence; causes are unknown.', evidenceIds: ['e001'], uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true });
const input = { institutionId: 'synthetic-institution', subjectRef: 'synthetic-student', dataClass: 'synthetic' as const, purpose: 'diagnostic' as const, evidence: [{ id: 'e001', metric: 'scorePercent' as const, value: 24 }] };
const env = () => parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare', AI_TIMEOUT_MS: '15000', AI_WORKFLOW_TIMEOUT_MS: '45000', AI_WORKFLOW_MAX_CALLS: '3', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-cloudflare-token', CLOUDFLARE_AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_PROVIDER_ALLOWLIST: 'groq,cloudflare', AI_FREE_TIER_CONFIRMED: 'groq,cloudflare', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b,cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_OBJECT_MODELS: 'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_MAX_RETRIES: '0' });
const groq = (output: unknown) => Response.json({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });

describe('Targeted Groq validation and successful fallback provenance (mocked fetch only)', () => {
  it.each([
    { output: { ...valid(), requiresHumanApproval: 'true' }, stage: 'contract', path: 'requiresHumanApproval', code: 'invalid_value' },
    { output: { ...valid(), summary: null }, stage: 'contract', path: 'summary', code: 'invalid_type' },
    { output: { ...valid(), evidenceIds: ['unknown-private-alias'] }, stage: 'citations', path: 'evidenceIds', code: 'unknown_evidence' },
    { output: { ...valid(), evidenceIds: [] }, stage: 'citations', path: 'evidenceIds', code: 'missing_evidence' },
    { output: { ...valid(), summary: 'https://private-synthetic.example/resource' }, stage: 'safety', path: '$', code: 'unsafe_output' },
    { output: { ...valid(), summary: 'synthetic-groq-key' }, stage: 'safety', path: '$', code: 'unsafe_output' },
  ])('classifies $stage/$code without logging raw content', async ({ output, stage, path, code }) => {
    const fetcher = vi.fn(async () => groq(output)); vi.stubGlobal('fetch', fetcher);
    try {
      const events: ProviderAttempt[] = [];
      await expect(createGateway(env()).generate(input, undefined, { maxAttempts: 1, maxOutputTokens: 1000, onAttempt: async event => { events.push(event); } })).rejects.toMatchObject({ code: stage === 'safety' ? 'AI_SAFETY_BLOCKED' : 'AI_BUDGET_EXHAUSTED' });
      expect(events.find(event => event.state === 'failed')).toMatchObject({ provider: 'groq', error: stage === 'safety' ? 'AI_SAFETY_BLOCKED' : 'AI_OUTPUT_VALIDATION_FAILED', errorOrigin: 'validation', upstreamStatus: 200, validation: { stage, issues: expect.arrayContaining([{ path, code }]) } });
      const json = JSON.stringify(events); expect(json).not.toMatch(/unknown-private-alias|private-synthetic|synthetic-groq-key/); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('forwards Groq contract diagnostics to the administrator result with actual HTTP 200', async () => {
    const fetcher = vi.fn(async () => groq({ ...valid(), recommendations: {} })); vi.stubGlobal('fetch', fetcher);
    try {
      expect(await createGateway(env()).diagnose({ operationId: crypto.randomUUID(), provider: 'groq', kind: 'structured' })).toMatchObject({ success: false, upstreamStatus: 200, transportAttempts: 1, errorOrigin: 'validation', error: 'AI_OUTPUT_VALIDATION_FAILED', validation: { stage: 'contract', issues: [{ path: 'recommendations', code: 'invalid_type' }] } });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('records Cloudflare success independently while retaining Groq failure as explicitly separate context', async () => {
    const fetcher = vi.fn(async (url: string) => url.startsWith('https://api.groq.com/') ? groq({ ...valid(), evidenceIds: ['invented-private-alias'] }) : Response.json({ success: true, result: { response: valid(), model: '@cf/meta/llama-3.3-70b-json', usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } } })); vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(env()), events: ProviderAttempt[] = [];
      const result = await gateway.generate(input, undefined, { maxAttempts: 3, maxOutputTokens: 1000, onAttempt: async event => { events.push(event); } });
      expect(result).toMatchObject({ mode: 'cloudflare', output: valid(), metrics: { attempts: 2 } });
      const success = events.find(event => event.state === 'succeeded');
      expect(success).toMatchObject({ provider: 'cloudflare', error: null, reason: null, fallbackReason: 'AI_OUTPUT_VALIDATION_FAILED', upstreamStatus: 200 });
      expect(success?.validation).toBeUndefined(); expect(success?.errorOrigin).toBeUndefined(); expect(success?.retryAfterMs).toBeUndefined();
      expect(events.find(event => event.state === 'failed')?.validation?.stage).toBe('citations');
      expect(gateway.describe().providers.find(provider => provider.id === 'cloudflare')?.lastFailure).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(events)).not.toContain('invented-private-alias');
    } finally { vi.unstubAllGlobals(); }
  });
  it('leaves a healthy first Groq attempt successful with no fallback or validation metadata', async () => {
    const fetcher = vi.fn(async () => groq(valid())); vi.stubGlobal('fetch', fetcher);
    try {
      const events: ProviderAttempt[] = [];
      expect((await createGateway(env()).generate(input, undefined, { maxAttempts: 3, maxOutputTokens: 1000, onAttempt: async event => { events.push(event); } })).mode).toBe('groq');
      expect(events.find(event => event.state === 'succeeded')).toMatchObject({ error: null, reason: null, fallbackReason: null });
      expect(events.find(event => event.state === 'succeeded')?.validation).toBeUndefined(); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
