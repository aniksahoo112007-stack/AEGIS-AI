import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { Firestore } from 'firebase-admin/firestore';
import { createApiClient, type ClientUser } from '../../frontend/src/services/api-client.js';
import { shouldRetry, retryDelay } from '../../frontend/src/lib/retry-policy.js';
import { userSchema, type ProfilePatch, type UserProfile } from '@aegis/shared';
import { FirestoreUserRepository } from '../src/repositories/users.js';
import { FirestoreAcademicRepository } from '../src/repositories/academics.js';
import { parseEnv } from '../src/config/env.js';
import { decodedToken, localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
import { MemoryFirestore } from './memory-firestore.js';

const schema = z.object({ value: z.number() });
const success = () => Response.json({ success: true, data: { value: 42 }, requestId: 'test-request' });
const unauthorized = () => Response.json({ success: false, error: { code: 'AUTH_INVALID', message: 'Sign in again' }, requestId: 'test-request' }, { status: 401 });
// A real unfinished body exercises decoding deadlines without replacing read-only methods.
const stalledResponse = (init?: ResponseInit) => new Response(new ReadableStream<Uint8Array>({
  start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
}), init);
function clientFixture(respond: (attempt: number, init?: RequestInit) => Promise<Response>, timeoutMs = 1000) {
  const refreshes: boolean[] = [];
  const alice: ClientUser = { uid: 'alice', getIdToken: async force => { refreshes.push(force === true); return 'alice-token'; } };
  let current: ClientUser | null = alice;
  let calls = 0, signouts = 0;
  const transport: typeof fetch = async (_input, init) => respond(++calls, init);
  const client = createApiClient({ baseUrl: 'http://127.0.0.1:5000', production: false, timeoutMs, getUser: () => current, signOut: async expected => { assert.equal(current, expected); signouts++; current = null; }, fetch: transport });
  return { client, alice, refreshes, get calls() { return calls; }, get signouts() { return signouts; }, setUser: (user: ClientUser | null) => { current = user; } };
}
const bob: ClientUser = { uid: 'bob', getIdToken: async () => 'bob-token' };
test('HTML 429 retains Retry-After and query backoff', async () => {
  const f = clientFixture(async () => new Response('<html>rate limited</html>', { status: 429, headers: { 'Retry-After': '5' } }));
  await assert.rejects(f.client('/profile', schema), error => { assert.ok(error instanceof Error && 'retryAfterMs' in error); assert.equal(error.retryAfterMs, 5000); assert.ok(retryDelay(0, error) >= 5000); return true; });
  assert.equal(f.calls, 1);
});
test('a long non-JSON Retry-After disables automatic query retries', async () => {
  const f = clientFixture(async () => new Response('busy', { status: 429, headers: { 'Retry-After': '120' } }));
  await assert.rejects(f.client('/profile', schema), error => { assert.ok(error instanceof Error); assert.equal(shouldRetry(0, error), false); return true; });
});
test('429 headers are honored without waiting for a stalled error body', async () => {
  const f = clientFixture(async () => stalledResponse({ status: 429, headers: { 'Retry-After': '120' } }), 15);
  await assert.rejects(f.client('/profile', schema), error => { assert.ok(error instanceof Error && 'retryAfterMs' in error); assert.equal(error.retryAfterMs, 120000); return true; });
});
test('diagnostic admission exposes only allowlisted internal errors and preserves Retry-After', async () => {
  for (const code of ['AI_DIAGNOSTIC_BUSY', 'AI_DIAGNOSTIC_RATE_LIMIT']) {
    const f = clientFixture(async () => Response.json({ success: false, error: { code, message: 'AEGIS admission blocked; no upstream request was dispatched.' }, requestId: 'synthetic-request' }, { status: 429, headers: { 'Retry-After': '30' } }));
    await assert.rejects(f.client('/admin/ai/providers/diagnose', schema, { patch: {} }), { status: 429, code, message: 'AEGIS admission blocked; no upstream request was dispatched.', retryAfterMs: 30000 });
    assert.equal(f.calls, 1); assert.equal(f.signouts, 0);
  }
});
test('a stalled diagnostic JSON 429 keeps rate-limit semantics within the original request deadline', async () => {
  const f = clientFixture(async () => stalledResponse({ status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '120' } }), 15);
  await assert.rejects(f.client('/admin/ai/providers/diagnose', schema, { patch: {} }), { status: 429, code: 'RATE_LIMITED', retryAfterMs: 120000 });
  assert.equal(f.calls, 1);
});
test('unrecognized or oversized diagnostic 429 details retain the safe generic fallback', async () => {
  for (const error of [{ code: 'UNRECOGNIZED', message: 'Do not display this.' }, { code: 'AI_DIAGNOSTIC_BUSY', message: 'x'.repeat(9000) }]) {
    const f = clientFixture(async () => Response.json({ success: false, error, requestId: 'synthetic-request' }, { status: 429 }));
    await assert.rejects(f.client('/admin/ai/providers/diagnose', schema, { patch: {} }), { code: 'RATE_LIMITED', message: 'Too many requests. Please wait before trying again.' });
  }
});
test('persistent 401 refreshes once and signs out once', async () => {
  const f = clientFixture(async () => unauthorized());
  await assert.rejects(f.client('/profile', schema), { code: 'AUTH_INVALID' });
  assert.equal(f.calls, 2); assert.deepEqual(f.refreshes, [false, true]); assert.equal(f.signouts, 1);
});
test('a refreshed token can recover one rejected request', async () => {
  const f = clientFixture(async attempt => attempt === 1 ? unauthorized() : success());
  assert.deepEqual(await f.client('/profile', schema), { value: 42 }); assert.equal(f.calls, 2); assert.equal(f.signouts, 0);
});
test('a malformed 401 still signs out the original current session', async () => {
  const f = clientFixture(async () => new Response('unauthorized', { status: 401 }));
  await assert.rejects(f.client('/profile', schema), { status: 401 }); assert.equal(f.signouts, 1); assert.equal(f.calls, 1);
});
test('a delayed 401 cannot replay a PATCH or sign out a new account', async () => {
  const f = clientFixture(async () => { f.setUser(bob); return unauthorized(); });
  await assert.rejects(f.client('/profile', schema, { patch: { displayName: 'Alice' } }), { code: 'SESSION_CHANGED' });
  assert.equal(f.calls, 1); assert.equal(f.signouts, 0); assert.deepEqual(f.refreshes, [false]);
});
test('a session change during token acquisition prevents the HTTP request', async () => {
  const f = clientFixture(async () => success());
  f.alice.getIdToken = async () => { f.setUser(bob); return 'old-token'; };
  await assert.rejects(f.client('/profile', schema), { code: 'SESSION_CHANGED' }); assert.equal(f.calls, 0);
});
test('a delayed successful response cannot return data to a different session', async () => {
  const f = clientFixture(async () => { f.setUser(bob); return success(); });
  await assert.rejects(f.client('/profile', schema), { code: 'SESSION_CHANGED' });
});
test('a prior account token failure cannot sign out the next account', async () => {
  const f = clientFixture(async () => success());
  f.alice.getIdToken = async () => { f.setUser(bob); throw Object.assign(new Error('expired'), { code: 'auth/user-token-expired' }); };
  await assert.rejects(f.client('/profile', schema), { code: 'SESSION_CHANGED' }); assert.equal(f.signouts, 0);
});
test('the request deadline includes token acquisition', async () => {
  const f = clientFixture(async () => success(), 15); f.alice.getIdToken = () => new Promise(() => {});
  await assert.rejects(f.client('/profile', schema), { code: 'TIMEOUT' }); assert.equal(f.calls, 0);
});
test('the request deadline includes decoding a stalled body', async () => {
  const f = clientFixture(async () => stalledResponse(), 15);
  await assert.rejects(f.client('/profile', schema), { code: 'TIMEOUT' });
});
test('caller cancellation prevents an obsolete request from being sent', async () => {
  const f = clientFixture(async () => success()); const controller = new AbortController(); controller.abort();
  await assert.rejects(f.client('/profile', schema, { signal: controller.signal }), { name: 'AbortError' }); assert.equal(f.calls, 0);
});
test('forbidden responses are not retried and do not sign out a valid user', async () => {
  const f = clientFixture(async () => new Response('forbidden', { status: 403 }));
  await assert.rejects(f.client('/profile', schema), error => { assert.ok(error instanceof Error); assert.equal(shouldRetry(0, error), false); return true; }); assert.equal(f.signouts, 0); assert.equal(f.calls, 1);
});
test('invalid successful payloads never enter the data cache', async () => {
  const f = clientFixture(async () => Response.json({ success: true, data: { value: 'wrong type' }, requestId: 'test' }));
  await assert.rejects(f.client('/profile', schema), { code: 'INVALID_RESPONSE' });
});
test('authorization refresh and transient retry budgets remain bounded', async () => {
  const f = clientFixture(async () => new Response('busy', { status: 503 }));
  await assert.rejects(f.client('/profile', schema), error => { assert.ok(error instanceof Error); assert.equal(shouldRetry(0, error), true); assert.equal(shouldRetry(2, error), false); return true; }); assert.equal(f.calls, 1);
});

