import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { userSchema, institutionDataPolicySchema, governanceReviewSchema, accountProvisionSchema, attendanceWriteSchema, assessmentWriteSchema, marksWriteSchema, goalWriteSchema, supportNoteWriteSchema, workflowStartSchema, practiceSubmitSchema, workflowDecisionSchema } from '@aegis/shared';
import { institutionGovernance, recordSynthetic, authorizeWorkflowEvidence, applyOperatorPolicy, createSyntheticInstitution } from '../src/services/institution-governance.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv, decodedToken } from './fixtures.js';
import { createApp } from '../src/app.js';
import { injectHttp } from './inject-http.js';
import { compactInput } from '../src/services/ai/transports.js';
import type { Principal } from '../src/middleware/auth.js';
import type { AccountIdentity } from '../src/services/account-identity.js';
import { createGateway } from '../src/services/ai/gateway.js';
import { ProviderError } from '../src/services/ai/provider.js';
import type { TransportRequest, RawCompletion } from '../src/services/ai/transports.js';
const scope = 'isolated-demo', operator = 'approved-operator', cloudflareModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
function environment(overrides: Record<string, string> = {}) {
  return parseEnv({ NODE_ENV: 'test', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-public', AI_GOVERNANCE_OPERATORS: operator, AI_SYNTHETIC_INSTITUTIONS: scope, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'groq,cloudflare', AI_PROVIDER_ALLOWLIST: 'groq,cloudflare', GROQ_API_KEY: 'synthetic-groq-key', GROQ_MODEL: 'openai/gpt-oss-20b', CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-cloudflare-key', CLOUDFLARE_AI_MODEL: cloudflareModel, AI_FREE_TIER_CONFIRMED: 'groq,cloudflare', AI_FREE_MODELS: 'groq:openai/gpt-oss-20b,cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_JSON_SCHEMA_MODELS: 'groq:openai/gpt-oss-20b', AI_JSON_OBJECT_MODELS: 'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_MAX_RETRIES: '0', AI_TIMEOUT_MS: '15000', AI_WORKFLOW_TIMEOUT_MS: '45000', ...overrides });
}
function fixture(synthetic = true, overrides: Record<string, string> = {}) {
  const store = new MemoryAcademicStore(), env = environment(overrides), at = '2026-11-01T00:00:00.000Z';
  const base = { institutionId: scope, synthetic, createdAt: at, updatedAt: at };
  const actor = (role: Principal['role'], uid: string): Principal => {
    const profile = userSchema.parse({ ...base, id: uid, role, email: `${uid}@example.test`, displayName: uid, status: 'active', academicGoal: '', theme: 'light', departmentId: 'department', onboarding: 'ready' });
    store.records.set(`users/${uid}`, profile); return { uid, role, institutionId: scope, emailVerified: true, profile };
  };
  const admin = actor('administrator', 'admin'), faculty = actor('faculty', 'faculty'), student = actor('student', 'student');
  store.records.set(`institutions/${scope}`, { id: scope, name: 'Isolated fixture', ownerId: 'admin', status: 'active', synthetic });
  if (synthetic) store.records.set(`institutionDataGovernance/${scope}`, institutionDataPolicySchema.parse({ institutionId: scope, classification: 'synthetic_demo', externalAI: true, revision: 1, operator, operatorApproval: 'synthetic-demo-review', institutionalApproval: null, updatedAt: at }));
  store.records.set('departments/department', { ...base, id: 'department', name: 'Computing', code: 'CS', status: 'active', revision: 0 });
  store.records.set('classrooms/room', { ...base, id: 'room', name: 'Section A', departmentId: 'department', facultyIds: ['faculty'], status: 'active', revision: 0 });
  store.records.set('subjects/python', { ...base, id: 'python', name: 'Python', code: 'PY', classroomId: 'room', departmentId: 'department', facultyIds: ['faculty'], status: 'active', revision: 0 });
  store.records.set('enrollments/student', { ...base, id: 'student', studentId: 'student', classroomId: 'room', status: 'active', revision: 0 });
  store.records.set('attendanceRecords/attendance', { ...base, id: 'attendance', studentId: 'student', classroomId: 'room', subjectId: 'python', date: '2026-11-01', status: 'present', recordedBy: 'faculty' });
  store.records.set('assessments/assessment', { ...base, id: 'assessment', classroomId: 'room', subjectId: 'python', title: 'Recorded assessment', dueAt: at, maxScore: 100, status: 'published', createdBy: 'faculty', revision: 0 });
  store.records.set('assessmentAttempts/result', { ...base, id: 'result', studentId: 'student', classroomId: 'room', subjectId: 'python', assessmentId: 'assessment', score: 50, maxScore: 100, status: 'graded', gradedBy: 'faculty', revision: 0 });
  const center = new CommandCenterRepository(store, env), context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  const authorize = () => authorizeWorkflowEvidence(store, env, student.uid, { institutionId: scope, studentId: student.uid, subjectIds: ['python'] }, { goals: [], topicMastery: [] }, [{ sourceIds: ['attendance', 'result'] }]);
  return { store, env, admin, faculty, student, center, context, authorize };
}
function completion(request: TransportRequest, model: string): RawCompletion {
  return { output: { summary: 'Recorded academic evidence supports a cautious review.', evidenceIds: request.input.evidence.map(row => row.id), uncertainty: 'conditional', recommendations: [], findings: [], requiresHumanApproval: true }, actualModel: model, upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } };
}
describe('Phase07.2 institutional governance, memory and mocked transports only', () => {
  it('keeps an ordinary cloud institution protected even when the global real-data upper bound is enabled', async () => {
    const f = fixture(false, { AI_DATA_POLICY: 'institutional_approved', AI_INSTITUTIONAL_APPROVED_INSTITUTIONS: scope });
    expect(await institutionGovernance(f.store, f.env, scope)).toMatchObject({ classification: 'institutional', mode: 'protected', externalAIEligible: false });
    await expect(f.authorize()).rejects.toMatchObject({ code: 'AI_PRIVACY_POLICY', status: 403 });
    expect((await f.center.studentOverview(f.student)).subjects[0]?.id).toBe('python');
    expect((await f.center.institutionSettings(f.admin)).id).toBe(scope);
    expect((await f.center.facultyStudent(f.faculty, 'room', 'student')).student.id).toBe('student');
  });
  it('permits an explicitly approved synthetic cloud scope and preserves existing real flags on edit', async () => {
    const f = fixture(); expect(await f.authorize()).toMatchObject({ classification: 'synthetic_demo', externalAIEligible: true });
    expect(await recordSynthetic(f.store, f.env, scope)).toBe(true);
    expect(await recordSynthetic(f.store, f.env, scope, { synthetic: false })).toBe(false);
  });
  it.each(['users/student', 'users/faculty', 'classrooms/room', 'subjects/python', 'enrollments/student', 'attendanceRecords/attendance', 'assessments/assessment', 'assessmentAttempts/result'])('rejects mixed classification in %s', async path => {
    const f = fixture(); f.store.records.set(path, { ...f.store.records.get(path), synthetic: false });
    const actor = path === 'users/faculty' ? 'faculty' : 'student';
    await expect(authorizeWorkflowEvidence(f.store, f.env, actor, { institutionId: scope, studentId: 'student', subjectIds: ['python'] }, { goals: [], topicMastery: [] }, [{ sourceIds: ['attendance', 'result'] }])).rejects.toMatchObject({ code: 'AI_DATA_CLASS_MISMATCH', status: 403 });
  });
  it('denies foreign evidence, absent operator authorization and absent demo allowlisting', async () => {
    const f = fixture(); f.store.records.set('subjects/python', { ...f.store.records.get('subjects/python'), institutionId: 'foreign' });
    await expect(f.authorize()).rejects.toMatchObject({ code: 'AI_DATA_CLASS_MISMATCH' });
    expect((await institutionGovernance(f.store, { ...f.env, AI_GOVERNANCE_OPERATORS: '' }, scope)).externalAIEligible).toBe(false);
    expect((await institutionGovernance(f.store, { ...f.env, AI_SYNTHETIC_INSTITUTIONS: '' }, scope)).externalAIEligible).toBe(false);
  });
  it('requires both documented approvals and server policy for real data without changing record classification', async () => {
    const f = fixture(false, { AI_DATA_POLICY: 'institutional_approved', AI_INSTITUTIONAL_APPROVED_INSTITUTIONS: scope }), before = structuredClone(f.store.records.get('assessmentAttempts/result'));
    const input = { institutionId: scope, externalAI: true, expectedRevision: 0, operator, operatorApproval: 'operator-review', institutionalApproval: 'institution-signed-review' };
    await expect(applyOperatorPolicy(f.store, { ...f.env, AI_DATA_POLICY: 'synthetic_only' }, input)).rejects.toMatchObject({ code: 'GOVERNANCE_GLOBAL_POLICY' });
    await expect(applyOperatorPolicy(f.store, f.env, { ...input, institutionalApproval: null })).rejects.toMatchObject({ code: 'GOVERNANCE_GLOBAL_POLICY' });
    await expect(applyOperatorPolicy(f.store, f.env, { ...input, operator: 'ordinary-admin' })).rejects.toMatchObject({ code: 'GOVERNANCE_OPERATOR_DENIED' });
    await applyOperatorPolicy(f.store, f.env, input); expect(await f.authorize()).toMatchObject({ classification: 'institutional', externalAIEligible: true });
    expect(f.store.records.get('assessmentAttempts/result')).toEqual(before);
  });
  it('keeps administrator review requests non-authorizing, rejects student changes and audits an explicit protective block', async () => {
    const f = fixture(), request = governanceReviewSchema.parse({ operationId: randomUUID(), expectedRevision: 1, requestedMode: 'institutional_approved' }), policy = structuredClone(f.store.records.get(`institutionDataGovernance/${scope}`));
    expect(governanceReviewSchema.safeParse({ ...request, institutionId: 'foreign', externalAI: true }).success).toBe(false);
    await expect(f.center.requestDataGovernance(f.student, request, f.context())).rejects.toMatchObject({ status: 403 });
    expect(await f.center.requestDataGovernance(f.admin, request, f.context())).toMatchObject({ state: 'review_requested' });
    expect(f.store.records.get(`institutionDataGovernance/${scope}`)).toEqual(policy);
    const blocked = { ...request, operationId: randomUUID(), requestedMode: 'protected' as const };
    expect(await f.center.requestDataGovernance(f.admin, blocked, f.context())).toMatchObject({ state: 'blocked', revision: 2 });
    expect(await f.center.requestDataGovernance(f.admin, blocked, f.context())).toMatchObject({ state: 'blocked', revision: 2 });
    expect((await f.center.workflows().configuration(f.student)).routingReady).toBe(false);
    expect([...f.store.records.values()].some(row => row.action === 'institution.ai_processing_blocked')).toBe(true);
  });
  it('preserves explicitly synthetic emulator behavior without requiring cloud operator records', async () => {
    const f = fixture(); f.store.records.delete(`institutionDataGovernance/${scope}`);
    expect(await institutionGovernance(f.store, parseEnv({ ...localEnv, AI_SYNTHETIC_INSTITUTIONS: scope }), scope)).toMatchObject({ classification: 'synthetic_demo', externalAIEligible: true });
    expect(await recordSynthetic(f.store, parseEnv(localEnv), scope)).toBe(true);
  });
  it('creates only a new isolated demonstration and resumes exactly without adopting existing records', async () => {
    const store = new MemoryAcademicStore(), env = environment(), input = { institutionId: scope, name: 'Fictional Demo Institution', ownerId: 'demo-owner', ownerEmail: 'demo-owner@example.test', operator, operatorApproval: 'fictional-data-review' };
    expect(await createSyntheticInstitution(store, env, input)).toEqual({ replayed: false });
    const before = structuredClone([...store.records]); expect(await createSyntheticInstitution(store, env, input)).toEqual({ replayed: true }); expect([...store.records]).toEqual(before);
    const real = fixture(false); await expect(createSyntheticInstitution(real.store, env, input)).rejects.toMatchObject({ code: 'DEMO_INSTITUTION_EXISTS' });
    const orphan = new MemoryAcademicStore(); orphan.records.set('assessmentAttempts/protected', { institutionId: scope, synthetic: false, score: 50 });
    await expect(createSyntheticInstitution(orphan, env, input)).rejects.toMatchObject({ code: 'DEMO_INSTITUTION_EXISTS' }); expect(orphan.records.size).toBe(1);
  });
  it('creates managed cloud faculty/student profiles and enrollment with synthetic metadata while retaining password setup', async () => {
    const f = fixture(), records = new Map<string, NonNullable<Awaited<ReturnType<AccountIdentity['get']>>>>();
    const identity: AccountIdentity = { get: async uid => records.get(uid) ?? null, create: async input => { records.set(input.uid, { uid: input.uid, email: input.email, disabled: true, claims: {} }); }, setClaims: async (uid, claims) => { const row = records.get(uid); if (!row) throw new Error('Missing test identity'); row.claims = claims; }, enable: async uid => { const row = records.get(uid); if (!row) throw new Error('Missing test identity'); row.disabled = false; }, passwordSetup: async () => { throw new Error('No email/action dispatch is expected'); } };
    for (const role of ['faculty', 'student'] as const) {
      const command = accountProvisionSchema.parse({ operationId: randomUUID(), role, displayName: 'Fictional Member', email: `new-${role}@example.test`, identifier: `NEW-${role}`, departmentId: 'department', ...(role === 'student' ? { classroomId: 'room' } : { classroomIds: [], subjectIds: [] }) });
      const result = await f.center.provisioning(identity).provision(f.admin, command, f.context(), 'aA7!' + 'x'.repeat(24));
      expect(result.state).toBe('completed'); expect(f.store.records.get(`users/${result.uid}`)).toMatchObject({ synthetic: true, passwordChangeRequired: true, role });
      if (role === 'student') expect([...f.store.records.values()].find(row => row.studentId === result.uid && row.classroomId === 'room')).toMatchObject({ synthetic: true });
    }
  });
  it('classifies new cloud attendance, marks, goals, assessments and support notes from the institution', async () => {
    const f = fixture();
    await f.center.writeAttendance(f.faculty, attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: 'room', subjectId: 'python', date: '2026-11-02', session: 'morning', records: [{ studentId: 'student', status: 'present' }] }), f.context());
    await f.center.writeAssessment(f.faculty, 'new-assessment', assessmentWriteSchema.parse({ operationId: randomUUID(), assessment: { classroomId: 'room', subjectId: 'python', title: 'New assessment', maxScore: 100, dueAt: '2026-11-04T00:00:00.000Z', status: 'draft' } }), f.context());
    await f.center.writeMarks(f.faculty, marksWriteSchema.parse({ operationId: randomUUID(), assessmentId: 'assessment', records: [{ studentId: 'student', score: 55, feedback: 'Recorded correction', expectedRevision: 0 }], reason: 'Correcting a synthetic fixture' }), f.context());
    await f.center.writeGoal(f.student, 'goal', goalWriteSchema.parse({ operationId: randomUUID(), goal: { title: 'Study practice', kind: 'study', target: 10 } }), f.context());
    await f.center.saveSupportNote(f.faculty, 'note', supportNoteWriteSchema.parse({ operationId: randomUUID(), value: { classroomId: 'room', subjectId: 'python', studentId: 'student', observation: 'Review recorded academic work', recommendedAction: 'Offer study support', followUpDate: null, status: 'open' } }), f.context());
    for (const collection of ['attendanceSessions', 'attendanceRecords', 'assessments', 'assessmentAttempts', 'personalGoals', 'academicSupportNotes']) expect([...f.store.records.entries()].filter(([path]) => path.startsWith(collection + '/')).every(([, value]) => value.synthetic === true)).toBe(true);
  });
  it('keeps Groq primary and validated Cloudflare fallback under the same cloud governance and execution budgets', async () => {
    const f = fixture(), groq = vi.fn(async () => { throw new ProviderError('AI_PROVIDER_UNAVAILABLE', true); }), cloudflare = vi.fn(async (request: TransportRequest) => completion(request, cloudflareModel));
    const repository = f.center.workflows(createGateway(f.env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } }));
    const run = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'evidence_review' }), f.context()); await repository.settle(run.id);
    const detail = await repository.detail(f.student, run.id);
    expect(detail.run.status).toBe('completed'); expect(detail.run.providerAttempts.filter(attempt => attempt.state !== 'skipped').map(attempt => attempt.provider)).toEqual(['groq', 'cloudflare']);
    expect(groq).toHaveBeenCalledTimes(1); expect(cloudflare).toHaveBeenCalledTimes(1); expect(cloudflare.mock.calls[0]?.[0].input.dataClass).toBe('synthetic');
    expect(f.env).toMatchObject({ AI_TIMEOUT_MS: 15000, AI_WORKFLOW_TIMEOUT_MS: 45000, AI_WORKFLOW_MAX_CALLS: 3 });
  });
  it.each(['protected', 'mixed'] as const)('blocks %s evidence before any transport or token reservation', async state => {
    const f = fixture(state !== 'protected'), groq = vi.fn(async (request: TransportRequest) => completion(request, 'openai/gpt-oss-20b'));
    if (state === 'mixed') f.store.records.set('assessmentAttempts/result', { ...f.store.records.get('assessmentAttempts/result'), synthetic: false });
    const repository = f.center.workflows(createGateway(f.env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: async () => { throw new Error('Unexpected Cloudflare inference in a Groq-only fixture'); }, connectivity: async () => undefined } })), run = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'evidence_review' }), f.context());
    await repository.settle(run.id);
    expect((await repository.detail(f.student, run.id)).run).toMatchObject({ status: 'failed', error: { code: state === 'protected' ? 'AI_PRIVACY_POLICY' : 'AI_DATA_CLASS_MISMATCH' }, usage: { modelRequests: 0, modelAttempts: 0, reservedOutputTokens: 0 } });
    expect(groq).not.toHaveBeenCalled();
  });
  it('permits explicitly approved real evidence without adding identity or governance fields to the provider payload', async () => {
    const f = fixture(false, { AI_DATA_POLICY: 'institutional_approved', AI_INSTITUTIONAL_APPROVED_INSTITUTIONS: scope });
    await applyOperatorPolicy(f.store, f.env, { institutionId: scope, externalAI: true, expectedRevision: 0, operator, operatorApproval: 'operator-review', institutionalApproval: 'signed-institution-review' });
    const groq = vi.fn(async (request: TransportRequest) => { const compact = JSON.stringify(compactInput(request.input)); expect(compact).not.toMatch(/@example\.test|institutionId|subjectRef|protectedValues|operatorApproval/); expect(request.input.dataClass).toBe('institutional'); return completion(request, 'openai/gpt-oss-20b'); });
    const repository = f.center.workflows(createGateway(f.env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: async () => { throw new Error('Unexpected Cloudflare inference in a Groq-only fixture'); }, connectivity: async () => undefined } })), run = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'evidence_review' }), f.context());
    await repository.settle(run.id); expect((await repository.detail(f.student, run.id)).run.status).toBe('completed'); expect(groq).toHaveBeenCalledTimes(1);
  });
  it('enforces strict HTTP governance input and role authorization without exposing a grant endpoint', async () => {
    const f = fixture();
    const appFor = (actor: Principal) => createApp({ env: f.env, verifyToken: async () => decodedToken(actor.uid, { role: actor.role, institutionId: actor.institutionId, email_verified: true }), users: { ensure: async () => actor.profile, updateOwn: async () => { throw new Error('Unexpected profile update'); } }, academics: { dashboard: async () => { throw new Error('Unexpected academic request'); } }, commandCenter: f.center });
    const init = { method: 'PATCH', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: randomUUID(), expectedRevision: 1, requestedMode: 'institutional_approved' }) };
    expect((await injectHttp(appFor(f.student), '/api/v1/admin/institution/data-governance', init)).status).toBe(403);
    const original = structuredClone(f.store.records.get(`institutionDataGovernance/${scope}`));
    expect((await injectHttp(appFor(f.admin), '/api/v1/admin/institution/data-governance', { ...init, body: JSON.stringify({ operationId: randomUUID(), expectedRevision: 1, requestedMode: 'institutional_approved', classification: 'synthetic_demo', externalAI: true, institutionId: 'foreign' }) })).status).toBe(400);
    expect(f.store.records.get(`institutionDataGovernance/${scope}`)).toEqual(original);
    await expect(f.center.requestDataGovernance({ ...f.admin, institutionId: 'foreign' }, governanceReviewSchema.parse(JSON.parse(init.body)), f.context())).rejects.toMatchObject({ status: 403 });
  });
  it.each(['classified', 'unclassified-private-key'] as const)('preserves cloud practice provenance and the answer-key boundary for %s', async mode => {
    const f = fixture(), referenceAnswer = 'A function returns a computed result to its caller.', rubric = 'Credit a correct explanation of return values.';
    const groq = vi.fn(async (request: TransportRequest): Promise<RawCompletion> => ({ output: { summary: 'Private practice is advisory and uses authorized evidence.', evidenceIds: request.input.evidence.map(row => row.id), uncertainty: 'conditional', recommendations: [], requiresHumanApproval: true, ...(request.input.purpose === 'evaluate' ? { practiceFeedback: { score: 80, feedback: 'Review the explanation of returned values.' } } : { questions: [{ prompt: 'Explain how functions return values.', referenceAnswer, rubric }] }) }, actualModel: 'openai/gpt-oss-20b', upstream: null, httpStatus: 200, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } }));
    const repository = f.center.workflows(createGateway(f.env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: async () => { throw new Error('Unexpected Cloudflare inference in a Groq-only fixture'); }, connectivity: async () => undefined } })), generated = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'practice', subjectId: 'python', topic: 'Python functions' }), f.context());
    await repository.settle(generated.id); const generatedDetail = await repository.detail(f.student, generated.id), practiceId = generatedDetail.run.result?.practiceId;
    if (!practiceId) throw new Error('Expected a completed classified practice draft');
    const draft = await repository.practice(f.student, practiceId); expect(JSON.stringify(draft)).not.toContain(referenceAnswer); expect(draft.evaluation).toBeNull();
    if (mode === 'unclassified-private-key') {
      const key = f.store.records.get(`agentPracticeSecrets/${practiceId}`); if (!key) throw new Error('Expected private fixture key');
      const { synthetic: _synthetic, ...legacy } = key; f.store.records.set(`agentPracticeSecrets/${practiceId}`, legacy);
    }
    const evaluation = await repository.submitPractice(f.student, practiceId, practiceSubmitSchema.parse({ operationId: randomUUID(), answers: [{ questionId: 'question-1', response: 'A return statement sends the result to the caller.' }] }), f.context());
    await repository.settle(evaluation.id);
    const evaluated = await repository.detail(f.student, evaluation.id);
    if (mode === 'unclassified-private-key') { expect(evaluated.run).toMatchObject({ status: 'failed', error: { code: 'AI_DATA_CLASS_MISMATCH' } }); expect(groq).toHaveBeenCalledTimes(1); }
    else {
      expect(evaluated.run.status).toBe('completed'); expect((await repository.practice(f.student, practiceId)).evaluation?.answers[0]?.referenceAnswer).toBe(referenceAnswer);
      for (const collection of ['agentPracticeDrafts', 'agentPracticeSecrets', 'agentPracticeAttempts']) expect(f.store.records.get(`${collection}/${practiceId}`)?.synthetic).toBe(true);
    }
  });
  it('retains classification when a voluntary proposal is reviewed without modifying official records', async () => {
    const f = fixture(true, { AI_PROVIDER: 'mock' }), repository = f.center.workflows(), official = structuredClone(f.store.records.get('assessmentAttempts/result'));
    const run = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'recovery_plan' }), f.context()); await repository.settle(run.id);
    const proposalId = (await repository.detail(f.student, run.id)).run.result?.proposalId; if (!proposalId) throw new Error('Expected an advisory proposal');
    await repository.decide(f.student, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'accept' }), f.context());
    expect(f.store.records.get(`agentProposals/${proposalId}`)?.synthetic).toBe(true); expect(f.store.records.get('assessmentAttempts/result')).toEqual(official);
  });
  it('rechecks protective revocation before fallback so no second provider receives data', async () => {
    const f = fixture(), cloudflare = vi.fn(async (request: TransportRequest) => completion(request, cloudflareModel));
    const groq = vi.fn(async () => { await f.center.requestDataGovernance(f.admin, { operationId: randomUUID(), expectedRevision: 1, requestedMode: 'protected' }, f.context()); throw new ProviderError('AI_PROVIDER_UNAVAILABLE', true); });
    const repository = f.center.workflows(createGateway(f.env, { groq: { complete: groq, connectivity: async () => undefined }, cloudflare: { complete: cloudflare, connectivity: async () => undefined } })), run = await repository.start(f.student, workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'evidence_review' }), f.context());
    await repository.settle(run.id); expect((await repository.detail(f.student, run.id)).run).toMatchObject({ status: 'failed', error: { code: 'AI_PRIVACY_POLICY' } });
    expect(groq).toHaveBeenCalledTimes(1); expect(cloudflare).not.toHaveBeenCalled();
  });
});


