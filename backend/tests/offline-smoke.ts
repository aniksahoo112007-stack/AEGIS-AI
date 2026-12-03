// A native Node test suite for restricted environments. It tests the real API/provider
// source when the documented development dependencies cannot be installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { GeminiAIProvider, MockAIProvider, ProviderError } from '../src/services/ai/provider.js';
import { digitalTwinSchema, profilePatchSchema, type Dashboard, type Role, type UserProfile } from '@aegis/shared';
import { decodedToken, localEnv } from './fixtures.js';
import { injectHttp } from './inject-http.js';

const now = new Date().toISOString();
async function httpFixture(role: Role = 'student', config: Record<string, string> = {}, ready?: () => Promise<void>) {
  const profile: UserProfile = { id: 'smoke-user', email: 'smoke@example.test', displayName: 'Smoke User', role, institutionId: 'smoke-institution', status: 'active', academicGoal: '', theme: 'dark', synthetic: true, createdAt: now, updatedAt: now };
  const token = decodedToken(profile.id, { role, institutionId: profile.institutionId, email_verified: true });
  let updates = 0;
  const dashboard: Dashboard = { mode: 'emulator', aiMode: 'mock', role, institutionName: null, twin: null, classrooms: [], studentCount: 0, enrollmentCount: 0, countsLimited: false, notifications: [] };
  const users = { ensure: async () => profile, updateOwn: async (uid: string, patch: object) => { assert.equal(uid, profile.id); updates++; return { ...profile, ...patch }; } };
  const academics = { dashboard: async () => dashboard };
  const app = createApp({ env: parseEnv({ ...localEnv, ...config }), verifyToken: async value => {
    if (value === 'invalid' || value === 'expired') throw Object.assign(new Error('do not expose'), { code: value === 'expired' ? 'auth/id-token-expired' : 'auth/invalid-id-token' });
    return token;
  }, users, academics, ready });
  return { profile, token, users, academics, get updates() { return updates; },
    call: (path: string, init?: RequestInit) => injectHttp(app, path, init),
    close: async () => {},
  };
}
const bearer = { Authorization: 'Bearer valid' };

test('readiness rejection reaches the safe async error handler', async () => {
  const f = await httpFixture('student', {}, async () => { throw new Error('private readiness details'); });
  const response = await f.call('/ready');
  assert.equal(response.status, 503); const body = await response.text();
  assert.match(body, /DEPENDENCY_UNAVAILABLE/); assert.doesNotMatch(body, /private readiness details/);
});