const now = new Date().toISOString();
const profile: UserProfile = userSchema.parse({ id: 'student-a', email: 'student@aegis.test', displayName: 'Student A', role: 'student', institutionId: 'institution-a', academicGoal: '', theme: 'dark', status: 'active', synthetic: true, createdAt: now, updatedAt: now });
function repositoryFixture() {
  const memory = new MemoryFirestore(); memory.records.set('users/student-a', { ...profile });
  return { memory, users: new FirestoreUserRepository(memory as unknown as Firestore, true), academics: new FirestoreAcademicRepository(memory as unknown as Firestore, parseEnv(localEnv)) };
}
const token = (uid: string) => decodedToken(uid, { email: 'new@aegis.test', role: 'administrator', institutionId: 'institution-a' });
const actor = (p: UserProfile = profile): Principal => ({ uid: p.id, role: p.role, institutionId: p.institutionId, emailVerified: true, profile: p });
test('repository provisioning rejects unprovisioned identities despite elevated claims', async () => {
  const f = repositoryFixture(), before = structuredClone([...f.memory.records.entries()]);
  for (const role of ['student', 'faculty', 'administrator'] as const) {
    for (const institutionId of ['institution-a', 'foreign-institution']) {
      await assert.rejects(f.users.ensure(decodedToken('new-student', { email: 'new@aegis.test', role, institutionId, email_verified: true })), { status: 403, code: 'ACCOUNT_NOT_PROVISIONED' });
      assert.equal(f.memory.records.has('users/new-student'), false);
      assert.deepEqual([...f.memory.records.entries()], before);
    }
  }
});

