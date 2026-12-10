import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { logger } from '../utils/logger.js';
import { ApiError } from '../utils/errors.js';

export type EmailStage = 'recipient_authorization' | 'admission' | 'firebase_action' | 'transport' | 'provider_response' | 'persistence';
export type EmailFailureCode = 'configuration' | 'timeout' | 'cancelled' | 'network' | 'upstream_rejected' | 'upstream_unconfirmed' | 'duplicate' | 'invalid_response' | 'authorization' | 'cooldown' | 'internal';
export type BrevoCode = 'unauthorized' | 'permission_denied' | 'invalid_parameter' | 'missing_parameter' | 'not_enough_credits' | 'duplicate_parameter' | 'account_under_validation';
export interface EmailDiagnostic { stage: EmailStage; outcome: 'started' | 'ok' | 'error'; durationMs: number; requestId?: string; code?: EmailFailureCode; upstreamStatus?: number; providerCode?: BrevoCode; knownRejected?: boolean }
interface Trace { requestId?: string; report?: (event: EmailDiagnostic) => void }
const trace = new AsyncLocalStorage<Trace>();
export function withEmailDiagnostics<T>(value: Trace, work: () => T): T { return trace.run({ ...trace.getStore(), ...value }, work); }
export class EmailStageError extends Error {
  constructor(public stage: EmailStage, public reason: EmailFailureCode, public knownRejected: boolean, public upstreamStatus?: number, public providerCode?: BrevoCode) { super('Account email stage did not complete.'); }
}
export function emailFailure(error: unknown, stage: EmailStage): EmailStageError {
  if (error instanceof EmailStageError) return error;
  if (error instanceof Error && 'diagnostic' in error && error.diagnostic instanceof EmailStageError) return error.diagnostic;
  if (error instanceof ApiError) {
    if (['EMAIL_NOT_APPROVED', 'EMAIL_ACTION_CONFIGURATION'].includes(error.code)) return new EmailStageError(stage, 'configuration', true);
    if (['EMAIL_SCOPE_DENIED', 'EMAIL_PROVISIONING_REQUIRED', 'EMAIL_OWNERSHIP_REQUIRED'].includes(error.code)) return new EmailStageError(stage, 'authorization', true);
    if (['EMAIL_COOLDOWN', 'EMAIL_HOURLY_LIMIT'].includes(error.code)) return new EmailStageError(stage, 'cooldown', true);
  }
  return new EmailStageError(stage, 'internal', ['firebase_action', 'recipient_authorization', 'admission'].includes(stage));
}
export function reportEmailFailure(error: unknown, stage: EmailStage): void {
  const failure = emailFailure(error, stage), context = trace.getStore();
  const event: EmailDiagnostic = { stage: failure.stage, outcome: 'error', durationMs: 0, code: failure.reason, knownRejected: failure.knownRejected,
    ...(context?.requestId ? { requestId: context.requestId } : {}), ...(failure.upstreamStatus !== undefined ? { upstreamStatus: failure.upstreamStatus } : {}), ...(failure.providerCode ? { providerCode: failure.providerCode } : {}) };
  try { if (context?.report) context.report(event); else logger.warn(event, 'account email outcome'); } catch { /* Best effort, no delivery effects. */ }
}
export async function emailStage<T>(stage: EmailStage, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const emit = (outcome: EmailDiagnostic['outcome'], error?: unknown) => {
    const context = trace.getStore();
    const failure = error ? emailFailure(error, stage) : null;
    const event: EmailDiagnostic = { stage, outcome, durationMs: Math.round((performance.now() - started) * 100) / 100, ...(context?.requestId ? { requestId: context.requestId } : {}),
      ...(failure ? { code: failure.reason, knownRejected: failure.knownRejected, ...(failure.upstreamStatus !== undefined ? { upstreamStatus: failure.upstreamStatus } : {}), ...(failure.providerCode ? { providerCode: failure.providerCode } : {}) } : {}) };
    try { if (context?.report) context.report(event); else logger.info(event, 'account email stage'); } catch { /* Observability cannot change delivery state. */ }
  };
  emit('started');
  try { const result = await work(); emit('ok'); return result; } catch (error) { emit('error', error); throw error; }
}

/** Bound non-cancellable SDK preparation without allowing its late result to dispatch mail. */
export function emailBounded<T>(operation: Promise<T>, signal: AbortSignal, stage: EmailStage = 'firebase_action'): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(new EmailStageError(stage, 'timeout', true)); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
