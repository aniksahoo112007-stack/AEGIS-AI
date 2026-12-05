import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';
import { academicAttendanceSchema, assessmentRecordSchema, resultRecordSchema, subjectRecordSchema, userSchema } from '@aegis/shared';

const env = parseEnv(process.env);
if (env.FIREBASE_MODE !== 'emulator' || !env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('Phase 03 fixtures require explicitly configured loopback demo emulators.');
const { db, auth } = firebaseServices(env), institutionId = 'demo-institution';
const now = new Date().toISOString(), at = '2026-11-01T12:00:00.000Z';
const base = { institutionId, synthetic: true, createdAt: at, updatedAt: at };
const facultyId = 'demo-faculty', classroomId = 'phase03-evidence-lab', subjectId = 'phase03-python-lab';
async function createMissing(path: string, data: Record<string, unknown>) {
  return db.runTransaction(async tx => { const ref = db.doc(path), previous = await tx.get(ref); if (!previous.exists) tx.create(ref, data); else if (previous.data()?.institutionId !== data.institutionId || previous.data()?.synthetic !== true) throw new Error('Existing fixture scope differs; record preserved.'); });
}
try {
  const faculty = await db.doc(`users/${facultyId}`).get(), institution = await db.doc(`institutions/${institutionId}`).get();
  if (faculty.data()?.institutionId !== institutionId || faculty.data()?.role !== 'faculty' || faculty.data()?.status !== 'active' || institution.data()?.status !== 'active') throw new Error('The existing demo institution and faculty account must be available. No existing records were modified.');
  await createMissing('departments/phase03-evidence-department', { ...base, id: 'phase03-evidence-department', name: 'Synthetic evidence laboratory', code: 'P03LAB', status: 'active', revision: 0 });
  await createMissing(`classrooms/${classroomId}`, { ...base, id: classroomId, name: 'Phase 03 synthetic evidence lab', departmentId: 'phase03-evidence-department', facultyIds: [facultyId], status: 'active', academicYear: '2026-27', section: 'Synthetic', revision: 0 });
  await createMissing(`subjects/${subjectId}`, subjectRecordSchema.parse({ ...base, id: subjectId, name: 'Python · synthetic evidence scenarios', code: 'P03PY', classroomId, departmentId: 'phase03-evidence-department', facultyIds: [facultyId], status: 'active', revision: 0 }));
  const scenarios = [
    { key: 'low-attendance', name: 'Synthetic Low Attendance', grades: [75, 78, 80, 76, 77, 79, 80], attended: 5, conducted: 15, missed: false },
    { key: 'single-low-result', name: 'Synthetic Single Result Change', grades: [92, 90, 88, 85, 24], attended: 13, conducted: 15, missed: false },
    { key: 'sustained-decline', name: 'Synthetic Comparable Decline', grades: [94, 92, 90, 93, 40, 38, 35], attended: 13, conducted: 15, missed: false },
    { key: 'improving', name: 'Synthetic Improving Evidence', grades: [35, 38, 40, 42, 85, 88, 90], attended: 14, conducted: 15, missed: false },
    { key: 'missing-attempt', name: 'Synthetic Missing Attempt', grades: [80, 85, 82, 87, 84, 89], attended: 13, conducted: 15, missed: true },
    { key: 'insufficient', name: 'Synthetic Insufficient Evidence', grades: [72], attended: 1, conducted: 2, missed: false },
  ];
  for (let index = 0; index < 7; index++) {
    const id = `phase03-assessment-${index}`;
    await createMissing(`assessments/${id}`, assessmentRecordSchema.parse({ ...base, id, classroomId, subjectId, title: `Synthetic lab assessment ${index + 1}`, dueAt: `2026-11-${String(index + 5).padStart(2, '0')}T12:00:00.000Z`, maxScore: 100, status: 'published', createdBy: facultyId, revision: 0 }));
  }
  for (const scenario of scenarios) {
    const studentId = `phase03-${scenario.key}`, email = `${studentId}@aegis.demo`;
    let account: Awaited<ReturnType<typeof auth.getUser>>;
    let created = false;
    try { account = await auth.getUser(studentId); }
    catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'auth/user-not-found')) throw error;
      created = true;
      account = await auth.createUser({ uid: studentId, email, password: 'AegisDemo!2026', emailVerified: true, displayName: scenario.name });
      await auth.setCustomUserClaims(studentId, { role: 'student', institutionId });
    }
    if (!created && (account.customClaims?.role !== 'student' || account.customClaims?.institutionId !== institutionId)) throw new Error('Existing account claims differ; account preserved.');
    if (account.email !== email) throw new Error('An existing fixture account differs from the expected synthetic identity. It was preserved.');
    await createMissing(`users/${studentId}`, userSchema.parse({ ...base, id: studentId, email, displayName: scenario.name, role: 'student', status: 'active', academicGoal: '', theme: 'dark' }));
    await createMissing(`enrollments/${studentId}`, { ...base, id: studentId, studentId, classroomId, status: 'active', revision: 0 });
    for (let index = 0; index < scenario.conducted; index++) {
      const id = `${studentId}-attendance-${index}`;
      await createMissing(`attendanceRecords/${id}`, academicAttendanceSchema.parse({ ...base, id, studentId, classroomId, subjectId, date: `2026-11-${String(index + 1).padStart(2, '0')}`, status: index < scenario.attended ? 'present' : 'absent', recordedBy: facultyId, revision: 0 }));
    }
    for (let index = 0; index < scenario.grades.length; index++) {
      const id = `${studentId}-result-${index}`;
      await createMissing(`assessmentAttempts/${id}`, resultRecordSchema.parse({ ...base, id, studentId, classroomId, subjectId, assessmentId: `phase03-assessment-${index}`, score: scenario.grades[index], maxScore: 100, status: 'graded', gradedBy: facultyId, feedback: 'Explicitly synthetic scenario evidence; no personal circumstances inferred.', revision: 0 }));
    }
  }
  console.log(`Created missing Phase 03 synthetic fixtures only (${scenarios.length} scenarios). Existing records and accounts were preserved. ${now}`);
  console.log('No source records were rewritten and no AI activity or historical signal transitions were fabricated. Resolved-signal lifecycle is exercised by tests.');
} finally { await db.terminate(); }