test('repository reads preserve authorized institution-managed profiles without granting elevated claims', async () => {
  for (const role of ['student', 'faculty', 'administrator'] as const) {
    const f = repositoryFixture();
    // Trusted persisted records model completed administrator provisioning/bootstrap, never public token-driven creation.
    const managed = userSchema.parse({ ...profile, id: `managed-${role}`, role, onboarding: 'ready' });
    f.memory.records.set(`users/${managed.id}`, { ...managed });
    f.memory.records.set('institutions/institution-a', { name: 'Managed Institution', status: 'active' });
    const before = structuredClone([...f.memory.records.entries()]);
    const resolved = await f.users.ensure(decodedToken(managed.id, { email: 'student@aegis.test', role, institutionId: 'institution-a', email_verified: true }));
    assert.deepEqual(resolved, managed);
    const dashboard = await f.academics.dashboard(actor(resolved));
    assert.equal(dashboard.role, role); assert.equal(dashboard.institutionName, 'Managed Institution');
    if (role === 'student') {
      const elevated = await f.users.ensure(decodedToken(managed.id, { role: 'administrator', institutionId: 'foreign-institution', email_verified: true }));
      assert.equal(elevated.role, 'student'); assert.equal(elevated.institutionId, 'institution-a');
    }
    assert.deepEqual([...f.memory.records.entries()], before);
  }
});
test('repository reads fail closed on a mismatched profile document identity', async () => {
  const f = repositoryFixture(); f.memory.records.set('users/student-a', { ...profile, id: 'student-b' }); await assert.rejects(f.users.ensure(token('student-a')), { code: 'SCOPE_MISMATCH' });
});
test('repository updates reject privileged fields independently of the route validator', async () => {
  const f = repositoryFixture(); await assert.rejects(f.users.updateOwn('student-a', { displayName: 'Valid', role: 'administrator' } as unknown as ProfilePatch)); assert.equal(f.memory.records.get('users/student-a')?.role, 'student'); assert.equal(f.memory.records.size, 1);
});
test('repository updates fail closed on mismatched ownership', async () => {
  const f = repositoryFixture(); f.memory.records.set('users/student-a', { ...profile, id: 'student-b' }); await assert.rejects(f.users.updateOwn('student-a', { displayName: 'Valid' }), { code: 'SCOPE_MISMATCH' });
});
test('a valid profile update commits an audit event without copying personal content', async () => {
  const f = repositoryFixture(); await f.users.updateOwn('student-a', { displayName: 'New Name', academicGoal: 'Private goal' });
  const audit = [...f.memory.records.entries()].filter(([key]) => key.startsWith('auditLogs/')); assert.equal(audit.length, 1); assert.equal(audit[0]?.[1].actorId, 'student-a'); assert.ok(!JSON.stringify(audit).includes('Private goal'));
});
test('an aborted profile transaction commits neither profile nor audit', async () => {
  const f = repositoryFixture(); const controller = new AbortController(); controller.abort(); await assert.rejects(f.users.updateOwn('student-a', { displayName: 'New Name' }, controller.signal)); assert.equal(f.memory.records.get('users/student-a')?.displayName, 'Student A'); assert.equal(f.memory.records.size, 1);
});
test('academic access requires an active institution and verified email', async () => {
  const f = repositoryFixture(); await assert.rejects(f.academics.dashboard(actor()), { code: 'INSTITUTION_UNAVAILABLE' }); f.memory.records.set('institutions/institution-a', { name: 'A', status: 'active' }); await assert.rejects(f.academics.dashboard({ ...actor(), emailVerified: false }), { code: 'EMAIL_UNVERIFIED' });
});
test('faculty and administrator summaries preserve institution and classroom scope', async () => {
  const f = repositoryFixture(); const base = { createdAt: now, updatedAt: now, synthetic: true, departmentId: 'cse', status: 'active' };
  f.memory.records.set('institutions/institution-a', { name: 'A', status: 'active' });
  for (const [id, institutionId, facultyIds] of [['assigned', 'institution-a', ['faculty-a']], ['unassigned', 'institution-a', []], ['foreign', 'institution-b', ['faculty-a']]] as const) f.memory.records.set(`classrooms/${id}`, { ...base, id, institutionId, facultyIds: [...facultyIds], name: id });
  const faculty = await f.academics.dashboard(actor({ ...profile, id: 'faculty-a', role: 'faculty' })); assert.deepEqual(faculty.classrooms.map(c => c.id), ['assigned']);
  const admin = await f.academics.dashboard(actor({ ...profile, id: 'admin-a', role: 'administrator' })); assert.deepEqual(admin.classrooms.map(c => c.id), ['assigned', 'unassigned']);
});
test('student snapshots cannot cross institution or student ownership boundaries', async () => {
  const f = repositoryFixture(); f.memory.records.set('institutions/institution-a', { name: 'A', status: 'active' });
  const twin = { id: 'student-a', studentId: 'student-a', institutionId: 'institution-b', createdAt: now, updatedAt: now, lastSyncedAt: now, synthetic: true,
    verified: { attendancePercent: null, subjects: [], assessmentsCompleted: 0, assessmentsTotal: 0, topicMastery: [], trends: [], activeRecoveryPlanIds: [] },
    interpretation: { status: 'not_evaluated', indicators: [], generatedByRunId: null }, completeness: { attendance: false, assessments: false, topics: false, missing: [] } };
  f.memory.records.set('digitalTwins/student-a', twin);
  await assert.rejects(f.academics.dashboard(actor()), { code: 'SCOPE_MISMATCH' });
  f.memory.records.set('digitalTwins/student-a', { ...twin, institutionId: 'institution-a', id: 'student-b', studentId: 'student-b' });
  await assert.rejects(f.academics.dashboard(actor()), { code: 'SCOPE_MISMATCH' });
});


