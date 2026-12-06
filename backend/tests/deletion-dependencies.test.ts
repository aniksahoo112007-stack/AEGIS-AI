import { describe, expect, it } from 'vitest';
import { assertUnused } from '../src/repositories/deletion-dependencies.js';
import { ApiError } from '../src/utils/errors.js';
import { MemoryAcademicStore } from './academic-store.js';
async function failure(work: Promise<unknown>) {
  try { await work; throw new Error('Expected dependency denial'); }
  catch (error) { if (!(error instanceof ApiError)) throw error; return error; }
}
describe('institution-scoped deletion dependency diagnostics, synthetic memory only', () => {
  it('reports actual relationships and safe names without exposing private record fields', async () => {
    const store = new MemoryAcademicStore();
    store.records.set('classrooms/room', { institutionId: 'institution', name: 'Mechanical Section 1', facultyIds: ['teacher'] });
    store.records.set('subjects/math', { institutionId: 'institution', name: 'Mathematics', facultyIds: ['teacher'] });
    store.records.set('academicSupportNotes/note', { institutionId: 'institution', facultyId: 'teacher', observation: 'PRIVATE-NOTE-SENTINEL' });
    const error = await failure(assertUnused(store, 'institution', 'users', 'teacher'));
    expect(error).toMatchObject({ code: 'DELETE_DEPENDENCIES', deletion: { recoveryRequired: false } });
    expect(error.deletion?.dependencies).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'Classroom memberships', kind: 'relationship', count: 1, countExact: true, names: ['Mechanical Section 1'] }),
      expect.objectContaining({ category: 'Academic support records', kind: 'history', count: 1 }),
    ]));
    expect(JSON.stringify(error.deletion)).not.toContain('PRIVATE-NOTE-SENTINEL');
  });
  it('ignores foreign records and permits deletion after the exact unused relationship is removed', async () => {
    const store = new MemoryAcademicStore();
    store.records.set('enrollments/foreign', { institutionId: 'foreign', studentId: 'student' });
    await expect(assertUnused(store, 'institution', 'users', 'student')).resolves.toBeUndefined();
    store.records.set('enrollments/owned', { institutionId: 'institution', studentId: 'student', classroomId: 'room' });
    expect((await failure(assertUnused(store, 'institution', 'users', 'student'))).deletion?.dependencies[0]).toMatchObject({ count: 1, kind: 'relationship' });
    store.records.delete('enrollments/owned');
    await expect(assertUnused(store, 'institution', 'users', 'student')).resolves.toBeUndefined();
  });
  it('deduplicates matching history and never describes a truncated query as an exact total', async () => {
    const store = new MemoryAcademicStore();
    store.records.set('agentProposals/proposal', { institutionId: 'institution', studentId: 'student', ownerId: 'student' });
    let error = await failure(assertUnused(store, 'institution', 'users', 'student'));
    expect(error.deletion?.dependencies.find(item => item.category === 'Academic proposals')?.count).toBe(1);
    for (let n = 0; n < 101; n++) store.records.set(`enrollments/e${n}`, { institutionId: 'institution', studentId: 'student' });
    error = await failure(assertUnused(store, 'institution', 'users', 'student'));
    expect(error.deletion?.dependencies.find(item => item.category === 'Classroom enrollments')).toMatchObject({ count: 100, countExact: false });
  });
  it('does not block an unrelated enrollment because other students have classroom attendance', async () => {
    const store = new MemoryAcademicStore(), options = { enrollment: { studentId: 'student', classroomId: 'room' } };
    store.records.set('attendanceSessions/session', { institutionId: 'institution', classroomId: 'room', records: [{ studentId: 'other', status: 'present' }] });
    await expect(assertUnused(store, 'institution', 'enrollments', 'enrollment', options)).resolves.toBeUndefined();
    store.records.set('attendanceSessions/session', { institutionId: 'institution', classroomId: 'room', records: [{ studentId: 'student', status: 'present' }] });
    expect((await failure(assertUnused(store, 'institution', 'enrollments', 'enrollment', options))).deletion?.dependencies).toEqual([expect.objectContaining({ category: 'Attendance sessions', kind: 'history', count: 1 })]);
    expect(store.records.has('attendanceSessions/session')).toBe(true);
  });
  it('marks dependency findings during a previously admitted account deletion as recovery, not a fresh rejection', async () => {
    const store = new MemoryAcademicStore(); store.records.set('assessmentAttempts/result', { institutionId: 'institution', studentId: 'student', score: 40 });
    expect(await failure(assertUnused(store, 'institution', 'users', 'student', { recoveryRequired: true }))).toMatchObject({ status: 503, code: 'ACCOUNT_DELETE_INCOMPLETE', deletion: { recoveryRequired: true } });
  });
});
