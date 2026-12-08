import { z } from 'zod';
import { providerSelectionSchema } from '@aegis/shared';
const flag = (value: boolean) => z.enum(['true','false']).default(value ? 'true' : 'false').transform(v => v === 'true');
const csv = z.string().default('');

const localHost = z.string().regex(/^(127\.0\.0\.1|localhost):\d{2,5}$/);
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  FIREBASE_MODE: z.enum(['emulator', 'production']).default('emulator'),
  FIREBASE_PROJECT_ID: z.string().regex(/^[a-z][a-z0-9-]{4,62}$/).default('demo-aegis-ai'),
  FIREBASE_AUTH_EMULATOR_HOST: localHost.optional(), FIRESTORE_EMULATOR_HOST: localHost.optional(),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().min(1).optional(),
  FIREBASE_CLOUD_APPROVED: flag(false), FIREBASE_CREDENTIAL_PROJECT_ID: z.string().optional(), FIREBASE_WEB_API_KEY: z.string().optional(),
  EMAIL_ENABLED: flag(false), EMAIL_LIVE_APPROVED: flag(false), EMAIL_APPROVED_RECIPIENTS: csv,
  BREVO_API_KEY: z.string().optional(), BREVO_SENDER_EMAIL: z.email().optional(), BREVO_SENDER_NAME: z.string().min(2).max(80).default('AEGIS AI'),
  APP_BASE_URL: z.url().optional(),
  ACCOUNT_PASSWORD_MIN_LENGTH: z.coerce.number().int().min(12).max(128).default(12),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  AI_PROVIDER: providerSelectionSchema.default('mock'),
  AI_PROVIDER_ORDER: z.string().default('groq,cloudflare,gemini,openrouter,local'),
  AI_PROVIDER_ALLOWLIST: csv,
  AI_FREE_ONLY: flag(true), AI_ALLOW_PAID: flag(false), AI_FREE_MODELS: csv, AI_FREE_TIER_CONFIRMED: csv,
  AI_DATA_POLICY: z.enum(['synthetic_only','institutional_approved']).default('synthetic_only'), AI_SYNTHETIC_INSTITUTIONS: csv,
  AI_INSTITUTIONAL_APPROVED_INSTITUTIONS: csv, AI_GOVERNANCE_OPERATORS: csv,
  AI_JSON_SCHEMA_MODELS: csv, AI_JSON_OBJECT_MODELS: csv,
  AI_CIRCUIT_THRESHOLD: z.coerce.number().int().min(1).max(10).default(2), AI_CIRCUIT_COOLDOWN_MS: z.coerce.number().int().min(100).max(300000).default(30000),
  AI_MIN_ATTEMPT_MS: z.coerce.number().int().min(10).max(5000).default(500), AI_COMPLETION_RESERVE_MS: z.coerce.number().int().min(10).max(5000).default(1500),
  GROQ_API_KEY: z.string().optional(), GROQ_MODEL: z.string().optional(), GROQ_FALLBACK_MODEL: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(), OPENROUTER_MODEL: z.string().optional(), OPENROUTER_FALLBACK_MODEL: z.string().optional(), OPENROUTER_FREE_ONLY: flag(true), OPENROUTER_MODEL_ALLOWLIST: csv, OPENROUTER_UPSTREAM_ALLOWLIST: csv,
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(), CLOUDFLARE_API_TOKEN: z.string().optional(), CLOUDFLARE_AI_MODEL: z.string().optional(),
  DEEPSEEK_ENABLED: flag(false), DEEPSEEK_API_KEY: z.string().optional(), DEEPSEEK_MODEL: z.string().optional(),
  XAI_ENABLED: flag(false), XAI_API_KEY: z.string().optional(), XAI_MODEL: z.string().optional(),
  LOCAL_AI_ENABLED: flag(false), LOCAL_AI_BASE_URL: z.string().default('http://127.0.0.1:1234/v1').refine(value => { try { const url=new URL(value); return ['http:','https:'].includes(url.protocol) && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) && !url.username && !url.password && !url.search && !url.hash && url.pathname.replace(/\/$/, '') === '/v1'; } catch { return false; } }, 'Local AI requires an approved loopback /v1 endpoint without credentials or query parameters'), LOCAL_AI_MODEL: z.string().optional(), LOCAL_AI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(), GEMINI_MODEL: z.string().optional(), GEMINI_FALLBACK_MODEL: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(50).max(30000).default(10000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(2).default(1),
  AI_WORKFLOWS_ENABLED: z.enum(['true', 'false']).optional().transform(v => v === undefined ? undefined : v === 'true'),
  AI_WORKFLOW_TIMEOUT_MS: z.coerce.number().int().min(100).max(90000).default(30000),
  AI_WORKFLOW_MAX_CALLS: z.coerce.number().int().min(1).max(4).default(3),
  AI_WORKFLOW_MAX_TOOLS: z.coerce.number().int().min(1).max(8).default(8),
  AI_WORKFLOW_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(3600).default(3600),
  AI_WORKFLOW_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(4),
  AI_WORKFLOW_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(10).default(6),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(240),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(50).max(60000).default(15000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
}).superRefine((v, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (v.FIREBASE_MODE === 'emulator') {
    if (v.FIREBASE_SERVICE_ACCOUNT_JSON) issue('Server service-account credentials are forbidden in emulator mode');
    if (!v.FIREBASE_PROJECT_ID.startsWith('demo-')) issue('Emulators require a demo-* project');
    if (!v.FIREBASE_AUTH_EMULATOR_HOST || !v.FIRESTORE_EMULATOR_HOST) issue('Both loopback emulator hosts are required');
    if (v.NODE_ENV === 'production') issue('Emulators are forbidden in production');
  } else if (v.FIREBASE_AUTH_EMULATOR_HOST || v.FIRESTORE_EMULATOR_HOST || v.FIREBASE_PROJECT_ID.startsWith('demo-')) {
    issue('Production Firebase cannot use emulator hosts or demo projects');
  }
  if (v.FIREBASE_MODE === 'production' && (!v.FIREBASE_CLOUD_APPROVED || v.FIREBASE_CREDENTIAL_PROJECT_ID !== v.FIREBASE_PROJECT_ID || !v.FIREBASE_WEB_API_KEY?.trim())) issue('Cloud Firebase requires explicit approval, matching credential project declaration and its Web API key');
  if (v.APP_BASE_URL) { try { const url = new URL(v.APP_BASE_URL); if (url.origin !== v.APP_BASE_URL || url.username || url.password || (url.protocol !== 'https:' && !(v.FIREBASE_MODE === 'emulator' && ['localhost','127.0.0.1'].includes(url.hostname) && url.protocol === 'http:'))) issue('APP_BASE_URL requires an approved exact HTTPS origin, or local emulator loopback origin'); } catch { issue('APP_BASE_URL must be an approved valid origin.'); } }
  if (v.EMAIL_ENABLED && (v.FIREBASE_MODE !== 'production' || !v.EMAIL_LIVE_APPROVED || !v.BREVO_API_KEY?.trim() || !v.BREVO_SENDER_EMAIL || !v.APP_BASE_URL)) issue('Live email requires approved cloud configuration, sender/key, app origin and authorized server-side recipients');
  const origins = v.CORS_ORIGINS.split(',').map(x => x.trim());
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.origin !== origin || (url.protocol !== 'https:' && !(v.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:'))) issue('CORS requires exact HTTPS origins (loopback HTTP allowed locally)');
    } catch { issue('Invalid CORS origin'); }
  }
  for (const field of ['AI_PROVIDER_ORDER','AI_PROVIDER_ALLOWLIST','AI_FREE_TIER_CONFIRMED']) {
    const value = field === 'AI_PROVIDER_ORDER' ? v.AI_PROVIDER_ORDER : field === 'AI_PROVIDER_ALLOWLIST' ? v.AI_PROVIDER_ALLOWLIST : v.AI_FREE_TIER_CONFIRMED;
    const names = value.split(',').map(x=>x.trim()).filter(Boolean);
    if (names.some(name=>!['gemini','groq','openrouter','cloudflare','deepseek','xai','local'].includes(name)) || new Set(names).size!==names.length) issue('Provider lists must contain unique supported non-mock provider names');
  }
  if (v.CLOUDFLARE_ACCOUNT_ID && !/^[a-zA-Z0-9_-]{1,64}$/.test(v.CLOUDFLARE_ACCOUNT_ID)) issue('Invalid Cloudflare account identifier');
  if (v.AI_PROVIDER === 'gemini' && (!v.GEMINI_API_KEY?.trim() || !v.GEMINI_MODEL?.trim())) issue('Gemini requires a server API key and explicit model');
});
export type Env = z.infer<typeof envSchema>;
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}
