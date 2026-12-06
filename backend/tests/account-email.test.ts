import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { userSchema } from '@aegis/shared';
import { AccountEmailRepository } from '../src/repositories/account-email.js';
import { accountEmailTemplate, MailDeliveryError, type AccountEmailActions, type MailTransport } from '../src/services/account-email.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import type { Principal } from '../src/middleware/auth.js';
function fixture(enabled = true) {
  const env = parseEnv({ NODE_ENV: 'test', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-public', EMAIL_ENABLED: String(enabled), EMAIL_LIVE_APPROVED: 'true', EMAIL_APPROVED_RECIPIENTS: 'student@example.test', BREVO_API_KEY: 'synthetic-mail-key', BREVO_SENDER_EMAIL: 'sender@example.test', APP_BASE_URL: 'https://app.example.test' });
  const store = new MemoryAcademicStore(), at = '2026-01-01T00:00:00.000Z', profile = userSchema.parse({ id: 'student', email: 'student@example.test', displayName: 'Student', role: 'student', institutionId: 'institution', status: 'active', synthetic: true, theme: 'light', academicGoal: '', createdAt: at, updatedAt: at });
  store.records.set('users/student', profile); store.records.set('institutions/institution', { status: 'active' });
  const actor: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, profile, emailVerified: false };
  const actions: AccountEmailActions = { identity: async () => ({ email: 'student@example.test', verified: false, disabled: false }), verifiedUid: async () => null, action: async () => 'https://app.example.test/auth/action?mode=verifyEmail&oobCode=PRIVATE-SYNTHETIC-ACTION' };
  const send = vi.fn(async () => ({ messageId: 'synthetic-message-id' })), transport: MailTransport = { send }, service = new AccountEmailRepository(store, env, actions, transport), signal = () => new AbortController().signal;
  return { env, store, actor, actions, send, service, signal };
}
describe('Phase05.2 account email with mocked transport only', () => {
  it('escapes names and contains no initial credential or academic content in templates', () => {
    const value = accountEmailTemplate('welcome', '<script>bad</script>', 'https://app.example.test/login');
    expect(value.html).not.toContain('<script>'); expect(value.html).toContain('&lt;script&gt;'); expect(value.text).toContain('communicated separately');
  });
  it('records API acceptance separately from delivery and does not automatically resend an admitted request', async () => {
    const f = fixture(), id = randomUUID();
    expect(await f.service.request(f.actor, 'student', 'verification', id, f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    expect(await f.service.request(f.actor, 'student', 'verification', id, f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    expect(f.send).toHaveBeenCalledTimes(1); expect(JSON.stringify([...f.store.records])).not.toContain('PRIVATE-SYNTHETIC-ACTION');
    expect(f.store.records.get('users/student')).toEqual(f.actor.profile);
  });
  it('preserves the account on unconfirmed transport failure and prevents an immediate resend', async () => {
    const f = fixture(); f.send.mockRejectedValue(new Error('Synthetic network failure'));
    expect(await f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).toMatchObject({ state: 'unknown', delivery: 'unconfirmed', retryAfterMs: 60000 });
    await expect(f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_COOLDOWN' });
    expect(f.send).toHaveBeenCalledTimes(1); expect(f.store.records.get('users/student')).toEqual(f.actor.profile);
  });
  it('honors a longer provider Retry-After and records known rejection without claiming delivery', async () => {
    const f = fixture(); f.send.mockRejectedValue(new MailDeliveryError(429, 300000, true));
    expect(await f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).toMatchObject({ state: 'not_sent', delivery: 'not_sent', retryAfterMs: 300000 });
    expect([...f.store.records.entries()].find(([path]) => path.startsWith('accountEmailLimits/'))?.[1].until).toBeGreaterThan(Date.now() + 250000);
  });
  it('denies archived institutional access before dispatching an account email', async () => {
    const f = fixture(); f.store.records.set('institutions/institution', { status: 'archived' });
    await expect(f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_SCOPE_DENIED' });
    expect(f.send).not.toHaveBeenCalled(); expect(f.store.records.get('users/student')).toEqual(f.actor.profile);
  });
  it('does not dispatch disabled email and does not use an unverified address for recovery', async () => {
    const f = fixture(false); await expect(f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_NOT_APPROVED' }); expect(f.send).not.toHaveBeenCalled();
    const active = fixture(); expect(await active.service.recovery('student@example.test', randomUUID(), active.signal())).toMatchObject({ delivery: 'unconfirmed' }); expect(active.send).not.toHaveBeenCalled();
  });
});
