import { taskBudget } from './task-contracts.js';
import { providerOutputValidation } from './cloudflare-validation.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { providerFailureSchema, providerIdSchema, providerOperationsSchema, providerDiagnosticResultSchema, type ProviderId, type ProviderAttempt, type ProviderFailure } from '@aegis/shared';
import type { Env } from '../../config/env.js';
import { aiInputSchema, ProviderError, type AIInput, type AIProvider, type AIResult, type ProviderBudget } from './contracts.js';
import { compactInput, validateOutput, hasUnsafeOutput, geminiAdapterTransport, openAITransport, cloudflareTransport, type ProviderAdapter, type RegisteredModel, type RawCompletion } from './transports.js';

const csv = (value: string) => value.split(',').map(v => v.trim()).filter(Boolean);
const identifiers = /^[a-zA-Z0-9_./:+@-]{1,160}$/;
class PersistenceBoundary extends Error { constructor(public original: unknown) { super('Workflow persistence or authorization boundary failed'); } }
interface Circuit { state: 'closed' | 'open' | 'half_open'; failures: number; until: number; probing: boolean; epoch: number; authBlocked: boolean; lastSuccessAt: string | null; lastFailure: ProviderFailure | null; latency: number | null; fallbacks: number; structured: boolean; connectivityAt: string | null }
const freshCircuit = (): Circuit => ({ state: 'closed', failures: 0, until: 0, probing: false, epoch: 0, authBlocked: false, lastSuccessAt: null, lastFailure: null, latency: null, fallbacks: 0, structured: false, connectivityAt: null });
const mayFailover = new Set<ProviderFailure>(['AI_TIMEOUT', 'AI_NETWORK_ERROR', 'AI_RATE_LIMIT', 'AI_QUOTA_EXHAUSTED', 'AI_AUTH_ERROR', 'AI_MODEL_UNAVAILABLE', 'AI_PROVIDER_UNAVAILABLE', 'AI_INVALID_RESPONSE', 'AI_OUTPUT_VALIDATION_FAILED']);
function category(error: unknown, aborted: boolean, external: boolean): ProviderFailure {
  if (aborted) return external ? 'AI_CANCELLED' : 'AI_TIMEOUT';
  if (error instanceof z.ZodError) return 'AI_INVALID_RESPONSE';
  if (error instanceof ProviderError) {
    const parsed = providerFailureSchema.safeParse(error.code); if (parsed.success) return parsed.data;
    if (['AI_INVALID_OUTPUT', 'AI_INCOMPLETE_OUTPUT', 'AI_EMPTY_RESPONSE'].includes(error.code)) return 'AI_OUTPUT_VALIDATION_FAILED';
    if (error.code === 'AI_PROVIDER_ERROR') return 'AI_PROVIDER_UNAVAILABLE';
  }
  return 'AI_NETWORK_ERROR';
}
export class UniversalGateway implements AIProvider {
  private adapters = new Map<ProviderId, ProviderAdapter>();
  private circuits = new Map<ProviderId, Circuit>();
  private diagnosticStarts = new Map<ProviderId, number>();
  private workflowPreference = new Map<string, { provider: ProviderId; expiresAt: number }>();
  constructor(private env: Env, adapters: ProviderAdapter[], private now: () => number = Date.now, private secrets: string[] = []) { for (const adapter of adapters) this.register(adapter); }
  register(adapter: ProviderAdapter) {
    providerIdSchema.parse(adapter.id);
    if (adapter.id === 'mock' || this.adapters.has(adapter.id) || adapter.models.length > 2 || adapter.models.some(m => !identifiers.test(m.id) || /^(?:AIza|sk-|gsk_)/.test(m.id) || this.secrets.some(secret => secret.length >= 8 && m.id.includes(secret)) || m.id.split('/').some(part => part === '.' || part === '..'))) throw new Error('Invalid or duplicate provider/model registration');
    this.adapters.set(adapter.id, adapter); this.circuits.set(adapter.id, freshCircuit());
  }
  private safeIdentifier(value: string | null, max = 160) { return value && value.length <= max && /^[a-zA-Z0-9_./:+@ -]+$/.test(value) && !this.secrets.some(s => s.length >= 8 && value.includes(s)) && !/^(AIza|sk-)/.test(value) ? value : null; }
  private policy(adapter: ProviderAdapter, model: RegisteredModel | undefined, input: AIInput, capability: 'structured_academic' | 'text') {
    if (!adapter.enabled) return 'disabled';
    if (!adapter.configured) return 'not_configured';
    if (!adapter.approved) return 'not_approved';
    if (!model) return 'model_not_configured';
    if (adapter.id !== 'local' && input.dataClass !== 'synthetic' && this.env.AI_DATA_POLICY !== 'institutional_approved') return 'privacy_policy';
    if (this.env.AI_FREE_ONLY && !model.freeEligible || !model.freeEligible && !this.env.AI_ALLOW_PAID) return 'cost_policy';
    if (capability === 'structured_academic' && model.structured === 'none') return 'incompatible_capability';
    return null;
  }
  private permit(circuit: Circuit): string | null {
    if (circuit.authBlocked) return 'misconfigured_credentials';
    if (circuit.state === 'open') {
      if (this.now() < circuit.until) return 'cooldown';
      circuit.state = 'half_open';
    }
    if (circuit.state === 'half_open') { if (circuit.probing) return 'probe_in_progress'; circuit.probing = true; }
    return null;
  }
  private failure(circuit: Circuit, code: ProviderFailure, retry: number, epoch: number) {
    circuit.lastFailure = code;
    if (epoch !== circuit.epoch) return;
    circuit.failures++; circuit.probing = false;
    if (code === 'AI_AUTH_ERROR') circuit.authBlocked = true;
    if (circuit.authBlocked || circuit.state === 'half_open' || circuit.failures >= this.env.AI_CIRCUIT_THRESHOLD || ['AI_RATE_LIMIT', 'AI_QUOTA_EXHAUSTED'].includes(code)) {
      circuit.state = 'open'; circuit.until = this.now() + Math.max(this.env.AI_CIRCUIT_COOLDOWN_MS, retry); circuit.epoch++;
    }
  }
  private success(circuit: Circuit, latency: number, structured: boolean, epoch: number) {
    circuit.lastSuccessAt = new Date(this.now()).toISOString(); circuit.latency = latency; circuit.structured ||= structured;
    if (epoch === circuit.epoch) { circuit.state = 'closed'; circuit.failures = 0; circuit.until = 0; circuit.probing = false; circuit.lastFailure = null; }
  }
  async generate(raw: AIInput, signal?: AbortSignal, budget?: ProviderBudget): Promise<AIResult> { try { return await this.execute(raw, signal, budget, 'structured_academic'); } catch (error) { if (error instanceof PersistenceBoundary) throw error.original; throw error; } }
  private async execute(raw: AIInput, external: AbortSignal | undefined, budget: ProviderBudget | undefined, capability: 'structured_academic' | 'text', only?: ProviderId): Promise<AIResult> {
    const input = aiInputSchema.parse(raw), compact = compactInput(input);
    if (this.secrets.some(secret => secret.length >= 8 && JSON.stringify(compact).includes(secret))) throw new ProviderError('AI_PRIVACY_POLICY', false);
    const started = this.now(), deadline = budget?.deadlineAt ?? started + this.env.AI_WORKFLOW_TIMEOUT_MS - this.env.AI_COMPLETION_RESERVE_MS;
    const maxAttempts = Math.min(budget?.maxAttempts ?? this.env.AI_WORKFLOW_MAX_CALLS, this.env.AI_WORKFLOW_MAX_CALLS);
    const selected = only ? [only] : this.env.AI_PROVIDER === 'auto' ? csv(this.env.AI_PROVIDER_ORDER).map(name => providerIdSchema.parse(name)) : [providerIdSchema.parse(this.env.AI_PROVIDER)];
    const providers = selected.map(id => this.adapters.get(id)).filter((a): a is ProviderAdapter => !!a);
    // A later agent stage should not spend its last shared attempt retrying the
    // primary after this same workflow already validated a working alternative.
    const preferred = input.requestScope ? this.workflowPreference.get(input.requestScope) : undefined;
    if (!only && this.env.AI_PROVIDER === 'auto' && preferred && preferred.expiresAt > this.now()) providers.sort((a, b) => Number(b.id === preferred.provider) - Number(a.id === preferred.provider));
    // Independent providers' primary models come before same-provider fallback models.
    const candidates: { adapter: ProviderAdapter; model: RegisteredModel | undefined; correction?: NonNullable<ProviderError['validation']> }[] = [0, 1].flatMap(index => providers.map(adapter => ({ adapter, model: adapter.models[index] })));
    if (this.env.AI_PROVIDER !== 'auto' || only) for (let retry = 0; retry < this.env.AI_MAX_RETRIES; retry++) for (const adapter of providers) candidates.push({ adapter, model: adapter.models[0] });
    let attempts = 0, reservedOutputTokens = 0, correctionQueued = false, last: ProviderFailure | null = null;
    const totalTokens = Math.min(this.env.AI_WORKFLOW_MAX_OUTPUT_TOKENS, budget?.maxTotalOutputTokens ?? this.env.AI_WORKFLOW_MAX_OUTPUT_TOKENS);
    const usages: NonNullable<RawCompletion['usage']>[] = [];
    const emit = async (event: ProviderAttempt) => { try { await budget?.onAttempt?.(event); } catch (error) { throw new PersistenceBoundary(error); } };
    const failure = (code: ProviderFailure): ProviderError => { const error = new ProviderError(code, false); error.attempts = attempts; error.reservedOutputTokens = reservedOutputTokens; error.attemptsRecorded = !!budget?.onAttempt; return error; };
    for (const { adapter, model, correction } of candidates) {
      if (external?.aborted) throw failure('AI_CANCELLED');
      if (this.now() + this.env.AI_MIN_ATTEMPT_MS >= deadline) throw failure('AI_BUDGET_EXHAUSTED');
      const circuit = this.circuits.get(adapter.id)!;
      let reason = this.policy(adapter, model, input, capability);
      // Policy skips never acquire a half-open probe lease.
      if (!reason) reason = this.permit(circuit);
      if (reason) {
        if (model || adapter.models.length === 0) await emit({ id: randomUUID(), sequence: (budget?.attemptOffset ?? 0) + attempts, provider: adapter.id, configuredModel: model?.id ?? null, actualModel: null, upstream: null, state: 'skipped', startedAt: new Date(this.now()).toISOString(), completedAt: new Date(this.now()).toISOString(), latencyMs: null, error: null, reason, remainingAttempts: Math.max(0, maxAttempts - attempts), remainingMs: Math.max(0, deadline - this.now()), usage: null });
        continue;
      }
      if (!model) continue;
      if (attempts >= maxAttempts) { circuit.probing = false; throw failure('AI_BUDGET_EXHAUSTED'); }
      const task = taskBudget(input.purpose, adapter.id, this.env.AI_TIMEOUT_MS), outputTokens = Math.min(task.outputTokens, budget?.maxOutputTokens ?? task.outputTokens, totalTokens - reservedOutputTokens);
      if (outputTokens < 100) { circuit.probing = false; throw failure('AI_BUDGET_EXHAUSTED'); }
      const epoch = circuit.epoch, attemptStart = this.now(), controller = new AbortController(), signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal;
      const remainingMs = Math.max(0, deadline - this.now()), timeout = Math.min(task.timeoutMs, remainingMs);
      const event: ProviderAttempt = { id: randomUUID(), sequence: (budget?.attemptOffset ?? 0) + attempts + 1, provider: adapter.id, configuredModel: model.id, actualModel: null, upstream: null, state: 'started', startedAt: new Date(attemptStart).toISOString(), completedAt: null, latencyMs: null, error: null, reason: last, ...(correction ? { correction: true } : {}), outputTokenLimit: outputTokens, remainingAttempts: maxAttempts - attempts - 1, remainingMs, usage: null };
      try { await emit(event); } catch (error) { circuit.probing = false; throw error; }
      if (external?.aborted || this.now() + this.env.AI_MIN_ATTEMPT_MS >= deadline) { circuit.probing = false; throw failure(external?.aborted ? 'AI_CANCELLED' : 'AI_BUDGET_EXHAUSTED'); }
      attempts++; reservedOutputTokens += outputTokens;
      let timer: ReturnType<typeof setTimeout> | undefined, abort: (() => void) | undefined, completion: RawCompletion | undefined;
      try {
        const pending = adapter.complete({ model, input, signal, maxOutputTokens: outputTokens, capability, ...(correction ? { correction } : {}) });
        const boundary = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new ProviderError('AI_TIMEOUT', true)); }, Math.max(1, timeout));
          abort = () => reject(new ProviderError('AI_CANCELLED', false)); external?.addEventListener('abort', abort, { once: true }); if (external?.aborted) abort();
        });
        completion = await Promise.race([pending, boundary]);
        if (signal.aborted) throw new ProviderError('AI_CANCELLED', false);
        if (this.now() >= deadline) throw new ProviderError('AI_BUDGET_EXHAUSTED', false);
        // Registry and fixed request constraints, not provider-returned text, govern cost/routing.
        if (adapter.id === 'openrouter') {
          if (completion.actualModel && completion.actualModel.replace(/:free$/, '') !== model.id.replace(/:free$/, '')) throw new ProviderError('AI_COST_POLICY', false);
          const allowed = csv(this.env.OPENROUTER_UPSTREAM_ALLOWLIST).map(v => v.toLowerCase());
          if (completion.upstream && !allowed.includes(completion.upstream.toLowerCase())) throw new ProviderError('AI_PRIVACY_POLICY', false);
        }
        const rawText = JSON.stringify(completion.output) ?? '';
        if (hasUnsafeOutput(completion.output) || this.secrets.some(secret => secret.length >= 8 && rawText.includes(secret))) {
          const unsafe = new ProviderError('AI_SAFETY_BLOCKED', false); unsafe.validation = { stage: 'safety', issues: [{ path: '$', code: 'unsafe_output' }] }; throw unsafe;
        }
        const actualModel = this.safeIdentifier(completion.actualModel);
        const output = capability === 'structured_academic' ? validateOutput(completion.output, input) : validateOutput({ summary: z.string().trim().min(1).max(2000).parse(completion.output), evidenceIds: [], uncertainty: 'insufficient_data', recommendations: [], requiresHumanApproval: true }, { ...input, evidence: [] });
        const latency = Math.max(0, this.now() - attemptStart);
        await emit({ ...event, actualModel, upstream: this.safeIdentifier(completion.upstream, 100), state: 'succeeded', error: null, reason: null, fallbackReason: last, completedAt: new Date(this.now()).toISOString(), latencyMs: latency, remainingMs: Math.max(0, deadline - this.now()), usage: completion.usage, upstreamStatus: completion.httpStatus ?? null });
        this.success(circuit, latency, capability === 'structured_academic', epoch); if (last) circuit.fallbacks++;
        if (input.requestScope && !only) {
          for (const [key, value] of this.workflowPreference) if (value.expiresAt <= this.now()) this.workflowPreference.delete(key);
          if (this.workflowPreference.size >= 256) { const oldest = this.workflowPreference.keys().next().value; if (oldest !== undefined) this.workflowPreference.delete(oldest); }
          this.workflowPreference.set(input.requestScope, { provider: adapter.id, expiresAt: deadline + this.env.AI_COMPLETION_RESERVE_MS });
        }
        if (completion.usage) usages.push(completion.usage);
        const sum = (key: keyof NonNullable<RawCompletion['usage']>) => { const values = usages.map(u => u[key]).filter((v): v is number => v !== null); return values.length ? values.reduce((n, v) => n + v, 0) : null; };
        return { mode: adapter.id, model: actualModel ?? model.id, output, metrics: { durationMs: this.now() - started, attempts, attemptsRecorded: !!budget?.onAttempt, reservedOutputTokens, usage: { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens') } } };
      } catch (error) {
        if (error instanceof PersistenceBoundary) { circuit.probing = false; throw error; }
        const code = category(error, signal.aborted, !!external?.aborted); last = code;
        const metadata = completion ?? (error instanceof ProviderError ? error.responseMetadata : undefined);
        if (metadata?.usage) usages.push(metadata.usage);
        const validation = ['cloudflare', 'groq'].includes(adapter.id) ? (error instanceof ProviderError ? error.validation : undefined) ?? (completion && capability === 'structured_academic' && code === 'AI_OUTPUT_VALIDATION_FAILED' ? providerOutputValidation(completion.output, input) : undefined) : undefined;
        await emit({ ...event, actualModel: this.safeIdentifier(metadata?.actualModel ?? null), upstream: this.safeIdentifier(metadata?.upstream ?? null, 100), state: 'failed', completedAt: new Date(this.now()).toISOString(), latencyMs: Math.max(0, this.now() - attemptStart), error: code, ...(validation ? { validation } : {}), remainingMs: Math.max(0, deadline - this.now()), usage: metadata?.usage ?? null, upstreamStatus: metadata?.httpStatus ?? (error instanceof ProviderError ? error.upstreamStatus ?? null : null), errorOrigin: error instanceof ProviderError && error.errorOrigin ? error.errorOrigin : completion ? 'validation' : 'transport', retryAfterMs: error instanceof ProviderError ? error.retryAfterMs : 0 });
        if (validation?.stage === 'safety' || validation?.stage === 'refusal') { circuit.probing = false; throw failure('AI_SAFETY_BLOCKED'); }
        const taskFailure = code === 'AI_OUTPUT_VALIDATION_FAILED' || code === 'AI_INVALID_RESPONSE' && validation !== undefined && ['json', 'truncation'].includes(validation.stage);
        if (mayFailover.has(code) && !taskFailure) this.failure(circuit, code, error instanceof ProviderError ? error.retryAfterMs : 0, epoch); else { circuit.probing = false; circuit.lastFailure = code; }
        if (!correctionQueued && validation && ['contract', 'json', 'truncation'].includes(validation.stage) && mayFailover.has(code) && attempts < maxAttempts && totalTokens - reservedOutputTokens >= 100 && this.now() + this.env.AI_MIN_ATTEMPT_MS < deadline) {
          candidates.push({ adapter, model, correction: validation }); correctionQueued = true;
        }
        if (!mayFailover.has(code)) throw failure(code);
      } finally { clearTimeout(timer); if (abort) external?.removeEventListener('abort', abort); controller.abort(); }
    }
    throw failure('AI_ALL_PROVIDERS_UNAVAILABLE');
  }
  describe() {
    return providerOperationsSchema.parse({ measuredAt: new Date(this.now()).toISOString(), selection: this.env.AI_PROVIDER, priority: csv(this.env.AI_PROVIDER_ORDER), freeOnly: this.env.AI_FREE_ONLY, dataPolicy: this.env.AI_DATA_POLICY, healthScope: 'process_local', taskBudgets: ['diagnostic', 'practice', 'evaluate', 'recovery', 'intervention'].map(purpose => ({ purpose, groqTimeoutMs: taskBudget(aiInputSchema.shape.purpose.unwrap().parse(purpose), 'groq', this.env.AI_TIMEOUT_MS).timeoutMs, cloudflareTimeoutMs: taskBudget(aiInputSchema.shape.purpose.unwrap().parse(purpose), 'cloudflare', this.env.AI_TIMEOUT_MS).timeoutMs, outputTokens: taskBudget(aiInputSchema.shape.purpose.unwrap().parse(purpose), 'groq', this.env.AI_TIMEOUT_MS).outputTokens })), limits: { maxAttempts: this.env.AI_WORKFLOW_MAX_CALLS, attemptTimeoutMs: this.env.AI_TIMEOUT_MS, workflowTimeoutMs: this.env.AI_WORKFLOW_TIMEOUT_MS, circuitThreshold: this.env.AI_CIRCUIT_THRESHOLD, circuitCooldownMs: this.env.AI_CIRCUIT_COOLDOWN_MS }, providers: [...this.adapters.values()].map(adapter => {
      const c = this.circuits.get(adapter.id)!;
      const state = !adapter.configured ? 'not_configured' : !adapter.enabled || !adapter.approved || !adapter.models.some(m => (!this.env.AI_FREE_ONLY && this.env.AI_ALLOW_PAID || m.freeEligible) && m.structured !== 'none') ? 'disabled' : c.authBlocked ? 'unavailable' : c.state === 'half_open' ? 'recovering' : c.lastFailure === 'AI_RATE_LIMIT' && this.now() < c.until ? 'rate_limited' : c.lastFailure === 'AI_QUOTA_EXHAUSTED' && this.now() < c.until ? 'quota_exhausted' : c.state === 'open' ? 'circuit_open' : c.lastFailure ? 'degraded' : c.lastSuccessAt && this.now() - Date.parse(c.lastSuccessAt) < 300000 ? 'healthy' : 'configured_untested';
      const diagnosticStart = this.diagnosticStarts.get(adapter.id);
      return { probeEligible: !c.authBlocked && !c.probing && (c.state !== 'open' || this.now() >= c.until), diagnosticRetryAt: diagnosticStart !== undefined && diagnosticStart + 30000 > this.now() ? new Date(diagnosticStart + 30000).toISOString() : null, id: adapter.id, configured: adapter.configured, enabled: adapter.enabled, approved: adapter.approved, models: adapter.models, missing: adapter.missing, state, circuit: c.state, failures: c.failures, fallbackCount: c.fallbacks, lastSuccessAt: c.lastSuccessAt, lastFailure: c.lastFailure, lastLatencyMs: c.latency, cooldownUntil: c.until ? new Date(c.until).toISOString() : null, structuredVerified: c.structured, connectivityAt: c.connectivityAt, limitations: ['Health and recovery-probe locks are process-local; workflow admission remains shared in Firestore.', 'Configured capabilities and cost confirmations require operator verification. Connectivity is not inference.', ...(adapter.id === 'openrouter' ? ['Different models can share upstream infrastructure; only one approved upstream is requested.'] : [])] };
    }), limitations: ['No background provider polling.', 'No live billing guarantee: free-tier account/model confirmation is required for APIs without zero-price request controls.', 'No institutional external processing without server-approved data policy.', 'Successful health observations expire after five minutes.'] });
  }
  async diagnose(command: Parameters<NonNullable<AIProvider['diagnose']>>[0], signal?: AbortSignal) {
    const at = new Date(this.now()).toISOString(), adapter = this.adapters.get(command.provider), started = this.now();
    const base = { provider: command.provider, kind: command.kind, at, actualModel: null, upstreamStatus: null, transportAttempts: 0, retryAfterMs: 0 };
    if (!adapter?.configured || !adapter.enabled || !adapter.approved) return providerDiagnosticResultSchema.parse({ ...base, success: false, latencyMs: null, error: 'AI_ALL_PROVIDERS_UNAVAILABLE', errorOrigin: 'policy', message: 'Provider is not configured, enabled and approved. No provider request was dispatched.' });
    const previous = this.diagnosticStarts.get(command.provider);
    if (previous !== undefined && this.now() - previous < 30000) {
      const retryAfterMs = Math.max(0, previous + 30000 - this.now());
      return providerDiagnosticResultSchema.parse({ ...base, success: false, latencyMs: null, error: 'AI_DIAGNOSTIC_COOLDOWN', errorOrigin: 'internal', retryAfterMs, message: `AEGIS diagnostic cooldown: wait ${Math.ceil(retryAfterMs / 1000)} seconds before a new check. No provider request was dispatched; this is not an upstream HTTP 429. Academic workflows use separate admission.` });
    }
    this.diagnosticStarts.set(command.provider, this.now());
    const traces: ProviderAttempt[] = [];
    let transportAttempts = 0;
    try {
      if (command.kind === 'connectivity') {
        const controller = new AbortController(), combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        let timer: ReturnType<typeof setTimeout> | undefined;
        transportAttempts = 1;
        try { await Promise.race([adapter.connectivity(combined), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ProviderError('AI_TIMEOUT', true)); }, Math.min(5000, Math.max(100, this.env.REQUEST_TIMEOUT_MS - 1500))); })]); }
        finally { clearTimeout(timer); controller.abort(); }
        this.circuits.get(command.provider)!.connectivityAt = at;
        return providerDiagnosticResultSchema.parse({ ...base, success: true, transportAttempts, latencyMs: this.now() - started, error: null, message: 'HTTP connectivity succeeded. This does not verify model availability or generation.' });
      }
      const response = await this.execute({ institutionId: 'synthetic-diagnostic', subjectRef: 'synthetic-diagnostic', dataClass: 'synthetic', purpose: 'diagnostic', evidence: [] }, signal, { maxAttempts: 1, maxOutputTokens: command.kind === 'structured' ? 1000 : 256, deadlineAt: this.now() + Math.min(10000, Math.max(100, this.env.REQUEST_TIMEOUT_MS - 1500)), onAttempt: async attempt => { traces.push(attempt); if (attempt.state === 'started') transportAttempts++; } }, command.kind === 'structured' ? 'structured_academic' : 'text', command.provider);
      return providerDiagnosticResultSchema.parse({ ...base, success: true, latencyMs: this.now() - started, error: null, transportAttempts, upstreamStatus: traces.filter(trace => trace.state === 'succeeded').at(-1)?.upstreamStatus ?? null, message: command.kind === 'structured' ? 'Synthetic generation and strict AEGIS output validation succeeded.' : 'Synthetic text generation succeeded; structured compatibility remains separate.', actualModel: response.model });
    } catch (error) {
      const failed = traces.filter(trace => trace.state === 'failed').at(-1), skipped = traces.find(trace => trace.state === 'skipped');
      let code = category(error, false, !!signal?.aborted);
      let errorOrigin = failed?.errorOrigin ?? (error instanceof ProviderError ? error.errorOrigin : undefined) ?? (transportAttempts ? 'transport' : 'policy');
      // A diagnostic permits one transport. Exhausting that attempt must retain
      // its actual failure rather than turn HTTP 503/429 into a budget error.
      if (['AI_ALL_PROVIDERS_UNAVAILABLE', 'AI_BUDGET_EXHAUSTED'].includes(code) && transportAttempts > 0 && failed?.error) code = failed.error;
      if (code === 'AI_ALL_PROVIDERS_UNAVAILABLE' && transportAttempts === 0) {
        if (['cooldown', 'probe_in_progress'].includes(skipped?.reason ?? '')) { code = 'AI_CIRCUIT_OPEN'; errorOrigin = 'circuit'; }
        else if (skipped?.reason === 'misconfigured_credentials') { code = 'AI_AUTH_ERROR'; errorOrigin = 'circuit'; }
        else if (skipped?.reason === 'privacy_policy') code = 'AI_PRIVACY_POLICY';
        else if (skipped?.reason === 'cost_policy') code = 'AI_COST_POLICY';
      }
      const upstreamStatus = failed?.upstreamStatus ?? (error instanceof ProviderError ? error.upstreamStatus ?? null : null);
      const retryAfterMs = code === 'AI_CIRCUIT_OPEN' ? Math.max(0, (this.circuits.get(command.provider)?.until ?? 0) - this.now()) : failed?.retryAfterMs ?? (error instanceof ProviderError ? error.retryAfterMs : 0);
      const message = transportAttempts === 0 ? code === 'AI_AUTH_ERROR' ? 'No provider request was dispatched. Credentials remain quarantined after an earlier authentication failure; an operator must review server credentials/configuration. Cooldown expiry alone cannot clear this protection.' : `No provider request was dispatched. Routing blocked: ${code}. Review approval, cost/capability policy or circuit cooldown; a successful diagnostic is not required for workflow eligibility.` : upstreamStatus ? `Provider returned HTTP ${upstreamStatus} (${code}). ${upstreamStatus === 429 ? 'Honor the provider cooldown before retrying.' : upstreamStatus >= 500 ? 'Provider service unavailable; another approved route may be used by auto workflows.' : 'Review the provider status and request configuration.'}` : `The provider transport did not complete (${code}). Check connectivity, timeout and structured-response compatibility. No raw error body is exposed.`;
      return providerDiagnosticResultSchema.parse({ ...base, success: false, latencyMs: Math.max(0, this.now() - started), error: code, errorOrigin, transportAttempts, upstreamStatus, retryAfterMs, message, ...(failed?.validation ? { validation: failed.validation } : {}) });
    }
  }

}

