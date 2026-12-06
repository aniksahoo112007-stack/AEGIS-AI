import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { userSchema, passwordChangeSchema } from '@aegis/shared';
import { AccountSecurityRepository } from '../src/repositories/account-security.js';
import type { CredentialService, AuthProof } from '../src/services/firebase-credentials.js';
import type { Principal } from '../src/middleware/auth.js';
import { ApiError } from '../src/utils/errors.js';
import { MemoryAcademicStore } from './academic-store.js';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv, decodedToken } from './fixtures.js';
import { injectHttp } from './inject-http.js';
const temporary = () => 'aA7!' + 'x'.repeat(20), personal = () => 'bB8?' + 'y'.repeat(20);
function fixture() {
  const store = new MemoryAcademicStore(), at = '2026-01-01T00:00:00.000Z', profile = userSchema.parse({ id: 'student', email: 'student@example.test', displayName: 'Student', role: 'student', institutionId: 'institution', status: 'active', theme: 'light', academicGoal: '', synthetic: true, createdAt: at, updatedAt: at, passwordChangeRequired: true });
  store.records.set('users/student', profile);
  const actor: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, profile, emailVerified: false };
  let revision = 1000, current = temporary(), lost = false, failRevoke = false, changes = 0, revocations = 0;
  const credentials: CredentialService = { inspect: async uid => { if (uid !== actor.uid) throw new Error('Foreign fixture'); return revision; }, prove: async (uid, email, password) => { if (uid !== actor.uid || email !== profile.email || password !== current) throw new ApiError(400, 'ACCOUNT_CREDENTIAL_REJECTED', 'Synthetic credential rejection.'); return { idToken: 'synthetic-ephemeral-token', passwordUpdatedAt: revision }; }, change: async (_uid, _credential, password) => { changes++; current = password; revision++; if (lost) throw new Error('Synthetic lost response'); }, revoke: async () => { revocations++; if (failRevoke) throw new Error('Synthetic revocation unavailable'); } };
  const service = new AccountSecurityRepository(store, credentials), proof: AuthProof = { idToken: 'synthetic-request-token', provider: 'password', authTime: Math.floor(Date.now() / 1000), issuedAt: Math.floor(Date.now() / 1000) }, context = () => ({ requestId: randomUUID(), signal: new AbortController().signal }), input = () => passwordChangeSchema.parse({ operationId: randomUUID(), currentPassword: temporary(), newPassword: personal() });
  return { store, actor, service, proof, context, input, lose: () => { lost = true; }, failRevoke: () => { failRevoke = true; }, repair: () => { lost = false; failRevoke = false; }, counts: () => ({ changes, revocations }), profile };
}
describe('Phase05.2 authoritative first-login password lifecycle, mocked credentials only', () => {
  it('requires different strong passwords, never accepts a client completion boolean', () => {
    const f = fixture(); expect(passwordChangeSchema.safeParse({ ...f.input(), newPassword: temporary() }).success).toBe(false);
    expect(passwordChangeSchema.safeParse({ ...f.input(), passwordChanged: true }).success).toBe(false);
  });
  it('enforces a configured stronger application minimum before any credential dispatch', async () => {
    const f = fixture(), credentials: CredentialService = { inspect: async () => { throw new Error('Unexpected inspection'); }, prove: async () => { throw new Error('Unexpected credential dispatch'); }, change: async () => {}, revoke: async () => {} };
    const service = new AccountSecurityRepository(f.store, credentials, 64);
    await expect(service.change(f.actor, f.proof, f.input(), f.context())).rejects.toMatchObject({ code: 'ACCOUNT_PASSWORD_POLICY' }); expect(f.store.records.get('users/student')?.passwordChangeRequired).toBe(true);
  });
  it('confirms Firebase-backed change before clearing setup and creates a fresh-session boundary', async () => {
    const f = fixture(), input = f.input();
    expect(await f.service.change(f.actor, f.proof, input, f.context())).toMatchObject({ required: false, state: 'completed', reauthenticate: true });
    expect(f.store.records.get('users/student')).toMatchObject({ passwordChangeRequired: false, sessionAfter: expect.any(Number) });
    const saved = JSON.stringify([...f.store.records]); expect(saved).not.toContain(temporary()); expect(saved).not.toContain(personal()); expect(saved).not.toContain('synthetic-request-token'); expect(saved).not.toContain('synthetic-ephemeral-token');
    expect(f.counts()).toMatchObject({ changes: 1, revocations: 1 });
    expect(await f.service.change(f.actor, f.proof, input, f.context())).toMatchObject({ state: 'completed' }); expect(f.counts().changes).toBe(1);
  });
  it('keeps failed credential proof restricted and does not dispatch a password update', async () => {
    const f = fixture(); await expect(f.service.change(f.actor, f.proof, { ...f.input(), currentPassword: 'wrong' }, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_CREDENTIAL_REJECTED' });
    expect(f.store.records.get('users/student')?.passwordChangeRequired).toBe(true); expect(f.counts().changes).toBe(0);
  });
  it('recovers an applied update with a lost response using actual password revision, without another write', async () => {
    const f = fixture(), input = f.input(); f.lose();
    await expect(f.service.change(f.actor, f.proof, input, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_SETUP_INTERRUPTED' });
    expect(await f.service.status(f.actor)).toMatchObject({ required: true, operationId: input.operationId, state: 'awaiting_confirmation' });
    f.repair(); expect(await f.service.confirm(f.actor, f.proof, input.operationId, f.context())).toMatchObject({ required: false, state: 'completed' }); expect(f.counts().changes).toBe(1);
  });
  it('does not activate if revocation fails and permits a confirmed revision recovery', async () => {
    const f = fixture(), input = f.input(); f.failRevoke(); await expect(f.service.change(f.actor, f.proof, input, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_SETUP_INTERRUPTED' });
    expect(f.store.records.get('users/student')?.passwordChangeRequired).toBe(true); f.repair();
    expect(await f.service.confirm(f.actor, f.proof, input.operationId, f.context())).toMatchObject({ required: false }); expect(f.counts().changes).toBe(1);
  });
  it('rejects stale/federated proof and concurrent alternate operations', async () => {
    const f = fixture(); await expect(f.service.change(f.actor, { ...f.proof, authTime: 0 }, f.input(), f.context())).rejects.toMatchObject({ code: 'ACCOUNT_RECENT_LOGIN' });
    await expect(f.service.change(f.actor, { ...f.proof, provider: 'google.com' }, f.input(), f.context())).rejects.toMatchObject({ code: 'ACCOUNT_RECENT_LOGIN' });
    f.lose(); const input = f.input(); await expect(f.service.change(f.actor, f.proof, input, f.context())).rejects.toThrow();
    await expect(f.service.change(f.actor, f.proof, f.input(), f.context())).rejects.toMatchObject({ code: 'ACCOUNT_SETUP_IN_PROGRESS' }); expect(f.counts().changes).toBe(1);
  });
  it('allows a new setup after an explicit cleared pointer but never replays historical completion as current success', async () => {
    const f = fixture(), old = f.input(); await f.service.change(f.actor, f.proof, old, f.context());
    // The trusted unused-credential recovery boundary clears the pointer; no
    // historical operation is deleted and a new operation must be admitted.
    f.store.records.set('users/student', { ...f.profile, passwordChangeRequired: true });
    f.store.records.set('accountSetupLocks/student', { operationId: null, institutionId: 'institution' });
    await expect(f.service.change(f.actor, f.proof, old, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_SETUP_SUPERSEDED' });
    await expect(f.service.confirm(f.actor, f.proof, old.operationId, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_SETUP_SUPERSEDED' });
    const next = { operationId: randomUUID(), currentPassword: personal(), newPassword: 'cC9!' + 'z'.repeat(20) };
    expect(await f.service.change(f.actor, f.proof, next, f.context())).toMatchObject({ required: false, state: 'completed', operationId: next.operationId });
    expect(f.counts().changes).toBe(2);
  });
  it('enforces setup and stale-session denial before every academic/profile request at HTTP boundary', async () => {
    const f = fixture(), app = createApp({ env: parseEnv(localEnv), accountSecurity: f.service, verifyToken: async () => decodedToken('student', { role: 'student', institutionId: 'institution', email_verified: false }), users: { ensure: async () => userSchema.parse(f.store.records.get('users/student')), updateOwn: async () => { throw new Error('Forbidden profile write'); } }, academics: { dashboard: async () => { throw new Error('Forbidden academic read'); } } });
    const headers = { Authorization: 'Bearer fixture' };
    expect((await injectHttp(app, '/api/v1/auth/me', { headers })).status).toBe(200);
    expect((await injectHttp(app, '/api/v1/auth/account-setup', { headers })).status).toBe(200);
    expect((await injectHttp(app, '/api/v1/dashboard', { headers })).status).toBe(403);
    expect((await injectHttp(app, '/api/v1/profile', { headers })).status).toBe(403);
    f.store.records.set('users/student', { ...f.profile, passwordChangeRequired: false, sessionAfter: Math.floor(Date.now() / 1000) + 60 });
    expect((await injectHttp(app, '/api/v1/auth/me', { headers })).status).toBe(401);
  });
});
