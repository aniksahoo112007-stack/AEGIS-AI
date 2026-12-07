import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userSchema, accountEmailRequestSchema } from '@aegis/shared';
import { AccountEmailRepository } from '../src/repositories/account-email.js';
import { accountEmailTemplate, brevoTransport, MailDeliveryError, type AccountEmailActions, type MailTransport } from '../src/services/account-email.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import type { Principal } from '../src/middleware/auth.js';
function fixture(enabled = true, approvedRecipients = 'student@example.test') {
  const env = parseEnv({ NODE_ENV: 'test', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-public', EMAIL_ENABLED: String(enabled), EMAIL_LIVE_APPROVED: 'true', EMAIL_APPROVED_RECIPIENTS: approvedRecipients, BREVO_API_KEY: 'synthetic-mail-key', BREVO_SENDER_EMAIL: 'sender@example.test', APP_BASE_URL: 'https://app.example.test' });
  const store = new MemoryAcademicStore(), at = '2026-01-01T00:00:00.000Z', profile = userSchema.parse({ id: 'student', email: 'student@example.test', displayName: 'Student', role: 'student', institutionId: 'institution', status: 'active', synthetic: true, theme: 'light', academicGoal: '', createdAt: at, updatedAt: at });
  store.records.set('users/student', profile); store.records.set('institutions/institution', { status: 'active' });
  const actor: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, profile, emailVerified: false };
  const actions: AccountEmailActions = { identity: async () => ({ uid: 'student', email: 'student@example.test', verified: false, disabled: false, claims: { role: 'student', institutionId: 'institution' } }), verifiedUid: async () => null, action: async () => 'https://app.example.test/auth/action?mode=verifyEmail&oobCode=PRIVATE-SYNTHETIC-ACTION' };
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

function managedFixture(role: 'student' | 'faculty' = 'faculty') {
  const f = fixture(true, ''), provenance = 'a'.repeat(64), operationId = randomUUID(), at = '2026-01-01T00:00:00.000Z';
  const profile = userSchema.parse({ ...f.actor.profile, role, institutionIdentifier: 'AC-1', provisioningOperation: provenance, passwordChangeRequired: false, onboarding: 'setup_required' });
  f.actor.role = role; f.actor.profile = profile; f.store.records.set('users/student', profile);
  f.store.records.set(`accountProvisioning/${provenance}`, { operationId, uid: 'student', role, displayName: profile.displayName, email: profile.email, identifier: 'AC-1', state: 'completed', attempts: 1, mode: 'production', error: null, canResume: false, nextAction: '', createdAt: at, updatedAt: at, institutionId: 'institution', ownerId: 'admin', request: { operationId, role, displayName: profile.displayName, email: profile.email, identifier: 'AC-1', departmentId: 'department', ...(role === 'student' ? { classroomId: 'room' } : { classroomIds: [], subjectIds: [] }) } });
  f.actions.identity = async () => ({ uid: 'student', email: profile.email, verified: false, disabled: false, claims: { role, institutionId: 'institution', aegisProvisioning: provenance } });
  const service = new AccountEmailRepository(f.store, { ...f.env, EMAIL_APPROVED_RECIPIENTS: '' }, f.actions, { send: f.send });
  return { ...f, service, provenance, profile };
}
describe('Phase07.1 managed email onboarding, isolated mocks only', () => {
  it.each(['faculty','student'] as const)('automatically authorizes %s with durable provenance and no static recipient entry', async role => {
    const f = managedFixture(role);
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    expect(f.send).toHaveBeenCalledTimes(1); expect(f.send.mock.calls[0]).toBeDefined();
    expect(f.store.records.get('users/student')).toEqual(f.profile);
  });
  it.each(['faculty','student'] as const)('permits same-institution admin instructions for newly provisioned %s but denies a foreign administrator', async role => {
    const f = managedFixture(role), profile = userSchema.parse({ id: 'admin', email: 'admin@example.test', displayName: 'Administrator', role: 'administrator', institutionId: 'institution', status: 'active', synthetic: true, theme: 'light', academicGoal: '', createdAt: f.profile.createdAt, updatedAt: f.profile.updatedAt });
    f.store.records.set('users/admin', profile); f.store.records.set('users/student', { ...f.profile, passwordChangeRequired: true });
    const actor: Principal = { uid: 'admin', role: 'administrator', institutionId: 'institution', profile, emailVerified: true };
    expect(await f.service.request(actor, 'student', 'welcome', randomUUID(), f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    f.store.records.set('institutions/foreign', { status: 'active' }); f.store.records.set('users/admin', { ...profile, institutionId: 'foreign' });
    await expect(f.service.request({ ...actor, institutionId: 'foreign' }, 'student', 'welcome', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_SCOPE_DENIED' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('deduplicates concurrent requests, refresh and later login without polling or hidden retries', async () => {
    const f = managedFixture(); await Promise.all([f.service.automaticVerification(f.actor, f.signal()), f.service.automaticVerification(f.actor, f.signal())]);
    await f.service.automaticVerification(f.actor, f.signal()); expect(f.send).toHaveBeenCalledTimes(1);
    await expect(f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_COOLDOWN' });
  });
  it('does not automatically send again after a prior explicit verification request', async () => {
    const f = managedFixture(); await f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal());
    await f.service.automaticVerification(f.actor, f.signal()); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it.each(['unfinished','foreign','suspended','deleted','deleting','unprovisioned','disabled-identity','email-mismatch','password-required','identity-mismatch','claim-mismatch'])('rejects %s onboarding without a transport call', async state => {
    const f = managedFixture(), path = `accountProvisioning/${f.provenance}`;
    if (state === 'unfinished') f.store.records.set(path, { ...f.store.records.get(path), state: 'profile_staged' });
    if (state === 'foreign') f.store.records.set(path, { ...f.store.records.get(path), institutionId: 'foreign' });
    if (state === 'suspended') f.store.records.set('users/student', { ...f.profile, status: 'suspended' });
    if (state === 'deleted') f.store.records.delete('users/student');
    if (state === 'deleting') f.store.records.set('users/student', { ...f.profile, deletionOperation: 'b'.repeat(64) });
    if (state === 'unprovisioned') f.store.records.set('users/student', { ...f.profile, provisioningOperation: undefined });
    if (state === 'disabled-identity' || state === 'email-mismatch') { const identity = f.actions.identity; f.actions.identity = async uid => ({ ...await identity(uid), disabled: state === 'disabled-identity', email: state === 'email-mismatch' ? 'foreign@example.test' : f.profile.email }); }
    if (state === 'password-required') f.store.records.set('users/student', { ...f.profile, passwordChangeRequired: true });
    if (state === 'identity-mismatch') f.actions.identity = async () => ({ uid: 'foreign', email: f.profile.email, verified: false, disabled: false, claims: { role: 'faculty', institutionId: 'institution' } });
    if (state === 'claim-mismatch') f.actions.identity = async () => ({ uid: 'student', email: f.profile.email, verified: false, disabled: false, claims: { role: 'faculty', institutionId: 'foreign', aegisProvisioning: f.provenance } });
    await expect(f.service.automaticVerification(f.actor, f.signal())).rejects.toMatchObject({ status: 403 }); expect(f.send).not.toHaveBeenCalled();
  });
  it('never retries an ambiguous automatic send or claims delivery, while preserving the account', async () => {
    const f = managedFixture(); f.send.mockRejectedValue(new Error('Synthetic ambiguous transport'));
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'unknown', delivery: 'unconfirmed' });
    await f.service.automaticVerification(f.actor, f.signal()); expect(f.send).toHaveBeenCalledTimes(1); expect(f.store.records.get('users/student')).toEqual(f.profile);
  });
  it('respects quota cooldown and never loops automatic verification on HTTP429', async () => {
    const f = managedFixture(); f.send.mockRejectedValue(new MailDeliveryError(429, 300000, true));
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'not_sent', retryAfterMs: 300000 });
    await f.service.automaticVerification(f.actor, f.signal()); expect(f.send).toHaveBeenCalledTimes(1);
    await expect(f.service.request(f.actor, 'student', 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_COOLDOWN' });
  });
  it('rejects client-supplied recipients and authorizes verified recovery only from the canonical account', async () => {
    expect(accountEmailRequestSchema.safeParse({ operationId: randomUUID(), kind: 'verification', recipient: 'attacker@example.test' }).success).toBe(false);
    const f = managedFixture('student'), identity = f.actions.identity;
    f.actions.identity = async uid => ({ ...await identity(uid), verified: true });
    f.actions.verifiedUid = async email => email === 'student@example.test' ? 'student' : null;
    const known = await f.service.recovery('student@example.test', randomUUID(), f.signal()), absent = await f.service.recovery('unknown@example.test', randomUUID(), f.signal());
    expect(known).toEqual(absent); expect(known).toMatchObject({ state: 'unknown', delivery: 'unconfirmed' }); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('preserves the trusted institution owner administrator recovery channel without an allowlist entry', async () => {
    const f = fixture(), profile = userSchema.parse({ ...f.actor.profile, id: 'admin', role: 'administrator', email: 'admin@example.test' });
    f.store.records.set('users/admin', profile); f.store.records.set('institutions/institution', { status: 'active', ownerId: 'admin' });
    const actor: Principal = { uid: 'admin', role: 'administrator', institutionId: 'institution', emailVerified: true, profile };
    f.actions.identity = async () => ({ uid: 'admin', email: 'admin@example.test', verified: true, disabled: false, claims: { role: 'administrator', institutionId: 'institution' } });
    const service = new AccountEmailRepository(f.store, { ...f.env, EMAIL_APPROVED_RECIPIENTS: '' }, f.actions, { send: f.send });
    expect(await service.request(actor, 'admin', 'password_reset', randomUUID(), f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' }); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('gives identical neutral recovery responses for absent and unverified accounts', async () => {
    const f = managedFixture();
    const first = await f.service.recovery('unknown@example.test', randomUUID(), f.signal()), second = await f.service.recovery('student@example.test', randomUUID(), f.signal());
    expect(first).toEqual(second); expect(f.send).not.toHaveBeenCalled();
  });
});

afterEach(() => { vi.restoreAllMocks(); });

describe('managed mail transport boundary, synthetic fetch only', () => {
  const input = { recipient: 'student@example.test', name: 'Student', subject: 'Verify email', html: '<p>Synthetic verification</p>', text: 'Synthetic verification', idempotencyKey: 'synthetic-idempotency' };
  it('allows a repository-authorized recipient without a static entry and never serializes its internal authorization', async () => {
    const f = fixture(), transport = brevoTransport({ ...f.env, EMAIL_APPROVED_RECIPIENTS: '' });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ messageId: 'synthetic-id' }), { status: 201 }));
    await expect(transport.send({ ...input, authorization: { recipient: input.recipient, uid: 'student', institutionId: 'institution' } }, f.signal())).resolves.toEqual({ messageId: 'synthetic-id' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(request.to).toEqual([{ email: input.recipient, name: input.name }]); expect(request.authorization).toBeUndefined(); expect(JSON.stringify(request)).not.toContain('institutionId');
  });
  it('does not send arbitrary or mismatched recipients, or bypass the global emergency disable', async () => {
    const f = fixture(), fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected synthetic dispatch'));
    const transport = brevoTransport({ ...f.env, EMAIL_APPROVED_RECIPIENTS: '' });
    await expect(transport.send(input, f.signal())).rejects.toMatchObject({ code: 'EMAIL_NOT_APPROVED' });
    const authorized = { ...input, authorization: { recipient: 'foreign@example.test', uid: 'student', institutionId: 'institution' } };
    await expect(transport.send(authorized, f.signal())).rejects.toMatchObject({ code: 'EMAIL_NOT_APPROVED' });
    await expect(brevoTransport({ ...f.env, EMAIL_ENABLED: false }).send({ ...input, authorization: { ...authorized.authorization, recipient: input.recipient } }, f.signal())).rejects.toMatchObject({ code: 'EMAIL_NOT_APPROVED' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('classifies Brevo quota rejection with Retry-After and performs no hidden transport retries', async () => {
    const f = fixture(), fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '300' } }));
    await expect(brevoTransport(f.env).send(input, f.signal())).rejects.toMatchObject({ status: 429, knownRejected: true, retryAfterMs: 300000 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
