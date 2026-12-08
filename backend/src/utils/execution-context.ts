import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { logger } from './logger.js';

export type PerformanceStage = 'authentication' | 'authorization' | 'evidence_retrieval' | 'governance_authorization' | 'provider_inference' | 'validation' | 'transactional_persistence';
export interface StageMeasurement { stage: PerformanceStage; durationMs: number; outcome: 'ok' | 'error'; requestId?: string }
interface ExecutionContext {
  requestId?: string;
  retain?: (work: Promise<unknown>) => void;
  report?: (measurement: StageMeasurement) => void;
}
const context = new AsyncLocalStorage<ExecutionContext>();

/** Request-local hooks: Fluid Compute may execute multiple requests in one process. */
export function withExecutionContext<T>(value: ExecutionContext, work: () => T): T {
  return context.run({ ...context.getStore(), ...value }, work);
}
export function retainWorkflow(work: Promise<unknown>): void {
  context.getStore()?.retain?.(work);
}
/** Only fixed stage names, timing, outcome and a server-generated request ID are emitted. */
export async function measureStage<T>(stage: PerformanceStage, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  let outcome: StageMeasurement['outcome'] = 'error';
  try { const value = await work(); outcome = 'ok'; return value; }
  finally {
    const current = context.getStore();
    const measurement: StageMeasurement = { stage, durationMs: Math.round((performance.now() - started) * 100) / 100, outcome, ...(current?.requestId ? { requestId: current.requestId } : {}) };
    // Observability must never turn a successful transaction into a workflow failure.
    try { if (current?.report) current.report(measurement); else logger.info(measurement, 'execution stage'); } catch { /* Timing is best effort. */ }
  }
}
