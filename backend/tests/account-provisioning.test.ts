import { AccountSecurityRepository } from '../src/repositories/account-security.js';
import type { CredentialService } from '../src/services/firebase-credentials.js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { accountProvisionSchema, assessmentWriteSchema, attendanceWriteSchema, classroomWriteSchema, departmentWriteSchema, marksWriteSchema, subjectWriteSchema, userDirectoryQuerySchema, userSchema } from '@aegis/shared';
import { MemoryAcademicStore } from './academic-store.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
import type { AccountIdentity } from '../src/services/account-identity.js';
import type { AcademicTransaction } from '../src/repositories/academic-store.js';
import { createApp } from '../src/app.js';
import { decodedToken } from './fixtures.js';
import { injectHttp } from './inject-http.js';

type IdentityRecord = NonNullable<Awaited<ReturnType<AccountIdentity['get']>>>;
class FakeIdentity implements AccountIdentity {
  records = new Map<string, IdentityRecord>();
  calls = { create: 0, claims: 0, enable: 0, setup: 0 };
  fail: 'claims' | 'enable' | null = null;
  setupUrl = 'http://127.0.0.1:9099/emulator/action?mode=resetPassword&oobCode=SYNTHETIC';
  beforeEnable?: () => Promise<void>;
  async get(uid: string) { return this.records.get(uid) ?? null; }
  async create(input: { uid: string; email: string; displayName: string }) {
    this.calls.create++;
    if ([...this.records.values()].some(row => row.email === input.email)) throw Object.assign(new Error('Synthetic duplicate'), { code: 'auth/email-already-exists' });
    this.records.set(input.uid, { uid: input.uid, email: input.email, disabled: true, claims: {} });
  }
  async setClaims(uid: string, claims: Record<string, unknown>) {
    this.calls.claims++; if (this.fail === 'claims') throw new Error('Synthetic SDK outage');
    const row = this.records.get(uid); if (!row) throw new Error('Missing fixture identity');
    row.claims = claims;
  }
  async enable(uid: string) {
    this.calls.enable++; if (this.beforeEnable) await this.beforeEnable();
    if (this.fail === 'enable') throw new Error('Synthetic SDK outage');
    const row = this.records.get(uid); if (!row) throw new Error('Missing fixture identity'); row.disabled = false;
  }
  async passwordSetup() { this.calls.setup++; return this.setupUrl; }
}
function fixture(store = new MemoryAcademicStore()) {
  const identity = new FakeIdentity(), at = '2026-12-01T00:00:00.000Z';
  const profile = userSchema.parse({ id: 'admin', displayName: 'Institution Admin', email: 'admin@example.test', role: 'administrator', institutionId: 'institution', status: 'active', academicGoal: '', theme: 'light', synthetic: true, createdAt: at, updatedAt: at });
  const admin: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, emailVerified: true, profile };
  store.records.set('users/admin', profile); store.records.set('institutions/institution', { id: 'institution', status: 'active', name: 'Synthetic Institution' });
  const base = { institutionId: 'institution', synthetic: true, createdAt: at, updatedAt: at, revision: 0, status: 'active' };
  store.records.set('departments/department', { ...base, id: 'department', name: 'Computing', code: 'CS' });
  store.records.set('classrooms/room', { ...base, id: 'room', name: 'Year One', departmentId: 'department', facultyIds: [] });
  store.records.set('subjects/subject', { ...base, id: 'subject', name: 'Python', code: 'PY', departmentId: 'department', classroomId: 'room', facultyIds: [] });
  const center = new CommandCenterRepository(store, parseEnv(localEnv)), service = center.provisioning(identity);
  const command = (role: 'student' | 'faculty' = 'student') => accountProvisionSchema.parse({ operationId: randomUUID(), role, displayName: role === 'student' ? 'New Student' : 'New Faculty', email: `${role}@example.test`, identifier: role === 'student' ? 'ST-001' : 'FC-001', departmentId: 'department', ...(role === 'student' ? { classroomId: 'room' } : { classroomIds: ['room'], subjectIds: ['subject'] }) });
  const context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  const actor = (uid: string): Principal => { const p = userSchema.parse(store.records.get(`users/${uid}`)); return { uid, role: p.role, institutionId: p.institutionId, emailVerified: true, profile: p }; };
  // This suite isolates provisioning/academic propagation. Complete the new
  // server setup boundary through a mocked Firebase credential authority.
  const readyActor = async (uid: string): Promise<Principal> => {
    const principal = actor(uid); if (!principal.profile.passwordChangeRequired) return principal;
    let revision = 1;
    const credentials: CredentialService = { inspect: async () => revision, prove: async () => ({ idToken: 'synthetic-proof', passwordUpdatedAt: revision }), change: async () => { revision++; }, revoke: async () => {} };
    const now = Math.floor(Date.now() / 1000);
    await new AccountSecurityRepository(store, credentials).change(principal, { idToken: 'synthetic-proof', authTime: now, issuedAt: now, provider: 'password' }, { operationId: randomUUID(), currentPassword: 'aA7!' + 'x'.repeat(20), newPassword: 'bB8?' + 'y'.repeat(20) }, context());
    return actor(uid);
  };
  return { store, identity, center, service, admin, base, command, context, actor, readyActor };
}
const paths = (store: MemoryAcademicStore, collection: string) => [...store.records.keys()].filter(key => key.startsWith(`${collection}/`));

