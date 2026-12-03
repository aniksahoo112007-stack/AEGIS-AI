import { z } from 'zod';

const localHost = z.string().regex(/^(127\.0\.0\.1|localhost):\d{2,5}$/);
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  FIREBASE_MODE: z.enum(['emulator', 'production']).default('emulator'),
  FIREBASE_PROJECT_ID: z.string().regex(/^[a-z][a-z0-9-]{4,62}$/).default('demo-aegis-ai'),
  FIREBASE_AUTH_EMULATOR_HOST: localHost.optional(), FIRESTORE_EMULATOR_HOST: localHost.optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  AI_PROVIDER: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.string().optional(), GEMINI_MODEL: z.string().optional(), GEMINI_FALLBACK_MODEL: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(50).max(30000).default(10000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(2).default(1),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(240),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(50).max(60000).default(15000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
}).superRefine((v, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (v.FIREBASE_MODE === 'emulator') {
    if (!v.FIREBASE_PROJECT_ID.startsWith('demo-')) issue('Emulators require a demo-* project');
    if (!v.FIREBASE_AUTH_EMULATOR_HOST || !v.FIRESTORE_EMULATOR_HOST) issue('Both loopback emulator hosts are required');
    if (v.NODE_ENV === 'production') issue('Emulators are forbidden in production');
  } else if (v.FIREBASE_AUTH_EMULATOR_HOST || v.FIRESTORE_EMULATOR_HOST || v.FIREBASE_PROJECT_ID.startsWith('demo-')) {
    issue('Production Firebase cannot use emulator hosts or demo projects');
  }
  const origins = v.CORS_ORIGINS.split(',').map(x => x.trim());
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.origin !== origin || (url.protocol !== 'https:' && !(v.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:'))) issue('CORS requires exact HTTPS origins (loopback HTTP allowed locally)');
    } catch { issue('Invalid CORS origin'); }
  }
  if (v.AI_PROVIDER === 'gemini' && (!v.GEMINI_API_KEY?.trim() || !v.GEMINI_MODEL?.trim())) issue('Gemini requires a server API key and explicit model');
});
export type Env = z.infer<typeof envSchema>;
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}
