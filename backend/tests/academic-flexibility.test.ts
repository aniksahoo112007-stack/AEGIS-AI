import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { userSchema } from '@aegis/shared';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { AccountManagementRepository } from '../src/repositories/account-management.js';
import type { AccountIdentity } from '../src/services/account-identity.js';
import type { Principal } from '../src/middleware/auth.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
function fixture() {
  const store = new MemoryAcademicStore(), at = '2026-12-01T00:00:00.000Z', base = { institutionId: 'institution', createdAt: at, updatedAt: at, synthetic: true };
  const profile = userSchema.parse({ ...base, id: 'admin', displayName: 'Administrator', role: 'administrator', email: 'admin@example.test', status: 'active', academicGoal: '', theme: 'light' });
  const actor: Principal = { uid: 'admin', role: 'administrator', institutionId: 'institution', profile, emailVerified: true };
  store.records.set('institutions/institution', { status: 'active', ownerId: 'admin' }); store.records.set('users/admin', profile);
  store.records.set('users/teacher', { ...profile, id: 'teacher', role: 'faculty', departmentId: 'civil', email: 'teacher@example.test' });
  for (const id of ['one','two']) store.records.set(`classrooms/${id}`, { ...base, id, name: id, departmentId: 'mechanical', facultyIds: [], status: 'active', revision: 0 });
  store.records.set('subjects/math', { ...base, id: 'math', name: 'Mathematics', code: 'MATH101', departmentId: 'mechanical', classroomId: 'one', facultyIds: [], status: 'active', revision: 0 });
  const center = new CommandCenterRepository(store, parseEnv(localEnv)), context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  return { store, actor, center, context };
}
describe('academic flexibility and guarded deletion, synthetic memory only', () => {
  it('assigns cross-department teaching without changing the home department', async () => {
    const f = fixture(); await f.center.assignTeaching(f.actor, { operationId: randomUUID(), classroomId: 'one', subjectId: 'math', facultyId: 'teacher', assigned: true, expectedClassroomRevision: 0, expectedSubjectRevision: 0 }, f.context());
    expect(f.store.records.get('users/teacher')?.departmentId).toBe('civil'); expect(f.store.records.get('subjects/math')?.facultyIds).toEqual(['teacher']);
    expect(f.store.records.get('classrooms/two')?.facultyIds).toEqual([]);
  });
  it('reuses a definition with independent offering IDs, teachers and evidence and preserves other offerings on deletion', async () => {
    const f = fixture(), input = { operationId: randomUUID(), classroomId: 'two', expectedRevision: 0 };
    const official = { institutionId: 'institution', classroomId: 'one', subjectId: 'math', studentId: 'learner', score: 42, maxScore: 50 }; f.store.records.set('assessmentAttempts/original', official);
    const offered = await f.center.addOffering(f.actor, 'math', input, f.context());
    expect(f.store.records.get('assessmentAttempts/original')).toEqual(official); expect(offered.id).not.toBe('math'); expect(f.store.records.get(`subjects/${offered.id}`)).toMatchObject({ definitionId: 'math', code: 'MATH101', classroomId: 'two', facultyIds: [] });
    expect(await f.center.addOffering(f.actor, 'math', input, f.context())).toMatchObject({ id: offered.id, replayed: true });
    await expect(f.center.addOffering(f.actor, 'math', { ...input, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ code: 'OFFERING_EXISTS' });
    await expect(f.center.deleteConfiguration(f.actor, 'subjects', 'math', { operationId: randomUUID(), expectedRevision: 0, confirmation: 'Mathematics' }, f.context())).rejects.toMatchObject({ code: 'DELETE_DEPENDENCIES' });
    await f.center.deleteConfiguration(f.actor, 'subjects', offered.id, { operationId: randomUUID(), expectedRevision: 0, confirmation: 'Mathematics' }, f.context());
    expect(f.store.records.has(`subjects/${offered.id}`)).toBe(false); expect(f.store.records.has('subjects/math')).toBe(true);
  });
  it('blocks protected-history deletion and foreign access without changing records', async () => {
    const f = fixture(); f.store.records.set('attendanceRecords/official', { institutionId: 'institution', subjectId: 'math', studentId: 'learner', status: 'present' });
    const command = { operationId: randomUUID(), expectedRevision: 0, confirmation: 'Mathematics' }, before = structuredClone(f.store.records.get('attendanceRecords/official'));
    await expect(f.center.deleteConfiguration(f.actor, 'subjects', 'math', command, f.context())).rejects.toMatchObject({ code: 'DELETE_DEPENDENCIES' });
    f.store.records.set('subjects/math', { ...f.store.records.get('subjects/math'), institutionId: 'foreign' });
    await expect(f.center.deleteConfiguration(f.actor, 'subjects', 'math', command, f.context())).rejects.toMatchObject({ status: 403 }); expect(f.store.records.get('attendanceRecords/official')).toEqual(before);
  });
  it('deletes only unused configuration/enrollment records and keeps the student identity', async () => {
    const f = fixture(); f.store.records.set('departments/unused', { id: 'unused', institutionId: 'institution', name: 'Unused', code: 'UNUSED', status: 'active', revision: 0 });
    const command = { operationId: randomUUID(), expectedRevision: 0, confirmation: 'Unused' };
    expect(await f.center.deleteConfiguration(f.actor, 'departments', 'unused', command, f.context())).toMatchObject({ state: 'deleted' });
    expect(await f.center.deleteConfiguration(f.actor, 'departments', 'unused', command, f.context())).toMatchObject({ replayed: true });
    f.store.records.set('users/learner', { ...f.actor.profile, id: 'learner', role: 'student' });
    f.store.records.set('enrollments/unused', { id: 'unused', institutionId: 'institution', classroomId: 'one', studentId: 'learner', status: 'active', revision: 0 });
    await f.center.deleteConfiguration(f.actor, 'enrollments', 'unused', { ...command, operationId: randomUUID(), confirmation: 'DELETE' }, f.context());
    expect(f.store.records.has('users/learner')).toBe(true); expect(f.store.records.has('enrollments/unused')).toBe(false);
  });
  it('rejects a removable enrollment before Auth dispatch, then allows a new account deletion after explicit removal', async () => {
    const f = fixture(), uid = 'learner'; let removals = 0;
    f.store.records.set(`users/${uid}`, { ...f.actor.profile, id: uid, role: 'student', email: 'learner@example.test' });
    f.store.records.set('enrollments/unused', { id: 'unused', institutionId: 'institution', classroomId: 'one', studentId: uid, status: 'active', revision: 0 });
    const identity: AccountIdentity = { get: async id => removals ? null : { uid: id, email: 'learner@example.test', disabled: false, claims: { role: 'student', institutionId: 'institution' } }, create: async () => {}, setClaims: async () => {}, enable: async () => {}, passwordSetup: async () => '', setDisabled: async () => {}, revoke: async () => {}, remove: async () => { removals++; } };
    const service = new AccountManagementRepository(f.store, identity), first = { operationId: randomUUID(), expectedRevision: 0, confirmation: 'learner@example.test' };
    await expect(service.deleteAccount(f.actor, uid, first, f.context())).rejects.toMatchObject({ code: 'DELETE_DEPENDENCIES', deletion: { recoveryRequired: false, dependencies: [expect.objectContaining({ category: 'Classroom enrollments', kind: 'relationship', count: 1 })] } });
    expect(removals).toBe(0); expect(f.store.records.get(`users/${uid}`)?.status).toBe('active');
    await f.center.deleteConfiguration(f.actor, 'enrollments', 'unused', { operationId: randomUUID(), expectedRevision: 0, confirmation: 'DELETE' }, f.context());
    expect(f.store.records.has(`users/${uid}`)).toBe(true);
    const next = { ...first, operationId: randomUUID() };
    expect(await service.deleteAccount(f.actor, uid, next, f.context())).toMatchObject({ state: 'deleted' });
    expect(await service.deleteAccount(f.actor, uid, next, f.context())).toMatchObject({ replayed: true }); expect(removals).toBe(1);
  });
  it("deletes an unused enrollment despite another student's session in the same classroom", async () => {
    const f = fixture();
    f.store.records.set('enrollments/unused', { id: 'unused', institutionId: 'institution', classroomId: 'one', studentId: 'new-student', status: 'active', revision: 0 });
    const historicalSession = { institutionId: 'institution', classroomId: 'one', records: [{ studentId: 'previous-student', status: 'present' }] };
    f.store.records.set('attendanceSessions/earlier', historicalSession);
    expect(await f.center.deleteConfiguration(f.actor, 'enrollments', 'unused', { operationId: randomUUID(), expectedRevision: 0, confirmation: 'DELETE' }, f.context())).toMatchObject({ state: 'deleted' });
    expect(f.store.records.get('attendanceSessions/earlier')).toEqual(historicalSession);
  });
  it('recovers a failed Auth deletion on the same operation, protects administrators and prevents Restore mid-deletion', async () => {
    const f = fixture(); let exists = true, fail = true, removes = 0;
    const identity: AccountIdentity = { get: async uid => exists ? { uid, email: 'teacher@example.test', disabled: false, claims: { role: 'faculty', institutionId: 'institution' } } : null, create: async () => {}, setClaims: async () => {}, enable: async () => {}, passwordSetup: async () => '', setDisabled: async () => {}, revoke: async () => {}, remove: async () => { removes++; if (fail) throw new Error('Synthetic outage'); exists = false; } };
    const service = new AccountManagementRepository(f.store, identity), command = { operationId: randomUUID(), expectedRevision: 0, confirmation: 'teacher@example.test' };
    await expect(service.deleteAccount(f.actor, 'admin', { ...command, confirmation: 'admin@example.test' }, f.context())).rejects.toMatchObject({ status: 403 });
    await expect(service.deleteAccount(f.actor, 'teacher', command, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_DELETE_INCOMPLETE' });
    await expect(service.apply(f.actor, 'teacher', randomUUID(), { status: 'active' }, f.context())).rejects.toMatchObject({ code: 'ACCOUNT_DELETION_PENDING' });
    fail = false; expect(await service.deleteAccount(f.actor, 'teacher', command, f.context())).toMatchObject({ state: 'deleted' });
    expect(await service.deleteAccount(f.actor, 'teacher', command, f.context())).toMatchObject({ replayed: true });
    expect(f.store.records.has('users/teacher')).toBe(false); expect(removes).toBe(2);
  });
});