describe('Phase07.4 bounded governance IO preserves authorization', () => {
  it('reads independent sources concurrently with a maximum batch of eight and no writes', async () => {
    const f = fixture(), source = f.store.records.get('subjects/python'); if (!source) throw new Error('Missing subject fixture');
    const subjects = ['python', ...Array.from({ length: 20 }, (_value, index) => `extra${index}`)];
    for (const id of subjects.slice(1)) f.store.records.set(`subjects/${id}`, { ...source, id });
    const before = structuredClone([...f.store.records]), original = f.store.get.bind(f.store);
    let pending = 0, maximum = 0;
    const get = vi.spyOn(f.store, 'get').mockImplementation(async path => {
      pending++; maximum = Math.max(maximum, pending);
      try { await Promise.resolve(); return await original(path); } finally { pending--; }
    });
    await expect(authorizeWorkflowEvidence(f.store, f.env, f.student.uid, { institutionId: scope, studentId: f.student.uid, subjectIds: subjects }, { goals: [], topicMastery: [] }, [{ sourceIds: ['attendance', 'result'] }])).resolves.toMatchObject({ externalAIEligible: true });
    expect(maximum).toBe(8); expect([...f.store.records]).toEqual(before);
    expect(get.mock.calls.filter(([path]) => path === 'users/student')).toHaveLength(1);
    expect(get.mock.calls.filter(([path]) => path === 'classrooms/room')).toHaveLength(1);
  });
  it('rechecks fresh policy and mixed evidence rather than reusing a successful authorization', async () => {
    const f = fixture(); await f.authorize();
    const attendance = f.store.records.get('attendanceRecords/attendance'); if (!attendance) throw new Error('Missing attendance fixture');
    f.store.records.set('attendanceRecords/attendance', { ...attendance, synthetic: false });
    await expect(f.authorize()).rejects.toMatchObject({ code: 'AI_DATA_CLASS_MISMATCH' });
    f.store.records.set('attendanceRecords/attendance', attendance);
    const institution = f.store.records.get(`institutions/${scope}`); if (!institution) throw new Error('Missing institution fixture');
    f.store.records.set(`institutions/${scope}`, { ...institution, externalAIBlocked: true });
    await expect(f.authorize()).rejects.toMatchObject({ code: 'AI_PRIVACY_POLICY' });
  });
});
