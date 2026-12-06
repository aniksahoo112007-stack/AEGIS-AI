import { describe, expect, it } from 'vitest';
import { userSchema, pageQuerySchema, attendanceWriteSchema } from '@aegis/shared';
import { randomUUID } from 'node:crypto';
import { MemoryAcademicStore } from './academic-store.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
function fixture() {
  const store = new MemoryAcademicStore(), at = '2026-01-01T00:00:00.000Z', base = { institutionId: 'institution', synthetic: true, createdAt: at, updatedAt: at };
  const profile = userSchema.parse({ ...base, id: 'teacher', email: 'teacher@example.test', displayName: 'Teacher', role: 'faculty', status: 'active', theme: 'light', academicGoal: '' });
  const teacher: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, emailVerified: true, profile };
  store.records.set('users/teacher', profile); store.records.set('institutions/institution', { status: 'active' });
  store.records.set('classrooms/room', { ...base, id: 'room', departmentId: 'department', name: 'Room', facultyIds: ['teacher'], status: 'active' });
  for (const id of ['python', 'math']) {
    store.records.set(`subjects/${id}`, { ...base, id, name: id, code: id, departmentId: 'department', classroomId: 'room', facultyIds: id === 'python' ? ['teacher'] : ['different-teacher'], status: 'active' });
    store.records.set(`attendanceSessions/${id}`, { ...base, id, classroomId: 'room', subjectId: id, date: '2026-01-01', session: 'morning', recordedBy: 'teacher', revision: 0, records: [{ studentId: 'student', status: 'present' }] });
  }
  const center = new CommandCenterRepository(store, parseEnv(localEnv)); return { store, teacher, center };
}
describe('Phase05.2 canonical faculty boundaries, isolated synthetic records', () => {
  it('does not grant every subject merely from classroom membership or old authorship', async () => {
    const f = fixture();
    expect((await f.center.roster(f.teacher, 'room')).subjects.map(s => s.id)).toEqual(['python']);
    expect((await f.center.sessions(f.teacher, 'room', pageQuerySchema.parse({}))).items.map(s => s.subjectId)).toEqual(['python']);
  });
  it('revokes previously authored subject history immediately on the next current-authority read', async () => {
    const f = fixture(), before = structuredClone(f.store.records.get('attendanceSessions/python'));
    f.store.records.set('subjects/python', { ...f.store.records.get('subjects/python'), facultyIds: [] });
    expect((await f.center.sessions(f.teacher, 'room', pageQuerySchema.parse({}))).items).toEqual([]);
    expect(f.store.records.get('attendanceSessions/python')).toEqual(before);
  });
  it('rejects a manually constructed unassigned-subject attendance mutation before touching official evidence', async () => {
    const f = fixture(), before = JSON.stringify([...f.store.records]);
    await expect(f.center.writeAttendance(f.teacher, attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: 'room', subjectId: 'math', date: '2026-01-01', session: 'afternoon', records: [{ studentId: 'student', status: 'present' }] }), { requestId: 'synthetic', signal: new AbortController().signal })).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify([...f.store.records])).toBe(before);
  });
  it.each(['foreign', 'archived', 'different-classroom'])('withholds %s subject records', async condition => {
    const f = fixture(), row = f.store.records.get('subjects/python');
    f.store.records.set('subjects/python', { ...row, ...(condition === 'foreign' ? { institutionId: 'foreign' } : condition === 'archived' ? { status: 'archived' } : { classroomId: 'other-room' }) });
    expect((await f.center.sessions(f.teacher, 'room', pageQuerySchema.parse({}))).items).toEqual([]);
  });
  it('rejects revoked classroom and mandatory-password-setup identities', async () => {
    const f = fixture(); f.store.records.set('classrooms/room', { ...f.store.records.get('classrooms/room'), facultyIds: [] });
    await expect(f.center.sessions(f.teacher, 'room', pageQuerySchema.parse({}))).rejects.toMatchObject({ status: 403 });
    f.store.records.set('users/teacher', { ...f.teacher.profile, passwordChangeRequired: true });
    await expect(f.center.classrooms(f.teacher, pageQuerySchema.parse({}))).rejects.toMatchObject({ status: 403 });
  });
});

describe('targeted administrative canonical relationship repair', () => {
  it('assigns a specific pair transactionally, replays once and preserves unrelated subjects/history', async () => {
    const f = fixture(), profile = userSchema.parse({ ...f.teacher.profile, id: 'admin', role: 'administrator' });
    f.store.records.set('users/admin', profile);
    f.store.records.set('users/teacher', { ...f.teacher.profile, departmentId: 'department' });
    const admin: Principal = { uid: 'admin', role: 'administrator', institutionId: 'institution', emailVerified: true, profile };
    const before = structuredClone(f.store.records.get('attendanceSessions/math'));
    const input = { operationId: randomUUID(), classroomId: 'room', subjectId: 'math', facultyId: 'teacher', assigned: true, expectedClassroomRevision: 0, expectedSubjectRevision: 0 }, context = { requestId: 'synthetic', signal: new AbortController().signal };
    expect(await f.center.assignTeaching(admin, input, context)).toMatchObject({ replayed: false, revision: 1 });
    expect(await f.center.assignTeaching(admin, input, context)).toMatchObject({ replayed: true, revision: 1 });
    expect(f.store.records.get('subjects/math')?.facultyIds).toContain('teacher');
    expect(f.store.records.get('subjects/python')?.facultyIds).toEqual(['teacher']);
    expect(f.store.records.get('attendanceSessions/math')).toEqual(before);
    await f.center.assignTeaching(admin, { ...input, operationId: randomUUID(), assigned: false, expectedClassroomRevision: 1, expectedSubjectRevision: 1 }, context);
    expect(f.store.records.get('subjects/math')?.facultyIds).not.toContain('teacher');
    f.store.records.set('users/teacher', { ...f.teacher.profile, institutionId: 'foreign', departmentId: 'department' });
    await expect(f.center.assignTeaching(admin, { ...input, operationId: randomUUID(), expectedClassroomRevision: 2, expectedSubjectRevision: 2 }, context)).rejects.toMatchObject({ status: 403 });
  });
  it('filters the department before constructing the twenty-option page', async () => {
    const f = fixture(), profile = userSchema.parse({ ...f.teacher.profile, id: 'admin', role: 'administrator' });
    f.store.records.set('users/admin', profile);
    const admin: Principal = { uid: 'admin', role: 'administrator', institutionId: 'institution', emailVerified: true, profile };
    for (let n = 0; n < 25; n++) f.store.records.set(`classrooms/a${String(n).padStart(2,'0')}`, { ...f.store.records.get('classrooms/room'), id: `a${String(n).padStart(2,'0')}`, departmentId: 'other', name: 'Other room' });
    expect((await f.center.configurationDirectory(admin, 'classrooms', { ...pageQuerySchema.parse({}), departmentId: 'department' })).items.map(row => row.id)).toEqual(['room']);
  });
});
