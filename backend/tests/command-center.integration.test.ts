import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attendanceWriteSchema, goalWriteSchema, pageQuerySchema, assessmentWriteSchema, marksWriteSchema, departmentWriteSchema, classroomWriteSchema, subjectWriteSchema, enrollmentWriteSchema, DEFAULT_SUPPORT_POLICY, type UserProfile } from '@aegis/shared';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { parseEnv } from '../src/config/env.js';
import { FirestoreAcademicStore } from '../src/repositories/academic-store.js';
import { CommandCenterRepository, recordKey } from '../src/repositories/command-center.js';
import type { Principal } from '../src/middleware/auth.js';

const env = parseEnv({ ...process.env, NODE_ENV: 'test', FIREBASE_MODE: 'emulator', FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-aegis-ai' });
process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;
const application = initializeApp({ projectId: env.FIREBASE_PROJECT_ID }, `phase02-${randomUUID()}`);
const db = getFirestore(application), repository = new CommandCenterRepository(new FirestoreAcademicStore(db), env);
db.settings({ universeDomain: 'googleapis.com' }); // Explicit local emulator configuration; no metadata credential discovery.
const scope = `phase02-${randomUUID()}`, now = new Date().toISOString();
const base = { institutionId: scope, createdAt: now, updatedAt: now, synthetic: true };
const room = `${scope}-room`, subject = `${scope}-subject`;
const written: string[] = [];
let initialized = false;
function actor(role: UserProfile['role']): Principal {
  const profile: UserProfile = { ...base, id: `${scope}-${role}`, role, displayName: role, email: null, status: 'active', academicGoal: '', theme: 'dark' };
  return { uid: profile.id, institutionId: scope, role, emailVerified: true, profile };
}
const student = actor('student'), faculty = actor('faculty'), admin = actor('administrator');
const input = attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: room, subjectId: subject, date: '2026-11-30', session: 'integration', records: [{ studentId: student.uid, status: 'present' }] });
const context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
const sessionId = recordKey(scope, room, subject, input.date, input.session);
beforeAll(async () => {
  // Fail promptly on an inaccessible emulator, before writing any fixture.
  await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/`, { signal: AbortSignal.timeout(3000) });
  const fixtures: [string, Record<string, unknown>][] = [
    [`institutions/${scope}`, { ...base, id: scope, name: 'Phase 02 integration', status: 'active' }],
    ...[student, faculty, admin].map((value): [string, Record<string, unknown>] => [`users/${value.uid}`, value.profile]),
    [`classrooms/${room}`, { ...base, id: room, departmentId: `${scope}-department`, name: 'Integration classroom', facultyIds: [faculty.uid], status: 'active' }],
    [`subjects/${subject}`, { ...base, id: subject, classroomId: room, name: 'Integration subject', code: 'TEST', facultyIds: [faculty.uid], status: 'active' }],
    [`enrollments/${scope}`, { ...base, id: scope, studentId: student.uid, classroomId: room, status: 'active' }],
  ];
  const batch = db.batch();
  for (const [path, value] of fixtures) { written.push(path); batch.create(db.doc(path), value); }
  await batch.commit(); initialized = true;
  written.push(`attendanceSessions/${sessionId}`, `attendanceRecords/${recordKey(sessionId, student.uid)}`);
});
afterAll(async () => {
  if (initialized) {
    // Exact test scope only; never clear the emulator or user-seeded data.
    const batch = db.batch();
    for (const path of written) batch.delete(db.doc(path));
    for (const collection of ['academicOperations', 'academicUniqueCodes', 'auditLogs', 'personalGoals', 'attendanceRevisions', 'assessmentResultRevisions', 'academicEvidenceRevisions', 'academicEvidenceScopes', 'academicIntelligence', 'intelligenceHistory', 'intelligenceOperations', 'supportPolicyRevisions', 'supportPolicies']) {
      const rows = await db.collection(collection).where('institutionId', '==', scope).limit(100).get();
      for (const row of rows.docs) batch.delete(row.ref);
    }
    await batch.commit();
  }
  await db.terminate();
  await deleteApp(application);
});
describe('connected Phase 02 Firestore workflow', () => {
  it('records once, propagates authoritative metrics and retains one audit event', async () => {
    const results = await Promise.all([repository.writeAttendance(faculty, input, context()), repository.writeAttendance(faculty, input, context())]);
    expect(results.map(row => row.replayed).sort()).toEqual([false, true]);
    expect((await repository.studentOverview(student)).attendance.percentage).toBe(100);
    expect((await repository.institutionOverview(admin)).attendance.present).toBe(1);
    expect((await repository.auditLogs(admin, pageQuerySchema.parse({}))).items).toHaveLength(1);
  });
  it('persists correction history and updates both aggregate views', async () => {
    await repository.writeAttendance(faculty, { ...input, operationId: randomUUID(), expectedRevision: 0, reason: 'Verified integration correction', records: [{ studentId: student.uid, status: 'absent' }] }, context());
    expect((await repository.studentOverview(student)).attendance.percentage).toBe(0);
    expect((await repository.institutionOverview(admin)).attendance.absent).toBe(1);
    expect((await db.doc(`attendanceRevisions/${recordKey(sessionId, '0')}`).get()).data()?.records).toEqual(input.records);
  });
  it('isolates personal goals and rejects stale role/institution principals', async () => {
    const goal = goalWriteSchema.parse({ operationId: randomUUID(), goal: { title: 'Integration study target', kind: 'study', target: 2 } });
    await repository.writeGoal(student, `${scope}-goal`, goal, context());
    expect((await repository.studentOverview(student)).goals).toHaveLength(1);
    await expect(repository.studentOverview({ ...student, institutionId: 'foreign' })).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
    await expect(repository.writeAttendance(student, input, context())).rejects.toMatchObject({ code: 'ACADEMIC_SCOPE_DENIED' });
  });
  it('publishes an assessment and propagates official graded results', async () => {
    const id = `${scope}-assessment`, resultId = recordKey(scope, id, student.uid);
    written.push(`assessments/${id}`, `assessmentAttempts/${resultId}`);
    const draft = assessmentWriteSchema.parse({ operationId: randomUUID(), assessment: { classroomId: room, subjectId: subject, title: 'Integration assessment', dueAt: '2026-12-20T12:00:00.000Z', maxScore: 50, status: 'draft' } });
    await repository.writeAssessment(faculty, id, draft, context());
    await repository.writeAssessment(faculty, id, { operationId: randomUUID(), expectedRevision: 0, assessment: { ...draft.assessment, status: 'published' } }, context());
    await repository.writeMarks(faculty, marksWriteSchema.parse({ operationId: randomUUID(), assessmentId: id, records: [{ studentId: student.uid, score: 42, feedback: 'Integration evidence' }] }), context());
    expect((await repository.studentOverview(student)).results[0]?.score).toBe(42);
    expect((await repository.facultyAssessments(faculty, room)).results).toHaveLength(1);
  });
  it('connects administrator associations to faculty and student scope', async () => {
    const departmentId = `${scope}-new-dept`, classroomId = `${scope}-new-room`, subjectId = `${scope}-new-subject`;
    written.push(`departments/${departmentId}`, `classrooms/${classroomId}`, `subjects/${subjectId}`, `enrollments/${recordKey(scope, classroomId, student.uid)}`);
    await repository.saveDepartment(admin, departmentId, departmentWriteSchema.parse({ operationId: randomUUID(), value: { name: 'Integration department', code: 'INTEGRATION', status: 'active' } }), context());
    await repository.saveClassroom(admin, classroomId, classroomWriteSchema.parse({ operationId: randomUUID(), value: { name: 'New integration classroom', departmentId, facultyIds: [faculty.uid], academicYear: '2026-27', section: 'A', status: 'active' } }), context());
    await repository.saveSubject(admin, subjectId, subjectWriteSchema.parse({ operationId: randomUUID(), value: { name: 'New integration subject', code: 'NEWINT', classroomId, departmentId, facultyIds: [faculty.uid], status: 'active' } }), context());
    await repository.saveEnrollment(admin, enrollmentWriteSchema.parse({ operationId: randomUUID(), classroomId, studentId: student.uid, status: 'active' }), context());
    expect((await repository.roster(faculty, classroomId)).subjects[0]?.id).toBe(subjectId);
    expect((await repository.studentOverview(student)).subjects.map(row => row.id)).toContain(subjectId);
  });
});
describe('Phase 03 real Firestore intelligence boundary', () => {
  it('saves evidence, detects official attendance changes and retains chronological history', async () => {
    const intelligence = repository.intelligence();
    const saved = await intelligence.reconcile(student, { operationId: randomUUID() }, context());
    expect(saved.persisted).toBe(true);
    await repository.writeAttendance(faculty, { ...input, operationId: randomUUID(), date: '2026-11-29', session: 'phase03-new-evidence' }, context());
    const latest = await intelligence.twin(student);
    expect(latest.stale).toBe(true); expect(latest.persisted).toBe(false);
    expect(latest.snapshot.attendance.conducted).toBe(2);
    written.push(`attendanceSessions/${recordKey(scope, room, subject, '2026-11-29', 'phase03-new-evidence')}`, `attendanceRecords/${recordKey(recordKey(scope, room, subject, '2026-11-29', 'phase03-new-evidence'), student.uid)}`);
    expect((await intelligence.reconcile(student, { operationId: randomUUID() }, context())).history).toHaveLength(2);
  });
  it('restricts policy changes to administrators and persists a versioned revision', async () => {
    const intelligence = repository.intelligence(), command = { operationId: randomUUID(), expectedVersion: 0, policy: { ...DEFAULT_SUPPORT_POLICY, version: 1, attendanceWarning: 90 } };
    await expect(intelligence.savePolicy(student, command, context())).rejects.toMatchObject({ status: 403 });
    const saved = await intelligence.savePolicy(admin, command, context());
    expect(saved.configured).toBe(true);
    expect((await intelligence.twin(student)).stale).toBe(true);
    expect((await repository.auditLogs(admin, { action: 'support_policy.updated' })).items).toHaveLength(1);
  });
  it('keeps faculty intelligence inside assigned classroom/subject scope', async () => {
    const twin = await repository.intelligence().twin(faculty, { classroomId: room, studentId: student.uid });
    expect(twin.snapshot.subjects.every(s => s.id === subject)).toBe(true);
    expect(twin.snapshot.goals).toEqual([]);
    await expect(repository.intelligence().twin(faculty, { classroomId: room, studentId: 'foreign' })).rejects.toMatchObject({ status: 403 });
  });
});