test('profile write rejection reaches the safe async error handler', async () => {
  const f = await httpFixture(); f.users.updateOwn = async () => { throw new Error('private write details'); };
  const response = await f.call('/api/v1/profile', { method: 'PATCH', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Valid Name' }) });
  assert.equal(response.status, 500); const body = await response.text();
  assert.match(body, /INTERNAL_ERROR/); assert.doesNotMatch(body, /private write details/);
});

for (const path of ['/api/v1/dashboard', '/api/v1/admin/overview']) {
  test(`academic rejection at ${path} reaches the safe async error handler`, async () => {
    const f = await httpFixture('administrator'); f.academics.dashboard = async () => { throw new Error('private academic details'); };
    const response = await f.call(path, { headers: bearer });
    assert.equal(response.status, 500); const body = await response.text();
    assert.match(body, /INTERNAL_ERROR/); assert.doesNotMatch(body, /private academic details/);
  });
}

test('the application request deadline still terminates a stalled handler', async () => {
  const f = await httpFixture('student', { REQUEST_TIMEOUT_MS: '50' }, () => new Promise(() => {}));
  const response = await f.call('/ready');
  assert.equal(response.status, 504); assert.match(await response.text(), /REQUEST_TIMEOUT/);
});
test('environment rejects production emulator configuration', () => {
  assert.throws(() => parseEnv({ ...localEnv, NODE_ENV: 'production' }));
  assert.throws(() => parseEnv({ ...localEnv, FIREBASE_PROJECT_ID: 'live-project' }));
  assert.throws(() => parseEnv({ ...localEnv, FIREBASE_AUTH_EMULATOR_HOST: 'remote.example:9099' }));
  assert.equal(parseEnv(localEnv).AI_PROVIDER, 'mock');
});
test('environment rejects incomplete real AI and wildcard CORS', () => {
  assert.throws(() => parseEnv({ ...localEnv, AI_PROVIDER: 'gemini' }));
  assert.throws(() => parseEnv({ ...localEnv, CORS_ORIGINS: '*' }));
});
test('profile schema rejects privilege and academic field injection', () => {
  assert.equal(profilePatchSchema.safeParse({ displayName: 'Valid Name', role: 'administrator' }).success, false);
  assert.equal(profilePatchSchema.safeParse({ displayName: 'Valid Name', riskScore: 0 }).success, false);
  assert.equal(profilePatchSchema.safeParse({ displayName: 'x' }).success, false);
});
test('Digital Twin accepts only bounded percentages and explicit completeness', () => {
  const record = { id: 'student-a', studentId: 'student-a', institutionId: 'institution-a', createdAt: now, updatedAt: now, lastSyncedAt: now, synthetic: true,
    verified: { attendancePercent: 80, subjects: [], assessmentsCompleted: 0, assessmentsTotal: 0, topicMastery: [], trends: [], activeRecoveryPlanIds: [] },
    interpretation: { status: 'not_evaluated', indicators: [], generatedByRunId: null }, completeness: { attendance: true, assessments: false, topics: false, missing: ['Assessment evidence'] } };
  assert.equal(digitalTwinSchema.safeParse(record).success, true);
  assert.equal(digitalTwinSchema.safeParse({ ...record, verified: { ...record.verified, attendancePercent: 120 } }).success, false);
  assert.equal(digitalTwinSchema.safeParse({ ...record, verified: { ...record.verified, assessmentsCompleted: 1 } }).success, false);
});
test('health returns a consistent envelope and safe headers', async () => {
  const f = await httpFixture(); try { const response = await f.call('/health'); const body = await response.json() as { success: boolean; requestId: string; data: { status: string } }; assert.equal(response.status, 200); assert.equal(body.success, true); assert.equal(body.data.status, 'ok'); assert.match(body.requestId, /^[\da-f-]{36}$/); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal(response.headers.get('x-powered-by'), null); } finally { await f.close(); }
});
test('missing and invalid/expired tokens are rejected safely', async () => {
  const f = await httpFixture(); try { for (const auth of ['', 'Bearer invalid', 'Bearer expired']) { const response = await f.call('/api/v1/profile', { headers: auth ? { Authorization: auth } : {} }); assert.equal(response.status, 401); assert.doesNotMatch(await response.text(), /do not expose/); } } finally { await f.close(); }
});
test('server rejects a Student at the administrator boundary', async () => {
  const f = await httpFixture(); try { const res = await f.call('/api/v1/admin/overview', { headers: bearer }); assert.equal(res.status, 403); await res.text(); } finally { await f.close(); }
});
test('server permits a matching provisioned administrator', async () => {
  const f = await httpFixture('administrator'); try { const res = await f.call('/api/v1/admin/overview', { headers: bearer }); assert.equal(res.status, 200); await res.text(); } finally { await f.close(); }
});
test('stale elevated claims fail closed', async () => {
  const f = await httpFixture(); f.token.role = 'administrator'; try { const res = await f.call('/api/v1/profile', { headers: bearer }); assert.equal(res.status, 401); assert.equal((await res.json() as { error: { code: string } }).error.code, 'CLAIMS_STALE'); } finally { await f.close(); }
});
test('arbitrary profile identifiers do not change ownership', async () => {
  const f = await httpFixture(); try { const res = await f.call('/api/v1/profile?uid=someone-else', { headers: bearer }); assert.equal((await res.json() as { data: UserProfile }).data.id, 'smoke-user'); const missing = await f.call('/api/v1/profile/someone-else', { headers: bearer }); assert.equal(missing.status, 404); await missing.text(); } finally { await f.close(); }
});
test('invalid profile payload never reaches the repository', async () => {
  const f = await httpFixture(); try { const res = await f.call('/api/v1/profile', { method: 'PATCH', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Valid Name', role: 'administrator' }) }); assert.equal(res.status, 400); await res.text(); assert.equal(f.updates, 0); } finally { await f.close(); }
});
test('valid profile payload updates the authenticated user', async () => {
  const f = await httpFixture(); try { const res = await f.call('/api/v1/profile', { method: 'PATCH', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'New Name', academicGoal: 'Study weekly' }) }); assert.equal(res.status, 200); assert.equal((await res.json() as { data: UserProfile }).data.displayName, 'New Name'); assert.equal(f.updates, 1); } finally { await f.close(); }
});
test('rate limiting returns Retry-After and a safe envelope', async () => {
  const f = await httpFixture('student', { RATE_LIMIT_MAX: '1' }); try { const first = await f.call('/api/v1/profile', { headers: bearer }); await first.text(); const res = await f.call('/api/v1/profile', { headers: bearer }); assert.equal(res.status, 429); assert.ok(Number(res.headers.get('retry-after')) > 0); assert.equal((await res.json() as { error: { code: string } }).error.code, 'RATE_LIMITED'); } finally { await f.close(); }
});
test('CORS rejects an untrusted browser origin', async () => {
  const f = await httpFixture(); try { const res = await f.call('/health', { headers: { Origin: 'https://untrusted.example' } }); assert.equal(res.status, 403); await res.text(); } finally { await f.close(); }
});
test('oversized and malformed JSON have consistent errors', async () => {
  const f = await httpFixture(); try { for (const [body, status] of [[JSON.stringify({ displayName: 'a'.repeat(20000) }), 413], ['{invalid', 400]] as const) { const res = await f.call('/api/v1/profile', { method: 'PATCH', headers: { ...bearer, 'Content-Type': 'application/json' }, body }); assert.equal(res.status, status); assert.equal((await res.json() as { success: boolean }).success, false); } } finally { await f.close(); }
});
const input = { institutionId: 'smoke-institution', subjectRef: 'smoke-user', evidence: [{ id: 'record-1', metric: 'attendancePercent' as const, value: 80 }] };
test('mock provider is deterministic and explicitly identified', async () => {
  const provider = new MockAIProvider(); const a = await provider.generate(input); assert.deepEqual(a, await provider.generate(input)); assert.equal(a.mode, 'mock'); assert.equal(a.output.requiresHumanApproval, true);
});
test('provider enforces a hard timeout even for a non-cooperative transport', async () => {
  const provider = new GeminiAIProvider({ model: 'configured', timeoutMs: 50, retries: 1 }, () => new Promise(() => {}));
  await assert.rejects(provider.generate(input), { code: 'AI_TIMEOUT' });
});
test('provider does not substitute mock data for a quota failure', async () => {
  let calls = 0;
  const provider = new GeminiAIProvider({ model: 'configured', timeoutMs: 1000, retries: 1 }, async () => { calls++; throw new ProviderError('AI_QUOTA_EXHAUSTED', true, 60000); });
  await assert.rejects(provider.generate(input), { code: 'AI_QUOTA_EXHAUSTED' }); assert.equal(calls, 1);
});
test('provider deduplicates identical tenant input and validates evidence', async () => {
  const output = (await new MockAIProvider().generate(input)).output; let calls = 0;
  const provider = new GeminiAIProvider({ model: 'configured', timeoutMs: 1000, retries: 0 }, async () => { calls++; await new Promise(resolve => setTimeout(resolve, 10)); return output; });
  await Promise.all([provider.generate(input), provider.generate(input)]); assert.equal(calls, 1);
  const invalid = new GeminiAIProvider({ model: 'configured', timeoutMs: 1000, retries: 0 }, async () => ({ ...output, evidenceIds: ['fabricated'] }));
  await assert.rejects(invalid.generate(input), { code: 'AI_INVALID_OUTPUT' });
});
