import { z } from 'zod';
import { accountEmailResultSchema } from '@aegis/shared';
import { ApiError } from './api-client';
/** Purpose-specific public Auth recovery; the ordinary API client stays authenticated. */
export async function requestAccountRecovery(email: string) {
  const local = import.meta.env.DEV || import.meta.env.MODE === 'demo', base = new URL(import.meta.env.VITE_API_BASE_URL ?? (local ? 'http://127.0.0.1:5000' : ''));
  if (!['http:','https:'].includes(base.protocol) || !local && base.protocol !== 'https:' || base.pathname !== '/' || base.username || base.password || base.search || base.hash) throw new ApiError(503, 'API_NOT_CONFIGURED', 'Recovery requires the approved API origin.');
  const response = await fetch(`${base.origin}/api/v1/auth/recovery`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: crypto.randomUUID(), email }), signal: AbortSignal.timeout(12000), redirect: 'error' });
  const raw = z.object({ success: z.boolean(), data: accountEmailResultSchema.optional(), error: z.object({ message: z.string() }).optional() }).parse(await response.json());
  if (!response.ok || !raw.success || !raw.data) throw new ApiError(response.status, 'RECOVERY_UNAVAILABLE', raw.error?.message ?? 'Account recovery could not be requested.');
  return raw.data;
}