export function createGateway(env: Env, overrides: Partial<Record<ProviderId, Pick<ProviderAdapter, 'complete' | 'connectivity'>>> = {}): UniversalGateway {
  const approved = new Set(csv(env.AI_PROVIDER_ALLOWLIST)), freeModels = new Set(csv(env.AI_FREE_MODELS)), confirmed = new Set(csv(env.AI_FREE_TIER_CONFIRMED)), schemas = new Set(csv(env.AI_JSON_SCHEMA_MODELS)), objects = new Set(csv(env.AI_JSON_OBJECT_MODELS));
  const model = (provider: ProviderId, id: string): RegisteredModel => ({ id, structured: schemas.has(`${provider}:${id}`) || provider === 'gemini' ? 'json_schema' : objects.has(`${provider}:${id}`) ? 'json_object' : 'none', freeEligible: provider === 'local' || provider === 'openrouter' ? provider === 'local' || id.endsWith(':free') && csv(env.OPENROUTER_MODEL_ALLOWLIST).includes(id) : !['deepseek', 'xai'].includes(provider) && freeModels.has(`${provider}:${id}`) && confirmed.has(provider) });
  const build = (id: ProviderId, fields: [string, string | undefined][], ids: (string | undefined)[], transport: Pick<ProviderAdapter, 'complete' | 'connectivity'>, enabled = true): ProviderAdapter => ({ id, enabled, approved: approved.has(id), configured: fields.every(([, value]) => !!value?.trim()) && !!ids[0]?.trim(), missing: [...fields.filter(([, value]) => !value?.trim()).map(([key]) => key), ...(!ids[0]?.trim() ? ['MODEL'] : [])], models: [...new Set(ids.filter((id): id is string => !!id?.trim()))].map(value => model(id, value)), ...transport, ...overrides[id] });
  const adapters: ProviderAdapter[] = [
    build('gemini', [['GEMINI_API_KEY', env.GEMINI_API_KEY]], [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL], geminiAdapterTransport(env.GEMINI_API_KEY ?? '')),
    build('groq', [['GROQ_API_KEY', env.GROQ_API_KEY]], [env.GROQ_MODEL, env.GROQ_FALLBACK_MODEL], openAITransport({ provider: 'groq', baseURL: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY })),
    build('openrouter', [['OPENROUTER_API_KEY', env.OPENROUTER_API_KEY], ['OPENROUTER_UPSTREAM_ALLOWLIST', env.OPENROUTER_UPSTREAM_ALLOWLIST]], [env.OPENROUTER_MODEL, env.OPENROUTER_FALLBACK_MODEL].filter(id => !!id && csv(env.OPENROUTER_MODEL_ALLOWLIST).includes(id) && (!(env.AI_FREE_ONLY || env.OPENROUTER_FREE_ONLY) || id.endsWith(':free'))), openAITransport({ provider: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY, upstream: csv(env.OPENROUTER_UPSTREAM_ALLOWLIST)[0], freeOnly: env.AI_FREE_ONLY || env.OPENROUTER_FREE_ONLY })),
    build('local', [], [env.LOCAL_AI_MODEL], openAITransport({ provider: 'local', baseURL: env.LOCAL_AI_BASE_URL.replace(/\/$/, ''), key: env.LOCAL_AI_API_KEY }), env.LOCAL_AI_ENABLED),
    build('cloudflare', [['CLOUDFLARE_ACCOUNT_ID', env.CLOUDFLARE_ACCOUNT_ID], ['CLOUDFLARE_API_TOKEN', env.CLOUDFLARE_API_TOKEN]], [env.CLOUDFLARE_AI_MODEL], cloudflareTransport(env.CLOUDFLARE_ACCOUNT_ID ?? '', env.CLOUDFLARE_API_TOKEN ?? '')),
    build('deepseek', [['DEEPSEEK_API_KEY', env.DEEPSEEK_API_KEY]], [env.DEEPSEEK_MODEL], openAITransport({ provider: 'deepseek', baseURL: 'https://api.deepseek.com', key: env.DEEPSEEK_API_KEY }), env.DEEPSEEK_ENABLED),
    build('xai', [['XAI_API_KEY', env.XAI_API_KEY]], [env.XAI_MODEL], openAITransport({ provider: 'xai', baseURL: 'https://api.x.ai/v1', key: env.XAI_API_KEY }), env.XAI_ENABLED),
  ];
  return new UniversalGateway(env, adapters, Date.now, [env.GEMINI_API_KEY, env.GROQ_API_KEY, env.OPENROUTER_API_KEY, env.CLOUDFLARE_API_TOKEN, env.DEEPSEEK_API_KEY, env.XAI_API_KEY, env.LOCAL_AI_API_KEY].filter((v): v is string => !!v));
}
