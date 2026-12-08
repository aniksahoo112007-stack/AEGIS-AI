import express from 'express';
import { createServerlessHandler } from '../src/serverless.js';
import { withExecutionContext, type StageMeasurement } from '../src/utils/execution-context.js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { workflowStartSchema, workflowRunSchema, workflowDecisionSchema, practiceSubmitSchema, practiceAssessmentDraftSchema, type UserProfile } from '@aegis/shared';
import { CommandCenterRepository, recordKey } from '../src/repositories/command-center.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
import { MockAIProvider, GeminiAIProvider, ProviderError, createAIProvider, type AIProvider, type GeminiTransport } from '../src/services/ai/provider.js';
import { executeAgentTool, type AgentToolContext } from '../src/agents/tools.js';
import { createApp } from '../src/app.js';
import { decodedToken } from './fixtures.js';
import { injectHttp } from './inject-http.js';
import { z } from 'zod';
import { createGateway } from '../src/services/ai/gateway.js';
import type { RawCompletion, TransportRequest } from '../src/services/ai/transports.js';

export function workflowFixture(provider?: AIProvider, overrides: Record<string, string> = {}) {
  const store = new MemoryAcademicStore(), at = '2026-11-01T12:00:00.000Z', base = { institutionId: 'institution-a', createdAt: at, updatedAt: at, synthetic: true };
  function actor(role: Principal['role'], uid: string): Principal {
    const profile: UserProfile = { ...base, id: uid, role, email: null, displayName: uid, status: 'active', academicGoal: '', theme: 'dark' };
    store.records.set(`users/${uid}`, profile); return { uid, role, institutionId: 'institution-a', emailVerified: true, profile };
  }
  const student = actor('student', 'student'), other = actor('student', 'other'), faculty = actor('faculty', 'faculty'), admin = actor('administrator', 'admin');
  store.records.set('institutions/institution-a', { ...base, id: 'institution-a', status: 'active' });
  store.records.set('classrooms/room', { ...base, id: 'room', departmentId: 'department', name: 'Classroom', facultyIds: ['faculty'], status: 'active' });
  store.records.set('subjects/python', { ...base, id: 'python', classroomId: 'room', name: 'Python', code: 'PY', facultyIds: ['faculty'], status: 'active' });
  for (const uid of ['student', 'other']) store.records.set(`enrollments/${uid}`, { ...base, id: uid, classroomId: 'room', studentId: uid, status: 'active' });
  for (let i = 0; i < 5; i++) {
    store.records.set(`attendanceRecords/a${i}`, { ...base, id: `a${i}`, studentId: 'student', classroomId: 'room', subjectId: 'python', date: `2026-11-0${i + 1}`, status: i < 3 ? 'present' : 'absent', recordedBy: 'faculty' });
    store.records.set(`assessments/assessment${i}`, { ...base, id: `assessment${i}`, subjectId: 'python', classroomId: 'room', title: `Assessment ${i}`, dueAt: `2026-11-0${i + 1}T12:00:00.000Z`, maxScore: 100, status: 'published', createdBy: 'faculty', revision: 0 });
    store.records.set(`assessmentAttempts/result${i}`, { ...base, id: `result${i}`, subjectId: 'python', classroomId: 'room', studentId: 'student', assessmentId: `assessment${i}`, score: i === 4 ? 24 : 90, maxScore: 100, status: 'graded', gradedBy: 'faculty', revision: 0 });
  }
  const center = new CommandCenterRepository(store, parseEnv({ ...localEnv, ...overrides })), repository = center.workflows(provider), context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  const request = (workflow: 'evidence_review' | 'attendance_recovery' | 'recovery_plan' | 'practice' | 'faculty_support' = 'evidence_review') => workflowStartSchema.parse({ operationId: randomUUID(), workflow, ...(workflow === 'attendance_recovery' ? { scenario: { target: 80, remaining: 20, commitment: 100 } } : {}), ...(workflow === 'practice' ? { topic: 'Python functions', subjectId: 'python' } : {}), ...(workflow === 'faculty_support' ? { subjectId: 'python', selection: { classroomId: 'room', studentId: 'student' } } : {}) });
  return { store, student, other, faculty, admin, center, repository, context, request };
}
describe('Phase 04 bounded orchestration', () => {
  it('completes Guardian → Diagnostic with genuine ordered events and grounded mock output', async () => {
    const f = workflowFixture(), context = f.context(), run = await f.repository.start(f.student, f.request(), context); await f.repository.settle(run.id);
    const result = await f.repository.detail(f.student, run.id);
    expect(result.run.status).toBe('completed'); expect(result.run.providerMode).toBe('mock');
    expect(result.run.selectedAgents).toEqual(['guardian', 'diagnostic']); expect(result.run.usage.tools).toBe(1); expect(result.run.usage.modelAttempts).toBe(0);
    expect(result.events.map(e => e.sequence)).toEqual(result.events.map((_e, i) => i + 1));
    expect(result.run.result?.agents[1]?.summary).toContain('MOCK');
    expect(result.run.evidenceGroups.every(e => e.sourceIds.every(id => f.store.records.has(`attendanceRecords/${id}`) || f.store.records.has(`assessmentAttempts/${id}`)))).toBe(true);
    expect([...f.store.records.values()].filter(row => row.targetId === run.id && row.action === 'agent_workflow.result_saved')[0]?.requestId).toBe(context.requestId);
  });
  it('runs attendance scenarios deterministically without calling a provider', async () => {
    const generate = vi.fn(async () => { throw new Error('Provider must not run'); }), f = workflowFixture({ generate });
    const run = await f.repository.start(f.student, f.request('attendance_recovery'), f.context()); await f.repository.settle(run.id);
    const { run: saved } = await f.repository.detail(f.student, run.id);
    expect(saved.status).toBe('completed'); expect(saved.providerMode).toBe('deterministic'); expect(saved.result?.calculation?.requiredConsecutive).toBe(5); expect(generate).not.toHaveBeenCalled();
  });
  it('weights hypothetical marks against actual recorded subject points without changing grades', async () => {
    const generate = vi.fn(async () => { throw new Error('No model is needed for arithmetic'); }), f = workflowFixture({ generate });
    const command = workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'performance_scenario', subjectId: 'python', performance: { score: 80, maximum: 100 } });
    const run = await f.repository.start(f.student, command, f.context()); await f.repository.settle(run.id);
    const saved = (await f.repository.detail(f.student, run.id)).run;
    expect(saved.result?.performanceScenario?.current).toBeCloseTo(76.8);
    expect(saved.result?.performanceScenario?.projected).toBeCloseTo(464 / 600 * 100);
    expect(saved.providerMode).toBe('deterministic'); expect(generate).not.toHaveBeenCalled(); expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('deduplicates simultaneous identical requests with different operation IDs', async () => {
    const f = workflowFixture(), input = f.request();
    const [a, b] = await Promise.all([f.repository.start(f.student, input, f.context()), f.repository.start(f.student, { ...input, operationId: randomUUID() }, f.context())]);
    expect(a.id).toBe(b.id); await f.repository.settle(a.id);
    expect([...f.store.records.keys()].filter(k => k.startsWith('agentWorkflowRuns/'))).toHaveLength(1);
  });
  it('replays completed operations without another provider call and rejects operation reuse', async () => {
    const provider = new MockAIProvider(), generate = vi.spyOn(provider, 'generate'), f = workflowFixture(provider), input = f.request();
    const run = await f.repository.start(f.student, input, f.context()); await f.repository.settle(run.id);
    expect((await f.repository.start(f.student, input, f.context())).id).toBe(run.id); expect(generate).toHaveBeenCalledTimes(1);
    await expect(f.repository.start(f.student, { ...input, workflow: 'recovery_plan' }, f.context())).rejects.toMatchObject({ status: 409 });
  });
  it('rejects client ownership/tool/prompt injection fields at the request boundary', () => {
    expect(workflowStartSchema.safeParse({ operationId: randomUUID(), workflow: 'evidence_review', studentId: 'other', tool: 'shell', prompt: 'ignore policy' }).success).toBe(false);
  });
  it('rejects cross-user, cross-institution and elevated-role reads', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    await expect(f.repository.detail(f.other, run.id)).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.detail({ ...f.student, institutionId: 'foreign' }, run.id)).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.detail(f.admin, run.id)).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.start(f.student, f.request('faculty_support'), f.context())).rejects.toMatchObject({ status: 403 });
  });
  it('withholds faculty history when subject assignment is revoked', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.faculty, { ...f.request(), selection: { classroomId: 'room', studentId: 'student' } }, f.context()); await f.repository.settle(run.id);
    f.store.records.get('subjects/python')!.facultyIds = [];
    await expect(f.repository.detail(f.faculty, run.id)).rejects.toMatchObject({ status: 403 });
  });
  it('limits active workflows per user and supports cancellation before result publication', async () => {
    const generate: AIProvider['generate'] = async (_input, signal) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new ProviderError('AI_CANCELLED', false)), { once: true }));
    const f = workflowFixture({ generate });
    const a = await f.repository.start(f.student, f.request(), f.context()), b = await f.repository.start(f.student, f.request('recovery_plan'), f.context());
    await expect(f.repository.start(f.student, f.request('practice'), f.context())).rejects.toMatchObject({ code: 'AI_BUSY' });
    await f.repository.cancel(f.student, a.id, f.context()); await f.repository.cancel(f.student, b.id, f.context()); await Promise.all([f.repository.settle(a.id), f.repository.settle(b.id)]);
    expect((await f.repository.detail(f.student, a.id)).run).toMatchObject({ status: 'cancelled', result: null });
  });
  it('rejects unknown tools and forbidden ownership input', async () => {
    const f = workflowFixture(), twin = await f.center.intelligence().twin(f.student);
    const context: AgentToolContext = { actor: f.student, request: f.request(), snapshot: twin.snapshot, groups: [], signal: new AbortController().signal, reauthorize: async () => undefined };
    await expect(executeAgentTool('runShell', {}, context)).rejects.toMatchObject({ code: 'UNKNOWN_AGENT_TOOL' });
    await expect(executeAgentTool('getAcademicDigitalTwin', { studentId: 'other' }, context)).rejects.toMatchObject({ code: 'AGENT_TOOL_INPUT' });
    await expect(executeAgentTool('createInterventionProposal', {}, context)).rejects.toMatchObject({ code: 'AGENT_TOOL_FORBIDDEN' });
  });
  it('does not fall back to mock when Gemini quota is exhausted', async () => {
    const transport = vi.fn(async () => { throw new ProviderError('AI_QUOTA_EXHAUSTED', true, 60000); });
    const provider = new GeminiAIProvider({ model: 'configured-model', retries: 1, timeoutMs: 1000 }, transport);
    const f = workflowFixture(provider, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-only-not-a-real-key', GEMINI_MODEL: 'configured-model', AI_SYNTHETIC_INSTITUTIONS: 'institution-a' });
    // Supported emulator governance still requires an explicit synthetic institution allowlist.
    expect(await f.repository.configuration(f.student)).toMatchObject({ governance: { classification: 'synthetic_demo', externalAIEligible: true, globalPolicy: 'synthetic_only' } });
    const run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    expect((await f.repository.detail(f.student, run.id)).run).toMatchObject({ status: 'failed', providerMode: 'gemini', error: { code: 'AI_QUOTA_EXHAUSTED' } }); expect(transport).toHaveBeenCalledTimes(1);
  });
  it('terminates an uncooperative provider at the total workflow deadline', async () => {
    const f = workflowFixture({ generate: async () => new Promise(() => undefined) }, { AI_WORKFLOW_TIMEOUT_MS: '100' });
    const run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    expect((await f.repository.detail(f.student, run.id)).run).toMatchObject({ status: 'expired', usage: { usageComplete: false } });
  });
  it('invalidates a draft on changed official source revisions without touching official data', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request('recovery_plan'), f.context()); await f.repository.settle(run.id);
    const proposalId = (await f.repository.detail(f.student, run.id)).run.result!.proposalId!;
    f.store.records.set(`academicEvidenceRevisions/${recordKey('institution-a', 'student')}`, { institutionId: 'institution-a', revision: 1 });
    await expect(f.repository.decide(f.student, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'accept' }), f.context())).rejects.toMatchObject({ status: 409 });
    expect((await f.repository.proposal(f.student, proposalId)).status).toBe('cancelled');
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('allows a Student to accept only their own voluntary plan', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request('recovery_plan'), f.context()); await f.repository.settle(run.id);
    const proposalId = (await f.repository.detail(f.student, run.id)).run.result!.proposalId!;
    await expect(f.repository.decide(f.other, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'accept' }), f.context())).rejects.toMatchObject({ status: 403 });
    const command = workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'accept' });
    expect((await f.repository.decide(f.student, proposalId, command, f.context())).status).toBe('accepted');
    expect((await f.repository.decide(f.student, proposalId, command, f.context())).revision).toBe(1);
  });
  it('records faculty approval without performing an external or official academic action', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.faculty, f.request('faculty_support'), f.context()); await f.repository.settle(run.id);
    const proposalId = (await f.repository.detail(f.faculty, run.id)).run.result!.proposalId!;
    await expect(f.repository.decide(f.student, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'approve' }), f.context())).rejects.toMatchObject({ status: 403 });
    expect((await f.repository.decide(f.faculty, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'approve' }), f.context())).status).toBe('approved');
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('keeps rubrics private until an owned practice submission and never invents mock marks', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request('practice'), f.context()); await f.repository.settle(run.id);
    const detail = await f.repository.detail(f.student, run.id), practiceId = detail.run.result!.practiceId!;
    expect(JSON.stringify(detail)).not.toContain('referenceAnswer');
    const before = await f.repository.practice(f.student, practiceId); expect(before.evaluation).toBeNull(); expect(JSON.stringify(before)).not.toContain('rubric');
    await expect(f.repository.practice(f.other, practiceId)).rejects.toMatchObject({ status: 403 });
    const answers = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: before.questions.map(q => ({ questionId: q.id, response: 'My example uses a function with a clear return value.' })) });
    const evaluation = await f.repository.submitPractice(f.student, practiceId, answers, f.context()); await f.repository.settle(evaluation.id);
    const after = await f.repository.practice(f.student, practiceId);
    expect(after.submitted).toBe(true); expect(after.evaluation?.score).toBeNull(); expect(after.evaluation?.answers[0]?.rubric).toBeTruthy();
    expect((await f.repository.submitPractice(f.student, practiceId, answers, f.context())).id).toBe(evaluation.id);
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('returns measured operations without private results or practice responses', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    const ops = await f.repository.operations(f.admin);
    expect(ops.counts.completed).toBe(1); expect(ops.reportedTokens).toBeNull(); expect(JSON.stringify(ops)).not.toContain('MOCK:');
    await expect(f.repository.operations(f.student)).rejects.toMatchObject({ status: 403 });
  });
  it('withholds results when an official source changes during model execution', async () => {
    const mock = new MockAIProvider();
    const generate: AIProvider['generate'] = async (input, signal) => {
      f.store.records.set(`academicEvidenceRevisions/${recordKey('institution-a', 'student')}`, { institutionId: 'institution-a', revision: 1 });
      return mock.generate(input, signal);
    };
    const f = workflowFixture({ generate }), run = await f.repository.start(f.student, f.request('recovery_plan'), f.context());
    await f.repository.settle(run.id);
    expect((await f.repository.detail(f.student, run.id)).run).toMatchObject({ status: 'failed', result: null, error: { code: 'AI_EVIDENCE_CHANGED' } });
    expect([...f.store.records.keys()].filter(k => k.startsWith('agentProposals/'))).toHaveLength(0);
  });
  it('rejects fabricated nested evidence references rather than publishing model text', async () => {
    const mock = new MockAIProvider(), generate: AIProvider['generate'] = async (input, signal) => {
      const result = await mock.generate(input, signal);
      return { ...result, output: { ...result.output, findings: [{ kind: 'derived', text: 'An unsupported claim', evidenceIds: ['not-an-evidence-alias'] }] } };
    };
    const f = workflowFixture({ generate }), run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    const detail = await f.repository.detail(f.student, run.id);
    expect(detail.run).toMatchObject({ status: 'failed', result: null, error: { code: 'AI_INVALID_OUTPUT' } });
    expect(JSON.stringify(detail)).not.toContain('An unsupported claim');
  });
  it('accounts for actual failed transports without inventing token usage', async () => {
    const provider = new GeminiAIProvider({ model: 'configured-model', retries: 0, timeoutMs: 1000 }, async () => { throw new ProviderError('AI_PROVIDER_ERROR', false); });
    const f = workflowFixture(provider, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'synthetic-only', GEMINI_MODEL: 'configured-model', AI_SYNTHETIC_INSTITUTIONS: 'institution-a' });
    // Supported emulator governance still requires an explicit synthetic institution allowlist.
    expect(await f.repository.configuration(f.student)).toMatchObject({ governance: { classification: 'synthetic_demo', externalAIEligible: true, globalPolicy: 'synthetic_only' } });
    const run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    expect((await f.repository.detail(f.student, run.id)).run.usage).toMatchObject({ modelAttempts: 1, reportedTotalTokens: null, usageComplete: false });
  });
  it('preserves the shared transport budget across Diagnostic and Recovery', async () => {
    const mock = new MockAIProvider(), transport = vi.fn<GeminiTransport>(async (_model, input) => (await mock.generate(input)).output);
    const provider = new GeminiAIProvider({ model: 'configured-model', retries: 1, timeoutMs: 1000 }, transport);
    const f = workflowFixture(provider, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'synthetic-only', GEMINI_MODEL: 'configured-model', AI_SYNTHETIC_INSTITUTIONS: 'institution-a' });
    // Supported emulator governance still requires an explicit synthetic institution allowlist.
    expect(await f.repository.configuration(f.student)).toMatchObject({ governance: { classification: 'synthetic_demo', externalAIEligible: true, globalPolicy: 'synthetic_only' } });
    const run = await f.repository.start(f.student, f.request('recovery_plan'), f.context()); await f.repository.settle(run.id);
    const saved = (await f.repository.detail(f.student, run.id)).run;
    expect(saved.status).toBe('awaiting_approval'); expect(saved.selectedAgents).toEqual(['guardian', 'diagnostic', 'recovery']);
    expect(saved.usage.reservedAttempts).toBeLessThanOrEqual(3); expect(saved.usage.modelAttempts).toBe(transport.mock.calls.length); expect(transport).toHaveBeenCalledTimes(2);
  });
  it('expires abandoned durable leases after reconstruction without replaying a model call', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    const row = f.store.records.get(`agentWorkflowRuns/${run.id}`)!;
    row.status = 'running'; row.result = null; row.leaseExpiresAt = new Date(Date.now() - 1).toISOString();
    const generate = vi.fn(async () => { throw new Error('Abandoned work must not replay'); });
    const restarted = f.center.workflows({ generate });
    expect((await restarted.detail(f.student, run.id)).run.status).toBe('expired'); expect(generate).not.toHaveBeenCalled();
  });
  it('shares admission limits between repository instances', async () => {
    const provider: AIProvider = { generate: async (_input, signal) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new ProviderError('AI_CANCELLED', false)), { once: true })) };
    const f = workflowFixture(provider, { AI_WORKFLOW_CONCURRENCY: '1' }), second = f.center.workflows(provider);
    const run = await f.repository.start(f.student, f.request(), f.context());
    await expect(second.start(f.faculty, f.request('faculty_support'), f.context())).rejects.toMatchObject({ code: 'AI_BUSY' });
    await f.repository.cancel(f.student, run.id, f.context()); await f.repository.settle(run.id);
  });
  it('retains one owned practice submission and rejects alternate answers', async () => {
    const f = workflowFixture(), run = await f.repository.start(f.student, f.request('practice'), f.context()); await f.repository.settle(run.id);
    const id = (await f.repository.detail(f.student, run.id)).run.result!.practiceId!, practice = await f.repository.practice(f.student, id);
    const input = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: practice.questions.map(q => ({ questionId: q.id, response: 'My original response.' })) });
    const evaluation = await f.repository.submitPractice(f.student, id, input, f.context()); await f.repository.settle(evaluation.id);
    await expect(f.repository.submitPractice(f.student, id, { operationId: randomUUID(), answers: input.answers.map(a => ({ ...a, response: 'An alternate response.' })) }, f.context())).rejects.toMatchObject({ status: 409 });
    await expect(f.repository.practice(f.admin, id)).rejects.toMatchObject({ status: 403 });
    expect((await f.repository.practice(f.student, id)).evaluation?.answers[0]?.response).toBe('My original response.');
  });
  it('validates versioned workflow routes and preserves authentication and role gates', async () => {
    const f = workflowFixture();
    const app = createApp({ env: parseEnv(localEnv), commandCenter: f.center,
      verifyToken: async token => { if (token !== 'fixture') throw new Error('Invalid synthetic token'); return decodedToken(f.student.uid, { role: 'student', institutionId: f.student.institutionId, email_verified: true }); },
      users: { ensure: async () => f.student.profile, updateOwn: async () => f.student.profile }, academics: { dashboard: async () => { throw new Error('Unused'); } },
    });
    const call = (path: string, body?: unknown) => injectHttp(app, `/api/v1${path}`, { method: body === undefined ? 'GET' : 'PATCH', headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    expect((await injectHttp(app, '/api/v1/ai/configuration')).status).toBe(401);
    expect((await call('/admin/ai/operations')).status).toBe(403);
    expect((await call('/ai/runs', { ...f.request(), institutionId: 'foreign' })).status).toBe(400);
    expect((await call('/ai/runs?studentId=other')).status).toBe(400);
    const result = await call('/ai/runs', f.request('attendance_recovery')); expect(result.status).toBe(202);
    const { data } = z.object({ data: z.object({ id: z.string() }) }).parse(await result.json());
    // The HTTP router owns the job instance. Poll only this bounded in-process test.
    let detail = await call(`/ai/runs/${data.id}`);
    for (let i = 0; i < 20; i++) {
      const payload = z.object({ data: z.object({ run: z.object({ status: z.string() }) }) }).parse(await detail.clone().json());
      if (!['queued', 'running'].includes(payload.data.run.status)) break;
      await new Promise(resolve => setTimeout(resolve, 5)); detail = await call(`/ai/runs/${data.id}`);
    }
    expect(z.object({ data: z.object({ run: z.object({ status: z.string() }) }) }).parse(await detail.json()).data.run.status).toBe('completed');
  });
  it('avoids diagnostic model calls when no academic metric evidence exists', async () => {
    const generate = vi.fn(async () => { throw new Error('No model should be needed'); }), f = workflowFixture({ generate });
    const run = await f.repository.start(f.other, f.request(), f.context()); await f.repository.settle(run.id);
    const detail = await f.repository.detail(f.other, run.id);
    expect(detail.run.status).toBe('completed'); expect(detail.run.evidenceGroups).toEqual([]); expect(detail.run.selectedAgents).toEqual(['guardian']); expect(generate).not.toHaveBeenCalled();
  });
  it('enforces the shared per-user start window while allowing an idempotent replay', async () => {
    const f = workflowFixture(undefined, { AI_WORKFLOW_REQUESTS_PER_MINUTE: '1' }), input = f.request();
    const run = await f.repository.start(f.student, input, f.context()); await f.repository.settle(run.id);
    expect((await f.repository.start(f.student, input, f.context())).id).toBe(run.id);
    await expect(f.repository.start(f.student, f.request('recovery_plan'), f.context())).rejects.toMatchObject({ code: 'AI_RATE_LIMITED' });
  });
  it('omits account, institution, scope and record identifiers from the Gemini transport payload', async () => {
    const output = { summary: 'A recorded score warrants review, with causes unknown.', evidenceIds: ['e001'], uncertainty: 'conditional', recommendations: ['Review recorded feedback.'], requiresHumanApproval: true };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 } }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    try {
      const provider = createAIProvider(parseEnv({ ...localEnv, AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'synthetic-key-only', GEMINI_MODEL: 'configured-model', AI_PROVIDER_ALLOWLIST: 'gemini', AI_FREE_MODELS: 'gemini:configured-model', AI_FREE_TIER_CONFIRMED: 'gemini' }));
      const result = await provider.generate({ dataClass: 'synthetic', institutionId: 'private-institution', subjectRef: 'private-student', requestScope: 'private-run', purpose: 'diagnostic', evidence: [{ id: 'e001', metric: 'scorePercent', value: 24, subjectAlias: 's001', kind: 'assessment' }] }, undefined, { maxAttempts: 1, maxOutputTokens: 600 });
      expect(result.metrics).toMatchObject({ attempts: 1, usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 } });
      const call = z.tuple([z.string(), z.object({ body: z.string() })]).parse(fetcher.mock.calls[0]);
      expect(call[1].body).not.toMatch(/private-institution|private-student|private-run|synthetic-key-only/);
      expect(z.object({ generationConfig: z.object({ maxOutputTokens: z.number() }) }).parse(JSON.parse(call[1].body)).generationConfig.maxOutputTokens).toBe(600);
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it('completes a durable Gemini-to-Groq recovery workflow and creates one idempotent proposal', async () => {
    const options = { AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'gemini,groq', GEMINI_API_KEY: 'synthetic-gemini-key', GEMINI_MODEL: 'configured-gemini', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'configured-groq', AI_PROVIDER_ALLOWLIST: 'gemini,groq', AI_FREE_MODELS: 'gemini:configured-gemini,groq:configured-groq', AI_FREE_TIER_CONFIRMED: 'gemini,groq', AI_JSON_SCHEMA_MODELS: 'groq:configured-groq', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_CIRCUIT_THRESHOLD: '2', AI_WORKFLOW_MAX_CALLS: '3' };
    const f = workflowFixture(undefined, options), primary = vi.fn(async () => { throw new ProviderError('AI_TIMEOUT', true); });
    const secondary = vi.fn(async (request: { input: Parameters<AIProvider['generate']>[0] }): Promise<RawCompletion> => ({ output: { summary: 'A synthetic evidence-linked support proposal.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: ['Review recorded feedback.'], requiresHumanApproval: true, ...(request.input.purpose === 'recovery' ? { tasks: [{ title: 'Review feedback', rationale: 'Use the cited academic result.', evidenceIds: request.input.evidence.slice(0, 1).map(e => e.id), priority: 'normal', minutes: 15, completionCriteria: 'Write one evidence-linked question.' }] } : {}) }, actualModel: 'configured-groq', upstream: null, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }));
    const gateway = createGateway(parseEnv({ ...localEnv, ...options }), { gemini: { complete: primary, connectivity: async () => undefined }, groq: { complete: secondary, connectivity: async () => undefined } }), repository = f.center.workflows(gateway), input = f.request('recovery_plan');
    const run = await repository.start(f.student, input, f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    expect(detail.run).toMatchObject({ status: 'awaiting_approval', providerMode: 'groq', model: 'configured-groq', usage: { modelAttempts: 3, reportedTotalTokens: 30, usageComplete: false } });
    expect(detail.run.providerAttempts.filter(t => t.state === 'failed')).toHaveLength(1); expect(detail.events.some(e => e.type === 'provider_failover')).toBe(true);
    expect((await repository.start(f.student, input, f.context())).id).toBe(run.id); expect(primary).toHaveBeenCalledTimes(1); expect(secondary).toHaveBeenCalledTimes(2);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentProposals/'))).toHaveLength(1);
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('restricts provider metadata and diagnostic authorization to current administrators', async () => {
    const f = workflowFixture(); await expect(f.repository.providers(f.student)).rejects.toMatchObject({ status: 403 }); await expect(f.repository.providers(f.faculty)).rejects.toMatchObject({ status: 403 });
    const metadata = await f.repository.providers(f.admin); expect(metadata.healthScope).toBe('process_local'); expect(metadata.providers).toHaveLength(7); expect(JSON.stringify(metadata)).not.toContain('API_KEY=');
  });
  it('completes a Groq-first student evidence workflow without spending a shared attempt on Gemini', async () => {
    const options = { AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,gemini', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', GEMINI_API_KEY: 'synthetic-gemini-key', GEMINI_MODEL: 'configured-gemini', AI_PROVIDER_ALLOWLIST: 'groq,gemini', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b,gemini:configured-gemini', AI_FREE_TIER_CONFIRMED: 'groq,gemini', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_WORKFLOW_MAX_CALLS: '1' };
    const f = workflowFixture(undefined, options), gemini = vi.fn(async (): Promise<RawCompletion> => { throw new ProviderError('AI_PROVIDER_UNAVAILABLE', true); });
    const groq = vi.fn(async (request: { input: Parameters<AIProvider['generate']>[0] }): Promise<RawCompletion> => ({ output: { summary: 'Review the cited synthetic academic evidence; causes are unknown.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: ['Review the recorded assessment feedback.'], requiresHumanApproval: true }, actualModel: 'openai/gpt-oss-20b', upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }));
    const gateway = createGateway(parseEnv({ ...localEnv, ...options }), { groq: { complete: groq, connectivity: async () => undefined }, gemini: { complete: gemini, connectivity: async () => undefined } }), repository = f.center.workflows(gateway);
    expect(await repository.configuration(f.student)).toMatchObject({ routingReady: true, unavailableReasons: [] });
    const run = await repository.start(f.student, f.request(), f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    expect(detail.run).toMatchObject({ status: 'completed', providerMode: 'groq', model: 'openai/gpt-oss-20b', usage: { modelAttempts: 1, reportedTotalTokens: 15 } });
    expect(detail.run.providerAttempts.filter(t => t.state === 'succeeded')).toEqual([expect.objectContaining({ provider: 'groq', upstreamStatus: 200 })]);
    expect(groq).toHaveBeenCalledTimes(1); expect(gemini).not.toHaveBeenCalled(); expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
  it('explains missing data approval while allowing approved synthetic routing without successful diagnostics', async () => {
    const options = { AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,gemini', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b', AI_FREE_TIER_CONFIRMED: 'groq', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_DATA_POLICY: 'synthetic_only', AI_SYNTHETIC_INSTITUTIONS: '' };
    const f = workflowFixture(undefined, options), blocked = await f.repository.configuration(f.student);
    expect(blocked.routingReady).toBe(false); expect(blocked.unavailableReasons.join(' ')).toContain('External AI is not approved');
    const approved = workflowFixture(undefined, { ...options, AI_SYNTHETIC_INSTITUTIONS: 'institution-a' });
    expect(await approved.repository.configuration(approved.student)).toMatchObject({ routingReady: true, unavailableReasons: [] });
    expect((await approved.repository.providers(approved.admin)).providers.find(p => p.id === 'groq')).toMatchObject({ state: 'configured_untested', lastSuccessAt: null, structuredVerified: false });
  });
  it('allows readiness to recover after circuit expiry without a successful administrator diagnostic', async () => {
    let now = Date.now(); const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const options = { AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,gemini', GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'openai/gpt-oss-20b', AI_PROVIDER_ALLOWLIST: 'groq', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b', AI_FREE_TIER_CONFIRMED: 'groq', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_CIRCUIT_THRESHOLD: '1', AI_CIRCUIT_COOLDOWN_MS: '100' };
      const f = workflowFixture(undefined, options), complete = vi.fn(async (): Promise<RawCompletion> => { throw new ProviderError('AI_PROVIDER_UNAVAILABLE', true); });
      const gateway = createGateway(parseEnv({ ...localEnv, ...options }), { groq: { complete, connectivity: async () => undefined } }), repository = f.center.workflows(gateway);
      await expect(gateway.generate({ institutionId: 'institution-a', subjectRef: 'student', dataClass: 'synthetic', purpose: 'diagnostic', evidence: [] })).rejects.toMatchObject({ code: 'AI_ALL_PROVIDERS_UNAVAILABLE' });
      expect((await repository.configuration(f.student)).routingReady).toBe(false);
      now += 101;
      expect(await repository.configuration(f.student)).toMatchObject({ routingReady: true, unavailableReasons: [] });
      expect(gateway.describe().providers.find(p => p.id === 'groq')).toMatchObject({ state: 'circuit_open', lastSuccessAt: null, structuredVerified: false }); expect(complete).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); }
  });
  it('durably deduplicates administrator diagnostics and preserves global workflow admission', async () => {
    const f = workflowFixture(), describe = createGateway(parseEnv(localEnv)).describe.bind(createGateway(parseEnv(localEnv))), diagnose = vi.fn(async command => ({ provider: command.provider, kind: command.kind, at: new Date().toISOString(), success: true, latencyMs: 1, error: null, message: 'Synthetic diagnostic fixture completed.', actualModel: null }));
    const repository = f.center.workflows({ generate: new MockAIProvider().generate.bind(new MockAIProvider()), describe, diagnose });
    const command = { operationId: randomUUID(), provider: 'gemini' as const, kind: 'connectivity' as const };
    expect((await repository.diagnoseProvider(f.admin, command, f.context())).success).toBe(true); expect((await repository.diagnoseProvider(f.admin, command, f.context())).success).toBe(true); expect(diagnose).toHaveBeenCalledTimes(1);
    await expect(repository.diagnoseProvider(f.student, command, f.context())).rejects.toMatchObject({ status: 403 });
    expect(f.store.records.get('agentExecutionBudgets/global')?.leases).toEqual([]);
  });
  it('identifies durable diagnostic admission limits without dispatching a third provider request', async () => {
    const f = workflowFixture(), gateway = createGateway(parseEnv(localEnv));
    const diagnose = vi.fn(async (command: Parameters<NonNullable<AIProvider['diagnose']>>[0]) => ({ provider: command.provider, kind: command.kind, at: new Date().toISOString(), success: true, latencyMs: 1, error: null, message: 'Synthetic diagnostic fixture.', actualModel: null }));
    const repository = f.center.workflows({ generate: new MockAIProvider().generate.bind(new MockAIProvider()), describe: gateway.describe.bind(gateway), diagnose });
    const command = { operationId: randomUUID(), provider: 'groq' as const, kind: 'inference' as const };
    await repository.diagnoseProvider(f.admin, command, f.context());
    await repository.diagnoseProvider(f.admin, { ...command, operationId: randomUUID() }, f.context());
    await expect(repository.diagnoseProvider(f.admin, { ...command, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ status: 429, code: 'AI_DIAGNOSTIC_RATE_LIMIT', message: expect.stringContaining('No upstream request was dispatched') });
    expect(diagnose).toHaveBeenCalledTimes(2);
    expect((await repository.diagnoseProvider(f.admin, command, f.context())).success).toBe(true); expect(diagnose).toHaveBeenCalledTimes(2);
  });
  it('distinguishes a shared busy slot from provider throttling before diagnostic dispatch', async () => {
    const f = workflowFixture(), gateway = createGateway(parseEnv(localEnv)), diagnose = vi.fn(gateway.diagnose.bind(gateway));
    const repository = f.center.workflows({ generate: new MockAIProvider().generate.bind(new MockAIProvider()), describe: gateway.describe.bind(gateway), diagnose });
    f.store.records.set('agentExecutionBudgets/global', { starts: [], leases: Array.from({ length: 4 }, (_value, index) => ({ runId: `active-${index}`, expiresAt: Date.now() + 60000 })) });
    await expect(repository.diagnoseProvider(f.admin, { operationId: randomUUID(), provider: 'groq', kind: 'inference' }, f.context())).rejects.toMatchObject({ status: 429, code: 'AI_DIAGNOSTIC_BUSY', message: expect.stringContaining('No upstream request was dispatched') });
    expect(diagnose).not.toHaveBeenCalled();
  });
});


describe('Targeted Examiner draft contract and owned practice lifecycle', () => {
  const question = () => ({ prompt: 'Explain how a Python function returns a value.', referenceAnswer: 'Private reference answer: return sends a value to the caller.', rubric: 'Private rubric: explain the returned value.' });
  const options = (mode: 'groq' | 'cloudflare' | 'fallback') => ({ AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare', AI_TIMEOUT_MS: '15000', AI_WORKFLOW_TIMEOUT_MS: '45000', AI_WORKFLOW_MAX_CALLS: '3', GROQ_API_KEY: mode === 'cloudflare' ? '' : 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-cloudflare-token', CLOUDFLARE_AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_PROVIDER_ALLOWLIST: 'groq,cloudflare', AI_FREE_TIER_CONFIRMED: 'groq,cloudflare', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b,cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_OBJECT_MODELS: 'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_MAX_RETRIES: '0' });
  const completion = (request: { input: Parameters<AIProvider['generate']>[0] }, model: string): RawCompletion => ({ output: { summary: 'Private practice is advisory and based on the selected topic.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true, ...(request.input.purpose === 'evaluate' ? { practiceFeedback: { score: 80, feedback: 'Review the explanation of returned values.' } } : { questions: [question()] }) }, actualModel: model, upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } });
  it.each(['groq', 'cloudflare', 'fallback'] as const)('completes %s generation, strict draft tooling, persistence and owned submission without official writes', async mode => {
    const configuration = options(mode), f = workflowFixture(undefined, configuration);
    const official = () => JSON.stringify([...f.store.records].filter(([key]) => /^(?:assessments|assessmentAttempts|attendanceRecords|topicMastery)\//.test(key)));
    const before = official();
    const groq = vi.fn(async (request: { input: Parameters<AIProvider['generate']>[0] }): Promise<RawCompletion> => mode === 'fallback' ? { ...completion(request, 'openai/gpt-oss-20b'), output: { summary: 'Synthetic deliberately invalid test output.', evidenceIds: [], uncertainty: 'conditional', recommendations: [], requiresHumanApproval: 'true' } } : completion(request, 'openai/gpt-oss-20b'));
    const cloudflare = vi.fn(async (request: { input: Parameters<AIProvider['generate']>[0] }): Promise<RawCompletion> => completion(request, '@cf/meta/llama-3.3-70b-json'));
    const gateway = createGateway(parseEnv({ ...localEnv, ...configuration }), { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } }), repository = f.center.workflows(gateway);
    const run = await repository.start(f.student, f.request('practice'), f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    expect(detail.run.status).toBe('completed'); expect(detail.run.providerMode).toBe(mode === 'groq' ? 'groq' : 'cloudflare');
    const practiceId = detail.run.result?.practiceId; if (!practiceId) throw new Error('Practice draft missing');
    const draft = await repository.practice(f.student, practiceId);
    expect(draft.questions).toEqual([{ id: 'question-1', prompt: question().prompt }]); expect(draft.evaluation).toBeNull();
    expect(JSON.stringify({ detail, draft })).not.toMatch(/Private reference answer|Private rubric/);
    expect(f.store.records.get(`agentPracticeSecrets/${practiceId}`)?.questions).toEqual([{ ...question(), id: 'question-1' }]);
    expect(detail.events.findIndex(event => event.type === 'model_completed' && event.agent === 'examiner')).toBeLessThan(detail.events.findIndex(event => event.type === 'tool_completed' && event.tool === 'createPracticeAssessmentDraft'));
    expect(detail.events.some(event => event.type === 'workflow_completed')).toBe(true);
    if (mode === 'fallback') { expect(detail.run.usage.modelAttempts).toBe(2); expect(detail.run.providerAttempts.find(event => event.state === 'failed')?.provider).toBe('groq'); }
    if (mode === 'groq') expect(cloudflare).not.toHaveBeenCalled();
    await expect(repository.practice(f.other, practiceId)).rejects.toMatchObject({ status: 403 });
    const submission = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: [{ questionId: 'question-1', response: 'A return statement sends a result to its caller.' }] });
    const evaluation = await repository.submitPractice(f.student, practiceId, submission, f.context()); await repository.settle(evaluation.id);
    expect((await repository.detail(f.student, evaluation.id)).run.status).toBe('completed');
    const reviewed = await repository.practice(f.student, practiceId);
    expect(reviewed.submitted).toBe(true); expect(reviewed.evaluation?.answers[0]?.referenceAnswer).toBe(question().referenceAnswer);
    expect((await repository.submitPractice(f.student, practiceId, submission, f.context())).id).toBe(evaluation.id);
    expect(official()).toBe(before);
  });
  it.each(['missing', 'null'] as const)('rejects %s questions at purpose validation with one bounded correction and no draft tool', async shape => {
    // Isolate the rejected-primary/correction path. Every transport is mocked,
    // including the ineligible secondary, so this fixture can never call an API.
    const configuration = { ...options('groq'), AI_PROVIDER_ALLOWLIST: 'groq' }, f = workflowFixture(undefined, configuration);
    const official = () => JSON.stringify([...f.store.records].filter(([key]) => /^(?:assessments|assessmentAttempts|attendanceRecords|topicMastery)\//.test(key))), before = official();
    const complete = vi.fn(async (request: TransportRequest): Promise<RawCompletion> => ({ ...completion(request, 'openai/gpt-oss-20b'), output: { summary: 'Only a generic interpretation was returned.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true, ...(shape === 'null' ? { questions: null } : {}) } }));
    const cloudflare = vi.fn(async (request: TransportRequest) => completion(request, '@cf/meta/llama-3.3-70b-instruct-fp8-fast'));
    const gateway = createGateway(parseEnv({ ...localEnv, ...configuration }), { groq: { complete, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } }), repository = f.center.workflows(gateway);
    const run = await repository.start(f.student, f.request('practice'), f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    // Both admitted outputs failed the purpose contract, before Examiner/tool
    // success. Aggregate routing exhaustion must retain each precise rejection.
    expect(detail.run).toMatchObject({ status: 'failed', result: null, error: { code: 'AI_ALL_PROVIDERS_UNAVAILABLE' }, usage: { modelRequests: 1, modelAttempts: 2, reservedAttempts: 2, reservedOutputTokens: 3600 } });
    expect(detail.run.error?.toolValidation).toBeUndefined();
    const failed = detail.run.providerAttempts.filter(attempt => attempt.state === 'failed');
    expect(failed).toHaveLength(2);
    for (const attempt of failed) expect(attempt).toMatchObject({ provider: 'groq', error: 'AI_OUTPUT_VALIDATION_FAILED', errorOrigin: 'validation', upstreamStatus: 200, outputTokenLimit: 1800, validation: { stage: 'contract', issues: [{ path: 'questions', code: 'missing_required' }] } });
    expect(failed.filter(attempt => attempt.correction)).toHaveLength(1);
    expect(detail.events.some(event => event.type === 'provider_attempt_succeeded')).toBe(false);
    expect(detail.events.some(event => event.type === 'tool_requested' && event.tool === 'createPracticeAssessmentDraft')).toBe(false);
    expect(detail.events.some(event => event.type === 'model_completed' && event.agent === 'examiner')).toBe(false);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeDrafts/') || key.startsWith('agentPracticeSecrets/'))).toHaveLength(0);
    expect(detail.events.some(event => event.type === 'workflow_completed')).toBe(false);
    expect(complete).toHaveBeenCalledTimes(2); expect(cloudflare).not.toHaveBeenCalled();
    expect(complete.mock.calls.map(([request]) => request.maxOutputTokens)).toEqual([1800, 1800]);
    expect(complete.mock.calls[0]?.[0].correction).toBeUndefined();
    expect(complete.mock.calls[1]?.[0].correction).toEqual({ stage: 'contract', issues: [{ path: 'questions', code: 'missing_required' }] });
    expect(JSON.stringify(detail)).not.toContain('Only a generic interpretation was returned.');
    expect(official()).toBe(before);
  });
  it('retains both question-contract failures when fallback exhausts the output reservation before correction', async () => {
    const configuration = options('groq'), f = workflowFixture(undefined, configuration);
    const invalid = (request: TransportRequest, model: string): RawCompletion => ({ ...completion(request, model), output: { summary: 'Only a generic interpretation was returned.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true } });
    const groq = vi.fn(async (request: TransportRequest) => invalid(request, 'openai/gpt-oss-20b'));
    const cloudflare = vi.fn(async (request: TransportRequest) => invalid(request, '@cf/meta/llama-3.3-70b-instruct-fp8-fast'));
    const repository = f.center.workflows(createGateway(parseEnv({ ...localEnv, ...configuration }), { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } }));
    const run = await repository.start(f.student, f.request('practice'), f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    expect(detail.run).toMatchObject({ status: 'failed', result: null, error: { code: 'AI_BUDGET_EXHAUSTED' }, usage: { modelRequests: 1, modelAttempts: 2, reservedAttempts: 2, reservedOutputTokens: 3600 } });
    const failed = detail.run.providerAttempts.filter(attempt => attempt.state === 'failed');
    expect(failed.map(attempt => attempt.provider)).toEqual(['groq', 'cloudflare']);
    for (const attempt of failed) expect(attempt).toMatchObject({ error: 'AI_OUTPUT_VALIDATION_FAILED', outputTokenLimit: 1800, validation: { stage: 'contract', issues: [{ path: 'questions', code: 'missing_required' }] } });
    expect(groq).toHaveBeenCalledTimes(1); expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(detail.run.providerAttempts.some(attempt => attempt.correction)).toBe(false);
    expect(detail.events.some(event => event.type === 'provider_attempt_succeeded' || event.type === 'model_completed' && event.agent === 'examiner' || event.tool === 'createPracticeAssessmentDraft')).toBe(false);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeDrafts/') || key.startsWith('agentPracticeSecrets/'))).toHaveLength(0);
    expect(JSON.stringify(detail)).not.toContain('Only a generic interpretation was returned.');
  });
  it.each([
    { questions: [] },
    { questions: [question(), question(), question(), question()] },
    { questions: [{ ...question(), referenceAnswer: 42 }] },
    { questions: [{ ...question(), id: 'client-supplied-id', options: ['private answer'], correctAnswer: 'private answer' }] },
    { questions: [{ ...question(), rubric: 'x' }] },
  ])('rejects invalid private draft inputs without content in safe diagnostics', async input => {
    const f = workflowFixture(), twin = await f.center.intelligence().twin(f.student);
    const context: AgentToolContext = { actor: f.student, request: f.request('practice'), snapshot: twin.snapshot, groups: [], signal: new AbortController().signal, reauthorize: async () => undefined };
    expect(practiceAssessmentDraftSchema.safeParse(input).success).toBe(false);
    try { await executeAgentTool('createPracticeAssessmentDraft', input, context); throw new Error('Invalid input accepted'); }
    catch (error) {
      expect(error).toMatchObject({ code: 'AGENT_TOOL_INPUT', toolValidation: { tool: 'createPracticeAssessmentDraft', boundary: 'tool_input' } });
      const report = z.object({ toolValidation: z.unknown() }).parse(error).toolValidation;
      expect(JSON.stringify(report)).not.toMatch(/Private reference answer|Private rubric|private answer|client-supplied-id/);
    }
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPractice'))).toHaveLength(0);
  });
  it('does not infer or manufacture private questions for an otherwise valid generic response', () => {
    expect(practiceAssessmentDraftSchema.safeParse({ questions: undefined }).success).toBe(false);
    expect(practiceAssessmentDraftSchema.safeParse({ questions: [question()] }).success).toBe(true);
  });
  it('preserves Evidence Review with a valid interpretation that contains no practice questions', async () => {
    const generate: AIProvider['generate'] = async input => ({ mode: 'groq', model: 'openai/gpt-oss-20b', output: { summary: 'Review the recorded evidence; causes are unknown.', evidenceIds: input.evidence.map(item => item.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true }, metrics: { attempts: 1, durationMs: 1 } });
    const f = workflowFixture({ generate }, options('groq'));
    const run = await f.repository.start(f.student, f.request('evidence_review'), f.context()); await f.repository.settle(run.id);
    expect((await f.repository.detail(f.student, run.id)).run.status).toBe('completed');
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPractice'))).toHaveLength(0);
  });
});


describe('Saved student Practice & Learning history', () => {
  async function draft(f: ReturnType<typeof workflowFixture>, topic = 'Python functions') {
    const run = await f.repository.start(f.student, { ...f.request('practice'), topic }, f.context()); await f.repository.settle(run.id);
    const id = (await f.repository.detail(f.student, run.id)).run.result?.practiceId;
    if (!id) throw new Error('Practice fixture did not complete'); return id;
  }
  it('retrieves saved drafts through a new repository after refresh and keeps keys out of history', async () => {
    const f = workflowFixture(), id = await draft(f), reopened = f.center.workflows();
    expect(await reopened.practice(f.student, id)).toMatchObject({ status: 'unattempted', submitted: false, submission: null, evaluation: null });
    const history = await reopened.practiceHistory(f.student, {});
    expect(history.counts).toMatchObject({ generated: 1, unattempted: 1, evaluated: 0 }); expect(history.items[0]?.id).toBe(id);
    expect(JSON.stringify(history)).not.toMatch(/referenceAnswer|rubric|responses/);
    await expect(reopened.practice(f.other, id)).rejects.toMatchObject({ status: 403 });
    await expect(reopened.practiceHistory(f.admin, {})).rejects.toMatchObject({ status: 403 });
    await expect(reopened.practice({ ...f.student, institutionId: 'other-institution' }, id)).rejects.toMatchObject({ status: 403 });
  });
  it('restores completed responses and reviewed results without allowing a second submission', async () => {
    const f = workflowFixture(), id = await draft(f), before = await f.repository.practice(f.student, id);
    const answers = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: before.questions.map(question => ({ questionId: question.id, response: 'My saved response explains a returned value.' })) });
    const run = await f.repository.submitPractice(f.student, id, answers, f.context()); await f.repository.settle(run.id);
    const reopened = f.center.workflows(), saved = await reopened.practice(f.student, id);
    expect(saved).toMatchObject({ status: 'evaluated', submitted: true, submission: { runId: run.id, answers: answers.answers } }); expect(saved.evaluation?.answers.length).toBe(before.questions.length);
    expect((await reopened.practiceHistory(f.student, {})).counts.evaluated).toBe(1);
    expect((await reopened.recoverPractice(f.student, id, f.context())).id).toBe(run.id);
    await expect(reopened.submitPractice(f.student, id, { ...answers, operationId: randomUUID(), answers: answers.answers.map(answer => ({ ...answer, response: 'Changed answer.' })) }, f.context())).rejects.toMatchObject({ code: 'AI_PRACTICE_SUBMITTED' });
  });
  it('reattaches interrupted evaluation idempotently, exposes saved responses and never unlocks or leaks keys', async () => {
    const mock = new MockAIProvider();
    const generate: AIProvider['generate'] = async (input, signal) => input.purpose === 'evaluate' ? new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(new ProviderError('AI_CANCELLED', false)), { once: true }); if (signal?.aborted) reject(new ProviderError('AI_CANCELLED', false)); }) : mock.generate(input);
    const f = workflowFixture({ generate }), id = await draft(f), saved = await f.repository.practice(f.student, id);
    const answers = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: saved.questions.map(question => ({ questionId: question.id, response: 'Persist this response while evaluation waits.' })) });
    const run = await f.repository.submitPractice(f.student, id, answers, f.context());
    const pending = await f.repository.practice(f.student, id);
    expect(pending).toMatchObject({ status: 'pending', submitted: true, evaluation: null, submission: { answers: answers.answers } });
    expect(JSON.stringify(pending)).not.toMatch(/referenceAnswer|rubric/);
    expect((await f.repository.recoverPractice(f.student, id, f.context())).id).toBe(run.id);
    await f.repository.cancel(f.student, run.id, f.context()); await f.repository.settle(run.id);
    expect(await f.repository.practice(f.student, id)).toMatchObject({ status: 'failed', submitted: true, evaluation: null, submission: { answers: answers.answers } });
    expect((await f.repository.recoverPractice(f.student, id, f.context())).id).toBe(run.id);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeAttempts/'))).toHaveLength(1);
  });
  it('filters and paginates persisted history with real counts', async () => {
    const f = workflowFixture(); await draft(f, 'Python functions'); await draft(f, 'Python loops');
    const page = await f.repository.practiceHistory(f.student, { limit: 1 }); expect(page.counts.generated).toBe(2); expect(page.nextCursor).not.toBeNull();
    const next = await f.repository.practiceHistory(f.student, { limit: 1, after: page.nextCursor ?? undefined }); expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
    expect((await f.repository.practiceHistory(f.student, { topic: 'loops', difficulty: 'introductory', subjectId: 'python' })).items).toHaveLength(1);
  });
  it('fails closed if a saved attempt does not belong to the draft owner', async () => {
    const f = workflowFixture(), id = await draft(f);
    f.store.records.set(`agentPracticeAttempts/${id}`, { institutionId: 'institution-a', ownerId: 'other', practiceId: id });
    await expect(f.repository.practice(f.student, id)).rejects.toMatchObject({ status: 403 });
  });
});


describe('Phase 04.3 bounded immutable-submission evaluation recovery', () => {
  async function prepare(f: ReturnType<typeof workflowFixture>) {
    const generated = await f.repository.start(f.student, f.request('practice'), f.context()); await f.repository.settle(generated.id);
    const practiceId = (await f.repository.detail(f.student, generated.id)).run.result?.practiceId;
    if (!practiceId) throw new Error('Practice fixture missing');
    const draft = await f.repository.practice(f.student, practiceId);
    const answers = practiceSubmitSchema.parse({ operationId: randomUUID(), answers: draft.questions.map(question => ({ questionId: question.id, response: 'My original immutable saved response.' })) });
    const run = await f.repository.submitPractice(f.student, practiceId, answers, f.context()); await f.repository.settle(run.id);
    return { practiceId, answers, run };
  }
  it('records a new evaluation, coalesces concurrent recovery operations and finalizes once without changing answers or official records', async () => {
    const mock = new MockAIProvider(); let evaluations = 0, release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const generate: AIProvider['generate'] = async input => {
      if (input.purpose === 'evaluate') { if (++evaluations === 1) throw new ProviderError('AI_TIMEOUT', true); await gate; }
      return mock.generate(input);
    };
    const f = workflowFixture({ generate }), { practiceId, answers, run } = await prepare(f);
    const original = f.store.records.get(`agentPracticeAttempts/${practiceId}`), official = f.store.records.get('assessmentAttempts/result4')?.score;
    expect((await f.repository.practice(f.student, practiceId)).submission?.canRetry).toBe(true);
    const a = randomUUID(), b = randomUUID();
    const [first, second] = await Promise.all([f.repository.recoverPractice(f.student, practiceId, f.context(), a), f.repository.recoverPractice(f.student, practiceId, f.context(), b)]);
    expect(first.id).toBe(second.id); expect(first.id).not.toBe(run.id);
    expect((await f.repository.recoverPractice(f.student, practiceId, f.context(), a)).id).toBe(first.id);
    const pending = await f.repository.practice(f.student, practiceId);
    expect(pending).toMatchObject({ status: 'pending', submitted: true, evaluation: null }); expect(JSON.stringify(pending)).not.toMatch(/referenceAnswer|rubric/);
    const attempt = f.store.records.get(`agentPracticeAttempts/${practiceId}`);
    expect(attempt?.responses).toEqual(original?.responses); expect(attempt?.responseHash).toBe(original?.responseHash); expect(attempt?.createdAt).toBe(original?.createdAt);
    release(); await f.repository.settle(first.id);
    expect((await f.repository.practice(f.student, practiceId)).status).toBe('evaluated');
    expect((await f.repository.detail(f.student, run.id)).run.status).toBe('failed');
    expect((await f.repository.recoverPractice(f.student, practiceId, f.context(), randomUUID())).id).toBe(first.id);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeAttempts/'))).toHaveLength(1);
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeEvaluationRuns/'))).toHaveLength(2);
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(official);
    await expect(f.repository.submitPractice(f.student, practiceId, { ...answers, operationId: randomUUID(), answers: answers.answers.map(answer => ({ ...answer, response: 'Altered resubmission.' })) }, f.context())).rejects.toMatchObject({ code: 'AI_PRACTICE_SUBMITTED' });
    await expect(f.repository.recoverPractice(f.other, practiceId, f.context(), randomUUID())).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.recoverPractice({ ...f.student, institutionId: 'other-institution' }, practiceId, f.context(), randomUUID())).rejects.toMatchObject({ status: 403 });
  });
  it('bounds repeat recovery to two explicit new executions and preserves every failed run', async () => {
    const mock = new MockAIProvider(), generate: AIProvider['generate'] = async input => { if (input.purpose === 'evaluate') throw new ProviderError('AI_NETWORK_ERROR', true); return mock.generate(input); };
    const f = workflowFixture({ generate }), { practiceId } = await prepare(f);
    for (let index = 0; index < 2; index++) { const run = await f.repository.recoverPractice(f.student, practiceId, f.context(), randomUUID()); await f.repository.settle(run.id); }
    expect((await f.repository.practice(f.student, practiceId)).submission).toMatchObject({ canRetry: false, retryCount: 2 });
    await expect(f.repository.recoverPractice(f.student, practiceId, f.context(), randomUUID())).rejects.toMatchObject({ status: 409 });
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeEvaluationRuns/'))).toHaveLength(3);
  });
  it('never retries privacy failures or changes evidence to make a retry pass', async () => {
    const mock = new MockAIProvider(), generate: AIProvider['generate'] = async input => { if (input.purpose === 'evaluate') throw new ProviderError('AI_PRIVACY_POLICY', false); return mock.generate(input); };
    const f = workflowFixture({ generate }), { practiceId } = await prepare(f);
    expect((await f.repository.practice(f.student, practiceId)).submission?.canRetry).toBe(false);
    await expect(f.repository.recoverPractice(f.student, practiceId, f.context(), randomUUID())).rejects.toMatchObject({ status: 409 });
    expect([...f.store.records.keys()].filter(key => key.startsWith('agentPracticeEvaluationRuns/'))).toHaveLength(1);
  });
  it('expires an abandoned persisted evaluation on reconnect and admits an explicit bounded retry', async () => {
    const mock = new MockAIProvider(); let evaluations = 0;
    const generate: AIProvider['generate'] = async input => { if (input.purpose === 'evaluate' && ++evaluations === 1) throw new ProviderError('AI_TIMEOUT', true); return mock.generate(input); };
    const f = workflowFixture({ generate }), { practiceId, run } = await prepare(f), stored = f.store.records.get(`agentWorkflowRuns/${run.id}`);
    if (!stored) throw new Error('Evaluation fixture missing');
    f.store.records.set(`agentWorkflowRuns/${run.id}`, { ...stored, status: 'running', error: null, completedAt: null, leaseExpiresAt: new Date(Date.now() - 1000).toISOString() });
    const restarted = f.center.workflows({ generate });
    expect((await restarted.practice(f.student, practiceId)).submission?.canRetry).toBe(true);
    const retry = await restarted.recoverPractice(f.student, practiceId, f.context(), randomUUID()); await restarted.settle(retry.id);
    expect((await restarted.practice(f.student, practiceId)).status).toBe('evaluated');
    expect((await restarted.detail(f.student, run.id)).run.status).toBe('expired');
  });
});


describe('Phase07.4 serverless workflow retention with durable Firestore-shaped state', () => {
  function holdProvider() {
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(done => { release = done; }), started = new Promise<void>(done => { entered = done; });
    const mock = new MockAIProvider(), generate = vi.fn<AIProvider['generate']>(async input => { entered(); await gate; return mock.generate(input); });
    return { generate, release, started };
  }
  it('keeps a real Express workflow running after HTTP 202 closes its request signal', async () => {
    const provider = holdProvider(), f = workflowFixture(provider), retained: Promise<unknown>[] = [];
    vi.spyOn(f.center, 'workflows').mockReturnValue(f.repository);
    const application = createApp({ env: parseEnv(localEnv), commandCenter: f.center,
      verifyToken: async () => decodedToken(f.student.uid, { role: 'student', institutionId: f.student.institutionId, email_verified: true }),
      users: { ensure: async () => f.student.profile, updateOwn: async () => f.student.profile },
      academics: { dashboard: async () => { throw new Error('No dashboard call expected'); } },
    });
    const handler = createServerlessHandler(async () => application, work => { retained.push(work); }), adapter = express();
    adapter.use((req, res) => { void handler(req, res); });
    const response = await injectHttp(adapter, '/api/v1/ai/runs', { method: 'PATCH', headers: { Authorization: 'Bearer synthetic-test-token', 'Content-Type': 'application/json' }, body: JSON.stringify(f.request()) });
    expect(response.status).toBe(202);
    const payload: unknown = await response.json();
    const accepted = z.object({ success: z.literal(true), data: workflowRunSchema, requestId: z.string().uuid() }).parse(payload);
    await provider.started; expect(retained).toHaveLength(1);
    expect((await f.repository.detail(f.student, accepted.data.id)).run.status).toBe('running');
    provider.release(); await Promise.all(retained);
    expect((await f.center.workflows(provider).detail(f.student, accepted.data.id)).run.status).toBe('completed');
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });
  it('retains the full execution, cleanup and completion after an accepted request', async () => {
    const provider = holdProvider(), f = workflowFixture(provider), retained: Promise<unknown>[] = [], measurements: StageMeasurement[] = [];
    const run = await withExecutionContext({ requestId: 'server-generated-fixture', retain: work => { retained.push(work); }, report: value => measurements.push(value) }, () => f.repository.start(f.student, f.request(), f.context()));
    await provider.started; expect(retained).toHaveLength(1);
    expect((await f.repository.detail(f.student, run.id)).run.status).toBe('running');
    provider.release(); await Promise.all(retained);
    const reconstructed = f.center.workflows(provider);
    expect((await reconstructed.detail(f.student, run.id)).run.status).toBe('completed');
    expect(provider.generate).toHaveBeenCalledTimes(1);
    const leases = [...f.store.records].filter(([path]) => path.startsWith('agentExecutionBudgets/'));
    expect(leases.every(([, row]) => Array.isArray(row.leases) && row.leases.length === 0)).toBe(true);
    expect(measurements.map(value => value.stage)).toEqual(expect.arrayContaining(['authorization', 'evidence_retrieval', 'governance_authorization', 'provider_inference', 'validation', 'transactional_persistence']));
    expect(measurements.every(value => value.requestId === 'server-generated-fixture')).toBe(true);
    expect(JSON.stringify(measurements)).not.toContain('Python');
  });
  it('deduplicates simultaneous invocations across independently constructed repositories', async () => {
    const provider = holdProvider(), f = workflowFixture(provider), second = f.center.workflows(provider), command = f.request(), retained: Promise<unknown>[] = [];
    const [a, b] = await withExecutionContext({ retain: work => { retained.push(work); } }, () => Promise.all([
      f.repository.start(f.student, command, f.context()), second.start(f.student, command, f.context()),
    ]));
    expect(a.id).toBe(b.id); expect(retained).toHaveLength(1); await provider.started;
    expect(provider.generate).toHaveBeenCalledTimes(1); provider.release(); await Promise.all(retained);
    expect((await second.detail(f.student, a.id)).run.status).toBe('completed');
    expect([...f.store.records.keys()].filter(path => path.startsWith('agentWorkflowRuns/'))).toHaveLength(1);
    expect((await second.start(f.student, command, f.context())).id).toBe(a.id); expect(provider.generate).toHaveBeenCalledTimes(1);
  });
  it('enforces the existing total deadline on retained work without a hidden restart', async () => {
    const generate = vi.fn<AIProvider['generate']>(async () => new Promise(() => undefined));
    const f = workflowFixture({ generate }, { AI_WORKFLOW_TIMEOUT_MS: '100' }), retained: Promise<unknown>[] = [];
    const run = await withExecutionContext({ retain: work => { retained.push(work); } }, () => f.repository.start(f.student, f.request(), f.context()));
    await Promise.all(retained);
    expect((await f.center.workflows({ generate }).detail(f.student, run.id)).run).toMatchObject({ status: 'expired', result: null, error: { code: 'AI_WORKFLOW_EXPIRED' } });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it('honors cancellation on another instance before transactional result publication', async () => {
    const provider = holdProvider(), f = workflowFixture(provider), retained: Promise<unknown>[] = [];
    const run = await withExecutionContext({ retain: work => { retained.push(work); } }, () => f.repository.start(f.student, f.request(), f.context()));
    await provider.started; const otherInstance = f.center.workflows(provider);
    await otherInstance.cancel(f.student, run.id, f.context()); provider.release(); await Promise.all(retained);
    expect((await otherInstance.detail(f.student, run.id)).run).toMatchObject({ status: 'cancelled', result: null });
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });
  it('fails closed when the platform refuses background retention', async () => {
    const provider = new MockAIProvider(), generate = vi.spyOn(provider, 'generate'), f = workflowFixture(provider);
    await expect(withExecutionContext({ retain: () => { throw new Error('platform context unavailable'); } }, () => f.repository.start(f.student, f.request(), f.context()))).rejects.toMatchObject({ code: 'AI_EXECUTION_UNAVAILABLE', status: 503 });
    expect(generate).not.toHaveBeenCalled();
    const saved = [...f.store.records].find(([path]) => path.startsWith('agentWorkflowRuns/'))?.[1];
    expect(saved).toMatchObject({ status: 'cancelled', result: null });
  });
  it('expires an abandoned durable lease on inspection without redispatching inference', async () => {
    const provider = new MockAIProvider(), generate = vi.spyOn(provider, 'generate'), f = workflowFixture(provider);
    const run = await f.repository.start(f.student, f.request(), f.context()); await f.repository.settle(run.id);
    const saved = f.store.records.get(`agentWorkflowRuns/${run.id}`); if (!saved) throw new Error('Missing durable fixture');
    f.store.records.set(`agentWorkflowRuns/${run.id}`, { ...saved, status: 'running', result: null, completedAt: null, leaseExpiresAt: new Date(Date.now() - 1000).toISOString() });
    const reconstructed = f.center.workflows(provider), calls = generate.mock.calls.length;
    expect((await reconstructed.detail(f.student, run.id)).run).toMatchObject({ status: 'expired', result: null });
    expect(generate).toHaveBeenCalledTimes(calls);
    await expect(reconstructed.detail(f.other, run.id)).rejects.toMatchObject({ status: 403 });
    await expect(reconstructed.detail({ ...f.student, institutionId: 'another-institution' }, run.id)).rejects.toMatchObject({ status: 403 });
  });
  it('preserves Groq-to-Cloudflare failover within the retained shared attempt budget', async () => {
    const env = parseEnv({ ...localEnv, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare', AI_PROVIDER_ALLOWLIST: 'groq,cloudflare', GROQ_API_KEY: 'synthetic-key', GROQ_MODEL: 'openai/gpt-oss-20b', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-token', CLOUDFLARE_AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_FREE_TIER_CONFIRMED: 'groq,cloudflare', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b,cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_OBJECT_MODELS: 'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_WORKFLOW_TIMEOUT_MS: '45000' });
    const groq = vi.fn(async () => { throw new ProviderError('AI_NETWORK_ERROR', true); });
    const cloudflare = vi.fn(async (request: TransportRequest): Promise<RawCompletion> => ({ output: { summary: 'Recorded evidence supports a cautious review.', evidenceIds: request.input.evidence.map(row => row.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true }, actualModel: request.model.id, upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } }));
    const provider = createGateway(env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } });
    const f = workflowFixture(provider, { AI_PROVIDER: 'auto', AI_SYNTHETIC_INSTITUTIONS: 'institution-a', AI_WORKFLOW_TIMEOUT_MS: '45000' }), retained: Promise<unknown>[] = [];
    // Tier confirmation and exact model approval are independent free-only gates.
    expect(env.AI_FREE_ONLY).toBe(true); expect(env.AI_ALLOW_PAID).toBe(false);
    for (const id of ['groq', 'cloudflare']) expect(provider.describe().providers.find(value => value.id === id)).toMatchObject({ configured: true, enabled: true, approved: true, circuit: 'closed', models: [{ freeEligible: true, structured: id === 'groq' ? 'json_schema' : 'json_object' }] });
    expect(await f.repository.configuration(f.student)).toMatchObject({ routingReady: true, governance: { classification: 'synthetic_demo', externalAIEligible: true } });
    const run = await withExecutionContext({ retain: work => { retained.push(work); } }, () => f.repository.start(f.student, f.request(), f.context()));
    expect(retained).toHaveLength(1);
    await Promise.all(retained);
    const saved = (await f.center.workflows(provider).detail(f.student, run.id)).run;
    expect(saved).toMatchObject({ status: 'completed', providerMode: 'cloudflare', error: null, usage: { modelAttempts: 2, usageComplete: false } });
    expect(groq).toHaveBeenCalledTimes(1); expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(saved.providerAttempts.map(attempt => [attempt.provider, attempt.state])).toEqual([['groq', 'failed'], ['cloudflare', 'succeeded']]);
    expect(saved.providerAttempts[0]).toMatchObject({ error: 'AI_NETWORK_ERROR', usage: null });
    expect(saved.usage.modelAttempts).toBe(groq.mock.calls.length + cloudflare.mock.calls.length);
    expect(saved.usage.reportedTotalTokens).toBe(30);
    expect(saved.usage.reservedAttempts).toBeLessThanOrEqual(env.AI_WORKFLOW_MAX_CALLS);
    expect(saved.usage.reservedOutputTokens).toBeLessThanOrEqual(env.AI_WORKFLOW_MAX_OUTPUT_TOKENS);
    expect(saved.providerAttempts.filter(attempt => attempt.state === 'failed')).toHaveLength(1);
    expect(saved.providerAttempts.find(attempt => attempt.state === 'succeeded')).toMatchObject({ provider: 'cloudflare', error: null });
    expect(f.store.records.get('assessmentAttempts/result4')?.score).toBe(24);
  });
});
