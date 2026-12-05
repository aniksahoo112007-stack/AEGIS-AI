import { z } from 'zod';
export const providerIdSchema = z.enum(['gemini', 'groq', 'openrouter', 'cloudflare', 'deepseek', 'xai', 'local', 'mock']);
export const providerSelectionSchema = z.enum(['auto', ...providerIdSchema.options]);
export type ProviderId = z.infer<typeof providerIdSchema>;
export const providerFailureSchema = z.enum(['AI_TIMEOUT', 'AI_NETWORK_ERROR', 'AI_RATE_LIMIT', 'AI_DIAGNOSTIC_COOLDOWN', 'AI_DIAGNOSTIC_BUSY', 'AI_DIAGNOSTIC_RATE_LIMIT', 'AI_CIRCUIT_OPEN', 'AI_QUOTA_EXHAUSTED', 'AI_AUTH_ERROR', 'AI_PERMISSION_DENIED', 'AI_MODEL_UNAVAILABLE', 'AI_PROVIDER_UNAVAILABLE', 'AI_INVALID_RESPONSE', 'AI_OUTPUT_VALIDATION_FAILED', 'AI_BUDGET_EXHAUSTED', 'AI_CANCELLED', 'AI_ALL_PROVIDERS_UNAVAILABLE', 'AI_SAFETY_BLOCKED', 'AI_INVALID_REQUEST', 'AI_PRIVACY_POLICY', 'AI_COST_POLICY']);
export const providerErrorOriginSchema = z.enum(['internal', 'upstream', 'transport', 'policy', 'circuit', 'validation', 'unknown']);
export type ProviderFailure = z.infer<typeof providerFailureSchema>;
export const providerValidationSchema = z.object({ stage: z.enum(['json', 'envelope', 'contract', 'citations', 'safety', 'refusal', 'truncation']), issues: z.array(z.object({ path: z.string().max(160), code: z.enum(['invalid_type', 'missing_required', 'too_small', 'too_big', 'invalid_value', 'invalid_format', 'unrecognized_keys', 'invalid_union', 'invalid_response', 'invalid_json', 'empty_summary', 'unknown_evidence', 'missing_evidence', 'unsafe_output', 'refusal', 'truncation']) })).min(1).max(12) });
export const providerAttemptSchema = z.object({
  id: z.uuid(),
  sequence: z.number().int().nonnegative(), provider: providerIdSchema, configuredModel: z.string().max(160).nullable(), actualModel: z.string().max(160).nullable(), upstream: z.string().max(100).nullable(),
  state: z.enum(['started', 'succeeded', 'failed', 'skipped']), startedAt: z.iso.datetime(), completedAt: z.iso.datetime().nullable(), latencyMs: z.number().nonnegative().nullable(),
  error: providerFailureSchema.nullable(), reason: z.string().max(100).nullable(), remainingAttempts: z.number().int().nonnegative(), remainingMs: z.number().int().nonnegative(),
  upstreamStatus: z.number().int().min(100).max(599).nullable().optional(), errorOrigin: providerErrorOriginSchema.optional(), retryAfterMs: z.number().nonnegative().optional(),
  validation: providerValidationSchema.optional(),
  correction: z.boolean().optional(), outputTokenLimit: z.number().int().nonnegative().optional(),
  fallbackReason: providerFailureSchema.nullable().optional(),
  usage: z.object({ inputTokens: z.number().int().nonnegative().nullable(), outputTokens: z.number().int().nonnegative().nullable(), totalTokens: z.number().int().nonnegative().nullable() }).nullable(),
});
export type ProviderAttempt = z.infer<typeof providerAttemptSchema>;
export const providerDiagnosticRequestSchema = z.strictObject({ operationId: z.uuid(), provider: providerIdSchema.exclude(['mock']), kind: z.enum(['connectivity', 'inference', 'structured']) });
export const providerDiagnosticResultSchema = z.object({ provider: providerIdSchema, kind: z.enum(['connectivity', 'inference', 'structured']), at: z.iso.datetime(), success: z.boolean(), latencyMs: z.number().nonnegative().nullable(), error: providerFailureSchema.nullable(), message: z.string().max(400), actualModel: z.string().nullable(), errorOrigin: providerErrorOriginSchema.optional(), transportAttempts: z.number().int().nonnegative().optional(), upstreamStatus: z.number().int().min(100).max(599).nullable().optional(), retryAfterMs: z.number().nonnegative().optional(), validation: providerValidationSchema.optional() });
export const providerStatusSchema = z.object({
  id: providerIdSchema, configured: z.boolean(), enabled: z.boolean(), approved: z.boolean(), models: z.array(z.object({ id: z.string(), structured: z.enum(['json_schema', 'json_object', 'none']), freeEligible: z.boolean() })).max(2),
  missing: z.array(z.string()).max(5), state: z.enum(['not_configured', 'disabled', 'configured_untested', 'healthy', 'degraded', 'rate_limited', 'quota_exhausted', 'circuit_open', 'recovering', 'unavailable']),
  circuit: z.enum(['closed', 'open', 'half_open']), failures: z.number().int().nonnegative(), fallbackCount: z.number().int().nonnegative(), lastSuccessAt: z.iso.datetime().nullable(), lastFailure: providerFailureSchema.nullable(), lastLatencyMs: z.number().nonnegative().nullable(), cooldownUntil: z.iso.datetime().nullable(), structuredVerified: z.boolean(), connectivityAt: z.iso.datetime().nullable(), limitations: z.array(z.string()),
  probeEligible: z.boolean().optional(), diagnosticRetryAt: z.iso.datetime().nullable().optional(),
});
export const providerOperationsSchema = z.object({ measuredAt: z.iso.datetime(), selection: providerSelectionSchema, priority: z.array(providerIdSchema).max(8), freeOnly: z.boolean(), dataPolicy: z.enum(['synthetic_only', 'institutional_approved']), healthScope: z.literal('process_local'), taskBudgets: z.array(z.object({ purpose: z.string(), groqTimeoutMs: z.number(), cloudflareTimeoutMs: z.number(), outputTokens: z.number() })).optional(), providers: z.array(providerStatusSchema).max(8), limits: z.object({ maxAttempts: z.number(), attemptTimeoutMs: z.number(), workflowTimeoutMs: z.number(), circuitThreshold: z.number(), circuitCooldownMs: z.number() }), limitations: z.array(z.string()) });
