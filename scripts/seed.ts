import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';
import { userSchema, classroomSchema, enrollmentSchema, attendanceSchema, assessmentAttemptSchema, digitalTwinSchema, type Role } from '@aegis/shared';
import { seedPhase02Fixtures } from './seed-phase02.js';

const env = parseEnv(process.env);
if (env.FIREBASE_MODE !== 'emulator' || !env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('Seed is allowed only in a demo emulator project.');
const { auth, db } = firebaseServices(env);
const now = new Date().toISOString();
const institutionId = 'demo-institution';
const base = { institutionId, createdAt: now, updatedAt: now, synthetic: true };
const password = 'AegisDemo!2026'; // Public synthetic emulator credentials, never used in production.
// Repeatable seeding creates missing fixtures and preserves existing edits and auth.
async function putMissing(path: string, data: Record<string, unknown>) {
  await db.runTransaction(async tx => { const ref = db.doc(path); if (!(await tx.get(ref)).exists) tx.create(ref, data); });
}
const accounts: { id: string; email: string; displayName: string; role: Role }[] = [
  { id: 'demo-student', email: 'student@aegis.demo', displayName: 'Alex Morgan', role: 'student' },
  { id: 'demo-faculty', email: 'faculty@aegis.demo', displayName: 'Dr. Taylor Reed', role: 'faculty' },
  { id: 'demo-admin', email: 'admin@aegis.demo', displayName: 'Jordan Blake', role: 'administrator' },
  ...[2, 3, 4, 5, 6].map(i => ({ id: `demo-student-${i}`, email: `student${i}@aegis.demo`, displayName: `Synthetic Student ${i}`, role: 'student' as const })),
];
for (const account of accounts) {
  let created = false;
  try { await auth.getUser(account.id); }
  catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'auth/user-not-found') throw error;
    await auth.createUser({ uid: account.id, email: account.email, displayName: account.displayName, password, emailVerified: true });
    created = true;
  }
  if (created) await auth.setCustomUserClaims(account.id, { role: account.role, institutionId });
  await putMissing(`users/${account.id}`, userSchema.parse({ ...base, ...account, status: 'active', academicGoal: account.role === 'student' ? 'Build a consistent weekly study routine.' : '', theme: 'dark' }));
}
await putMissing(`institutions/${institutionId}`, { ...base, id: institutionId, name: 'Northstar Demo Institute', status: 'active' });
await putMissing('departments/demo-cse', { ...base, id: 'demo-cse', name: 'Computer Science', status: 'active' });
await putMissing('classrooms/demo-cs-01', classroomSchema.parse({ ...base, id: 'demo-cs-01', departmentId: 'demo-cse', name: 'CS · Semester 01', facultyIds: ['demo-faculty'], status: 'active' }));
for (const [id, name] of [['demo-math', 'Mathematics'], ['demo-python', 'Python'], ['demo-systems', 'Systems'], ['demo-design', 'Design']]) {
  await putMissing(`subjects/${id!}`, { ...base, id, name, classroomId: 'demo-cs-01', status: 'active' });
}
for (const account of accounts.filter(a => a.role === 'student')) {
  await putMissing(`enrollments/${account.id}_demo-cs-01`, enrollmentSchema.parse({ ...base, id: `${account.id}_demo-cs-01`, studentId: account.id, classroomId: 'demo-cs-01', status: 'active' }));
}
// 20 attendance records and four graded attempts are the source for the demo twin.
for (let i = 1; i <= 20; i++) {
  const id = `demo-attendance-${i}`;
  await putMissing(`attendanceRecords/${id}`, attendanceSchema.parse({ ...base, id, studentId: 'demo-student', classroomId: 'demo-cs-01', subjectId: 'demo-python', date: `2026-11-${String(i).padStart(2, '0')}`, status: i <= 17 ? 'present' : 'absent', recordedBy: 'demo-faculty' }));
}
const subjects = [['Mathematics', 'demo-math', 76], ['Python', 'demo-python', 92], ['Systems', 'demo-systems', 81], ['Design', 'demo-design', 88]] as const;
for (const [subject, subjectId, score] of subjects) {
  await putMissing(`assessments/assessment-${subjectId}`, { ...base, id: `assessment-${subjectId}`, classroomId: 'demo-cs-01', subjectId, title: `${subject} foundation assessment`, maxScore: 100, status: 'published', dueAt: now });
  await putMissing(`assessmentAttempts/attempt-${subjectId}`, assessmentAttemptSchema.parse({ ...base, id: `attempt-${subjectId}`, studentId: 'demo-student', classroomId: 'demo-cs-01', assessmentId: `assessment-${subjectId}`, subjectId, score, maxScore: 100, status: 'graded', gradedBy: 'demo-faculty' }));
}
await putMissing('digitalTwins/demo-student', digitalTwinSchema.parse({
  ...base, id: 'demo-student', studentId: 'demo-student',
  verified: { attendancePercent: 85, subjects: subjects.map(([subject, , percentage]) => ({ subject, percentage })), assessmentsCompleted: 4, assessmentsTotal: 4,
    topicMastery: [], trends: [], activeRecoveryPlanIds: [] },
  interpretation: { status: 'not_evaluated', indicators: [], generatedByRunId: null },
  completeness: { attendance: true, assessments: true, topics: false, missing: ['Topic-level evidence', 'Historical trends'] }, lastSyncedAt: now,
}));
await seedPhase02Fixtures(db, env);
console.log('Seeded isolated synthetic emulator data.\nStudent: student@aegis.demo\nFaculty: faculty@aegis.demo\nAdministrator: admin@aegis.demo\nPassword for all: AegisDemo!2026');
await db.terminate();
