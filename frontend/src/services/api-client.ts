import { deletionDetailsSchema, type DeletionDetails } from '@aegis/shared';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfterMs = 0, public deletion?: DeletionDetails) { super(message); }
}
export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}
export interface ClientUser { uid: string; getIdToken(forceRefresh?: boolean): Promise<string> }
export interface ClientConfig {
  baseUrl: string; production: boolean; getUser(): ClientUser | null;
  signOut(user: ClientUser): Promise<void>; fetch?: typeof fetch; timeoutMs?: number;
}
interface RequestOptions { signal?: AbortSignal; patch?: unknown }
const errorSchema = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string(), deletion: deletionDetailsSchema.optional() }), requestId: z.string() });

function withSignal<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

// Only the diagnostic endpoint has actionable internal admission errors. Bound
// decoding independently so a proxy's stalled 429 body cannot stall the client.
async function diagnosticAdmissionError(response: Response, signal: AbortSignal) {
  if (!response.headers.get('content-type')?.includes('application/json') || !response.body) return null;
  const reader = response.body.getReader(), deadline = new AbortController(), decoder = new TextDecoder();
  const timer = setTimeout(() => deadline.abort(), 100), bounded = AbortSignal.any([signal, deadline.signal]);
  let text = '', bytes = 0;
  try {
    while (true) {
      const { done, value } = await withSignal(reader.read(), bounded); if (done) break;
      bytes += value.byteLength; if (bytes > 8192) return null;
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    const parsed = errorSchema.safeParse(body);
    if (parsed.success && ['AI_DIAGNOSTIC_BUSY', 'AI_DIAGNOSTIC_RATE_LIMIT'].includes(parsed.data.error.code) && parsed.data.error.message.length <= 500) return parsed.data.error;
    return null;
  } catch { return null; }
  finally { clearTimeout(timer); void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

// Firebase and Vite configuration remain in api.ts; this transport is independently testable.
export function createApiClient(config: ClientConfig) {
  return async function api<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<T> {
    let base: URL;
    try { base = new URL(config.baseUrl); }
    catch { throw new ApiError(503, 'API_NOT_CONFIGURED', 'The API address has not been configured.'); }
    if (!['http:', 'https:'].includes(base.protocol) || (config.production && base.protocol !== 'https:') || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
      throw new ApiError(503, 'API_NOT_CONFIGURED', 'The API requires a valid origin and HTTPS in production.');
    }
    const user = config.getUser();
    if (!user) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in to continue.');
    const sameSession = () => config.getUser() === user;
    const assertSession = () => { if (!sameSession()) throw new ApiError(409, 'SESSION_CHANGED', 'Your session changed. Retry from your current workspace.'); };
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException('Request timed out', 'TimeoutError')), config.timeoutMs ?? 12000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout.signal]) : timeout.signal;
    try {
      // A refresh is allowed once, within the original deadline and original user identity.
      for (let attempt = 0; attempt < 2; attempt++) {
        signal.throwIfAborted(); assertSession();
        const token = await withSignal(user.getIdToken(attempt === 1), signal);
        signal.throwIfAborted(); assertSession();
        const response = await withSignal((config.fetch ?? fetch)(`${base.origin}/api/v1${path}`, {
          method: options.patch === undefined ? 'GET' : 'PATCH', signal,
          headers: { Authorization: `Bearer ${token}`, ...(options.patch === undefined ? {} : { 'Content-Type': 'application/json' }) },
          body: options.patch === undefined ? undefined : JSON.stringify(options.patch),
        }), signal);
        const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
        signal.throwIfAborted(); assertSession();
        // Rate-limit semantics come from HTTP headers, even when a proxy sends HTML or a stalled body.
        if (response.status === 429) {
          const admission = path === '/admin/ai/providers/diagnose' ? await diagnosticAdmissionError(response, signal) : null;
          assertSession(); if (options.signal?.aborted) throw options.signal.reason;
          void response.body?.cancel().catch(() => {});
          throw new ApiError(429, admission?.code ?? 'RATE_LIMITED', admission?.message ?? 'Too many requests. Please wait before trying again.', retryAfter);
        }
        let body: unknown;
        let unreadable = false;
        try { body = await withSignal(response.json() as Promise<unknown>, signal); }
        catch (error) { if (signal.aborted) throw error; unreadable = true; }
        signal.throwIfAborted(); assertSession();
        if (!response.ok) {
          const parsed = errorSchema.safeParse(body);
          const failure = new ApiError(response.status, parsed.success ? parsed.data.error.code : response.status === 429 ? 'RATE_LIMITED' : 'API_ERROR', parsed.success ? parsed.data.error.message : response.status === 429 ? 'Too many requests. Please wait before trying again.' : 'This request could not be completed.', retryAfter, path.endsWith('/delete') && parsed.success ? parsed.data.error.deletion : undefined);
          if (response.status === 401 && attempt === 0 && ['CLAIMS_STALE', 'AUTH_INVALID'].includes(failure.code)) continue;
          if (response.status === 401) { assertSession(); await config.signOut(user); }
          throw failure;
        }
        if (unreadable) throw new ApiError(502, 'INVALID_RESPONSE', 'The server returned an unreadable response. Try again shortly.', retryAfter);
        const parsed = z.object({ success: z.literal(true), data: schema, requestId: z.string() }).safeParse(body);
        if (!parsed.success) throw new ApiError(502, 'INVALID_RESPONSE', 'The API response did not match the expected format.', retryAfter);
        return parsed.data.data;
      }
      throw new ApiError(401, 'AUTH_INVALID', 'Please sign in again.');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      assertSession();
      if (options.signal?.aborted) throw error;
      if (timeout.signal.aborted) throw new ApiError(0, 'TIMEOUT', 'The request timed out. Try again shortly.');
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      if (['auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-disabled', 'auth/user-not-found'].includes(code)) {
        await config.signOut(user);
        throw new ApiError(401, 'AUTH_INVALID', 'Your session has expired. Please sign in again.');
      }
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the API. Check your connection and local services.');
    } finally { clearTimeout(timer); }
  };
}
