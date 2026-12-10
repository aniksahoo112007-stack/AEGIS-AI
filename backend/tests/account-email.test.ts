import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userSchema, accountEmailRequestSchema } from '@aegis/shared';
import { AccountEmailRepository } from '../src/repositories/account-email.js';
import { accountEmailTemplate, brevoTransport, MailDeliveryError, type AccountEmailActions, type MailTransport } from '../src/services/account-email.js';
import { MemoryAcademicStore } from './academic-store.js';
import type { AcademicTransaction } from '../src/repositories/academic-store.js';
import { parseEnv } from '../src/config/env.js';
import type { Principal } from '../src/middleware/auth.js';
import { z } from 'zod';
import express from 'express';
import { createApp } from '../src/app.js';
import { createServerlessHandler } from '../src/serverless.js';
import { decodedToken } from './fixtures.js';
import { injectHttp } from './inject-http.js';
import { ApiError } from '../src/utils/errors.js';
import { withEmailDiagnostics, type EmailDiagnostic } from '../src/services/email-diagnostics.js';
function fixture(enabled = true, approvedRecipients = 'student@example.test', store = new MemoryAcademicStore()) {
  const env = parseEnv({ NODE_ENV: 'test', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-public', EMAIL_ENABLED: String(enabled), EMAIL_LIVE_APPROVED: 'true', EMAIL_APPROVED_RECIPIENTS: approvedRecipients, BREVO_API_KEY: 'synthetic-mail-key', BREVO_SENDER_EMAIL: 'sender@example.test', APP_BASE_URL: 'https://app.example.test' });
  const at = '2026-01-01T00:00:00.000Z', profile = userSchema.parse({ id: 'student', email: 'student@example.test', displayName: 'Student', role: 'student', institutionId: 'institution', status: 'active', synthetic: true, theme: 'light', academicGoal: '', createdAt: at, updatedAt: at });
  store.records.set('users/student', profile); store.records.set('institutions/institution', { status: 'active' });
  const actor: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, profile, emailVerified: false };
  const actions: AccountEmailActions = { identity: async () => ({ uid: 'student', email: 'student@example.test', verified: false, disabled: false, claims: { role: 'student', institutionId: 'institution' } }), verifiedUid: async () => null, action: async () => 'https://app.example.test/auth/action?mode=verifyEmail&oobCode=PRIVATE-SYNTHETIC-ACTION' };
  const send = vi.fn<MailTransport['send']>(async () => ({ messageId: 'synthetic-message-id' })), transport: MailTransport = { send }, service = new AccountEmailRepository(store, env, actions, transport), signal = () => new AbortController().signal;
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
  const input = { recipient: 'student@example.test', name: 'Student', subject: 'Verify email', html: '<p>Synthetic verification</p>', text: 'Synthetic verification', idempotencyKey: '00000000-0000-4000-8000-000000000001' };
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


describe('Phase07.4.3 retained email delivery and safe recovery, isolated fixtures only', () => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  }
  function server(f: ReturnType<typeof fixture>, retain: (work: Promise<unknown>) => void) {
    const app = createApp({ env: f.env, accountEmail: f.service,
      verifyToken: async () => decodedToken(f.actor.uid, { role: f.actor.role, institutionId: f.actor.institutionId, email_verified: false }),
      users: { ensure: async () => f.actor.profile, updateOwn: async () => f.actor.profile },
      academics: { dashboard: async () => { throw new Error('No academic access expected'); } },
    });
    const handler = createServerlessHandler(async () => app, retain), adapter = express();
    adapter.use((req, res) => { void handler(req, res); });
    return adapter;
  }
  const patch = { method: 'PATCH', headers: { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' } };
  it('awaits HTTP completion and retains the entire admitted send/receipt operation on Vercel', async () => {
    const f = fixture(), entered = deferred(), release = deferred(), retained: Promise<unknown>[] = [];
    f.send.mockImplementation(async () => { entered.resolve(); await release.promise; return { messageId: 'synthetic-receipt' }; });
    const app = server(f, work => { retained.push(work); });
    const pending = injectHttp(app, '/api/v1/auth/email/automatic-verification', { ...patch, body: '{}' });
    await entered.promise; expect(retained).toHaveLength(1);
    expect([...f.store.records].find(([path]) => path.startsWith('accountEmailOperations/'))?.[1].state).toBe('dispatching');
    release.resolve(); const response = await pending; await Promise.all(retained);
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ data: { state: 'accepted', delivery: 'unconfirmed' } });
    const cooldown = await injectHttp(app, '/api/v1/auth/email', { ...patch, body: JSON.stringify({ kind: 'verification', operationId: randomUUID() }) });
    expect(cooldown.status).toBe(429); expect(Number(cooldown.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await cooldown.json()).toMatchObject({ error: { code: 'EMAIL_COOLDOWN' } }); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('completes durable acceptance after a disconnect following admission, but rejects early cancellation', async () => {
    const f = fixture(), entered = deferred(), release = deferred(), controller = new AbortController();
    f.send.mockImplementation(async (_input, signal) => { entered.resolve(); await release.promise; expect(signal.aborted).toBe(false); return { messageId: 'synthetic-receipt' }; });
    const pending = f.service.automaticVerification(f.actor, controller.signal); await entered.promise; controller.abort(); release.resolve();
    expect(await pending).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    const reconstructed = new AccountEmailRepository(f.store, f.env, f.actions, { send: f.send });
    expect(await reconstructed.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'accepted' }); expect(f.send).toHaveBeenCalledTimes(1);
    const early = fixture(), cancelled = AbortSignal.abort();
    await expect(early.service.automaticVerification(early.actor, cancelled)).rejects.toBeDefined();
    expect(early.send).not.toHaveBeenCalled(); expect([...early.store.records.keys()].some(path => path.startsWith('accountEmailOperations/'))).toBe(false);
  });
  it('does not admit email if the serverless lifetime hook rejects registration', async () => {
    const f = fixture(), app = server(f, () => { throw new Error('Synthetic platform failure'); });
    expect((await injectHttp(app, '/api/v1/auth/email/automatic-verification', { ...patch, body: '{}' })).status).toBe(503);
    expect(f.send).not.toHaveBeenCalled(); expect([...f.store.records.keys()].some(path => path.startsWith('accountEmailOperations/'))).toBe(false);
  });
  it('records a pre-dispatch action failure and admits only an explicit new request after cooldown', async () => {
    let now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now);
    const f = fixture(), action = vi.spyOn(f.actions, 'action').mockRejectedValueOnce(new Error('PRIVATE-ACTION-FAILURE'));
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'not_sent', delivery: 'not_sent' });
    expect(f.send).not.toHaveBeenCalled(); now += 60001;
    await f.service.automaticVerification(f.actor, f.signal()); expect(action).toHaveBeenCalledTimes(1);
    expect(await f.service.request(f.actor, f.actor.uid, 'verification', randomUUID(), f.signal())).toMatchObject({ state: 'accepted' });
    expect(f.send).toHaveBeenCalledTimes(1); expect(action).toHaveBeenCalledTimes(2); expect(f.store.records.get('users/student')).toEqual(f.actor.profile);
    now += 60001;
    await expect(f.service.request(f.actor, f.actor.uid, 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_HOURLY_LIMIT' });
  });
  it('never replays legacy ambiguous operations or retries after an uncertain transport outcome', async () => {
    let now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now);
    const f = fixture(); f.send.mockRejectedValueOnce(new Error('PRIVATE-NETWORK-FAILURE'));
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'unknown', delivery: 'unconfirmed' });
    const operation = [...f.store.records].find(([path]) => path.startsWith('accountEmailOperations/'));
    if (!operation) throw new Error('Missing operation fixture');
    const legacy = { ...operation[1] }; delete legacy.providerOperationId; f.store.records.set(operation[0], legacy);
    now += 60001; await f.service.automaticVerification(f.actor, f.signal()); expect(f.send).toHaveBeenCalledTimes(1);
    expect(await f.service.request(f.actor, f.actor.uid, 'verification', randomUUID(), f.signal())).toMatchObject({ state: 'accepted' });
    expect(f.send).toHaveBeenCalledTimes(2);
  });
  it.each(['before_commit', 'after_commit'] as const)('recovers receipt persistence %s once without resending', async failure => {
    class InterruptedReceiptStore extends MemoryAcademicStore {
      sent = () => false;
      private interrupt = true;
      override async transaction<T>(work: (transaction: AcademicTransaction) => Promise<T>): Promise<T> {
        if (failure === 'before_commit' && this.interrupt && this.sent()) { this.interrupt = false; throw new Error('Synthetic receipt write failure'); }
        const result = await super.transaction(work);
        if (failure === 'after_commit' && this.interrupt && [...this.records.values()].some(row => row.messageId === 'synthetic-message-id')) { this.interrupt = false; throw new Error('Synthetic lost acknowledgement'); }
        return result;
      }
    }
    const store = new InterruptedReceiptStore(), f = fixture(true, 'student@example.test', store);
    store.sent = () => f.send.mock.calls.length === 1;
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'accepted', delivery: 'unconfirmed' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect([...f.store.records.values()].filter(row => row.action === 'account.email_request_accepted')).toHaveLength(1);
    expect(f.store.records.get('users/student')).toEqual(f.actor.profile);
  });
  it('persists a UUID provider key and sanitized rejection metadata without private content', async () => {
    const f = fixture(), events: EmailDiagnostic[] = [];
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ code: 'unauthorized', message: 'PRIVATE-RESPONSE student@example.test https://private.example/?oobCode=SECRET' }, { status: 401 }));
    const service = new AccountEmailRepository(f.store, f.env, f.actions, brevoTransport(f.env));
    const result = await withEmailDiagnostics({ requestId: 'server-generated-test', report: event => events.push(event) }, () => service.automaticVerification(f.actor, f.signal()));
    expect(result).toMatchObject({ state: 'not_sent', delivery: 'not_sent' }); expect(fetch).toHaveBeenCalledTimes(1);
    const raw: unknown = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    const payload = z.object({ headers: z.object({ idempotencyKey: z.uuid() }) }).parse(raw);
    const saved = [...f.store.records].find(([path]) => path.startsWith('accountEmailOperations/'))?.[1];
    expect(saved).toMatchObject({ providerOperationId: payload.headers.idempotencyKey, diagnostic: { stage: 'provider_response', code: 'upstream_rejected', upstreamStatus: 401, providerCode: 'unauthorized', knownRejected: true } });
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ stage: 'provider_response', outcome: 'error', upstreamStatus: 401, providerCode: 'unauthorized' })]));
    expect(JSON.stringify(events)).not.toMatch(/student@example|PRIVATE|oobCode|synthetic-mail-key|synthetic-message-id|https:/);
    expect(JSON.stringify(saved)).not.toContain('PRIVATE-SYNTHETIC-ACTION');
  });
  it.each([400, 408, 503, 201])('keeps duplicate/timeout/server/invalid-success HTTP%s outcomes unconfirmed', async status => {
    const f = fixture(), fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ code: status === 400 ? 'duplicate_parameter' : 'unknown', message: 'PRIVATE-UPSTREAM' }, { status }));
    const service = new AccountEmailRepository(f.store, f.env, f.actions, brevoTransport(f.env));
    expect(await service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'unknown', delivery: 'unconfirmed' });
    await service.automaticVerification(f.actor, f.signal()); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('bounds a stalled acceptance body and preserves the HTTP201 ambiguous outcome', async () => {
    const f = fixture(), controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new TextEncoder().encode('{')); } });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 201 }));
    const pending = brevoTransport(f.env).send({ recipient: 'student@example.test', name: 'Student', subject: 'Synthetic', text: 'Synthetic', html: '<p>Synthetic</p>', idempotencyKey: randomUUID() }, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ knownRejected: false, diagnostic: { stage: 'provider_response', upstreamStatus: 201, reason: 'timeout' } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('classifies a transport configuration rejection as confirmed not sent without relaxing cooldown', async () => {
    const f = fixture(); f.send.mockRejectedValue(new ApiError(503, 'EMAIL_NOT_APPROVED', 'PRIVATE-CONFIGURATION'));
    expect(await f.service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'not_sent', delivery: 'not_sent', retryAfterMs: 60000 });
    await expect(f.service.request(f.actor, f.actor.uid, 'verification', randomUUID(), f.signal())).rejects.toMatchObject({ code: 'EMAIL_COOLDOWN' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('keeps a simulated transport timeout ambiguous and does not retry it', async () => {
    const f = fixture();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('PRIVATE-TIMEOUT', 'TimeoutError'));
    const service = new AccountEmailRepository(f.store, f.env, f.actions, brevoTransport(f.env));
    expect(await service.automaticVerification(f.actor, f.signal())).toMatchObject({ state: 'unknown', delivery: 'unconfirmed' });
    await service.automaticVerification(f.actor, f.signal()); expect(fetch).toHaveBeenCalledTimes(1);
  });
});