test('Phase07.4 ordinary profile reads are fresh and do not open a transaction', async () => {
  const f = repositoryFixture();
  f.memory.runTransaction = async () => { throw new Error('Read-only authentication must not open a transaction'); };
  const managed = userSchema.parse({ ...profile, onboarding: 'ready' });
  f.memory.records.set('users/student-a', managed);
  assert.deepEqual(await f.users.ensure(token('student-a')), managed);
  f.memory.records.set('users/student-a', { ...managed, status: 'suspended' });
  assert.equal((await f.users.ensure(token('student-a'))).status, 'suspended');
  f.memory.records.delete('users/student-a');
  await assert.rejects(f.users.ensure(token('student-a')), { status: 403, code: 'ACCOUNT_NOT_PROVISIONED' });
});
test('Phase07.4 onboarding still rechecks profile security inside its write transaction', async () => {
  const f = repositoryFixture(), managed = userSchema.parse({ ...profile, onboarding: 'setup_required', passwordChangeRequired: false });
  f.memory.records.set('users/student-a', managed);
  const transaction = f.memory.runTransaction.bind(f.memory); let transactions = 0;
  f.memory.runTransaction = async work => {
    transactions++;
    // Model a concurrent security operation between the first read and transaction.
    f.memory.records.set('users/student-a', { ...managed, passwordChangeRequired: true });
    return transaction(work);
  };
  const result = await f.users.ensure(decodedToken('student-a', { role: 'student', institutionId: 'institution-a', email_verified: true }));
  assert.equal(transactions, 1); assert.equal(result.passwordChangeRequired, true); assert.equal(result.onboarding, 'setup_required');
  assert.equal(f.memory.records.get('users/student-a')?.onboarding, 'setup_required');
});