describe('Phase05.1 trusted provisioning, isolated synthetic stores only', () => {
  it('creates a department-scoped faculty account without classrooms or subjects', async () => {
    const f = fixture(), input = f.command('faculty');
    if (input.role !== 'faculty') throw new Error('Fixture role');
    const before = structuredClone(f.store.records.get('classrooms/room'));
    const result = await f.service.provision(f.admin, { ...input, classroomIds: [], subjectIds: [] }, f.context(), 'aA7!' + 'x'.repeat(24));
    expect(result.state).toBe('completed');
    expect(f.store.records.get(`users/${result.uid}`)).toMatchObject({ role: 'faculty', passwordChangeRequired: true, departmentId: input.departmentId });
    expect(f.store.records.get('classrooms/room')).toEqual(before);
  });
  it('accepts a transient initial credential without adding it to the immutable request, ledger, profile or audit', async () => {
    const f = fixture(), input = f.command(), credential = 'aA7!' + 'x'.repeat(24);
    const result = await f.service.provision(f.admin, input, f.context(), credential);
    expect(result.state).toBe('completed'); expect(result.request).toEqual(input);
    expect(f.store.records.get(`users/${result.uid}`)).toMatchObject({ passwordChangeRequired: true, onboarding: 'setup_required' });
    expect(JSON.stringify({ result, records: [...f.store.records] })).not.toContain(credential);
    expect(result.request).not.toHaveProperty('temporaryPassword');
  });
  it('rejects elevated roles, credentials, owner overrides and invalid associations in strict contracts', () => {
    const f = fixture(), valid = f.command();
    for (const extra of [{ role: 'administrator' }, { password: 'FORBIDDEN' }, { institutionId: 'foreign' }, { ownerId: 'foreign' }, { identifier: 'bad id' }, { classroomId: '../foreign' }]) expect(accountProvisionSchema.safeParse({ ...valid, ...extra }).success).toBe(false);
    expect(accountProvisionSchema.parse({ ...valid, email: 'STUDENT@EXAMPLE.TEST', identifier: 'st-001' })).toMatchObject({ email: 'student@example.test', identifier: 'ST-001' });
  });
  it('creates the canonical profile/enrollment once and preserves saved operation across new repository instances', async () => {
    const f = fixture(), input = f.command(), beforeAdmin = structuredClone(f.admin.profile);
    const first = await f.service.provision(f.admin, input, f.context());
    expect(first).toMatchObject({ state: 'completed', attempts: 1, role: 'student', canResume: false });
    const restarted = f.center.provisioning(f.identity);
    expect(await restarted.provision(f.admin, input, f.context())).toEqual(first);
    expect(await restarted.status(f.admin, input.operationId)).toEqual(first);
    expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1);
    expect(f.store.records.get(`users/${first.uid}`)).toMatchObject({ role: 'student', status: 'active', institutionIdentifier: 'ST-001', onboarding: 'setup_required', theme: 'light' });
    expect(f.identity.records.get(first.uid)?.claims).toMatchObject({ role: 'student', institutionId: 'institution' });
    expect(f.store.records.get('users/admin')).toEqual(beforeAdmin);
    expect(paths(f.store, 'auditLogs')).toHaveLength(1);
    expect(JSON.stringify([...f.store.records])).not.toMatch(/oobCode|SYNTHETIC/);
    for (const record of f.store.records.values()) {
      expect(Object.keys(record).some(field => /^(password|temporaryPassword|currentPassword|newPassword)$/.test(field))).toBe(false);
      expect(Object.keys(record.request ?? {}).some(field => /^(password|temporaryPassword|currentPassword|newPassword)$/.test(field))).toBe(false);
    }
    await expect(restarted.provision(f.admin, { ...input, displayName: 'Different Request' }, f.context())).rejects.toMatchObject({ code: 'PROVISIONING_OPERATION_CONFLICT' });
  });
  it('rejects duplicate normalized identifiers before creating another identity', async () => {
    const f = fixture(); await f.service.provision(f.admin, f.command(), f.context());
    await expect(f.service.provision(f.admin, { ...f.command(), email: 'another@example.test', identifier: 'st-001' }, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_IDENTIFIER_EXISTS' });
    expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1);
  });
  it('preserves existing official and practice records and gives a new student an honest empty history', async () => {
    const f = fixture(), preserved = new Map<string, Record<string, unknown>>([
      ['attendanceRecords/historical', { institutionId: 'other-institution', studentId: 'existing-student', status: 'present' }],
      ['assessmentAttempts/historical', { institutionId: 'other-institution', studentId: 'existing-student', score: 42, maxScore: 50 }],
      ['agentPracticeSecrets/private', { referenceAnswer: 'PRIVATE-ANSWER-SENTINEL', rubric: 'PRIVATE-RUBRIC-SENTINEL' }],
    ]);
    for (const [path, row] of preserved) f.store.records.set(path, structuredClone(row));
    const result = await f.service.provision(f.admin, f.command(), f.context()), overview = await f.center.studentOverview(await f.readyActor(result.uid));
    expect(overview.attendance.conducted).toBe(0); expect(overview.results).toEqual([]); expect(overview.attendance.percentage).toBeNull();
    for (const [path, row] of preserved) expect(f.store.records.get(path)).toEqual(row);
    expect(JSON.stringify({ result, overview })).not.toMatch(/PRIVATE-ANSWER-SENTINEL|PRIVATE-RUBRIC-SENTINEL/);
  });
  it('never adopts an existing email and releases only its unused identifier reservation', async () => {
    const f = fixture(), old = { uid: 'existing', email: 'student@example.test', disabled: false, claims: { role: 'administrator' } };
    f.identity.records.set(old.uid, structuredClone(old));
    const input = f.command(), result = await f.service.provision(f.admin, input, f.context());
    expect(result).toMatchObject({ state: 'conflict', error: 'ACCOUNT_EMAIL_EXISTS', canResume: false });
    expect(f.identity.records.get(old.uid)).toEqual(old); expect(paths(f.store, 'enrollments')).toHaveLength(0);
    expect([...f.store.records.values()].find(row => row.operationKey && row.state === 'released')).toBeDefined();
    expect((await f.service.provision(f.admin, { ...input, operationId: randomUUID(), email: 'unique@example.test' }, f.context())).state).toBe('completed');
  });
  it.each(['claims', 'enable'] as const)('fails closed after %s interruption and resumes the same UID without duplicates', async stage => {
    const f = fixture(), input = f.command(); f.identity.fail = stage;
    const first = await f.service.provision(f.admin, input, f.context());
    expect(first).toMatchObject({ state: 'needs_repair', canResume: true, attempts: 1 });
    expect(f.store.records.get(`users/${first.uid}`)?.status).toBe('suspended'); expect(paths(f.store, 'enrollments')).toHaveLength(0);
    await expect(f.center.studentOverview(f.actor(first.uid))).rejects.toMatchObject({ status: 403 });
    f.identity.fail = null;
    expect(await f.service.resume(f.admin, input.operationId, f.context())).toMatchObject({ uid: first.uid, state: 'completed', attempts: 2 });
    expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1);
  });
  it('fences concurrent calls and later commits only the original operation', async () => {
    const f = fixture(), input = f.command();
    let release: () => void = () => {}; let arrived: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; }), waiting = new Promise<void>(resolve => { arrived = resolve; });
    f.identity.beforeEnable = async () => { arrived(); await gate; };
    const original = f.service.provision(f.admin, input, f.context()); await waiting;
    const concurrent = await f.service.provision(f.admin, input, f.context());
    expect(concurrent).toMatchObject({ state: 'claims_applied', attempts: 1, canResume: false });
    release(); expect((await original).state).toBe('completed'); expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1);
  });
  it('leaves a suspended profile if references change between identity setup and finalization', async () => {
    const f = fixture(), input = f.command();
    f.identity.beforeEnable = async () => { const room = f.store.records.get('classrooms/room'); f.store.records.set('classrooms/room', { ...room, status: 'archived' }); };
    const failed = await f.service.provision(f.admin, input, f.context());
    expect(failed).toMatchObject({ state: 'needs_repair', error: 'ACCOUNT_SCOPE_DENIED' });
    expect(f.identity.records.get(failed.uid)?.disabled).toBe(false);
    expect(f.store.records.get(`users/${failed.uid}`)?.status).toBe('suspended'); expect(paths(f.store, 'enrollments')).toHaveLength(0);
    f.identity.beforeEnable = undefined; const room = f.store.records.get('classrooms/room'); f.store.records.set('classrooms/room', { ...room, status: 'active' });
    expect((await f.service.resume(f.admin, input.operationId, f.context())).state).toBe('completed');
  });
  it('bounds explicit retries to three without creating another identity', async () => {
    const f = fixture(), input = f.command(); f.identity.fail = 'claims';
    for (let i = 1; i <= 3; i++) expect(await f.service.provision(f.admin, input, f.context())).toMatchObject({ state: 'needs_repair', attempts: i, canResume: i < 3 });
    await expect(f.service.provision(f.admin, input, f.context())).rejects.toMatchObject({ code: 'PROVISIONING_RETRY_LIMIT' });
    expect(f.identity.calls.create).toBe(1); expect(f.identity.calls.claims).toBe(3);
    expect(paths(f.store, 'enrollments')).toHaveLength(0);
  });
  it('recovers a lost final commit response from the completed ledger without replaying writes', async () => {
    class LostResponseStore extends MemoryAcademicStore {
      lose = true;
      override async transaction<T>(work: (transaction: AcademicTransaction) => Promise<T>): Promise<T> {
        const result = await super.transaction(work);
        if (this.lose && typeof result === 'object' && result !== null && 'state' in result && result.state === 'completed') { this.lose = false; throw new Error('Synthetic response lost after commit'); }
        return result;
      }
    }
    const f = fixture(new LostResponseStore()), input = f.command();
    const result = await f.service.provision(f.admin, input, f.context());
    expect(result).toMatchObject({ state: 'completed', attempts: 1 });
    expect(await f.service.resume(f.admin, input.operationId, f.context())).toEqual(result);
    expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1); expect(paths(f.store, 'auditLogs')).toHaveLength(1);
  });
  it('fences an expired worker after a new attempt completes the same reserved identity', async () => {
    const f = fixture(), input = f.command(); let release: () => void = () => {}, arrived: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; }), waiting = new Promise<void>(resolve => { arrived = resolve; });
    f.identity.beforeEnable = async () => { arrived(); await gate; };
    const old = f.service.provision(f.admin, input, f.context()); await waiting;
    const path = paths(f.store, 'accountProvisioning')[0]; if (!path) throw new Error('Missing operation fixture');
    f.store.records.set(path, { ...f.store.records.get(path), leaseUntil: 0 }); f.identity.beforeEnable = undefined;
    expect(await f.service.resume(f.admin, input.operationId, f.context())).toMatchObject({ state: 'completed', attempts: 2 });
    release(); expect((await old).state).toBe('completed');
    expect(f.identity.calls.create).toBe(1); expect(paths(f.store, 'enrollments')).toHaveLength(1); expect(paths(f.store, 'auditLogs')).toHaveLength(1);
  });
  it('quarantines a conflicting profile for trusted reconciliation instead of overwriting it', async () => {
    const f = fixture(), input = f.command(); f.identity.fail = 'claims';
    const staged = await f.service.provision(f.admin, input, f.context());
    const path = `users/${staged.uid}`, conflicting = { ...f.store.records.get(path), provisioningOperation: 'unrelated-operation', role: 'administrator' };
    f.store.records.set(path, conflicting); f.identity.fail = null;
    const result = await f.service.resume(f.admin, input.operationId, f.context());
    expect(result).toMatchObject({ state: 'needs_repair', error: 'PROVISIONING_PROFILE_CONFLICT', canResume: false });
    expect(f.store.records.get(path)).toEqual(conflicting); expect(paths(f.store, 'enrollments')).toHaveLength(0);
    expect((await f.service.resume(f.admin, input.operationId, f.context())).attempts).toBe(2);
  });
  it('never overwrites conflicting trusted claims even when the original provisioning marker survives', async () => {
    const f = fixture(), input = f.command(); f.identity.fail = 'enable';
    const staged = await f.service.provision(f.admin, input, f.context()), account = f.identity.records.get(staged.uid);
    if (!account) throw new Error('Missing fixture identity');
    account.claims = { ...account.claims, role: 'administrator', institutionId: 'another-institution' }; const before = structuredClone(account);
    f.identity.fail = null;
    expect(await f.service.resume(f.admin, input.operationId, f.context())).toMatchObject({ state: 'needs_repair', error: 'PROVISIONING_IDENTITY_CONFLICT', canResume: false });
    expect(f.identity.records.get(staged.uid)).toEqual(before); expect(paths(f.store, 'enrollments')).toHaveLength(0);
  });
  it.each(['student', 'faculty', 'unverified', 'revoked', 'foreign-reference'] as const)('rejects %s access before any identity operation', async condition => {
    const f = fixture(); let admin = f.admin;
    if (condition === 'student' || condition === 'faculty') admin = { ...f.admin, role: condition };
    if (condition === 'unverified') admin = { ...f.admin, emailVerified: false };
    if (condition === 'revoked') f.store.records.set('users/admin', { ...f.admin.profile, status: 'suspended' });
    if (condition === 'foreign-reference') f.store.records.set('classrooms/room', { ...f.store.records.get('classrooms/room'), institutionId: 'foreign' });
    await expect(f.service.provision(admin, f.command(), f.context())).rejects.toMatchObject({ status: 403 }); expect(f.identity.calls.create).toBe(0);
  });
  it('does not expose another administrator or institution operation', async () => {
    const f = fixture(), input = f.command(); await f.service.provision(f.admin, input, f.context());
    const other = userSchema.parse({ ...f.admin.profile, id: 'other-admin' }); f.store.records.set('users/other-admin', other);
    await expect(f.service.status({ ...f.admin, uid: other.id, profile: other }, input.operationId)).rejects.toMatchObject({ status: 404 });
    await expect(f.service.status({ ...f.admin, institutionId: 'foreign' }, input.operationId)).rejects.toMatchObject({ status: 403 });
  });
  it('isolates local setup links, never stores them, and refuses a production URL from the emulator adapter', async () => {
    const f = fixture(), input = f.command(); await f.service.provision(f.admin, input, f.context());
    expect(await f.service.localSetup(f.admin, input.operationId)).toMatchObject({ mode: 'emulator', url: f.identity.setupUrl });
    expect(JSON.stringify([...f.store.records])).not.toContain('oobCode');
    expect([...f.store.records.values()].filter(row => row.action === 'account.password_setup_requested')).toHaveLength(1);
    f.identity.setupUrl = 'https://example.test/action?oobCode=PRIVATE';
    await expect(f.service.localSetup(f.admin, input.operationId)).rejects.toMatchObject({ code: 'LOCAL_SETUP_UNAVAILABLE' });
  });
  it('never releases a legacy reset action for a new temporary credential or confirmed personal password', async () => {
    const temporary = fixture(), input = temporary.command();
    await temporary.service.provision(temporary.admin, input, temporary.context(), 'aA7!' + 'x'.repeat(24));
    await expect(temporary.service.localSetup(temporary.admin, input.operationId)).rejects.toMatchObject({ code: 'PERSONAL_PASSWORD_PROTECTED' });
    expect(temporary.identity.calls.setup).toBe(0);
    const legacy = fixture(), old = legacy.command(), result = await legacy.service.provision(legacy.admin, old, legacy.context());
    await legacy.readyActor(result.uid);
    await expect(legacy.service.localSetup(legacy.admin, old.operationId)).rejects.toMatchObject({ code: 'PERSONAL_PASSWORD_PROTECTED' });
    expect(legacy.identity.calls.setup).toBe(0);
  });
  it('denies local setup in production before requesting any action link', async () => {
    const f = fixture(), env = parseEnv({ ...localEnv, FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-production', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-production', FIREBASE_WEB_API_KEY: 'synthetic-project-web-key', FIREBASE_AUTH_EMULATOR_HOST: undefined, FIRESTORE_EMULATOR_HOST: undefined });
    const service = new CommandCenterRepository(f.store, env).provisioning(f.identity);
    await expect(service.localSetup(f.admin, randomUUID())).rejects.toMatchObject({ code: 'EMULATOR_ONLY', status: 403 }); expect(f.identity.calls.setup).toBe(0);
  });
  it('permits an unassigned-subject setup but gives faculty no subject permissions until canonical assignment', async () => {
    const f = fixture(), input = f.command('faculty'); if (input.role !== 'faculty') throw new Error('Fixture role');
    const result = await f.service.provision(f.admin, { ...input, subjectIds: [] }, f.context());
    expect(result.state).toBe('completed'); expect(f.store.records.get('classrooms/room')?.facultyIds).toEqual([result.uid]);
    expect(f.store.records.get('subjects/subject')?.facultyIds).toEqual([]);
    expect((await f.center.roster(await f.readyActor(result.uid), 'room')).subjects).toHaveLength(0);
  });
});

