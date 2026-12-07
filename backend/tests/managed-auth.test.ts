import { describe, expect, it, vi } from 'vitest';
import { userSchema } from '@aegis/shared';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { decodedToken, localEnv } from './fixtures.js';
import { injectHttp } from './inject-http.js';
import { AccountEmailRepository } from '../src/repositories/account-email.js';
import { MemoryAcademicStore } from './academic-store.js';
describe('institution-managed authentication HTTP boundary, injected verifier only', () => {
  function fixture(provider = 'password', passwordChangeRequired = false) {
    const at = '2026-12-07T00:00:00.000Z', profile = userSchema.parse({ id: 'admin', email: 'admin@example.test', displayName: 'Administrator', role: 'administrator', institutionId: 'institution', status: 'active', passwordChangeRequired, academicGoal: '', theme: 'light', synthetic: true, createdAt: at, updatedAt: at });
    const ensure = vi.fn(async () => profile), env = parseEnv(localEnv);
    const accountEmail = new AccountEmailRepository(new MemoryAcademicStore(), env, { identity: async () => { throw new Error('Unexpected identity lookup'); }, verifiedUid: async () => null, action: async () => { throw new Error('Unexpected action generation'); } }, { send: async () => { throw new Error('Unexpected dispatch'); } });
    const automatic = vi.spyOn(accountEmail, 'automaticVerification').mockResolvedValue({ state: 'accepted', delivery: 'unconfirmed', retryAfterMs: 0, message: 'Synthetic API acceptance, not delivery.' });
    const app = createApp({ env, accountEmail, verifyToken: async () => decodedToken('admin', { role: 'administrator', institutionId: 'institution', email_verified: true, firebase: { identities: {}, sign_in_provider: provider } }), users: { ensure, updateOwn: async () => { throw new Error('Unexpected profile write'); } }, academics: { dashboard: async () => { throw new Error('Unexpected academic read'); } } });
    return { app, ensure, automatic };
  }
  it('preserves the existing canonical administrator password sign-in', async () => {
    const f = fixture(); expect((await injectHttp(f.app, '/api/v1/auth/me', { headers: { Authorization: 'Bearer synthetic' } })).status).toBe(200); expect(f.ensure).toHaveBeenCalledTimes(1);
  });
  it('requires completed password setup before admitting automatic verification', async () => {
    const f = fixture('password', true);
    const result = await injectHttp(f.app, '/api/v1/auth/email/automatic-verification', { method: 'PATCH', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' }, body: '{}' });
    expect(result.status).toBe(403); expect(await result.json()).toMatchObject({ error: { code: 'PASSWORD_CHANGE_REQUIRED' } }); expect(f.automatic).not.toHaveBeenCalled();
  });
  it('uses the signed-in server principal only after password setup and rejects injected recipients', async () => {
    const f = fixture();
    const init = { method: 'PATCH', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' } };
    const valid = await injectHttp(f.app, '/api/v1/auth/email/automatic-verification', { ...init, body: '{}' });
    expect(valid.status).toBe(200); expect(f.automatic).toHaveBeenCalledWith(expect.objectContaining({ uid: 'admin', institutionId: 'institution' }), expect.any(AbortSignal));
    const invalid = await injectHttp(f.app, '/api/v1/auth/email/automatic-verification', { ...init, body: JSON.stringify({ uid: 'foreign', recipient: 'foreign@example.test' }) });
    expect(invalid.status).toBe(400); expect(f.automatic).toHaveBeenCalledTimes(1);
  });
  it('denies Google before any profile bootstrap or academic action', async () => {
    const f = fixture('google.com'); expect((await injectHttp(f.app, '/api/v1/auth/me', { headers: { Authorization: 'Bearer synthetic' } })).status).toBe(403); expect(f.ensure).not.toHaveBeenCalled();
  });
});
