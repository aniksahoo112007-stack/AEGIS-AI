import { institutionGovernance, recordSynthetic, authorizeWorkflowEvidence, assertDataClass } from '../services/institution-governance.js';
import { toolInputFailure, ToolInputValidationError } from '../agents/tool-validation.js';
import { createHash } from 'node:crypto';
import { measureStage, retainWorkflow } from '../utils/execution-context.js';
import { z } from 'zod';
import { practiceHistorySchema, practiceHistoryQuerySchema, practiceAssessmentDraftSchema, toolInputValidationSchema, agentOutputSchema, providerIdSchema, providerFailureSchema, providerOperationsSchema, providerDiagnosticRequestSchema, providerDiagnosticResultSchema, workflowStartSchema, workflowRunSchema, workflowDetailSchema, workflowPageSchema, workflowEventSchema, workflowResultSchema, proposalSchema, proposalPageSchema, workflowDecisionSchema, practicePublicSchema, practiceSubmitSchema, agentOperationsSchema, workflowEvidenceGroupSchema, agentConfigurationSchema, pageQuerySchema, attendanceMetrics, type WorkflowStart, type WorkflowRun, type twinResponseSchema, type AgentOutput } from '@aegis/shared';
import type { AcademicReader, AcademicStore, AcademicTransaction } from './academic-store.js';
import type { Principal } from '../middleware/auth.js';
import type { WriteContext } from './command-center.js';
import type { Env } from '../config/env.js';
import type { AIProvider, AIResult } from '../services/ai/provider.js';
import { ProviderError, createAIProvider } from '../services/ai/provider.js';
import { executeAgentTool, agentToolRegistry, type AgentToolContext } from '../agents/tools.js';
import { ApiError } from '../utils/errors.js';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const hash = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const eq = (field: string, value: string) => ({ field, op: '==' as const, value });
const active = (status: WorkflowRun['status']) => status === 'queued' || status === 'running';
const denied = () => new ApiError(403, 'AI_SCOPE_DENIED', 'This workflow is unavailable in your current academic scope.');
const changed = () => new ApiError(409, 'AI_EVIDENCE_CHANGED', 'Academic evidence or permissions changed. Start a fresh workflow after reviewing current records.');
function record(value: unknown): Record<string, unknown> { const decoded: unknown = JSON.parse(JSON.stringify(value)); return z.record(z.string(), z.unknown()).parse(decoded); }
export interface WorkflowAccess { institutionId: string; studentId: string; classroomId: string | null; subjectId: string | null; subjectIds: string[]; guards: { path: string; stamp: string }[] }
interface Dependencies {
  authorize(reader: AcademicReader, actor: Principal, roles: readonly Principal['role'][]): Promise<string>;
  access(reader: AcademicReader, actor: Principal, command: WorkflowStart): Promise<WorkflowAccess>;
  twin(actor: Principal, selection?: WorkflowStart['selection']): Promise<z.infer<typeof twinResponseSchema>>;
}
const runRecordSchema = workflowRunSchema.extend({
  synthetic: z.boolean().optional(),
  institutionId: id, ownerId: id, studentId: id, requestId: z.string().max(128).optional(), command: workflowStartSchema, requestHash: z.string(), dedupeKey: z.string(),
  access: z.object({ institutionId: id, studentId: id, classroomId: id.nullable(), subjectId: id.nullable(), subjectIds: z.array(id).max(100), guards: z.array(z.object({ path: z.string(), stamp: z.string() })).max(12) }),
});
type RunRecord = z.infer<typeof runRecordSchema>;
const proposalRecordSchema = proposalSchema.extend({ synthetic: z.boolean().optional(), institutionId: id, ownerId: id, evidenceFingerprint: z.string(), command: workflowStartSchema, access: runRecordSchema.shape.access });
const practiceRecordSchema = z.object({ synthetic: z.boolean().optional(), id, runId: id, institutionId: id, ownerId: id, studentId: id, topic: z.string(), difficulty: z.string(), questions: z.array(z.object({ id, prompt: z.string() })).min(1).max(3), providerMode: providerIdSchema, submitted: z.boolean(), createdAt: z.string(), evidenceFingerprint: z.string(), command: workflowStartSchema, access: runRecordSchema.shape.access });
const leaseSchema = z.object({ runId: id, expiresAt: z.number() });
const budgetSchema = z.object({ leases: z.array(leaseSchema).max(20).default([]), starts: z.array(z.number()).max(20).default([]) });
const recoverableEvaluation = new Set(['AI_TIMEOUT', 'AI_NETWORK_ERROR', 'AI_PROVIDER_UNAVAILABLE', 'AI_ALL_PROVIDERS_UNAVAILABLE', 'AI_OUTPUT_VALIDATION_FAILED', 'AI_INVALID_OUTPUT', 'AI_BUDGET_EXHAUSTED', 'AI_WORKFLOW_EXPIRED']);
const canRecoverEvaluation = (run: WorkflowRun) => recoverableEvaluation.has(run.error?.code ?? '') && !run.providerAttempts.some(attempt => attempt.state === 'failed' && (['AI_AUTH_ERROR', 'AI_PERMISSION_DENIED', 'AI_PRIVACY_POLICY', 'AI_COST_POLICY', 'AI_SAFETY_BLOCKED'].includes(attempt.error ?? '') || attempt.validation?.stage === 'safety' || attempt.validation?.stage === 'refusal') || attempt.state === 'skipped' && ['privacy_policy', 'cost_policy', 'not_approved', 'misconfigured_credentials'].includes(attempt.reason ?? ''));
const zeroUsage = { reservedOutputTokens: 0, tools: 0, modelRequests: 0, modelAttempts: 0, reservedAttempts: 0, reportedInputTokens: null, reportedOutputTokens: null, reportedTotalTokens: null, usageComplete: true, durationMs: null };
export class WorkflowRepository {
  private jobs = new Map<string, Promise<void>>();
  private controllers = new Map<string, AbortController>();
  constructor(private store: AcademicStore, private env: Env, private provider: AIProvider, private dependencies: Dependencies) {}
  private enabled() { return this.env.AI_WORKFLOWS_ENABLED !== false && (this.env.NODE_ENV !== 'production' || this.env.AI_WORKFLOWS_ENABLED === true); }
  private fingerprint(twin: z.infer<typeof twinResponseSchema>, command: WorkflowStart) {
    const snapshot = twin.snapshot, allowed = (subjectId: string) => !command.subjectId || subjectId === command.subjectId;
    return hash(snapshot.engineVersion, twin.policy, snapshot.incomplete,
      snapshot.subjects.filter(s => allowed(s.id)), snapshot.attendanceEvidence.filter(r => allowed(r.subjectId)), snapshot.topicMastery.filter(t => allowed(t.subjectId)),
      snapshot.signals.filter(s => allowed(s.subjectId)).map(s => ({ key: s.key, observed: s.observed, threshold: s.threshold, evidenceIds: s.evidenceIds, policyVersion: s.policyVersion })),
      snapshot.goals.filter(g => !g.subjectId || allowed(g.subjectId)));
  }
  private async load(actor: Principal, runId: string, reader: AcademicReader = this.store) {
    runId = id.parse(runId);
    const institutionId = await this.dependencies.authorize(reader, actor, ['student', 'faculty']);
    const row = await reader.get(`agentWorkflowRuns/${runId}`);
    if (!row || row.data.institutionId !== institutionId || row.data.ownerId !== actor.uid) throw denied();
    const run = runRecordSchema.parse(row.data);
    const access = await this.dependencies.access(reader, actor, run.command);
    if (run.access.subjectIds.some(subject => !access.subjectIds.includes(subject))) throw denied();
    return run;
  }
  private groups(twin: z.infer<typeof twinResponseSchema>, command: WorkflowStart) {
    const snapshot = twin.snapshot, groups: z.infer<typeof workflowEvidenceGroupSchema>[] = [];
    const attendance = snapshot.attendanceEvidence.filter(r => !command.subjectId || r.subjectId === command.subjectId), conducted = attendance.filter(r => r.status !== 'excused');
    if (conducted.length) groups.push({ id: 'e001', metric: 'attendancePercent', kind: 'attendance', value: attendance.filter(r => r.status === 'present').length / conducted.length * 100, sourceIds: attendance.map(r => r.id), label: 'Recorded attendance; excused classes excluded' });
    for (const [index, subject] of snapshot.subjects.filter(s => !command.subjectId || s.id === command.subjectId).entries()) {
      const subjectAlias = `s${String(index + 1).padStart(3, '0')}`;
      if (subject.performance !== null && groups.length < 40) groups.push({ id: `e${String(groups.length + 1).padStart(3, '0')}`, metric: 'scorePercent', kind: 'subject_performance', subjectAlias, value: subject.performance, sourceIds: subject.assessmentHistory.map(r => r.id), label: `${subject.name}: weighted graded marks`.slice(0, 160) });
      for (const assessment of subject.assessmentHistory.slice(-8)) {
        if (groups.length >= 40) break;
        groups.push({ id: `e${String(groups.length + 1).padStart(3, '0')}`, metric: 'scorePercent', kind: 'assessment', subjectAlias, observedAt: assessment.at, value: assessment.percentage, sourceIds: [assessment.id], label: `${subject.name}: recorded assessment result`.slice(0, 160) });
      }
    }
    for (const topic of snapshot.topicMastery.filter(t => t.percentage !== null && (!command.subjectId || t.subjectId === command.subjectId)).slice(0, 8)) {
      if (topic.percentage !== null && groups.length < 50) groups.push({ id: `e${String(groups.length + 1).padStart(3, '0')}`, metric: 'topicMastery', kind: 'topic_mastery', value: topic.percentage, sourceIds: topic.evidenceIds, label: `Existing recorded topic estimate: ${topic.title}`.slice(0, 160) });
    }
    return z.array(workflowEvidenceGroupSchema).max(50).parse(groups);
  }
  async start(actor: Principal, input: WorkflowStart, context: WriteContext, recovery?: { previousRunId: string }) {
    if (!this.enabled()) throw new ApiError(503, 'AI_WORKFLOWS_DISABLED', 'Agent workflows are disabled for this deployment.');
    const command = workflowStartSchema.parse(input), access = await measureStage('authorization', () => this.dependencies.access(this.store, actor, command));
    const [studentProfile, classroom] = await Promise.all([this.store.get(`users/${access.studentId}`), access.classroomId ? this.store.get(`classrooms/${access.classroomId}`) : Promise.resolve(null)]);
    const scope: { student: string; classroom: string | null; subject: string | null } = { student: z.string().max(100).parse(studentProfile?.data.displayName), classroom: classroom ? z.string().max(100).parse(classroom.data.name) : null, subject: null };
    if (actor.role === 'faculty' && ['practice', 'practice_evaluation', 'recovery_plan'].includes(command.workflow)) throw denied();
    if (actor.role !== 'faculty' && command.workflow === 'faculty_support') throw denied();
    const twin = await measureStage('evidence_retrieval', () => this.dependencies.twin(actor, command.selection));
    twin.fingerprint = this.fingerprint(twin, command);
    if (command.subjectId && !twin.snapshot.subjects.some(s => s.id === command.subjectId)) throw denied();
    scope.subject = twin.snapshot.subjects.find(s => s.id === command.subjectId)?.name ?? null;
    if (command.subjectId) {
      const attendanceEvidence = twin.snapshot.attendanceEvidence.filter(r => r.subjectId === command.subjectId);
      twin.snapshot = { ...twin.snapshot, attendanceEvidence, attendance: attendanceMetrics(attendanceEvidence), subjects: twin.snapshot.subjects.filter(s => s.id === command.subjectId), goals: twin.snapshot.goals.filter(g => !g.subjectId || g.subjectId === command.subjectId), signals: twin.snapshot.signals.filter(s => s.subjectId === command.subjectId), topicMastery: twin.snapshot.topicMastery.filter(t => t.subjectId === command.subjectId), supportIndex: null, category: 'insufficient_evidence', components: { attendance: null, performance: null, completion: null }, limitations: [...twin.snapshot.limitations, 'This workflow uses the selected subject; the overall support index is not reused as a subject score.'] };
    }
    if (command.workflow === 'practice_evaluation') {
      const practice = await this.practiceRecord(actor, command.practiceId!);
      if (practice.evidenceFingerprint !== twin.fingerprint) throw changed();
      const ids = practice.questions.map(q => q.id), answers = command.responses ?? [];
      if (ids.length !== answers.length || ids.some(key => answers.filter(a => a.questionId === key).length !== 1)) throw new ApiError(400, 'AI_PRACTICE_ANSWERS', 'Submit exactly one response for every question.');
    }
    const { operationId: _operationId, ...request } = command;
    const requestHash = hash(request), operationKey = hash(access.institutionId, actor.uid, command.operationId), dedupeKey = hash(access.institutionId, actor.uid, requestHash, twin.fingerprint);
    const now = Date.now(), at = new Date(now).toISOString(), runId = `r-${String(now)}-${operationKey.slice(0, 36)}`, expiresAt = now + this.env.AI_WORKFLOW_TIMEOUT_MS + 5000;
    const queued = await this.store.transaction(async tx => {
      const checked = await this.dependencies.access(tx, actor, command);
      if (JSON.stringify(checked.guards) !== JSON.stringify(access.guards)) throw changed();
      const previous = await tx.get(`agentWorkflowIdempotency/${operationKey}`);
      if (previous) {
        if (previous.data.requestHash !== requestHash) throw new ApiError(409, 'AI_OPERATION_CONFLICT', 'This operation ID belongs to a different request.');
        const run = await tx.get(`agentWorkflowRuns/${id.parse(previous.data.runId)}`);
        if (!run) throw changed();
        const prior = runRecordSchema.parse(run.data);
        if (prior.ownerId !== actor.uid || prior.institutionId !== access.institutionId || prior.access.subjectIds.some(subject => !access.subjectIds.includes(subject))) throw denied();
        return { run: prior, fresh: false };
      }
      let recoveredAttempt: Record<string, unknown> | null = null;
      let evaluationRuns: string[] = [];
      if (command.workflow === 'practice_evaluation') {
        await this.practiceRecord(actor, command.practiceId!, tx);
        const attempt = await tx.get(`agentPracticeAttempts/${command.practiceId}`);
        if (attempt) {
          if (attempt.data.ownerId !== actor.uid || attempt.data.institutionId !== access.institutionId || attempt.data.practiceId !== command.practiceId) throw denied();
          if (attempt.data.responseHash !== hash(command.responses)) throw new ApiError(409, 'AI_PRACTICE_SUBMITTED', 'This assessment already has an immutable submission. Review the saved responses.');
          const existingRun = await tx.get(`agentWorkflowRuns/${id.parse(attempt.data.runId)}`);
          if (!existingRun) throw changed();
          const prior = runRecordSchema.parse(existingRun.data);
          if (prior.ownerId !== actor.uid || prior.institutionId !== access.institutionId || prior.command.practiceId !== command.practiceId) throw denied();
          if (!recovery || recovery.previousRunId !== prior.id || active(prior.status) || prior.status === 'completed' || attempt.data.status === 'completed') {
            if (recovery) tx.create(`agentWorkflowIdempotency/${operationKey}`, { institutionId: access.institutionId, actorId: actor.uid, requestHash, runId: prior.id, createdAt: new Date(now).toISOString() });
            return { run: prior, fresh: false };
          }
          if (!['failed', 'expired'].includes(prior.status) || !canRecoverEvaluation(prior)) throw new ApiError(409, 'AI_EVALUATION_NOT_RECOVERABLE', 'This evaluation cannot be retried safely. Saved answers remain available; generate new practice or request support.');
          evaluationRuns = z.array(id).min(1).max(3).parse(attempt.data.evaluationRuns ?? [prior.id]);
          if (evaluationRuns.length >= 3) throw new ApiError(409, 'AI_EVALUATION_RETRY_LIMIT', 'The two explicit evaluation retries are exhausted. Saved responses remain available.');
          recoveredAttempt = attempt.data;
        }
      }
      const existing = await tx.get(`agentActiveRequests/${dedupeKey}`);
      if (existing && Number(existing.data.expiresAt) > now) {
        const row = await tx.get(`agentWorkflowRuns/${id.parse(existing.data.runId)}`);
        if (row && active(workflowRunSchema.parse(row.data).status)) return { run: runRecordSchema.parse(row.data), fresh: false };
      }
      const userKey = hash(access.institutionId, actor.uid), userRow = await tx.get(`agentExecutionBudgets/${userKey}`), globalRow = await tx.get('agentExecutionBudgets/global');
      const user = budgetSchema.parse(userRow?.data ?? {}), global = budgetSchema.parse(globalRow?.data ?? {});
      const userLeases = user.leases.filter(l => l.expiresAt > now), globalLeases = global.leases.filter(l => l.expiresAt > now), starts = user.starts.filter(t => t > now - 60000);
      if (userLeases.length >= 2 || globalLeases.length >= this.env.AI_WORKFLOW_CONCURRENCY) throw new ApiError(429, 'AI_BUSY', 'The active workflow limit has been reached. Retry after an existing run finishes.');
      if (starts.length >= this.env.AI_WORKFLOW_REQUESTS_PER_MINUTE) throw new ApiError(429, 'AI_RATE_LIMITED', 'The workflow request budget is exhausted. Wait one minute before starting another run.');
      const evidenceGroups = this.groups(twin, command);
      const run = runRecordSchema.parse({ id: runId, synthetic: await recordSynthetic(tx, this.env, access.institutionId), scope, workflow: command.workflow, status: 'queued', providerMode: 'deterministic', model: null, createdAt: at, startedAt: null, completedAt: null, leaseExpiresAt: new Date(expiresAt).toISOString(), evidenceFingerprint: twin.fingerprint, evidenceIds: [...new Set(evidenceGroups.flatMap(g => g.sourceIds))].slice(0, 50), evidenceGroups, selectedAgents: ['guardian'], eventCount: 0, usage: zeroUsage, result: null, error: null, institutionId: access.institutionId, ownerId: actor.uid, studentId: access.studentId, requestId: context.requestId, command, access, requestHash, dedupeKey });
      context.signal.throwIfAborted();
      tx.create(`agentWorkflowRuns/${runId}`, record(run));
      if (command.workflow === 'practice_evaluation') {
        if (recoveredAttempt) tx.set(`agentPracticeAttempts/${command.practiceId}`, record({ ...recoveredAttempt, runId, status: 'grading', evaluation: null, evaluationRuns: [...evaluationRuns, runId] }));
        else tx.create(`agentPracticeAttempts/${command.practiceId}`, record({ synthetic: run.synthetic, institutionId: access.institutionId, ownerId: actor.uid, runId, practiceId: command.practiceId, status: 'grading', responseHash: hash(command.responses), responses: command.responses, createdAt: at, evaluation: null, evaluationRuns: [runId] }));
        tx.create(`agentPracticeEvaluationRuns/${runId}`, { runId, synthetic: run.synthetic ?? false, practiceId: command.practiceId, institutionId: access.institutionId, ownerId: actor.uid, previousRunId: recovery?.previousRunId ?? null, createdAt: at });
      }
      tx.create(`agentWorkflowIdempotency/${operationKey}`, { institutionId: access.institutionId, actorId: actor.uid, requestHash, runId, createdAt: at });
      tx.set(`agentActiveRequests/${dedupeKey}`, { institutionId: access.institutionId, runId, expiresAt });
      tx.set(`agentExecutionBudgets/${userKey}`, { institutionId: access.institutionId, leases: [...userLeases, { runId, expiresAt }], starts: [...starts, now] });
      tx.set('agentExecutionBudgets/global', { leases: [...globalLeases, { runId, expiresAt }], starts: [] });
      this.audit(tx, run, actor, 'agent_workflow.queued', operationKey, context.requestId, at);
      return { run, fresh: true };
    });
    if (queued.fresh) {
      const controller = new AbortController(); this.controllers.set(queued.run.id, controller);
      const work = this.execute(actor, queued.run, twin, controller).catch(() => undefined).finally(() => { this.jobs.delete(queued.run.id); this.controllers.delete(queued.run.id); });
      this.jobs.set(queued.run.id, work);
      try { retainWorkflow(work); }
      catch {
        // Retention failure must not return an apparently accepted unretained job.
        controller.abort(); await work;
        throw new ApiError(503, 'AI_EXECUTION_UNAVAILABLE', 'Workflow execution could not be retained. Refresh the saved execution before retrying.');
      }
    }
    return workflowRunSchema.parse(queued.run);
  }
  async settle(runId: string) { await this.jobs.get(runId); }
  async configuration(actor: Principal) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['student', 'faculty']);
    const metadata = this.provider.describe?.(), governance = await institutionGovernance(this.store, this.env, institutionId);
    const currentProfile = await this.store.get(`users/${actor.uid}`), classified = currentProfile?.data.synthetic === (governance.classification === 'synthetic_demo');
    const unavailableReasons: string[] = [];
    const candidates = metadata?.providers.filter(provider => this.env.AI_PROVIDER === 'auto' ? metadata.priority.includes(provider.id) : provider.id === this.env.AI_PROVIDER) ?? [];
    const routingReady = this.env.AI_PROVIDER === 'mock' || candidates.some(provider => {
      if (!provider.enabled || !provider.configured || !provider.approved || !provider.models.some(model => model.structured !== 'none' && (model.freeEligible || !this.env.AI_FREE_ONLY && this.env.AI_ALLOW_PAID))) { unavailableReasons.push(`${provider.id}: review server configuration, approval, cost eligibility and structured capability.`); return false; }
      if (provider.id !== 'local' && (!governance.externalAIEligible || !classified)) { unavailableReasons.push('External AI is not approved for this account under current institutional and server policies.', ...governance.blockers, ...(!classified ? ['The account classification does not match its institutional policy. Trusted reconciliation is required; records are never automatically reclassified.'] : [])); return false; }
      if (!(provider.probeEligible ?? ['configured_untested', 'healthy', 'degraded', 'recovering'].includes(provider.state))) { unavailableReasons.push(provider.lastFailure === 'AI_AUTH_ERROR' ? `${provider.id}: credentials are quarantined after an authentication failure. An operator must review server credentials/configuration; waiting for cooldown alone cannot clear this protection.` : `${provider.id}: the circuit currently blocks inference. Retry after its cooldown; successful diagnostics are not a readiness prerequisite.`); return false; }
      return true;
    });
    if (!routingReady && !candidates.length) unavailableReasons.push('No provider is selected by the current server routing configuration. An administrator must review the selected mode and provider order.');
    return agentConfigurationSchema.parse({ provider: this.env.AI_PROVIDER, model: metadata?.providers.find(value => value.id === this.env.AI_PROVIDER)?.models[0]?.id ?? (this.env.AI_PROVIDER === 'gemini' ? this.env.GEMINI_MODEL ?? null : null), enabled: this.enabled(), routingReady, governance, unavailableReasons: routingReady ? [] : [...new Set(unavailableReasons)].slice(0, 10), maxCalls: this.env.AI_WORKFLOW_MAX_CALLS, maxTools: this.env.AI_WORKFLOW_MAX_TOOLS, timeoutMs: this.env.AI_WORKFLOW_TIMEOUT_MS, maxConcurrentPerUser: 2 });
  }

  private audit(tx: AcademicTransaction, run: RunRecord, actor: Principal, action: string, key: string, requestId: string, at: string) {
    tx.create(`auditLogs/${hash('agent', action, key)}`, { id: hash('agent', action, key), institutionId: run.institutionId, actorId: actor.uid, action, targetType: 'agent_workflow', targetId: run.id, createdAt: at, requestId, result: 'succeeded', fields: ['status', 'workflow'] });
  }
  private async update(runId: string, work: (run: RunRecord, tx: AcademicTransaction) => RunRecord | Promise<RunRecord>) {
    return this.store.transaction(async tx => {
      const row = await tx.get(`agentWorkflowRuns/${runId}`); if (!row) throw changed();
      const run = runRecordSchema.parse(row.data), result = await work(run, tx);
      tx.set(`agentWorkflowRuns/${runId}`, record(result)); return result;
    });
  }
  private async event(runId: string, type: z.infer<typeof workflowEventSchema>['type'], agent: z.infer<typeof workflowEventSchema>['agent'], message: string, tool: string | null = null, toolValidation?: z.infer<typeof toolInputValidationSchema>) {
    return this.update(runId, (run, tx) => {
      if (!active(run.status)) throw new ApiError(409, 'AI_RUN_NOT_ACTIVE', 'The workflow is no longer active.');
      if (Date.now() >= Date.parse(run.leaseExpiresAt)) throw new ApiError(408, 'AI_WORKFLOW_EXPIRED', 'The workflow lease expired.');
      const sequence = run.eventCount + 1, eventId = `${runId}-${String(sequence).padStart(3, '0')}`;
      tx.create(`agentWorkflowEvents/${eventId}`, record({ ...workflowEventSchema.parse({ id: eventId, sequence, at: new Date().toISOString(), type, agent, tool, message, ...(toolValidation ? { toolValidation } : {}) }), runId, institutionId: run.institutionId, ownerId: run.ownerId }));
      return { ...run, eventCount: sequence, ...(type === 'workflow_started' ? { status: 'running' as const, startedAt: new Date().toISOString() } : {}) };
    });
  }
  async detail(actor: Principal, runId: string) {
    let run = await this.load(actor, runId);
    if (active(run.status) && Date.now() >= Date.parse(run.leaseExpiresAt)) { await this.terminal(run.id, 'expired', { code: 'AI_WORKFLOW_EXPIRED', message: 'The execution lease expired. Start a new explicit run; abandoned provider calls are not automatically repeated.' }); run = await this.load(actor, runId); }
    const events = await this.store.query({ collection: 'agentWorkflowEvents', filters: [eq('institutionId', run.institutionId), eq('runId', run.id), eq('ownerId', actor.uid)], limit: 100 });
    return workflowDetailSchema.parse({ run, events: events.map(e => workflowEventSchema.parse(e.data)).sort((a, b) => a.sequence - b.sequence) });
  }
  async history(actor: Principal, input: z.input<typeof pageQuerySchema>) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['student', 'faculty']), page = pageQuerySchema.parse(input);
    const afterTime = page.after ? /^r-(\d{13})-/.exec(page.after)?.[1] : undefined;
    if (page.after && !afterTime) throw new ApiError(400, 'AI_HISTORY_CURSOR', 'Use the cursor returned by this history view.');
    const rows = await this.store.query({ collection: 'agentWorkflowRuns', filters: [eq('institutionId', institutionId), eq('ownerId', actor.uid)], order: { field: 'createdAt', direction: 'desc' }, limit: page.limit + 1, after: page.after, afterValue: afterTime ? new Date(Number(afterTime)).toISOString() : undefined });
    const items: WorkflowRun[] = [];
    for (const row of rows.slice(0, page.limit)) {
      try { const run = await this.load(actor, row.id); items.push(workflowRunSchema.parse(run)); }
      catch (error) { if (!(error instanceof ApiError && error.status === 403)) throw error; }
    }
    return workflowPageSchema.parse({ items: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), nextCursor: rows.length > page.limit ? rows[page.limit - 1]?.id : null });
  }
  async cancel(actor: Principal, runId: string, context: WriteContext) {
    const run = await this.load(actor, runId);
    if (active(run.status)) { await this.terminal(run.id, 'cancelled', { code: 'AI_CANCELLED', message: 'Cancelled by the initiating user.' }, actor, context.requestId); this.controllers.get(run.id)?.abort(); }
    return this.detail(actor, runId);
  }
  private async release(run: Pick<RunRecord, 'institutionId' | 'ownerId' | 'id'>, budgetKey?: string) {
    await this.store.transaction(async tx => {
      const key = budgetKey ?? hash(run.institutionId, run.ownerId), user = await tx.get(`agentExecutionBudgets/${key}`), global = await tx.get('agentExecutionBudgets/global');
      for (const [path, row] of [[`agentExecutionBudgets/${key}`, user], ['agentExecutionBudgets/global', global]] as const) {
        if (row) { const budget = budgetSchema.parse(row.data); tx.set(path, { ...row.data, ...budget, leases: budget.leases.filter(l => l.runId !== run.id) }); }
      }
    });
  }
  private async terminal(runId: string, status: 'failed' | 'cancelled' | 'expired', error: { code: string; message: string }, actor?: Principal, requestId?: string) {
    return this.update(runId, (run, tx) => {
      if (!active(run.status)) return run;
      const at = new Date().toISOString(), sequence = run.eventCount + 1, eventId = `${runId}-${String(sequence).padStart(3, '0')}`;
      tx.create(`agentWorkflowEvents/${eventId}`, record({ id: eventId, sequence, at, type: status === 'cancelled' ? 'workflow_cancelled' : status === 'expired' ? 'workflow_expired' : 'workflow_failed', agent: null, tool: null, message: error.message, runId, institutionId: run.institutionId, ownerId: run.ownerId }));
      if (actor) this.audit(tx, run, actor, `agent_workflow.${status}`, hash(runId, status), requestId ?? run.requestId ?? 'legacy-workflow', at);
      return { ...run, status, error, completedAt: at, eventCount: sequence, usage: { ...run.usage, usageComplete: run.usage.usageComplete && run.usage.modelRequests === 0, durationMs: Date.now() - Date.parse(run.createdAt) } };
    });
  }
  private async execute(actor: Principal, initial: RunRecord, twin: z.infer<typeof twinResponseSchema>, controller: AbortController) {
    const signal = controller.signal, outputs: z.infer<typeof workflowResultSchema>['agents'] = [];
    let calculated: z.infer<typeof workflowResultSchema>['calculation'] = null;
    let performanceScenario: z.infer<typeof workflowResultSchema>['performanceScenario'] = null;
    let proposed: { kind: 'recovery' | 'intervention'; output: AgentOutput } | null = null, questions: NonNullable<AgentOutput['questions']> | null = null, evaluation: NonNullable<AgentOutput['practiceFeedback']> | null = null;
    const check = async () => {
      signal.throwIfAborted();
      const access = await this.dependencies.access(this.store, actor, initial.command);
      if (JSON.stringify(access.guards) !== JSON.stringify(initial.access.guards)) throw changed();
      const current = await this.load(actor, initial.id);
      if (!active(current.status)) throw new ApiError(409, 'AI_RUN_NOT_ACTIVE', 'This workflow was stopped.');
      signal.throwIfAborted();
    };
    const context: AgentToolContext = { actor, request: initial.command, snapshot: twin.snapshot, groups: initial.evidenceGroups, signal, reauthorize: check, practiceEvidence: () => this.practiceEvidence(actor, initial.command) };
    let agent: z.infer<typeof workflowEventSchema>['agent'] = 'guardian';
    const begin = async (name: NonNullable<typeof agent>) => {
      agent = name; await check();
      await this.update(initial.id, run => {
        if (!active(run.status)) throw changed();
        return { ...run, selectedAgents: [...new Set([...run.selectedAgents, name])] };
      });
      await this.event(initial.id, 'agent_started', name, `${name} started within the authorized workflow.`);
    };
    const tool = async (name: string, input: unknown) => {
      await this.event(initial.id, 'tool_requested', agent, 'A permitted evidence or proposal tool was requested.', name);
      await this.update(initial.id, run => {
        if (!active(run.status)) throw changed();
        if (run.usage.tools >= this.env.AI_WORKFLOW_MAX_TOOLS) throw new ApiError(429, 'AI_TOOL_BUDGET', 'The workflow tool budget is exhausted.');
        return { ...run, usage: { ...run.usage, tools: run.usage.tools + 1 } };
      });
      const definition = agentToolRegistry.get(name);
      if (!definition) throw new ApiError(400, 'AI_TOOL_INPUT', 'The requested tool input is invalid.');
      const parsedInput = definition.input.safeParse(input);
      if (!parsedInput.success) {
        const error = toolInputFailure('AI_TOOL_INPUT', name, input, parsedInput.error);
        await this.event(initial.id, 'validation_failed', agent, 'Tool input validation failed; only safe paths and codes are recorded.', name, error.toolValidation);
        throw error;
      }
      await check();
      await this.event(initial.id, 'tool_validated', agent, 'Input schema and current academic scope validated.', name);
      const result = await executeAgentTool(name, input, context);
      await this.event(initial.id, 'tool_completed', agent, 'The authorized tool completed. No official academic record was changed.', name);
      return result;
    };
    const add = async (name: NonNullable<typeof agent>, summary: string, evidenceIds: string[], limitations: string[], output?: AgentOutput) => {
      outputs.push({ agent: name, summary, evidenceIds, limitations, findings: output?.findings ?? [], recommendations: output?.recommendations ?? [] });
      await this.event(initial.id, 'agent_completed', name, `${name} produced a validated public-facing summary.`);
    };
    const model = async (purpose: NonNullable<Parameters<AIProvider['generate']>[0]['purpose']>, practiceResponses?: Parameters<AIProvider['generate']>[0]['practiceResponses']) => {
      await check();
      const external = !['mock', 'local'].includes(this.env.AI_PROVIDER);
      const governance = await measureStage('governance_authorization', () => external ? authorizeWorkflowEvidence(this.store, this.env, actor.uid, initial.access, twin.snapshot, initial.evidenceGroups) : institutionGovernance(this.store, this.env, initial.institutionId));
      const checkPracticeData = async (synthetic: boolean) => {
        if (external && purpose === 'evaluate' && initial.command.practiceId) {
          for (const collection of ['agentPracticeDrafts', 'agentPracticeSecrets', 'agentPracticeAttempts']) {
            const row = await this.store.get(`${collection}/${initial.command.practiceId}`);
            assertDataClass(initial.institutionId, synthetic, row?.data);
            if (row?.data.ownerId !== actor.uid || collection === 'agentPracticeAttempts' && (row.data.runId !== initial.id || row.data.status !== 'grading' || hash(row.data.responses) !== hash(initial.command.responses))) throw denied();
          }
        }
      };
      await checkPracticeData(governance.classification === 'synthetic_demo');
      let reserved = 0, reservedTokens = 0;
      await this.update(initial.id, run => {
        if (!active(run.status)) throw changed();
        const remaining = this.env.AI_WORKFLOW_MAX_CALLS - run.usage.reservedAttempts;
        if (remaining <= 0) throw new ApiError(429, 'AI_MODEL_BUDGET', 'The workflow model-call budget is exhausted.');
        const remainingTokens = this.env.AI_WORKFLOW_MAX_OUTPUT_TOKENS - run.usage.reservedOutputTokens;
        const later = purpose === 'diagnostic' && ['recovery_plan', 'faculty_support'].includes(initial.command.workflow) ? 1 : 0;
        reservedTokens = remainingTokens - (later ? Math.min(1800, Math.floor(remainingTokens / 2)) : 0);
        if (reservedTokens < 100) throw new ApiError(429, 'AI_MODEL_BUDGET', 'The shared output-token reservation is exhausted.');
        reserved = this.env.AI_PROVIDER === 'auto' ? Math.max(1, remaining - later) : Math.min(this.env.AI_MAX_RETRIES + 1, Math.max(1, remaining - later));
        return { ...run, providerMode: this.env.AI_PROVIDER === 'auto' ? run.providerMode : this.env.AI_PROVIDER, model: this.env.AI_PROVIDER === 'mock' ? 'deterministic-local-mock' : run.model, usage: { ...run.usage, modelRequests: run.usage.modelRequests + 1, reservedOutputTokens: run.usage.reservedOutputTokens + reservedTokens, reservedAttempts: run.usage.reservedAttempts + reserved } };
      });
      signal.throwIfAborted();
      const attemptOffset = (await this.load(actor, initial.id)).usage.modelAttempts;
      const targetProfile = await this.store.get(`users/${initial.studentId}`);
      const protectedValues = [...new Set([actor.profile.email, actor.profile.displayName, initial.scope?.student, targetProfile?.data.email].filter((value): value is string => typeof value === 'string' && value.length >= 3 && value.length <= 320))];
      let response: AIResult;
      try { response = await measureStage('provider_inference', () => this.provider.generate({ protectedValues, dataClass: governance.classification === 'synthetic_demo' ? 'synthetic' : 'institutional', institutionId: initial.institutionId, subjectRef: initial.studentId, requestScope: initial.id, purpose,
        evidence: initial.evidenceGroups.map(e => ({ id: e.id, metric: e.metric, value: e.value, kind: e.kind, subjectAlias: e.subjectAlias, observedAt: e.observedAt })), topic: initial.command.topic, difficulty: initial.command.difficulty,
        goals: actor.role === 'student' ? twin.snapshot.goals.filter(g => g.status === 'active').slice(0, 10).map(g => ({ kind: g.kind, target: g.target, progress: g.progress })) : [],
        analysis: outputs.filter(o => o.agent === 'diagnostic').flatMap(o => o.findings).slice(0, 10),
        practiceResponses,
      }, signal, { maxAttempts: Math.max(1, reserved), maxOutputTokens: Math.min(1800, reservedTokens), maxTotalOutputTokens: reservedTokens, deadlineAt: Date.parse(initial.leaseExpiresAt) - 5000 - this.env.AI_COMPLETION_RESERVE_MS, attemptOffset,
        onAttempt: async attempt => {
          await check();
          if (attempt.state === 'started' && attempt.provider !== 'local') {
            const current = await measureStage('governance_authorization', () => authorizeWorkflowEvidence(this.store, this.env, actor.uid, initial.access, twin.snapshot, initial.evidenceGroups));
            await checkPracticeData(current.classification === 'synthetic_demo');
            if (current.revision !== governance.revision || current.classification !== governance.classification) throw new ApiError(409, 'AI_GOVERNANCE_CHANGED', 'Institutional AI authorization changed. Review current policy before starting a fresh workflow.');
          }
          await this.update(initial.id, run => {
            if (!active(run.status)) throw changed();
            const previous = run.providerAttempts.find(value => value.id === attempt.id), fresh = !previous;
            const providerAttempts = [...run.providerAttempts.filter(value => value.id !== attempt.id), { ...attempt, agent: agent ?? 'guardian' }];
            const settled = attempt.state === 'succeeded' || attempt.state === 'failed', add = (old: number | null, value: number | null | undefined) => value === undefined || value === null ? old : (old ?? 0) + value;
            const recorded = providerAttempts.filter(value => value.state !== 'skipped');
            return { ...run, providerAttempts, providerMode: attempt.state === 'started' || attempt.state === 'succeeded' ? attempt.provider : run.providerMode, model: attempt.state === 'started' || attempt.state === 'succeeded' ? attempt.actualModel ?? attempt.configuredModel : run.model,
              usage: { ...run.usage, modelAttempts: run.usage.modelAttempts + (fresh && attempt.state === 'started' ? 1 : 0), reportedInputTokens: settled && previous?.completedAt === null ? add(run.usage.reportedInputTokens, attempt.usage?.inputTokens) : run.usage.reportedInputTokens, reportedOutputTokens: settled && previous?.completedAt === null ? add(run.usage.reportedOutputTokens, attempt.usage?.outputTokens) : run.usage.reportedOutputTokens, reportedTotalTokens: settled && previous?.completedAt === null ? add(run.usage.reportedTotalTokens, attempt.usage?.totalTokens) : run.usage.reportedTotalTokens, usageComplete: recorded.length > 0 && recorded.every(value => value.completedAt !== null && value.usage?.totalTokens !== null && value.usage?.totalTokens !== undefined) } };
          });
          const type = attempt.state === 'skipped' ? 'provider_skipped' : attempt.state === 'started' ? 'provider_attempt_started' : attempt.state === 'failed' ? 'provider_attempt_failed' : 'provider_attempt_succeeded';
          if (attempt.state === 'started' && attempt.reason && !attempt.correction) await this.event(initial.id, 'provider_failover', agent, 'An approved fallback attempt is starting within the same execution budget.');
          await this.event(initial.id, type, agent, attempt.state === 'skipped' ? `${attempt.provider} skipped: ${attempt.reason}. No inference request was sent.` : attempt.state === 'failed' ? `${attempt.provider} attempt failed: ${attempt.error}.` : attempt.state === 'succeeded' ? `${attempt.provider} returned validated structured output.` : `${attempt.provider} selected for an authorized structured interpretation.`);
        },
      }));
      } catch (error) {
        if (error instanceof ProviderError) await this.update(initial.id, run => active(run.status) ? { ...run, usage: { ...run.usage, reservedAttempts: Math.max(0, run.usage.reservedAttempts - reserved + (error.attempts ?? reserved)), reservedOutputTokens: Math.max(0, run.usage.reservedOutputTokens - reservedTokens + (error.reservedOutputTokens ?? reservedTokens)) } } : run);
        throw error;
      }
      await this.recordUsage(initial.id, response);
      await this.update(initial.id, run => ({ ...run, usage: { ...run.usage, reservedAttempts: Math.max(0, run.usage.reservedAttempts - reserved + response.metrics.attempts), reservedOutputTokens: Math.max(0, run.usage.reservedOutputTokens - reservedTokens + (response.mode === 'mock' ? 0 : response.metrics.reservedOutputTokens ?? Math.min(reservedTokens, response.metrics.attempts * Math.min(1800, reservedTokens)))) } }));
      const output = await measureStage('validation', async () => this.validateModel(response.output, initial.evidenceGroups.map(e => e.id)));
      if (purpose === 'practice') {
        const payload = { questions: output.questions }, draft = practiceAssessmentDraftSchema.safeParse(payload);
        if (!draft.success) {
          const error = toolInputFailure('AI_EXAMINER_OUTPUT', 'createPracticeAssessmentDraft', payload, draft.error);
          await this.event(initial.id, 'validation_failed', agent, 'Provider output passed general validation but failed the required Examiner draft contract.', 'createPracticeAssessmentDraft', error.toolValidation);
          throw error;
        }
      }
      await check();
      await this.event(initial.id, 'model_completed', agent, response.mode === 'mock' ? 'Explicit mock-provider result validated; no Gemini request occurred.' : 'Provider response and evidence references validated.');
      return output;
    };
    const work = async () => {
      await this.event(initial.id, 'workflow_started', null, 'Durable workflow lease started.');
      await begin('guardian'); await tool('getAcademicDigitalTwin', {});
      await add('guardian', `Recorded attendance: ${twin.snapshot.attendance.present}/${twin.snapshot.attendance.conducted}. ${twin.snapshot.signals.length} support observations. ${twin.stale ? 'Saved intelligence is stale; current deterministic evidence is used.' : 'Current deterministic evidence checked.'}`, initial.evidenceGroups.map(e => e.id), [...twin.snapshot.limitations, 'Support observations are advisory heuristics, not validated probabilities.']);
      const usable = initial.evidenceGroups.length > 0;
      if (initial.command.workflow === 'evidence_review' && usable || ['recovery_plan', 'faculty_support'].includes(initial.command.workflow) && usable && twin.snapshot.signals.length > 0 && this.env.AI_WORKFLOW_MAX_CALLS >= 2) {
        await begin('diagnostic');
        const output = await model('diagnostic');
        await add('diagnostic', output.summary, output.evidenceIds, ['Possible explanations remain unconfirmed. A low score alone does not prove a topic gap.', 'AI output requires review; no personal traits or circumstances are inferred.'], output);
      }
      if (initial.command.workflow === 'attendance_recovery') {
        await begin('prediction');
        const result = z.object({ requiredConsecutive: z.number().nullable(), projected: z.number().nullable(), maximum: z.number().nullable(), impossible: z.boolean(), scheduleKnown: z.boolean() }).parse(await tool('calculateAttendanceRecovery', initial.command.scenario));
        calculated = { ...result, assumptions: `Hypothetical future classes: ${initial.command.scenario?.remaining ?? 'unknown'}; commitment ${initial.command.scenario?.commitment}%; personal target ${initial.command.scenario?.target}%. No actual future timetable is connected.` };
        await add('prediction', result.impossible ? 'The personal target is mathematically unreachable within the supplied hypothetical schedule.' : 'The conditional attendance scenario was calculated from recorded class counts.', initial.evidenceGroups.filter(e => e.metric === 'attendancePercent').map(e => e.id), [calculated.assumptions, 'This deterministic scenario is not a scientifically validated prediction.']);
      }
      if (initial.command.workflow === 'performance_scenario') {
        await begin('prediction');
        performanceScenario = z.object({ current: z.number().nullable(), projected: z.number(), assumptions: z.string() }).parse(await tool('calculatePerformanceScenario', initial.command.performance));
        await add('prediction', `Conditional weighted score after the hypothetical assessment: ${performanceScenario.projected.toFixed(2)}%.`, initial.evidenceGroups.filter(e => e.metric === 'scorePercent').map(e => e.id), [performanceScenario.assumptions, 'This is arithmetic under the supplied assumptions, not a forecast or an official grade.']);
      }
      if (initial.command.workflow === 'recovery_plan' && usable) {
        await begin('recovery'); const output = await model('recovery');
        await tool('createRecoveryPlanProposal', { objective: output.summary, tasks: output.tasks });
        proposed = { kind: 'recovery', output };
        await add('recovery', output.summary, output.evidenceIds, ['Voluntary draft; acceptance does not modify official academic records.', 'Durations are proposed practice time, not a guaranteed academic outcome.'], output);
      }
      if (initial.command.workflow === 'faculty_support' && usable) {
        await begin('intervention'); const output = await model('intervention');
        await tool('createInterventionProposal', { objective: output.summary, tasks: output.tasks });
        proposed = { kind: 'intervention', output };
        await add('intervention', output.summary, output.evidenceIds, ['Faculty review is required. Approval records an advisory decision only; no email, calendar event, disciplinary or official academic action is performed.'], output);
      }
      if (initial.command.workflow === 'practice') {
        await begin('examiner'); await tool('getAvailableTopicEvidence', {});
        const output = await model('practice');
        const draft = practiceAssessmentDraftSchema.parse(await tool('createPracticeAssessmentDraft', { questions: output.questions }));
        questions = draft.questions;
        await add('examiner', 'A non-official practice assessment was generated for the explicitly selected topic. Answer keys remain private until submission.', output.evidenceIds, ['AI-generated practice is not an institutional examination or verified topic mastery.', 'No syllabus coverage or external resource availability is invented.']);
      }
      if (initial.command.workflow === 'practice_evaluation') {
        await begin('examiner');
        const privateEvidence = z.array(z.object({ prompt: z.string(), referenceAnswer: z.string(), rubric: z.string(), response: z.string() })).max(3).parse(await tool('getPracticeEvaluationEvidence', {}));
        const output = await model('evaluate', privateEvidence);
        if (!output.practiceFeedback) throw new ProviderError('AI_INVALID_OUTPUT', false);
        evaluation = output.practiceFeedback;
        await add('examiner', output.practiceFeedback.feedback, output.evidenceIds, ['Advisory practice feedback only. No official grade or verified topic mastery was modified.', ...(this.env.AI_PROVIDER === 'mock' ? ['Mock mode does not evaluate semantic correctness; no practice score is invented.'] : ['AI evaluation must be reviewed and may be incorrect.'])]);
      }
      await check();
      const current = await measureStage('evidence_retrieval', () => this.dependencies.twin(actor, initial.command.selection));
      if (this.fingerprint(current, initial.command) !== initial.evidenceFingerprint) throw changed();
      await this.event(initial.id, 'persistence_started', agent, 'Validated workflow output is entering its authorization-fenced persistence transaction.');
      await measureStage('transactional_persistence', () => this.finish(actor, initial, outputs, calculated, proposed, questions, evaluation, performanceScenario));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([work(), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ApiError(408, 'AI_WORKFLOW_EXPIRED', 'The total workflow deadline was reached.')); }, this.env.AI_WORKFLOW_TIMEOUT_MS); })]);
    } catch (error) {
      if (error instanceof ProviderError && error.attempts !== undefined && !error.attemptsRecorded) await this.update(initial.id, run => ({ ...run, usage: { ...run.usage, modelAttempts: run.usage.modelAttempts + (error.attempts ?? 0), usageComplete: false } }));
      const failure = error instanceof ApiError ? { code: error.code, message: error.message, ...(error instanceof ToolInputValidationError ? { toolValidation: error.toolValidation } : {}) } : error instanceof ProviderError ? { code: error.code, message: error.code === 'AI_QUOTA_EXHAUSTED' ? 'An approved AI service reached its quota. No mock fallback occurred. Wait or review quota before another eligible execution.' : error.code === 'AI_TIMEOUT' ? 'The AI provider timed out within its request budget.' : 'The AI provider is unavailable or its output failed validation. No unvalidated result was published.' } : { code: 'AI_EXECUTION_FAILED', message: 'The workflow could not complete safely. No official academic records were changed.' };
      if (failure.code === 'AI_INVALID_OUTPUT' || error instanceof z.ZodError) { try { await this.event(initial.id, 'validation_failed', agent, 'Structured output validation failed; the unsafe result was not published.'); } catch { /* The lease may already be terminal. */ } }
      await this.terminal(initial.id, failure.code === 'AI_WORKFLOW_EXPIRED' ? 'expired' : signal.aborted ? 'cancelled' : 'failed', failure, actor);
    } finally { clearTimeout(timer); controller.abort(); await this.release(initial); }
  }
  private validateModel(raw: unknown, evidenceIds: string[]) {
    const parsed = agentOutputSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.summary.trim()) throw new ProviderError('AI_INVALID_OUTPUT', false);
    const output = parsed.data, citations = [...output.evidenceIds, ...(output.findings ?? []).flatMap(f => f.evidenceIds), ...(output.tasks ?? []).flatMap(t => t.evidenceIds)];
    if (citations.some(ref => !evidenceIds.includes(ref)) || output.findings?.some(f => f.kind !== 'unknown' && !f.evidenceIds.length) || (evidenceIds.length > 0 && !output.evidenceIds.length)) throw new ProviderError('AI_INVALID_OUTPUT', false);
    const text = JSON.stringify(output);
    if (/(?:https?:\/\/|<script|\b(?:api[_ -]?key|password)\s*[:=]|\b(?:lazy|unintelligent|mentally ill|has depression|has a disability)\b)/i.test(text)) throw new ProviderError('AI_INVALID_OUTPUT', false);
    return output;
  }
  private async recordUsage(runId: string, response: AIResult) {
    await this.update(runId, run => {
      if (response.metrics.attemptsRecorded) return { ...run, providerMode: response.mode, model: response.model };
      const usage = response.metrics.usage;
      const add = (old: number | null, value: number | null | undefined) => value === null || value === undefined ? old : (old ?? 0) + value;
      return { ...run, providerMode: response.mode, model: response.model, usage: { ...run.usage, modelAttempts: run.usage.modelAttempts + response.metrics.attempts, reportedInputTokens: add(run.usage.reportedInputTokens, usage?.inputTokens), reportedOutputTokens: add(run.usage.reportedOutputTokens, usage?.outputTokens), reportedTotalTokens: add(run.usage.reportedTotalTokens, usage?.totalTokens), usageComplete: run.usage.usageComplete && response.mode !== 'mock' && response.metrics.attempts === 1 && usage?.totalTokens !== null && usage?.totalTokens !== undefined } };
    });
  }
  private async finish(actor: Principal, initial: RunRecord, agents: z.infer<typeof workflowResultSchema>['agents'], calculation: z.infer<typeof workflowResultSchema>['calculation'], proposed: { kind: 'recovery' | 'intervention'; output: AgentOutput } | null, questions: NonNullable<AgentOutput['questions']> | null, evaluation: NonNullable<AgentOutput['practiceFeedback']> | null, performanceScenario: z.infer<typeof workflowResultSchema>['performanceScenario']) {
    await this.update(initial.id, async (run, tx) => {
      if (!active(run.status)) throw changed();
      const access = await this.dependencies.access(tx, actor, run.command);
      if (JSON.stringify(access.guards) !== JSON.stringify(initial.access.guards)) throw changed();
      if (Date.now() >= Date.parse(run.leaseExpiresAt)) throw new ApiError(408, 'AI_WORKFLOW_EXPIRED', 'The workflow lease expired.');
      const at = new Date().toISOString(), proposalId = proposed ? hash(run.id, 'proposal') : null, practiceId = questions ? hash(run.id, 'practice') : evaluation ? run.command.practiceId ?? null : null;
      const practice = evaluation && practiceId ? await this.practiceRecord(actor, practiceId, tx) : null;
      const secrets = evaluation && practiceId ? await tx.get(`agentPracticeSecrets/${practiceId}`) : null;
      const attempt = evaluation && practiceId ? await tx.get(`agentPracticeAttempts/${practiceId}`) : null;
      if (evaluation && (!practice || !secrets || secrets.data.ownerId !== actor.uid || secrets.data.institutionId !== run.institutionId || attempt?.data.runId !== run.id)) throw denied();
      if (proposed && proposalId) tx.create(`agentProposals/${proposalId}`, record({ ...proposalSchema.parse({ id: proposalId, runId: run.id, kind: proposed.kind, studentId: run.studentId, subjectId: access.subjectId, classroomId: access.classroomId, objective: proposed.output.summary, tasks: proposed.output.tasks, evidenceIds: proposed.output.evidenceIds, assumptions: ['Voluntary advisory draft based on the cited evidence snapshot. No external action or official academic write is authorized.'], status: 'awaiting_review', revision: 0, createdAt: at, decidedAt: null, providerMode: run.providerMode === 'deterministic' ? 'mock' : run.providerMode }), synthetic: run.synthetic, institutionId: run.institutionId, ownerId: run.ownerId, evidenceFingerprint: run.evidenceFingerprint, command: run.command, access: run.access }));
      if (questions && practiceId) {
        tx.create(`agentPracticeDrafts/${practiceId}`, record({ id: practiceId, synthetic: run.synthetic, runId: run.id, institutionId: run.institutionId, ownerId: run.ownerId, studentId: run.studentId, topic: run.command.topic, difficulty: run.command.difficulty, questions: questions.map((q, index) => ({ id: `question-${index + 1}`, prompt: q.prompt })), providerMode: run.providerMode, submitted: false, createdAt: at, evidenceFingerprint: run.evidenceFingerprint, command: run.command, access: run.access }));
        tx.create(`agentPracticeSecrets/${practiceId}`, record({ synthetic: run.synthetic, institutionId: run.institutionId, ownerId: run.ownerId, questions: questions.map((q, index) => ({ ...q, id: `question-${index + 1}` })) }));
      }
      if (evaluation && practiceId && practice && secrets && attempt) {
        const questions = z.array(z.object({ id, prompt: z.string(), referenceAnswer: z.string(), rubric: z.string() })).max(3).parse(secrets.data.questions);
        const reviewed = { score: evaluation.score, feedback: evaluation.feedback, limitations: [run.providerMode === 'mock' ? 'Mock: semantic correctness was not evaluated; no numerical score is assigned.' : 'AI-generated practice evaluation is advisory and can be incorrect.', 'Practice never changes official grades or verified topic mastery.'], answers: questions.map(q => ({ questionId: q.id, response: run.command.responses?.find(a => a.questionId === q.id)?.response ?? '', referenceAnswer: q.referenceAnswer, rubric: q.rubric })) };
        tx.set(`agentPracticeAttempts/${practiceId}`, record({ ...attempt.data, status: 'completed', completedAt: at, evaluation: reviewed }));
        tx.set(`agentPracticeDrafts/${practiceId}`, record({ ...practice, submitted: true }));
      }
      const result = workflowResultSchema.parse({ agents, calculation, performanceScenario, proposalId, practiceId }), status = proposed ? 'awaiting_approval' as const : 'completed' as const, sequence = run.eventCount + 1;
      const eventId = `${run.id}-${String(sequence).padStart(3, '0')}`;
      tx.create(`agentWorkflowEvents/${eventId}`, record({ id: eventId, sequence, at, type: proposed ? 'approval_required' : 'workflow_completed', agent: null, tool: null, message: proposed ? 'A validated advisory proposal awaits authorized human review. No external action occurred.' : 'The selected workflow completed; its evidence-linked result is available.', runId: run.id, institutionId: run.institutionId, ownerId: run.ownerId }));
      this.audit(tx, run, actor, 'agent_workflow.result_saved', run.id, run.requestId ?? 'legacy-workflow', at);
      return { ...run, status, result, eventCount: sequence, completedAt: proposed ? null : at, usage: { ...run.usage, durationMs: Date.now() - Date.parse(run.createdAt) } };
    });
  }
  private async proposalRecord(actor: Principal, proposalId: string, reader: AcademicReader = this.store) {
    const institutionId = await this.dependencies.authorize(reader, actor, ['student', 'faculty']);
    const row = await reader.get(`agentProposals/${id.parse(proposalId)}`);
    if (!row || row.data.institutionId !== institutionId) throw denied();
    const proposal = proposalRecordSchema.parse(row.data);
    if (actor.role === 'student' ? proposal.kind !== 'recovery' || proposal.studentId !== actor.uid || proposal.ownerId !== actor.uid : proposal.kind !== 'intervention') throw denied();
    const access = await this.dependencies.access(reader, actor, proposal.command);
    if (proposal.access.subjectIds.some(subject => !access.subjectIds.includes(subject))) throw denied();
    return proposal;
  }
  async proposal(actor: Principal, proposalId: string) { return proposalSchema.parse(await this.proposalRecord(actor, proposalId)); }
  async proposals(actor: Principal, input: z.input<typeof pageQuerySchema>, selection?: { classroomId: string; subjectId: string; studentId: string }) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['student', 'faculty']), page = pageQuerySchema.parse(input);
    const filters = [eq('institutionId', institutionId)];
    if (actor.role === 'student') filters.push(eq('ownerId', actor.uid), eq('kind', 'recovery'));
    else {
      if (!selection) throw denied();
      await this.dependencies.access(this.store, actor, workflowStartSchema.parse({ operationId: '00000000-0000-4000-8000-000000000000', workflow: 'faculty_support', subjectId: selection.subjectId, selection: { classroomId: selection.classroomId, studentId: selection.studentId } }));
      filters.push(eq('classroomId', selection.classroomId), eq('subjectId', selection.subjectId), eq('studentId', selection.studentId), eq('kind', 'intervention'));
    }
    const rows = await this.store.query({ collection: 'agentProposals', filters, limit: page.limit + 1, after: page.after });
    const items: z.infer<typeof proposalSchema>[] = [];
    for (const row of rows.slice(0, page.limit)) { try { items.push(await this.proposal(actor, row.id)); } catch (error) { if (!(error instanceof ApiError && error.status === 403)) throw error; } }
    return proposalPageSchema.parse({ items, nextCursor: rows.length > page.limit ? rows[page.limit - 1]?.id : null });
  }
  async decide(actor: Principal, proposalId: string, input: z.infer<typeof workflowDecisionSchema>, context: WriteContext) {
    const command = workflowDecisionSchema.parse(input), proposal = await this.proposalRecord(actor, proposalId);
    const permitted = actor.role === 'student' ? ['accept', 'decline', 'cancel'] : ['approve', 'reject', 'cancel'];
    if (!permitted.includes(command.decision)) throw denied();
    const key = hash(proposal.institutionId, actor.uid, command.operationId), requestHash = hash(proposalId, command);
    const previous = await this.store.get(`agentApprovalDecisions/${key}`);
    if (previous) {
      if (previous.data.requestHash !== requestHash) throw changed();
      return proposalSchema.parse(proposal);
    }
    const twin = await this.dependencies.twin(actor, proposal.command.selection), sourceChanged = this.fingerprint(twin, proposal.command) !== proposal.evidenceFingerprint;
    const outcome = await this.store.transaction(async tx => {
      const current = await this.proposalRecord(actor, proposalId, tx), runRow = await tx.get(`agentWorkflowRuns/${current.runId}`), replay = await tx.get(`agentApprovalDecisions/${key}`);
      if (replay) { if (replay.data.requestHash !== requestHash) throw changed(); return { proposal: current, stale: false }; }
      if (current.status !== 'awaiting_review' || current.revision !== command.expectedRevision || !runRow || runRow.data.status !== 'awaiting_approval') throw new ApiError(409, 'AI_REVIEW_CONFLICT', 'This proposal was already reviewed or changed. Refresh before deciding.');
      const access = await this.dependencies.access(tx, actor, current.command), stale = sourceChanged || JSON.stringify(access.guards) !== JSON.stringify(current.access.guards);
      const at = new Date().toISOString(), run = runRecordSchema.parse(runRow.data), sequence = run.eventCount + 1;
      const status = stale || command.decision === 'cancel' ? 'cancelled' as const : command.decision === 'accept' ? 'accepted' as const : command.decision === 'decline' ? 'declined' as const : command.decision === 'approve' ? 'approved' as const : 'rejected' as const;
      const updated = { ...current, status, revision: current.revision + 1, decidedAt: at };
      context.signal.throwIfAborted();
      tx.set(`agentProposals/${proposalId}`, record(updated));
      tx.create(`agentApprovalDecisions/${key}`, record({ synthetic: current.synthetic, institutionId: current.institutionId, actorId: actor.uid, proposalId, requestHash, decision: stale ? 'stale_cancelled' : command.decision, createdAt: at, sourceFingerprint: current.evidenceFingerprint }));
      tx.set(`agentWorkflowRuns/${run.id}`, record({ ...run, status: stale ? 'expired' : status === 'cancelled' ? 'cancelled' : 'completed', completedAt: at, eventCount: sequence, error: stale ? { code: 'AI_EVIDENCE_CHANGED', message: 'The stale proposal was cancelled; no action was approved.' } : null }));
      tx.create(`agentWorkflowEvents/${run.id}-${String(sequence).padStart(3, '0')}`, record({ id: `${run.id}-${String(sequence).padStart(3, '0')}`, sequence, at, type: stale ? 'workflow_expired' : status === 'cancelled' ? 'workflow_cancelled' : 'workflow_completed', agent: null, tool: null, message: stale ? 'Academic evidence changed; the proposal was cancelled without approval.' : `Authorized advisory decision recorded: ${status}. No external communication or official record change occurred.`, runId: run.id, institutionId: run.institutionId, ownerId: run.ownerId }));
      this.audit(tx, run, actor, `agent_approval.${stale ? 'stale_cancelled' : command.decision}`, key, context.requestId, at);
      return { proposal: updated, stale };
    });
    if (outcome.stale) throw changed();
    return proposalSchema.parse(outcome.proposal);
  }
  private async practiceRecord(actor: Principal, practiceId: string, reader: AcademicReader = this.store) {
    const institutionId = await this.dependencies.authorize(reader, actor, ['student']), row = await reader.get(`agentPracticeDrafts/${id.parse(practiceId)}`);
    if (!row || row.data.institutionId !== institutionId || row.data.ownerId !== actor.uid || row.data.studentId !== actor.uid) throw denied();
    const practice = practiceRecordSchema.parse(row.data), access = await this.dependencies.access(reader, actor, practice.command);
    if (practice.access.subjectIds.some(subject => !access.subjectIds.includes(subject))) throw denied();
    return practice;
  }
  private async practiceEvidence(actor: Principal, command: WorkflowStart) {
    if (command.workflow !== 'practice_evaluation' || !command.practiceId) throw denied();
    const practice = await this.practiceRecord(actor, command.practiceId), row = await this.store.get(`agentPracticeSecrets/${practice.id}`);
    if (!row || row.data.institutionId !== actor.institutionId || row.data.ownerId !== actor.uid) throw denied();
    const questions = z.array(z.object({ id, prompt: z.string(), referenceAnswer: z.string(), rubric: z.string() })).min(1).max(3).parse(row.data.questions);
    return questions.map(question => ({ prompt: question.prompt, referenceAnswer: question.referenceAnswer, rubric: question.rubric, response: command.responses?.find(a => a.questionId === question.id)?.response ?? '' }));
  }
  async practice(actor: Principal, practiceId: string) {
    const draft = await this.practiceRecord(actor, practiceId), attempt = await this.store.get(`agentPracticeAttempts/${draft.id}`);
    let status: 'unattempted' | 'pending' | 'failed' | 'evaluated' = draft.submitted ? 'failed' : 'unattempted';
    let submission: z.infer<typeof practicePublicSchema>['submission'] = null;
    if (attempt) {
      if (attempt.data.ownerId !== actor.uid || attempt.data.institutionId !== actor.institutionId || attempt.data.practiceId !== draft.id) throw denied();
      const runId = id.parse(attempt.data.runId), run = (await this.detail(actor, runId)).run;
      if (run.workflow !== 'practice_evaluation') throw denied();
      const raw = await this.load(actor, runId);
      if (raw.command.practiceId !== draft.id) throw denied();
      status = draft.submitted && attempt.data.status === 'completed' && run.status === 'completed' ? 'evaluated' : active(run.status) ? 'pending' : 'failed';
      submission = { runId, leaseExpiresAt: run.leaseExpiresAt, createdAt: z.string().parse(attempt.data.createdAt), answers: z.array(z.object({ questionId: id, response: z.string().max(2000) })).max(3).parse(attempt.data.responses), canRetry: status === 'failed' && ['failed', 'expired'].includes(run.status) && canRecoverEvaluation(run) && z.array(id).parse(attempt.data.evaluationRuns ?? [run.id]).length < 3, retryCount: Math.max(0, z.array(id).parse(attempt.data.evaluationRuns ?? [run.id]).length - 1), error: status === 'failed' ? run.error?.message ?? 'Evaluation did not complete. Your saved responses are retained.' : null };
    }
    return practicePublicSchema.parse({ id: draft.id, runId: draft.runId, topic: draft.topic, difficulty: draft.difficulty, providerMode: draft.providerMode, official: false, createdAt: draft.createdAt, subjectId: draft.command.subjectId ?? null, questions: draft.questions, submitted: !!attempt || draft.submitted, status, submission, evaluation: status === 'evaluated' ? attempt?.data.evaluation : null });
  }
  async practiceHistory(actor: Principal, input: z.input<typeof practiceHistoryQuerySchema>) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['student']), query = practiceHistoryQuerySchema.parse(input);
    const rows = await this.store.query({ collection: 'agentPracticeDrafts', filters: [eq('institutionId', institutionId), eq('ownerId', actor.uid)], order: { field: 'createdAt', direction: 'desc' }, limit: 1001 });
    const records: z.infer<typeof practicePublicSchema>[] = [];
    for (const row of rows.slice(0, 1000)) {
      try { records.push(await this.practice(actor, row.id)); }
      catch (error) { if (!(error instanceof ApiError && error.status === 403)) throw error; }
    }
    records.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id));
    const filtered = records.filter(item => (!query.topic || item.topic.toLowerCase().includes(query.topic.toLowerCase())) && (!query.subjectId || item.subjectId === query.subjectId) && (!query.difficulty || item.difficulty === query.difficulty));
    const index = query.after ? filtered.findIndex(item => item.id === query.after) : -1;
    if (query.after && index < 0) throw new ApiError(400, 'AI_PRACTICE_CURSOR', 'History changed. Refresh from the first page.');
    const page = filtered.slice(index + 1, index + 1 + query.limit);
    const counts = { generated: records.length, evaluated: 0, pending: 0, failed: 0, unattempted: 0 };
    for (const item of records) counts[item.status]++;
    const subjects = new Map<string, string>();
    for (const item of records) if (item.subjectId && !subjects.has(item.subjectId)) { const subject = await this.store.get(`subjects/${item.subjectId}`); if (subject?.data.institutionId === institutionId) subjects.set(item.subjectId, z.string().parse(subject.data.name)); }
    return practiceHistorySchema.parse({ items: page.map(({ questions: _questions, evaluation: _evaluation, submission: _submission, ...item }) => item), counts, subjects: [...subjects].slice(0, 100).map(([id, name]) => ({ id, name })), nextCursor: index + 1 + page.length < filtered.length ? page.at(-1)?.id : null, limited: rows.length > 1000, scope: rows.length > 1000 ? 'Metrics and filters cover the newest 1000 currently authorized drafts.' : 'Metrics cover all currently authorized saved drafts.' });
  }
  async recoverPractice(actor: Principal, practiceId: string, context: WriteContext, operationId?: string) {
    const saved = await this.practice(actor, practiceId);
    if (!saved.submission) throw new ApiError(409, 'AI_PRACTICE_NOT_SUBMITTED', 'No saved submission is available.');
    const run = await this.load(actor, saved.submission.runId);
    if (!operationId || saved.status === 'evaluated' || run.command.operationId === operationId) return workflowRunSchema.parse(run);
    if (!active(run.status) && !saved.submission.canRetry) throw new ApiError(409, 'AI_EVALUATION_NOT_RECOVERABLE', 'This execution cannot be restarted safely. Saved answers remain available.');
    return this.start(actor, workflowStartSchema.parse({ ...run.command, operationId, responses: saved.submission.answers }), context, { previousRunId: run.id });
  }
  async submitPractice(actor: Principal, practiceId: string, input: z.infer<typeof practiceSubmitSchema>, context: WriteContext) {
    const command = practiceSubmitSchema.parse(input), practice = await this.practiceRecord(actor, practiceId);
    return this.start(actor, workflowStartSchema.parse({ operationId: command.operationId, workflow: 'practice_evaluation', practiceId: practice.id, responses: command.answers, subjectId: practice.command.subjectId, difficulty: practice.command.difficulty, topic: practice.topic }), context);
  }
  async operations(actor: Principal) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['administrator']);
    const rows = await this.store.query({ collection: 'agentWorkflowRuns', filters: [eq('institutionId', institutionId)], order: { field: 'createdAt', direction: 'desc' }, limit: 101 });
    const runs = rows.slice(0, 100).map(row => workflowRunSchema.parse(row.data));
    const counts = { queued: 0, running: 0, awaiting_approval: 0, completed: 0, failed: 0, cancelled: 0, expired: 0 };
    for (const run of runs) counts[active(run.status) && Date.now() >= Date.parse(run.leaseExpiresAt) ? 'expired' : run.status]++;
    const durations = runs.flatMap(run => run.usage.durationMs === null ? [] : [run.usage.durationMs]), tokens = runs.flatMap(run => run.usage.reportedTotalTokens === null ? [] : [run.usage.reportedTotalTokens]);
    const proposalCounts: Record<string, number> = {};
    for (const status of ['awaiting_review', 'accepted', 'declined', 'approved', 'rejected', 'cancelled']) proposalCounts[status] = await this.store.count({ collection: 'agentProposals', filters: [eq('institutionId', institutionId), eq('status', status)] });
    return agentOperationsSchema.parse({ measuredAt: new Date().toISOString(), provider: this.env.AI_PROVIDER, configuredModel: this.provider.describe?.().providers.find(value => value.id === this.env.AI_PROVIDER)?.models[0]?.id ?? (this.env.AI_PROVIDER === 'gemini' ? this.env.GEMINI_MODEL ?? null : null), enabled: this.enabled(), sampleLimit: 100, limited: rows.length > 100, counts, quotaFailures: runs.filter(r => r.error?.code === 'AI_QUOTA_EXHAUSTED').length, meanRecordedDurationMs: durations.length ? durations.reduce((n, value) => n + value, 0) / durations.length : null, reportedTokens: tokens.length ? tokens.reduce((n, value) => n + value, 0) : null, usageComplete: runs.length > 0 && runs.every(run => !active(run.status) && run.usage.usageComplete), proposalCounts, limitations: ['Workflow counts and durations describe the latest bounded sample, not service uptime.', 'Token totals contain only provider-reported usage; failed/retried attempts may have unreported usage. Costs are not estimated.', 'Expired leases are reported as expired without automatically repeating model calls.', 'Administrator access provides safe operational aggregates, never private student practice responses or AI result content.'] });
  }
  async providers(actor: Principal) {
    await this.dependencies.authorize(this.store, actor, ['administrator']);
    const provider = this.provider.describe ? this.provider : createAIProvider(this.env);
    if (!provider.describe) throw new ApiError(503, 'AI_DIAGNOSTICS_UNAVAILABLE', 'Provider metadata is unavailable.');
    return providerOperationsSchema.parse(provider.describe());
  }
  async diagnoseProvider(actor: Principal, input: z.infer<typeof providerDiagnosticRequestSchema>, context: WriteContext) {
    const institutionId = await this.dependencies.authorize(this.store, actor, ['administrator']), command = providerDiagnosticRequestSchema.parse(input);
    const provider = this.provider.diagnose ? this.provider : createAIProvider(this.env);
    if (!provider.diagnose) throw new ApiError(503, 'AI_DIAGNOSTICS_UNAVAILABLE', 'Provider diagnostics are unavailable.');
    const operation = hash(institutionId, actor.uid, command.operationId), path = `aiProviderDiagnostics/${operation}`, requestHash = hash(command.provider, command.kind), budgetKey = hash('provider_diagnostic', institutionId, actor.uid), leaseId = `diagnostic-${operation.slice(0, 36)}`, now = Date.now();
    const replay = await this.store.transaction(async tx => {
      await this.dependencies.authorize(tx, actor, ['administrator']);
      const previous = await tx.get(path), userRow = await tx.get(`agentExecutionBudgets/${budgetKey}`), globalRow = await tx.get('agentExecutionBudgets/global');
      if (previous) {
        if (previous.data.requestHash !== requestHash) throw new ApiError(409, 'AI_OPERATION_CONFLICT', 'This diagnostic operation belongs to another request.');
        if (previous.data.result) return providerDiagnosticResultSchema.parse(previous.data.result);
        throw new ApiError(409, 'AI_DIAGNOSTIC_RECORDED', 'The diagnostic was already admitted. It is pending or interrupted; it will not be replayed automatically.');
      }
      const user = budgetSchema.parse(userRow?.data ?? {}), global = budgetSchema.parse(globalRow?.data ?? {}), starts = user.starts.filter(value => value > now - 60000), userLeases = user.leases.filter(value => value.expiresAt > now), globalLeases = global.leases.filter(value => value.expiresAt > now);
      if (userLeases.length > 0 || globalLeases.length >= this.env.AI_WORKFLOW_CONCURRENCY) throw new ApiError(429, 'AI_DIAGNOSTIC_BUSY', 'AEGIS diagnostic admission is busy. No upstream request was dispatched. Wait for the active diagnostic or shared workflow slot to finish.');
      if (starts.length >= 2) throw new ApiError(429, 'AI_DIAGNOSTIC_RATE_LIMIT', `AEGIS allows two diagnostic starts per administrator per minute. No upstream request was dispatched. Start a fresh check after approximately ${Math.max(1, Math.ceil((Math.min(...starts) + 60000 - now) / 1000))} seconds.`);
      context.signal.throwIfAborted();
      const lease = { runId: leaseId, expiresAt: now + Math.min(15000, this.env.REQUEST_TIMEOUT_MS) + 5000 };
      tx.create(path, { id: operation, institutionId, ownerId: actor.uid, requestHash, provider: command.provider, kind: command.kind, status: 'running', createdAt: new Date(now).toISOString(), result: null });
      tx.set(`agentExecutionBudgets/${budgetKey}`, { institutionId, starts: [...starts, now], leases: [...userLeases, lease] });
      tx.set('agentExecutionBudgets/global', { starts: [], leases: [...globalLeases, lease] });
      tx.create(`auditLogs/${hash('provider_diagnostic', operation)}`, { id: hash('provider_diagnostic', operation), institutionId, actorId: actor.uid, action: 'ai_provider.diagnostic_requested', targetType: 'ai_provider', targetId: command.provider, requestId: context.requestId, createdAt: new Date(now).toISOString(), result: 'succeeded', fields: ['provider', 'kind'] });
      return null;
    });
    if (replay) return replay;
    try {
      let result: z.infer<typeof providerDiagnosticResultSchema>;
      try { result = await provider.diagnose(command, context.signal); }
      catch (error) { const failure = providerFailureSchema.safeParse(error instanceof ProviderError ? error.code : null); result = providerDiagnosticResultSchema.parse({ provider: command.provider, kind: command.kind, at: new Date().toISOString(), success: false, latencyMs: null, error: failure.success ? failure.data : 'AI_PROVIDER_UNAVAILABLE', message: 'Diagnostic unavailable; no provider error body or secret is exposed.', actualModel: null }); }
      await this.store.transaction(async tx => { const row = await tx.get(path); if (row && row.data.institutionId === institutionId && row.data.ownerId === actor.uid) tx.set(path, record({ ...row.data, status: 'completed', result, completedAt: new Date().toISOString() })); });
      return result;
    } finally { await this.release({ id: leaseId, institutionId, ownerId: actor.uid }, budgetKey); }
  }
}
