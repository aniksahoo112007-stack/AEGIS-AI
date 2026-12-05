import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assessmentWriteSchema, marksWriteSchema, attendanceMetrics, attendanceWriteSchema, goalWriteSchema, pageQuerySchema, recoverAttendance, departmentWriteSchema, classroomWriteSchema, subjectWriteSchema, enrollmentWriteSchema, supportNoteWriteSchema, userDirectoryQuerySchema, type Role, type UserProfile } from '@aegis/shared';
import type { Principal } from '../src/middleware/auth.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { MemoryAcademicStore } from './academic-store.js';
import { localEnv } from './fixtures.js';
import { parseEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { decodedToken } from './fixtures.js';
import { injectHttp } from './inject-http.js';

export function academicFixture() {
  const store = new MemoryAcademicStore();
  const now = '2026-11-01T00:00:00.000Z';
  const base = { institutionId: 'institution-a', createdAt: now, updatedAt: now, synthetic: true };
  const actor = (role: Role = 'student', uid: string = role): Principal => {
    const profile: UserProfile = { ...base, id: uid, email: null, displayName: uid, role, status: 'active', academicGoal: '', theme: 'dark' };
    store.records.set(`users/${uid}`, profile);
    return { uid, institutionId: 'institution-a', role, emailVerified: true, profile };
  };
  const student = actor(), faculty = actor('faculty'), admin = actor('administrator');
  store.records.set('institutions/institution-a', { status: 'active', name: 'A' });
  store.records.set('classrooms/room', { ...base, id: 'room', departmentId: 'department', name: 'Classroom', facultyIds: ['faculty'], status: 'active' });
  store.records.set('subjects/subject', { ...base, id: 'subject', classroomId: 'room', name: 'Python', code: 'CS101', facultyIds: ['faculty'], status: 'active' });
  store.records.set('enrollments/enrollment', { ...base, id: 'enrollment', studentId: 'student', classroomId: 'room', status: 'active' });
  const attendance = () => attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: 'room', subjectId: 'subject', date: '2026-11-20', session: 'morning', records: [{ studentId: 'student', status: 'present' }] });
  const context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  const goal = () => goalWriteSchema.parse({ operationId: randomUUID(), goal: { title: 'Study Python', kind: 'study', target: 10 } });
  return { store, actor, student, faculty, admin, base, attendance, context, goal, repository: new CommandCenterRepository(store, parseEnv(localEnv)) };
}

describe('deterministic academic calculations', () => {
  it('distinguishes missing data, absence and excused classes', () => {
    expect(attendanceMetrics([]).percentage).toBeNull();
    expect(attendanceMetrics([{ status: 'absent' }]).percentage).toBe(0);
    expect(attendanceMetrics([{ status: 'present' }, { status: 'absent' }, { status: 'excused' }])).toEqual({ present: 1, absent: 1, excused: 1, conducted: 2, percentage: 50 });
  });
  it('calculates consecutive recovery classes and conditional commitment', () => {
    expect(recoverAttendance({ attended: 12, conducted: 25, target: 80, remaining: 60, commitment: 90 })).toMatchObject({ requiredConsecutive: 40, impossible: false, scheduleKnown: true });
    expect(recoverAttendance({ attended: 12, conducted: 25, target: 80, remaining: 20, commitment: 100 }).impossible).toBe(true);
  });
  it('handles perfect targets, no records and unknown schedules', () => {
    expect(recoverAttendance({ attended: 0, conducted: 0, target: 80, remaining: null, commitment: 100 })).toMatchObject({ projected: null, requiredConsecutive: 1, scheduleKnown: false });
    expect(recoverAttendance({ attended: 9, conducted: 10, target: 100, remaining: null, commitment: 100 }).impossible).toBe(true);
    expect(recoverAttendance({ attended: 10, conducted: 10, target: 100, remaining: 0, commitment: 0 }).requiredConsecutive).toBe(0);
  });
  it.each([0, -1, 101, Number.NaN])('rejects invalid target %s', target => {
    expect(() => recoverAttendance({ attended: 1, conducted: 2, target, remaining: null, commitment: 100 })).toThrow();
  });
  it('rejects contradictory counts and oversized pagination', () => {
    expect(() => recoverAttendance({ attended: 3, conducted: 2, target: 80, remaining: null, commitment: 100 })).toThrow();
    expect(pageQuerySchema.safeParse({ limit: 1000 }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ institutionId: 'foreign' }).success).toBe(false);
  });
});

