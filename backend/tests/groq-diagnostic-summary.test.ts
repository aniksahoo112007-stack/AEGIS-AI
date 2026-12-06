import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { agentOutputSchema } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { createGateway } from '../src/services/ai/gateway.js';
import { taskWireSchema } from '../src/services/ai/task-contracts.js';
import { localEnv } from './fixtures.js';

describe('Phase05.1 Groq blank-summary investigation (frozen implementation, mocked transport)', () => {
  it.each(['', '   \n\t'])('keeps a blank diagnostic summary rejected with precise safe provenance', async summary => {
    const output = { summary, evidenceIds: [], uncertainty: 'insufficient_data', recommendations: [], requiresHumanApproval: true };
    // This demonstrates the existing structural-versus-semantic boundary; it
    // deliberately does not loosen the authoritative nonblank validation.
    expect(agentOutputSchema.safeParse(output).success).toBe(true);
    expect(JSON.stringify(taskWireSchema('diagnostic', false))).toContain('summary');
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
    vi.stubGlobal('fetch', fetcher);
    try {
      const gateway = createGateway(parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq', GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_TIER_CONFIRMED: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_MAX_RETRIES: '0' }));
      expect(await gateway.diagnose({ operationId: randomUUID(), provider: 'groq', kind: 'structured' })).toMatchObject({ success: false, transportAttempts: 1, upstreamStatus: 200, error: 'AI_OUTPUT_VALIDATION_FAILED', errorOrigin: 'validation', validation: { stage: 'contract', issues: [{ path: 'summary', code: 'empty_summary' }] } });
      expect(fetcher).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
      expect(body).toMatchObject({ model: 'openai/gpt-oss-20b', max_completion_tokens: 700, reasoning_effort: 'low', include_reasoning: false, response_format: { type: 'json_schema' } });
      expect(body).not.toHaveProperty('max_tokens');
      expect(JSON.stringify(body)).not.toMatch(/student@example|PRIVATE-ANSWER/);
    } finally { vi.unstubAllGlobals(); }
  });
});
