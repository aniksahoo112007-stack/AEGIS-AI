import type { Firestore } from 'firebase-admin/firestore';
import { attendanceSessionSchema, academicAttendanceSchema, goalRecordSchema } from '@aegis/shared';
import { recordKey } from '../backend/src/repositories/command-center.js';
import { parseEnv, type Env } from '../backend/src/config/env.js';

export async function seedPhase02Fixtures(db: Firestore, supplied: Env) {
  const env = parseEnv({ NODE_ENV: supplied.NODE_ENV, FIREBASE_MODE: supplied.FIREBASE_MODE, FIREBASE_PROJECT_ID: supplied.FIREBASE_PROJECT_ID, FIREBASE_AUTH_EMULATOR_HOST: supplied.FIREBASE_AUTH_EMULATOR_HOST, FIRESTORE_EMULATOR_HOST: supplied.FIRESTORE_EMULATOR_HOST });
  if (env.FIREBASE_MODE !== 'emulator' || !env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('Phase 02 fixtures require a loopback demo emulator.');
  const now = new Date().toISOString(), institutionId = 'demo-institution';
  const base = { institutionId, synthetic: true, createdAt: now, updatedAt: now };
  const putMissing = (path: string, value: Record<string, unknown>) => db.runTransaction(async tx => {
    const ref = db.doc(path), previous = await tx.get(ref);
    if (!previous.exists) tx.create(ref, value);
  });
  // Add explicit subject assignment fields only when absent; preserve user changes.
  for (const [id, code] of [['demo-math', 'MATH101'], ['demo-python', 'CS101'], ['demo-systems', 'SYS101'], ['demo-design', 'DES101']]) {
    const ref = db.doc(`subjects/${id}`);
    await db.runTransaction(async tx => {
      const snapshot = await tx.get(ref), data = snapshot.data();
      if (!data || data.institutionId !== institutionId || data.synthetic !== true) throw new Error('Expected synthetic demo subject is missing or has a different scope.');
      const room = await tx.get(db.doc(`classrooms/${String(data.classroomId)}`));
      if (room.data()?.institutionId !== institutionId) throw new Error('Demo subject classroom scope mismatch.');
      const additions: Record<string, unknown> = {};
      if (!('code' in data)) additions.code = code;
      if (!('facultyIds' in data)) additions.facultyIds = Array.isArray(room.data()?.facultyIds) && room.data()?.facultyIds.includes('demo-faculty') ? ['demo-faculty'] : [];
      if (!('departmentId' in data)) additions.departmentId = room.data()?.departmentId;
      if (Object.keys(additions).length) tx.update(ref, additions);
    });
  }
  const students = ['demo-student', 'demo-student-2', 'demo-student-3', 'demo-student-4', 'demo-student-5', 'demo-student-6'];
  const classroom = await db.doc('classrooms/demo-cs-01').get(), subject = await db.doc('subjects/demo-python').get();
  if (classroom.data()?.institutionId !== institutionId || subject.data()?.institutionId !== institutionId || subject.data()?.classroomId !== 'demo-cs-01') throw new Error('Demo classroom/subject scope mismatch.');
  // Migrate ownership on original synthetic assessment fixtures only when explicitly assigned.
  for (const id of ['demo-math', 'demo-python', 'demo-systems', 'demo-design']) {
    await db.runTransaction(async tx => {
      const ref = db.doc(`assessments/assessment-${id}`), previous = await tx.get(ref), assigned = await tx.get(db.doc(`subjects/${id}`));
      const data = previous.data();
      if (data?.synthetic === true && data.institutionId === institutionId && !('createdBy' in data) && Array.isArray(assigned.data()?.facultyIds) && assigned.data()?.facultyIds.includes('demo-faculty')) tx.update(ref, { createdBy: 'demo-faculty', revision: 0 });
    });
  }
  // Two new, dated sessions; no legacy records are rewritten or duplicated.
  for (const [index, date] of ['2026-12-01', '2026-12-02'].entries()) {
    const session = 'phase02-demo', id = recordKey(institutionId, 'demo-cs-01', 'demo-python', date, session);
    const records = students.map((studentId, studentIndex) => ({ studentId, status: studentIndex === 1 || (studentIndex === 2 && index === 1) ? 'absent' as const : 'present' as const }));
    await db.runTransaction(async tx => {
      const ref = db.doc(`attendanceSessions/${id}`), previous = await tx.get(ref);
      if (previous.exists) return;
      const value = attendanceSessionSchema.parse({ ...base, id, classroomId: 'demo-cs-01', subjectId: 'demo-python', date, session, records, recordedBy: 'demo-faculty', revision: 0 });
      tx.create(ref, value);
      for (const record of records) {
        const recordId = recordKey(id, record.studentId);
        tx.create(db.doc(`attendanceRecords/${recordId}`), academicAttendanceSchema.parse({ ...base, ...record, id: recordId, classroomId: 'demo-cs-01', subjectId: 'demo-python', date, recordedBy: 'demo-faculty', sessionId: id, revision: 0 }));
      }
    });
  }
  await putMissing('personalGoals/demo-study-goal', goalRecordSchema.parse({ ...base, id: 'demo-study-goal', studentId: 'demo-student', revision: 0, title: 'Complete four focused study sessions', kind: 'study', target: 4, progress: 1, subjectId: null, targetDate: '2026-12-20', status: 'active' }));
  const patterns: Record<string, number[]> = { 'demo-student': [85, 88, 90], 'demo-student-2': [82, 79, 78], 'demo-student-3': [90, 70, 50], 'demo-student-4': [45, 65, 85], 'demo-student-5': [60] };
  for (const [index, dueAt] of ['2026-11-14T12:00:00.000Z', '2026-11-21T12:00:00.000Z', '2026-11-28T12:00:00.000Z'].entries()) {
    const id = `phase02-python-${index + 1}`;
    await putMissing(`assessments/${id}`, { ...base, id, classroomId: 'demo-cs-01', subjectId: 'demo-python', title: `Synthetic Python practice ${index + 1}`, dueAt, maxScore: 100, status: 'published', createdBy: 'demo-faculty', revision: 0 });
    for (const studentId of students) {
      const score = patterns[studentId]?.[index];
      if (score === undefined) continue;
      const resultId = recordKey(institutionId, id, studentId);
      await putMissing(`assessmentAttempts/${resultId}`, { ...base, id: resultId, classroomId: 'demo-cs-01', subjectId: 'demo-python', assessmentId: id, studentId, score, maxScore: 100, status: 'graded', gradedBy: 'demo-faculty', feedback: 'Synthetic rubric-based demo feedback.', revision: 0 });
    }
  }
  await putMissing('academicSupportNotes/demo-private-note', { ...base, id: 'demo-private-note', classroomId: 'demo-cs-01', subjectId: 'demo-python', studentId: 'demo-student-2', facultyId: 'demo-faculty', observation: 'Two absences are recorded in the two December demo sessions.', recommendedAction: 'Offer an optional academic check-in.', followUpDate: '2026-12-10', status: 'open', visibility: 'author_private', revision: 0 });
}