describe('authorized academic transactions', () => {
  it('propagates attendance from faculty to student/admin and one safe audit', async () => {
    const f = academicFixture(); await f.repository.writeAttendance(f.faculty, f.attendance(), f.context());
    expect((await f.repository.studentOverview(f.student)).attendance.percentage).toBe(100);
    expect((await f.repository.institutionOverview(f.admin)).attendance.present).toBe(1);
    expect((await f.repository.auditLogs(f.admin, pageQuerySchema.parse({}))).items).toHaveLength(1);
    expect([...f.store.records.keys()].filter(key => key.startsWith('auditLogs/'))).toHaveLength(1);
  });
  it('deduplicates concurrent attendance requests durably', async () => {
    const f = academicFixture(), input = f.attendance();
    const results = await Promise.all([f.repository.writeAttendance(f.faculty, input, f.context()), f.repository.writeAttendance(f.faculty, input, f.context())]);
    expect(results.map(result => result.replayed).sort()).toEqual([false, true]);
    expect([...f.store.records.keys()].filter(key => key.startsWith('attendanceRecords/'))).toHaveLength(1);
  });
  it('prevents duplicate sessions and conflicting operation reuse', async () => {
    const f = academicFixture(), input = f.attendance(); await f.repository.writeAttendance(f.faculty, input, f.context());
    await expect(f.repository.writeAttendance(f.faculty, { ...input, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await expect(f.repository.writeAttendance(f.faculty, { ...input, session: 'evening' }, f.context())).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });
  it('retains immutable correction history and rejects stale revisions', async () => {
    const f = academicFixture(); const input = f.attendance(); await f.repository.writeAttendance(f.faculty, input, f.context());
    const correction = { ...input, operationId: randomUUID(), expectedRevision: 0, reason: 'Verified register correction', records: [{ studentId: 'student', status: 'absent' as const }] };
    await f.repository.writeAttendance(f.faculty, correction, f.context());
    expect((await f.repository.studentOverview(f.student)).attendance.percentage).toBe(0);
    expect([...f.store.records.values()].find(value => value.reason === correction.reason)).toMatchObject({ revision: 0 });
    await expect(f.repository.writeAttendance(f.faculty, { ...correction, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  });
  it.each(['classroom', 'subject', 'enrollment', 'institution', 'role', 'suspension'])('fails closed for invalid %s scope', async condition => {
    const f = academicFixture();
    if (condition === 'classroom') f.store.records.get('classrooms/room')!.facultyIds = [];
    if (condition === 'subject') f.store.records.get('subjects/subject')!.facultyIds = [];
    if (condition === 'enrollment') f.store.records.get('enrollments/enrollment')!.studentId = 'another';
    if (condition === 'institution') f.store.records.get('subjects/subject')!.institutionId = 'foreign';
    if (condition === 'role') f.store.records.get('users/faculty')!.role = 'student';
    if (condition === 'suspension') f.store.records.get('users/faculty')!.status = 'suspended';
    await expect(f.repository.writeAttendance(f.faculty, f.attendance(), f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    expect([...f.store.records.keys()].some(key => key.startsWith('auditLogs/'))).toBe(false);
  });
  it('never permits students or administrators to masquerade as faculty writers', async () => {
    const f = academicFixture();
    for (const actor of [f.student, f.admin]) await expect(f.repository.writeAttendance(actor, f.attendance(), f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
  });
  it('supports personal goals without changing official academic evidence', async () => {
    const f = academicFixture(), input = f.goal(); await f.repository.writeGoal(f.student, 'goal', input, f.context());
    expect((await f.repository.studentOverview(f.student)).goals[0]?.title).toBe('Study Python');
    expect((await f.repository.studentOverview(f.student)).attendance.percentage).toBeNull();
    const outsider = f.actor('student', 'outsider');
    await expect(f.repository.writeGoal(outsider, 'goal', { ...input, operationId: randomUUID(), expectedRevision: 0 }, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
  });
  it('requires enrolled subjects for subject goals and strict payload allowlists', async () => {
    const f = academicFixture(), input = f.goal();
    await expect(f.repository.writeGoal(f.student, 'goal', { ...input, goal: { ...input.goal, subjectId: 'foreign' } }, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    expect(goalWriteSchema.safeParse({ ...input, institutionId: 'foreign' }).success).toBe(false);
    expect(attendanceWriteSchema.safeParse({ ...f.attendance(), recordedBy: 'admin' }).success).toBe(false);
  });
  it('preserves all records when cancellation precedes the commit', async () => {
    const f = academicFixture(), controller = new AbortController(); controller.abort(); const before = f.store.records.size;
    await expect(f.repository.writeAttendance(f.faculty, f.attendance(), { requestId: 'cancelled', signal: controller.signal })).rejects.toThrow();
    expect(f.store.records.size).toBe(before);
  });
  it('paginates authorized classrooms without returning another institution', async () => {
    const f = academicFixture();
    for (const [id, institutionId] of [['room-2', 'institution-a'], ['foreign', 'institution-b']]) f.store.records.set(`classrooms/${id}`, { ...f.store.records.get('classrooms/room'), id, institutionId });
    const first = await f.repository.classrooms(f.faculty, pageQuerySchema.parse({ limit: 1 }));
    expect(first.items.map(row => row.id)).toEqual(['room']); expect(first.nextCursor).toBe('room');
    const second = await f.repository.classrooms(f.faculty, pageQuerySchema.parse({ limit: 1, after: first.nextCursor }));
    expect(second.items.map(row => row.id)).toEqual(['room-2']); expect(second.nextCursor).toBeNull();
  });
  it('never includes another student or institution in the student evidence view', async () => {
    const f = academicFixture(); await f.repository.writeAttendance(f.faculty, f.attendance(), f.context());
    const record = [...f.store.records.values()].find(row => row.studentId === 'student' && row.status === 'present');
    f.store.records.set('attendanceRecords/foreign-user', { ...record, id: 'foreign-user', studentId: 'outsider' });
    f.store.records.set('attendanceRecords/foreign-institution', { ...record, id: 'foreign-institution', institutionId: 'institution-b' });
    expect((await f.repository.studentOverview(f.student)).attendanceRecords).toHaveLength(1);
  });
  it('rejects overly broad enrollment views without producing partial metrics', async () => {
    const f = academicFixture();
    for (let i = 0; i < 11; i++) f.store.records.set(`enrollments/extra-${i}`, { ...f.base, studentId: 'student', classroomId: `room-${i}`, status: 'active' });
    await expect(f.repository.studentOverview(f.student)).rejects.toMatchObject({ code: 'SCOPE_TOO_LARGE' });
  });
});

describe('command center HTTP boundaries without TCP sockets', () => {
  function appFixture(role: Role) {
    const f = academicFixture(), actor = role === 'faculty' ? f.faculty : role === 'administrator' ? f.admin : f.student;
    const app = createApp({ env: parseEnv(localEnv), commandCenter: f.repository,
      verifyToken: async () => decodedToken(actor.uid, { role: actor.role, institutionId: actor.institutionId, email_verified: true }),
      users: { ensure: async () => actor.profile, updateOwn: async () => actor.profile },
      academics: { dashboard: async () => { throw new Error('Not used'); } },
    });
    return { ...f, call: (path: string, body?: unknown) => injectHttp(app, path, { method: body === undefined ? 'GET' : 'PATCH', headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }) };
  }
  it.each(['/admin/academics/overview', '/faculty/classrooms', '/admin/audit'])('rejects a student at %s', async path => {
    expect((await appFixture('student').call(`/api/v1${path}`)).status).toBe(403);
  });
  it('rejects owner override queries and unauthorized payload fields', async () => {
    const student = appFixture('student'), faculty = appFixture('faculty');
    expect((await student.call('/api/v1/student/academics?studentId=outsider')).status).toBe(400);
    expect((await faculty.call('/api/v1/faculty/attendance/sessions', { ...faculty.attendance(), institutionId: 'foreign' })).status).toBe(400);
    expect((await faculty.call('/api/v1/faculty/classrooms?limit=10000')).status).toBe(400);
  });
  it('accepts valid attendance and returns safe idempotent response envelopes', async () => {
    const f = appFixture('faculty'), input = f.attendance();
    const first = await f.call('/api/v1/faculty/attendance/sessions', input);
    expect(first.status).toBe(200); expect(await first.json()).toMatchObject({ success: true, data: { revision: 0, replayed: false }, requestId: expect.any(String) });
    expect(await (await f.call('/api/v1/faculty/attendance/sessions', input)).json()).toMatchObject({ data: { replayed: true } });
  });
});

describe('assessment publication and grading', () => {
  async function publishedFixture() {
    const f = academicFixture();
    const draft = assessmentWriteSchema.parse({ operationId: randomUUID(), assessment: { classroomId: 'room', subjectId: 'subject', title: 'Python foundations', dueAt: '2026-12-20T12:00:00.000Z', maxScore: 50, status: 'draft' } });
    await f.repository.writeAssessment(f.faculty, 'assessment', draft, f.context());
    expect((await f.repository.studentOverview(f.student)).assessments).toHaveLength(0);
    await f.repository.writeAssessment(f.faculty, 'assessment', { operationId: randomUUID(), expectedRevision: 0, assessment: { ...draft.assessment, status: 'published' } }, f.context());
    const marks = marksWriteSchema.parse({ operationId: randomUUID(), assessmentId: 'assessment', records: [{ studentId: 'student', score: 40, feedback: 'Verified rubric feedback' }] });
    return { ...f, draft, marks };
  }
  it('connects draft publication, official marks and student performance', async () => {
    const f = await publishedFixture();
    expect((await f.repository.studentOverview(f.student)).assessments).toHaveLength(1);
    await f.repository.writeMarks(f.faculty, f.marks, f.context());
    const overview = await f.repository.studentOverview(f.student);
    expect(overview.completion.percentage).toBe(100); expect(overview.results[0]).toMatchObject({ score: 40, maxScore: 50, feedback: 'Verified rubric feedback' });
    expect((await f.repository.facultyAssessments(f.faculty, 'room')).results).toHaveLength(1);
  });
  it('rejects excessive marks, negative marks, unauthorized students and duplicate results', async () => {
    const f = await publishedFixture();
    expect(marksWriteSchema.safeParse({ ...f.marks, records: [{ studentId: 'student', score: -1, feedback: '' }] }).success).toBe(false);
    await expect(f.repository.writeMarks(f.faculty, { ...f.marks, records: [{ studentId: 'student', score: 51, feedback: '' }] }, f.context())).rejects.toMatchObject({ code: 'INVALID_MARKS' });
    await expect(f.repository.writeMarks(f.faculty, { ...f.marks, records: [{ studentId: 'outsider', score: 40, feedback: '' }] }, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    await f.repository.writeMarks(f.faculty, f.marks, f.context());
    await expect(f.repository.writeMarks(f.faculty, { ...f.marks, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect((await f.repository.studentOverview(f.student)).results).toHaveLength(1);
  });
  it('requires a reason and preserves historical feedback on corrections', async () => {
    const f = await publishedFixture(); await f.repository.writeMarks(f.faculty, f.marks, f.context());
    const corrected = { ...f.marks, operationId: randomUUID(), records: [{ studentId: 'student', score: 45, feedback: 'Updated rubric feedback', expectedRevision: 0 }] };
    await expect(f.repository.writeMarks(f.faculty, corrected, f.context())).rejects.toMatchObject({ code: 'CORRECTION_REASON_REQUIRED' });
    await f.repository.writeMarks(f.faculty, { ...corrected, reason: 'Verified rubric correction' }, f.context());
    expect([...f.store.records.entries()].find(([path]) => path.startsWith('assessmentResultRevisions/'))?.[1]).toMatchObject({ score: 40, feedback: 'Verified rubric feedback', revision: 0 });
    expect((await f.repository.studentOverview(f.student)).results[0]?.score).toBe(45);
  });
  it('enforces subject ownership, valid status transitions and immutable published details', async () => {
    const f = await publishedFixture();
    await expect(f.repository.writeAssessment(f.faculty, 'assessment', { operationId: randomUUID(), expectedRevision: 1, assessment: f.draft.assessment }, f.context())).rejects.toMatchObject({ code: 'INVALID_ASSESSMENT_TRANSITION' });
    await expect(f.repository.writeAssessment(f.faculty, 'assessment', { operationId: randomUUID(), expectedRevision: 1, assessment: { ...f.draft.assessment, status: 'closed', maxScore: 100 } }, f.context())).rejects.toMatchObject({ code: 'ASSESSMENT_IMMUTABLE' });
    const other = f.actor('faculty', 'other-faculty'); f.store.records.get('classrooms/room')!.facultyIds = ['faculty', 'other-faculty']; f.store.records.get('subjects/subject')!.facultyIds = ['faculty', 'other-faculty'];
    await expect(f.repository.writeMarks(other, f.marks, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
  });
});

describe('institution configuration and private support', () => {
  it('connects administrator setup to assigned faculty and enrolled student views', async () => {
    const f = academicFixture();
    await f.repository.saveDepartment(f.admin, 'new-department', departmentWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Engineering', code: 'ENG', status: 'active' } }), f.context());
    await f.repository.saveClassroom(f.admin, 'new-room', classroomWriteSchema.parse({ operationId: randomUUID(), value: { name: 'New classroom', departmentId: 'new-department', academicYear: '2026-27', section: 'A', facultyIds: ['faculty'], status: 'active' } }), f.context());
    await f.repository.saveSubject(f.admin, 'new-subject', subjectWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Algorithms', code: 'ALG', departmentId: 'new-department', classroomId: 'new-room', facultyIds: ['faculty'], status: 'active' } }), f.context());
    await f.repository.saveEnrollment(f.admin, enrollmentWriteSchema.parse({ operationId: randomUUID(), classroomId: 'new-room', studentId: 'student', status: 'active' }), f.context());
    expect((await f.repository.classrooms(f.faculty, pageQuerySchema.parse({}))).items.map(row => row.id)).toContain('new-room');
    expect((await f.repository.roster(f.faculty, 'new-room')).subjects[0]?.name).toBe('Algorithms');
    expect((await f.repository.studentOverview(f.student)).subjects.map(row => row.id)).toContain('new-subject');
    expect((await f.repository.auditLogs(f.admin, pageQuerySchema.parse({}))).items).toHaveLength(4);
  });
  it('rejects foreign references, non-admin management and duplicate legacy codes', async () => {
    const f = academicFixture();
    const department = departmentWriteSchema.parse({ operationId: randomUUID(), value: { name: 'A department', code: 'CSE', status: 'active' } });
    await expect(f.repository.saveDepartment(f.faculty, 'department', department, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    f.store.records.set('departments/foreign', { ...f.base, id: 'foreign', institutionId: 'institution-b', name: 'Foreign', code: 'F', status: 'active' });
    await expect(f.repository.saveClassroom(f.admin, 'new', classroomWriteSchema.parse({ operationId: randomUUID(), value: { name: 'New', departmentId: 'foreign', academicYear: '2026', section: 'A', facultyIds: ['faculty'], status: 'active' } }), f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    f.store.records.set('departments/legacy', { ...f.base, id: 'legacy', name: 'Legacy', code: 'CSE', status: 'active' });
    await expect(f.repository.saveDepartment(f.admin, 'duplicate', department, f.context())).rejects.toMatchObject({ code: 'CODE_EXISTS' });
    expect((await f.repository.users(f.admin, userDirectoryQuerySchema.parse({ role: 'faculty' }))).items.map(row => row.id)).toEqual(['faculty']);
    expect(departmentWriteSchema.safeParse({ ...department, value: { ...department.value, role: 'administrator' } }).success).toBe(false);
  });
  it('prevents destructive archival of referenced departments and classrooms', async () => {
    const f = academicFixture(); f.store.records.set('departments/department', { ...f.base, id: 'department', name: 'CSE', code: 'CSE', status: 'active' });
    await expect(f.repository.saveDepartment(f.admin, 'department', departmentWriteSchema.parse({ operationId: randomUUID(), expectedRevision: 0, value: { name: 'CSE', code: 'CSE', status: 'archived' } }), f.context())).rejects.toMatchObject({ code: 'ACTIVE_REFERENCES' });
    await expect(f.repository.saveClassroom(f.admin, 'room', classroomWriteSchema.parse({ operationId: randomUUID(), expectedRevision: 0, value: { name: 'Classroom', departmentId: 'department', academicYear: '2026', section: 'A', facultyIds: ['faculty'], status: 'archived' } }), f.context())).rejects.toMatchObject({ code: 'ACTIVE_REFERENCES' });
  });
  it('reuses unique legacy enrollments and rejects cross-institution membership changes', async () => {
    const f = academicFixture(); const command = enrollmentWriteSchema.parse({ operationId: randomUUID(), expectedRevision: 0, classroomId: 'room', studentId: 'student', status: 'withdrawn' });
    const result = await f.repository.saveEnrollment(f.admin, command, f.context());
    expect(result.id).toBe('enrollment'); expect([...f.store.records.keys()].filter(key => key.startsWith('enrollments/'))).toHaveLength(1);
    f.store.records.get('users/student')!.institutionId = 'foreign';
    await expect(f.repository.saveEnrollment(f.admin, { ...command, operationId: randomUUID(), expectedRevision: 1 }, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
  });
  it('keeps support notes author-private, audits metadata and revokes access with assignment', async () => {
    const f = academicFixture(), command = supportNoteWriteSchema.parse({ operationId: randomUUID(), value: { classroomId: 'room', subjectId: 'subject', studentId: 'student', observation: 'One recorded academic observation', recommendedAction: 'Discuss study goals privately', followUpDate: null, status: 'open' } });
    await f.repository.saveSupportNote(f.faculty, 'note', command, f.context());
    expect((await f.repository.notes(f.faculty, 'room', pageQuerySchema.parse({}))).items).toHaveLength(1);
    const other = f.actor('faculty', 'other'); f.store.records.get('classrooms/room')!.facultyIds = ['faculty', 'other']; f.store.records.get('subjects/subject')!.facultyIds = ['faculty', 'other'];
    expect((await f.repository.notes(other, 'room', pageQuerySchema.parse({}))).items).toHaveLength(0);
    await expect(f.repository.saveSupportNote(other, 'note', { ...command, operationId: randomUUID(), expectedRevision: 0 }, f.context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    const audit = await f.repository.auditLogs(f.admin, pageQuerySchema.parse({})); expect(JSON.stringify(audit)).not.toContain(command.value.observation);
    f.store.records.get('subjects/subject')!.facultyIds = [];
    expect((await f.repository.notes(f.faculty, 'room', pageQuerySchema.parse({}))).items).toHaveLength(0);
  });
  it('limits faculty student profiles to enrolled students in assigned subjects', async () => {
    const f = academicFixture(); await f.repository.writeAttendance(f.faculty, f.attendance(), f.context());
    expect((await f.repository.facultyStudent(f.faculty, 'room', 'student')).attendance.percentage).toBe(100);
    await expect(f.repository.facultyStudent(f.faculty, 'room', 'outsider')).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    f.store.records.get('subjects/subject')!.facultyIds = [];
    expect((await f.repository.facultyStudent(f.faculty, 'room', 'student')).attendance.percentage).toBeNull();
  });
  it('shows recorded topic estimates only with evidence inside the authorized source window', async () => {
    const f = academicFixture(); await f.repository.writeAttendance(f.faculty, f.attendance(), f.context());
    const overview = await f.repository.studentOverview(f.student), evidenceId = overview.attendanceRecords[0]?.id;
    if (!evidenceId) throw new Error('Attendance evidence missing');
    f.store.records.set('learningTopics/topic', { ...f.base, id: 'topic', subjectId: 'subject', title: 'Python basics', status: 'active' });
    f.store.records.set('studentTopicMastery/mastery', { ...f.base, id: 'mastery', studentId: 'student', classroomId: 'room', topicId: 'topic', percentage: 70, evidenceIds: [evidenceId], status: 'available' });
    expect((await f.repository.studentOverview(f.student)).topicMastery[0]?.percentage).toBe(70);
    f.store.records.get('studentTopicMastery/mastery')!.evidenceIds = ['foreign-evidence'];
    expect((await f.repository.studentOverview(f.student)).topicMastery[0]).toMatchObject({ percentage: null, evidenceIds: [], status: 'insufficient_evidence_in_view' });
  });
  it('preserves legacy trusted-operator audit events with non-uid actor identifiers', async () => {
    const f = academicFixture();
    f.store.records.set('auditLogs/legacy', { actorId: 'operator@example.test', institutionId: 'institution-a', action: 'access.provisioned', targetId: 'student', createdAt: f.base.createdAt, role: 'student' });
    expect((await f.repository.auditLogs(f.admin, pageQuerySchema.parse({}))).items[0]).toMatchObject({ actorId: 'operator@example.test', targetType: 'record', result: 'succeeded', requestId: null });
  });
});
