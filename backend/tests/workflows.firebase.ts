import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeTestEnvironment, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import request from 'supertest';
import { z } from 'zod';
import { workflowStartSchema, practiceSubmitSchema, workflowDecisionSchema, workflowRunSchema, type UserProfile } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { FirestoreAcademicStore } from '../src/repositories/academic-store.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { FirestoreUserRepository } from '../src/repositories/users.js';
import { FirestoreAcademicRepository } from '../src/repositories/academics.js';
import { createApp } from '../src/app.js';
import type { Principal } from '../src/middleware/auth.js';
import { createGateway } from '../src/services/ai/gateway.js';
import { ProviderError } from '../src/services/ai/provider.js';
import type { TransportRequest, RawCompletion } from '../src/services/ai/transports.js';

const env = parseEnv({ ...process.env, NODE_ENV: 'test', AI_PROVIDER: 'mock', FIREBASE_MODE: 'emulator' });
const isolated = env.FIREBASE_PROJECT_ID === 'demo-aegis-phase04-test' && env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8180' && env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9199';
const isolatedOnRunningServices = env.FIREBASE_PROJECT_ID === 'demo-aegis-phase041-test' && env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080' && env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099';
if (!isolated && !isolatedOnRunningServices) throw new Error('Workflow integration requires a specifically allowlisted isolated demo test project. The normal demo project is never targeted.');
process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
const application = initializeApp({ projectId: env.FIREBASE_PROJECT_ID }, `p04-${randomUUID()}`), db = getFirestore(application), auth = getAuth(application);
db.settings({ universeDomain: 'googleapis.com' });
const scope = `p04-${randomUUID()}`, now = new Date().toISOString(), base = { institutionId: scope, synthetic: true, createdAt: now, updatedAt: now };
const room = `${scope}-room`, subject = `${scope}-subject`, center = new CommandCenterRepository(new FirestoreAcademicStore(db), env), repository = center.workflows();
const context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
function actor(role: UserProfile['role']): Principal { const profile: UserProfile = { ...base, id: `${scope}-${role}`, email: `${role}-${scope}@aegis.test`, displayName: `Synthetic ${role}`, role, status: 'active', theme: 'dark', academicGoal: '' }; return { uid: profile.id, institutionId: scope, role, emailVerified: true, profile }; }
const student = actor('student'), faculty = actor('faculty'), admin = actor('administrator'), principals = [student, faculty, admin];
const started: string[] = [];
let rules: RulesTestEnvironment | undefined, initialized = false;
const command = (workflow: 'evidence_review' | 'recovery_plan' | 'practice' | 'faculty_support') => workflowStartSchema.parse({ operationId: randomUUID(), workflow, ...(workflow === 'practice' ? { topic: 'Python functions', subjectId: subject } : {}), ...(workflow === 'faculty_support' ? { subjectId: subject, selection: { classroomId: room, studentId: student.uid } } : {}) });
beforeAll(async () => {
  await Promise.all([fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/`, { signal: AbortSignal.timeout(2000) }), fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/`, { signal: AbortSignal.timeout(2000) })]);
  const batch = db.batch();
  batch.create(db.doc(`institutions/${scope}`), { ...base, id: scope, name: 'Isolated workflow integration', status: 'active' });
  batch.create(db.doc(`classrooms/${room}`), { ...base, id: room, name: 'Integration class', departmentId: `${scope}-department`, facultyIds: [faculty.uid], status: 'active' });
  batch.create(db.doc(`subjects/${subject}`), { ...base, id: subject, classroomId: room, name: 'Python', code: 'PY', facultyIds: [faculty.uid], status: 'active' });
  batch.create(db.doc(`enrollments/${scope}`), { ...base, id: scope, studentId: student.uid, classroomId: room, status: 'active' });
  for (const principal of principals) batch.create(db.doc(`users/${principal.uid}`), principal.profile);
  for (let i = 0; i < 5; i++) {
    batch.create(db.doc(`attendanceRecords/${scope}-a${i}`), { ...base, id: `${scope}-a${i}`, studentId: student.uid, classroomId: room, subjectId: subject, date: `2026-11-0${i + 1}`, status: i < 3 ? 'present' : 'absent', recordedBy: faculty.uid });
    batch.create(db.doc(`assessments/${scope}-q${i}`), { ...base, id: `${scope}-q${i}`, classroomId: room, subjectId: subject, title: `Synthetic assessment ${i}`, dueAt: `2026-11-0${i + 1}T12:00:00.000Z`, maxScore: 100, status: 'published', createdBy: faculty.uid, revision: 0 });
    batch.create(db.doc(`assessmentAttempts/${scope}-r${i}`), { ...base, id: `${scope}-r${i}`, studentId: student.uid, classroomId: room, subjectId: subject, assessmentId: `${scope}-q${i}`, score: i === 4 ? 24 : 90, maxScore: 100, status: 'graded', gradedBy: faculty.uid, revision: 0 });
  }
  await batch.commit(); initialized = true;
  for (const principal of principals) { await auth.createUser({ uid: principal.uid, email: principal.profile.email ?? undefined, password: 'Phase04TestOnly!2026', emailVerified: true }); await auth.setCustomUserClaims(principal.uid, { role: principal.role, institutionId: scope }); }
  rules = await initializeTestEnvironment({ projectId: env.FIREBASE_PROJECT_ID, firestore: { host: '127.0.0.1', port: Number(env.FIRESTORE_EMULATOR_HOST?.split(':')[1]), rules: await readFile(new URL('../../firebase/firestore.rules', import.meta.url), 'utf8') } });
});
afterAll(async () => {
  await Promise.all(started.map(id => repository.settle(id)));
  await rules?.cleanup();
  if (initialized) {
    for (const collection of ['institutions', 'classrooms', 'subjects', 'enrollments', 'users', 'attendanceRecords', 'assessments', 'assessmentAttempts', 'agentWorkflowRuns', 'agentWorkflowEvents', 'agentWorkflowIdempotency', 'agentActiveRequests', 'agentExecutionBudgets', 'agentProposals', 'agentApprovalDecisions', 'agentPracticeDrafts', 'agentPracticeSecrets', 'agentPracticeAttempts', 'aiProviderDiagnostics', 'auditLogs']) {
      const rows = await db.collection(collection).where('institutionId', '==', scope).limit(500).get(), batch = db.batch(); rows.docs.forEach(row => batch.delete(row.ref)); await batch.commit();
    }
    for (const principal of principals) {
      try { await auth.deleteUser(principal.uid); }
      catch (error) { if (!z.object({ code: z.literal('auth/user-not-found') }).safeParse(error).success) throw error; }
    }
  }
  await db.terminate(); await deleteApp(application);
});
describe('Phase 04 isolated real Firebase workflows', () => {
  it('persists a bounded workflow, deduplicates it and survives repository reconstruction', async () => {
    const input = command('evidence_review'), [a, b] = await Promise.all([repository.start(student, input, context()), repository.start(student, input, context())]);
    started.push(a.id); expect(a.id).toBe(b.id); await repository.settle(a.id);
    const restarted = center.workflows(), saved = await restarted.detail(student, a.id);
    expect(saved.run.status).toBe('completed'); expect(saved.run.providerMode).toBe('mock'); expect(saved.events.length).toBeGreaterThan(5);
    expect((await restarted.start(student, input, context())).id).toBe(a.id);
  });
  it('records a scoped intervention review without modifying official evidence', async () => {
    const run = await repository.start(faculty, command('faculty_support'), context()); started.push(run.id); await repository.settle(run.id);
    const proposalId = (await repository.detail(faculty, run.id)).run.result!.proposalId!;
    await expect(repository.proposal(student, proposalId)).rejects.toMatchObject({ status: 403 });
    const result = await repository.decide(faculty, proposalId, workflowDecisionSchema.parse({ operationId: randomUUID(), expectedRevision: 0, decision: 'approve' }), context());
    expect(result.status).toBe('approved'); expect((await db.doc(`assessmentAttempts/${scope}-r4`).get()).data()?.score).toBe(24);
  });
  it('stores answer keys separately and evaluates only the submitting student’s owned practice', async () => {
    const run = await repository.start(student, command('practice'), context()); started.push(run.id); await repository.settle(run.id);
    const detail = await repository.detail(student, run.id), practiceId = detail.run.result!.practiceId!, draft = await repository.practice(student, practiceId);
    expect(JSON.stringify(detail)).not.toContain('referenceAnswer'); expect(draft.evaluation).toBeNull();
    await expect(repository.practice(faculty, practiceId)).rejects.toMatchObject({ status: 403 });
    const evaluation = await repository.submitPractice(student, practiceId, practiceSubmitSchema.parse({ operationId: randomUUID(), answers: draft.questions.map(q => ({ questionId: q.id, response: 'A function returns a value to its caller; this is my synthetic response.' })) }), context()); started.push(evaluation.id); await repository.settle(evaluation.id);
    expect((await repository.practice(student, practiceId)).evaluation?.score).toBeNull();
    expect((await repository.practice(student, practiceId)).evaluation?.answers[0]?.rubric).toBeTruthy();
  });
  it('uses actual emulator password tokens at the HTTP authentication boundary', async () => {
    const login = await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-local-only`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: student.profile.email, password: 'Phase04TestOnly!2026', returnSecureToken: true }) });
    const { idToken } = z.object({ idToken: z.string() }).parse(await login.json());
    const app = createApp({ env, verifyToken: token => auth.verifyIdToken(token, true), users: new FirestoreUserRepository(db, true), academics: new FirestoreAcademicRepository(db, env), commandCenter: center });
    const result = await request(app).patch('/api/v1/ai/runs').set('Authorization', `Bearer ${idToken}`).send(command('evidence_review'));
    expect(result.status).toBe(202); const run = workflowRunSchema.parse(result.body.data); started.push(run.id);
    let saved = await repository.detail(student, run.id);
    for (let i = 0; i < 30 && ['queued', 'running'].includes(saved.run.status); i++) { await new Promise(resolve => setTimeout(resolve, 100)); saved = await repository.detail(student, run.id); }
    expect(saved.run.status).toBe('completed');
    expect((await request(app).get('/api/v1/admin/ai/operations').set('Authorization', `Bearer ${idToken}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/ai/providers').set('Authorization', `Bearer ${idToken}`)).status).toBe(403);
    expect((await request(app).patch('/api/v1/admin/ai/providers/diagnose').set('Authorization', `Bearer ${idToken}`).send({ operationId: randomUUID(), provider: 'gemini', kind: 'connectivity' })).status).toBe(403);
  });
  it('persists real Firestore failover events and one recovery proposal with mocked external transports', async () => {
    const options = { ...env, AI_PROVIDER: 'auto', AI_PROVIDER_ORDER: 'gemini,groq', GEMINI_API_KEY: 'synthetic-gemini-only', GEMINI_MODEL: 'configured-gemini', GROQ_API_KEY: 'synthetic-groq-only', GROQ_MODEL: 'configured-groq', AI_PROVIDER_ALLOWLIST: 'gemini,groq', AI_FREE_MODELS: 'gemini:configured-gemini,groq:configured-groq', AI_FREE_TIER_CONFIRMED: 'gemini,groq', AI_JSON_SCHEMA_MODELS: 'groq:configured-groq', AI_SYNTHETIC_INSTITUTIONS: scope, AI_CIRCUIT_THRESHOLD: '1', AI_WORKFLOW_MAX_CALLS: '4' };
    // Reparse raw configuration strings; parsed booleans are not environment values.
    const configured = parseEnv({ ...process.env, NODE_ENV: 'test', AI_PROVIDER: 'auto', FIREBASE_MODE: 'emulator', FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID, FIRESTORE_EMULATOR_HOST: env.FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST: env.FIREBASE_AUTH_EMULATOR_HOST, AI_PROVIDER_ORDER: options.AI_PROVIDER_ORDER, GEMINI_API_KEY: options.GEMINI_API_KEY, GEMINI_MODEL: options.GEMINI_MODEL, GROQ_API_KEY: options.GROQ_API_KEY, GROQ_MODEL: options.GROQ_MODEL, AI_PROVIDER_ALLOWLIST: options.AI_PROVIDER_ALLOWLIST, AI_FREE_MODELS: options.AI_FREE_MODELS, AI_FREE_TIER_CONFIRMED: options.AI_FREE_TIER_CONFIRMED, AI_JSON_SCHEMA_MODELS: options.AI_JSON_SCHEMA_MODELS, AI_SYNTHETIC_INSTITUTIONS: scope, AI_CIRCUIT_THRESHOLD: '1', AI_WORKFLOW_MAX_CALLS: '4' });
    let primaryCalls = 0, secondaryCalls = 0;
    const secondary = async (request: TransportRequest): Promise<RawCompletion> => { secondaryCalls++; return { output: { summary: 'Synthetic scoped academic recovery proposal.', evidenceIds: request.input.evidence.map(e => e.id), uncertainty: 'conditional', recommendations: ['Review recorded feedback.'], requiresHumanApproval: true, ...(request.input.purpose === 'recovery' ? { tasks: [{ title: 'Review recorded feedback', rationale: 'Use authorized source evidence.', evidenceIds: request.input.evidence.slice(0, 1).map(e => e.id), priority: 'normal', minutes: 15, completionCriteria: 'Identify one question for faculty review.' }] } : {}) }, actualModel: 'configured-groq', upstream: null, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }; };
    const gateway = createGateway(configured, { gemini: { complete: async () => { primaryCalls++; throw new ProviderError('AI_TIMEOUT', true); }, connectivity: async () => undefined }, groq: { complete: secondary, connectivity: async () => undefined } });
    const isolatedCenter = new CommandCenterRepository(new FirestoreAcademicStore(db), configured), workflows = isolatedCenter.workflows(gateway), input = command('recovery_plan');
    const run = await workflows.start(student, input, context()); await workflows.settle(run.id);
    const saved = await workflows.detail(student, run.id);
    expect(saved.run).toMatchObject({ status: 'awaiting_approval', providerMode: 'groq', usage: { modelAttempts: 3, reportedTotalTokens: 30 } });
    expect(saved.events.some(event => event.type === 'provider_failover')).toBe(true); expect(saved.run.providerAttempts.filter(attempt => attempt.state === 'failed')).toHaveLength(1);
    expect((await workflows.start(student, input, context())).id).toBe(run.id); expect(primaryCalls).toBe(1); expect(secondaryCalls).toBe(2);
    expect((await db.collection('agentProposals').where('institutionId', '==', scope).where('runId', '==', run.id).get()).size).toBe(1);
    expect((await db.doc(`assessmentAttempts/${scope}-r4`).get()).data()?.score).toBe(24);
  });
  it('denies all new execution, approval and private practice collections to every Firebase client role', async () => {
    if (!rules) throw new Error('Rules test environment unavailable');
    for (const principal of principals) {
      const client = rules.authenticatedContext(principal.uid, { role: principal.role, institutionId: scope }).firestore();
      for (const collection of ['agentWorkflowRuns', 'agentWorkflowEvents', 'agentWorkflowIdempotency', 'agentActiveRequests', 'agentExecutionBudgets', 'agentProposals', 'agentApprovalDecisions', 'agentPracticeDrafts', 'agentPracticeSecrets', 'agentPracticeAttempts', 'aiProviderDiagnostics']) {
        await assertFails(getDoc(doc(client, collection, scope))); await assertFails(setDoc(doc(client, collection, scope), { institutionId: scope, ownerId: principal.uid }));
      }
    }
  });
});
