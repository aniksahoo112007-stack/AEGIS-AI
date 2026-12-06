import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { userSchema } from '@aegis/shared';
import type { Principal } from '../src/middleware/auth.js';
import type { AccountIdentity } from '../src/services/account-identity.js';
import type { AcademicTransaction } from '../src/repositories/academic-store.js';
import { AccountManagementRepository } from '../src/repositories/account-management.js';
import { MemoryAcademicStore } from './academic-store.js';
function fixture(store = new MemoryAcademicStore()) {
  const at = '2026-01-01T00:00:00.000Z', base = { institutionId: 'institution', status: 'active', synthetic: true, theme: 'light', academicGoal: '', createdAt: at, updatedAt: at };
  const admin = userSchema.parse({ ...base, id: 'admin', email: 'admin@example.test', displayName: 'Admin', role: 'administrator' }), target = userSchema.parse({ ...base, id: 'student', email: 'student@example.test', displayName: 'Student', role: 'student', passwordChangeRequired: true });
  store.records.set('users/admin', admin); store.records.set('users/student', target); store.records.set('institutions/institution', { status: 'active' }); store.records.set('attendanceRecords/old', { studentId: 'student', status: 'present', source: 'preserved' });
  const actor: Principal = { uid: admin.id, role: admin.role, institutionId: admin.institutionId, emailVerified: true, profile: admin };
  let updates = 0, fail = false;
  const identity: AccountIdentity = { get: async uid => ({ uid, email: target.email, disabled: false, claims: { role: 'student', institutionId: 'institution' } }), create: async () => {}, setClaims: async () => {}, enable: async () => {}, passwordSetup: async () => { throw new Error('No action links'); }, replaceTemporary: async () => { updates++; }, setDisabled: async () => { updates++; }, revoke: async () => { if (fail) throw new Error('Synthetic revocation outage'); } };
  return { store, actor, target, service: new AccountManagementRepository(store, identity), context: () => ({ requestId: randomUUID(), signal: new AbortController().signal }), updates: () => updates, fail: () => { fail = true; }, repair: () => { fail = false; } };
}
describe('Phase05.2 trusted institutional account lifecycle with mocked identities', () => {
  it('suspends and restores with fresh-session requirements while preserving official records', async () => {
    const f = fixture(), before = structuredClone(f.store.records.get('attendanceRecords/old'));
    expect(await f.service.apply(f.actor, 'student', randomUUID(), { status: 'suspended' }, f.context())).toMatchObject({ state: 'completed', status: 'suspended' });
    expect(f.store.records.get('users/student')).toMatchObject({ status: 'suspended', passwordChangeRequired: true, sessionAfter: expect.any(Number) });
    expect(await f.service.apply(f.actor, 'student', randomUUID(), { status: 'active' }, f.context())).toMatchObject({ state: 'completed', status: 'active' });
    expect(f.store.records.get('attendanceRecords/old')).toEqual(before);
  });
  it('protects existing personal passwords and never stores/reveals replacement initial credentials', async () => {
    const f = fixture(), password = 'aA7!' + 'x'.repeat(24), id = randomUUID();
    expect(await f.service.apply(f.actor, 'student', id, { temporaryPassword: password }, f.context())).toMatchObject({ state: 'completed', replayed: false });
    expect(await f.service.apply(f.actor, 'student', id, { temporaryPassword: password }, f.context())).toMatchObject({ replayed: true }); expect(f.updates()).toBe(1);
    expect(JSON.stringify([...f.store.records])).not.toContain(password);
    f.store.records.set('users/student', { ...f.target, passwordChangeRequired: false });
    await expect(f.service.apply(f.actor, 'student', randomUUID(), { temporaryPassword: password }, f.context())).rejects.toMatchObject({ code: 'PERSONAL_PASSWORD_PROTECTED' });
  });
  it('keeps a partial failure suspended and reconciles the same bounded operation', async () => {
    const f = fixture(), id = randomUUID(); f.fail();
    await expect(f.service.apply(f.actor, 'student', id, { status: 'active' }, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_ACTION_INCOMPLETE' });
    expect(f.store.records.get('users/student')?.status).toBe('suspended'); f.repair();
    expect(await f.service.apply(f.actor, 'student', id, { status: 'active' }, f.context())).toMatchObject({ state: 'completed', status: 'active' });
  });
  it('recovers committed status after a lost response instead of inventing a failed activation', async () => {
    class LostResponse extends MemoryAcademicStore {
      lose = true;
      override async transaction<T>(work: (tx: AcademicTransaction) => Promise<T>): Promise<T> {
        const result = await super.transaction(work);
        if (this.lose && result !== null && typeof result === 'object' && 'state' in result && result.state === 'completed') { this.lose = false; throw new Error('Synthetic lost commit response'); } return result;
      }
    }
    const f = fixture(new LostResponse()); expect(await f.service.apply(f.actor, 'student', randomUUID(), { status: 'active' }, f.context())).toMatchObject({ state: 'completed', status: 'active', replayed: true });
  });
  it('denies another institution and administrator targets without an identity mutation', async () => {
    const f = fixture(); await expect(f.service.apply(f.actor, 'admin', randomUUID(), { status: 'suspended' }, f.context())).rejects.toMatchObject({ status: 403 });
    f.store.records.set('users/student', { ...f.target, institutionId: 'foreign' }); await expect(f.service.apply(f.actor, 'student', randomUUID(), { status: 'active' }, f.context())).rejects.toMatchObject({ status: 403 }); expect(f.updates()).toBe(0);
  });
});
