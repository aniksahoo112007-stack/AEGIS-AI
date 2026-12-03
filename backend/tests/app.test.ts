import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Role, UserProfile, Dashboard } from '@aegis/shared';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { decodedToken, localEnv } from './fixtures.js';
const now = new Date().toISOString();
function fixture(role: Role = 'student', overrides: Record<string, string> = {}, ready?: () => Promise<void>) {
  const profile: UserProfile = { id: 'student-a', email: 'test@example.test', displayName: 'Student A', role, institutionId: 'institution-a', academicGoal: '', theme: 'dark', status: 'active', synthetic: true, createdAt: now, updatedAt: now };
  const token = decodedToken(profile.id, { role, institutionId: profile.institutionId, email_verified: true });
  const verify = vi.fn(async (value: string) => {
    if (value === 'expired') throw Object.assign(new Error('secret'), { code: 'auth/id-token-expired' });
    if (value === 'invalid') throw Object.assign(new Error('secret'), { code: 'auth/invalid-id-token' });
    if (value === 'down') throw new Error('Auth provider connection lost');
    return token;
  });
  const users = { ensure: vi.fn(async () => profile), updateOwn: vi.fn(async (_uid: string, patch: object) => ({ ...profile, ...patch })) };
  const dashboard: Dashboard = { role, mode: 'emulator', aiMode: 'mock', institutionName: 'A', twin: null, classrooms: [], studentCount: 0, enrollmentCount: 0, countsLimited: false, notifications: [] };
  const academics = { dashboard: vi.fn(async () => dashboard) };
  const app = createApp({ env: parseEnv({ ...localEnv, ...overrides }), verifyToken: verify, users, academics, ready });
  return { app, users, verify, profile, token, academics };
}
describe('REST boundary', () => {
  it('serves liveness with a request id', async () => { const { app } = fixture(); const res = await request(app).get('/health'); expect(res.status).toBe(200); expect(res.body.data.status).toBe('ok'); expect(res.body.requestId).toMatch(/^[\da-f-]{36}$/); });
  it('forwards readiness failures as safe 503 responses', async () => {
    const { app } = fixture('student', {}, async () => { throw new Error('private dependency details'); });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503); expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('private dependency details');
  });
  it('forwards rejected profile writes to the safe error handler', async () => {
    const f = fixture(); f.users.updateOwn.mockRejectedValueOnce(new Error('private write details'));
    const res = await request(f.app).patch('/api/v1/profile').auth('valid', { type: 'bearer' }).send({ displayName: 'Valid Name' });
    expect(res.status).toBe(500); expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('private write details');
  });
  it.each(['/api/v1/dashboard', '/api/v1/admin/overview'])('forwards rejected academic reads at %s', async path => {
    const f = fixture('administrator'); f.academics.dashboard.mockRejectedValueOnce(new Error('private academic details'));
    const res = await request(f.app).get(path).auth('valid', { type: 'bearer' });
    expect(res.status).toBe(500); expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('private academic details');
  });
  it('rejects a missing bearer token', async () => { const res = await request(fixture().app).get('/api/v1/auth/me'); expect(res.status).toBe(401); expect(res.body.error.code).toBe('AUTH_REQUIRED'); });
  it.each(['expired', 'invalid'])('rejects %s authentication safely', async value => { const res = await request(fixture().app).get('/api/v1/profile').auth(value, { type: 'bearer' }); expect(res.status).toBe(401); expect(res.body.error.code).toBe('AUTH_INVALID'); expect(JSON.stringify(res.body)).not.toContain('secret'); });
  it('separates auth outages from invalid credentials', async () => { const res = await request(fixture().app).get('/api/v1/profile').auth('down', { type: 'bearer' }); expect(res.status).toBe(503); });
  it('rejects stale elevated claims', async () => { const f = fixture(); f.token.role = 'administrator'; const res = await request(f.app).get('/api/v1/auth/me').auth('valid', { type: 'bearer' }); expect(res.status).toBe(401); expect(res.body.error.code).toBe('CLAIMS_STALE'); });
  it('rejects suspended accounts', async () => { const f = fixture(); f.profile.status = 'suspended'; expect((await request(f.app).get('/api/v1/profile').auth('valid', { type: 'bearer' })).status).toBe(403); });
  it('rejects student access to administrator overview', async () => { const f = fixture(); const res = await request(f.app).get('/api/v1/admin/overview').auth('valid', { type: 'bearer' }); expect(res.status).toBe(403); expect(f.academics.dashboard).not.toHaveBeenCalled(); });
  it('permits an administrator with matching trusted claims', async () => { expect((await request(fixture('administrator').app).get('/api/v1/admin/overview').auth('valid', { type: 'bearer' })).status).toBe(200); });
  it('returns only the authenticated profile', async () => { const res = await request(fixture().app).get('/api/v1/profile?uid=student-b').auth('valid', { type: 'bearer' }); expect(res.body.data.id).toBe('student-a'); });
  it('has no arbitrary user profile endpoint', async () => { expect((await request(fixture().app).get('/api/v1/profile/student-b').auth('valid', { type: 'bearer' })).status).toBe(404); });
  it.each([{ displayName: 'Valid', role: 'administrator' }, { displayName: 'Valid', institutionId: 'other' }, { displayName: 'x' }, { displayName: 'Valid', riskScore: 0 }])('rejects an invalid or privileged profile payload', async payload => { const f = fixture(); expect((await request(f.app).patch('/api/v1/profile').auth('valid', { type: 'bearer' }).send(payload)).status).toBe(400); expect(f.users.updateOwn).not.toHaveBeenCalled(); });
  it('updates own allowed fields', async () => { const f = fixture(); const res = await request(f.app).patch('/api/v1/profile').auth('valid', { type: 'bearer' }).send({ displayName: 'New Name', academicGoal: 'Study weekly' }); expect(res.status).toBe(200); expect(f.users.updateOwn.mock.calls[0]?.[0]).toBe('student-a'); });
  it('returns safe, consistent unexpected errors', async () => { const f = fixture(); f.users.ensure.mockRejectedValueOnce(new Error('credential secret')); const res = await request(f.app).get('/api/v1/profile').auth('valid', { type: 'bearer' }); expect(res.status).toBe(500); expect(res.body).toMatchObject({ success: false, error: { code: 'INTERNAL_ERROR' }, requestId: expect.any(String) }); expect(JSON.stringify(res.body)).not.toContain('credential'); });
  it('sets Retry-After when limited', async () => { const f = fixture('student', { RATE_LIMIT_MAX: '1' }); await request(f.app).get('/api/v1/profile').auth('valid', { type: 'bearer' }); const res = await request(f.app).get('/api/v1/profile').auth('valid', { type: 'bearer' }); expect(res.status).toBe(429); expect(Number(res.headers['retry-after'])).toBeGreaterThan(0); expect(res.body.requestId).toBeTruthy(); });
  it('blocks untrusted origins and allows configured origins', async () => { const app = fixture().app; expect((await request(app).get('/health').set('Origin', 'https://untrusted.example')).status).toBe(403); const res = await request(app).get('/health').set('Origin', 'http://localhost:5173'); expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173'); });
  it('rejects oversized bodies', async () => { expect((await request(fixture().app).patch('/api/v1/profile').send({ displayName: 'a'.repeat(20000) })).status).toBe(413); });
});