describe('Phase05.1 canonical ecosystem lifecycle (mock Auth and transactional memory, not live UI acceptance)', () => {
  it('enforces the authenticated HTTP provisioning and administrator roster boundaries', async () => {
    const f = fixture();
    const app = (actor: Principal) => createApp({ env: parseEnv(localEnv), commandCenter: f.center, provisioning: f.service, verifyToken: async () => decodedToken(actor.uid, { role: actor.role, institutionId: actor.institutionId, email_verified: true }), users: { ensure: async () => actor.profile, updateOwn: async () => actor.profile }, academics: { dashboard: async () => { throw new Error('Not used'); } } });
    const admin = app(f.admin), headers = { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' };
    expect((await injectHttp(admin, '/api/v1/admin/accounts', { method: 'PATCH', body: JSON.stringify(f.command()), headers: { 'Content-Type': 'application/json' } })).status).toBe(401);
    expect((await injectHttp(admin, '/api/v1/admin/accounts', { method: 'PATCH', headers, body: JSON.stringify({ ...f.command(), temporaryPassword: 'aA7!' + 'x'.repeat(20), role: 'administrator' }) })).status).toBe(400);
    const result = await injectHttp(admin, '/api/v1/admin/accounts', { method: 'PATCH', headers, body: JSON.stringify({ ...f.command(), temporaryPassword: 'aA7!' + 'x'.repeat(20) }) }); expect(result.status).toBe(200);
    const roster = await injectHttp(admin, '/api/v1/admin/classrooms/room/roster', { headers }); expect(roster.status).toBe(200); expect(await roster.json()).toMatchObject({ data: { students: [{ displayName: 'New Student' }] } });
    expect((await injectHttp(admin, '/api/v1/admin/classrooms/room/roster?institutionId=foreign', { headers })).status).toBe(400);
    const learner = [...f.store.records.values()].find(row => row.role === 'student' && row.institutionIdentifier === 'ST-001'); if (typeof learner?.id !== 'string') throw new Error('Missing student fixture');
    const student = app(f.actor(learner.id)); expect((await injectHttp(student, '/api/v1/admin/accounts', { method: 'PATCH', headers, body: JSON.stringify(f.command('faculty')) })).status).toBe(403);
    expect((await injectHttp(student, '/api/v1/admin/classrooms/room/roster', { headers })).status).toBe(403);
  });
  it('connects admin configuration and provisioned identities to faculty writes and student predictive evidence without AI', async () => {
    const f = fixture(), fetcher = vi.fn(async () => { throw new Error('No external calls allowed'); }); vi.stubGlobal('fetch', fetcher);
    try {
      await f.center.saveDepartment(f.admin, 'new-department', departmentWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Applied Computing', code: 'AC', status: 'active' } }), f.context());
      await f.center.saveClassroom(f.admin, 'new-room', classroomWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Cohort 2026', departmentId: 'new-department', academicYear: '2026-27', section: 'A', facultyIds: [], status: 'active' } }), f.context());
      await f.center.saveSubject(f.admin, 'new-subject', subjectWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Python Lab', code: 'PYLAB', classroomId: 'new-room', departmentId: 'new-department', facultyIds: [], status: 'active' } }), f.context());
      const fc = f.command('faculty'); if (fc.role !== 'faculty') throw new Error('Fixture role');
      const teacher = await f.service.provision(f.admin, { ...fc, departmentId: 'new-department', classroomIds: ['new-room'], subjectIds: ['new-subject'] }, f.context());
      const sc = f.command(); if (sc.role !== 'student') throw new Error('Fixture role');
      const learner = await f.service.provision(f.admin, { ...sc, departmentId: 'new-department', classroomId: 'new-room' }, f.context());
      expect(f.store.records.get('subjects/new-subject')?.facultyIds).toEqual([teacher.uid]);
      const faculty = await f.readyActor(teacher.uid), student = await f.readyActor(learner.uid), before = await f.center.intelligence().predictive(student);
      expect((await f.center.roster(faculty, 'new-room')).students.some(row => row.id === learner.uid)).toBe(true);
      await f.center.writeAttendance(faculty, attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: 'new-room', subjectId: 'new-subject', date: '2026-12-06', session: 'morning', records: [{ studentId: learner.uid, status: 'present' }] }), f.context());
      const draft = assessmentWriteSchema.parse({ operationId: randomUUID(), assessment: { classroomId: 'new-room', subjectId: 'new-subject', title: 'Python Evidence', dueAt: '2026-12-10T12:00:00.000Z', maxScore: 50, status: 'draft' } });
      await f.center.writeAssessment(faculty, 'new-assessment', draft, f.context());
      await f.center.writeAssessment(faculty, 'new-assessment', { operationId: randomUUID(), expectedRevision: 0, assessment: { ...draft.assessment, status: 'published' } }, f.context());
      await f.center.writeMarks(faculty, marksWriteSchema.parse({ operationId: randomUUID(), assessmentId: 'new-assessment', records: [{ studentId: learner.uid, score: 40, feedback: 'Observed rubric feedback' }] }), f.context());
      const overview = await f.center.studentOverview(student), after = await f.center.intelligence().predictive(student);
      expect(overview.attendance.percentage).toBe(100); expect(overview.results[0]).toMatchObject({ score: 40, maxScore: 50 });
      expect(after.fingerprint).not.toBe(before.fingerprint); expect(after.subjects[0]).toMatchObject({ id: 'new-subject', present: 1, conducted: 1 });
      expect((await f.center.facultyClassIntelligence(faculty, 'new-room')).students.some(row => row.id === learner.uid)).toBe(true);
      expect((await f.center.institutionOverview(f.admin)).attendance.present).toBe(1);
      expect(fetcher).not.toHaveBeenCalled(); expect(paths(f.store, 'agentExecutions')).toHaveLength(0);
    } finally { vi.unstubAllGlobals(); }
  });
  it('distinguishes correctable owned relationship mismatches from unavailable foreign references', async () => {
    const f = fixture(), input = subjectWriteSchema.parse({ operationId: randomUUID(), value: { name: 'New Subject', code: 'NS', classroomId: 'room', departmentId: 'other-department', facultyIds: [], status: 'active' } });
    f.store.records.set('departments/other-department', { ...f.base, id: 'other-department', name: 'Other', code: 'OT' });
    await expect(f.center.saveSubject(f.admin, 'new', input, f.context())).rejects.toMatchObject({ code: 'SUBJECT_DEPARTMENT_MISMATCH', status: 409 });
    f.store.records.set('departments/other-department', { ...f.store.records.get('departments/other-department'), institutionId: 'foreign' });
    await expect(f.center.saveSubject(f.admin, 'new', input, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED', status: 403 });
    expect(f.store.records.has('subjects/new')).toBe(false);
  });
  it('searches beyond the first directory page, scoped to the institution, with a bounded continuation', async () => {
    const f = fixture();
    for (let i = 0; i < 205; i++) { const id = `u${String(i).padStart(3, '0')}`; f.store.records.set(`users/${id}`, { ...f.admin.profile, id, role: 'student', displayName: i === 150 ? 'Needle Student' : 'Other Student' }); }
    f.store.records.set('users/foreign', { ...f.admin.profile, id: 'foreign', institutionId: 'foreign', displayName: 'Needle Secret' });
    const page = await f.center.users(f.admin, userDirectoryQuerySchema.parse({ search: 'Needle', limit: 20 }));
    expect(page.items.map(row => row.displayName)).toEqual(['Needle Student']); expect(page.nextCursor).not.toBeNull();
  });
});
