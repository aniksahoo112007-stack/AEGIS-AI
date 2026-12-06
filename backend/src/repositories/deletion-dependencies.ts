import type { AcademicReader, StoreFilter, StoredRecord } from './academic-store.js';
import { ApiError } from '../utils/errors.js';
/** Conservative reference guard: no cascades, including inactive relationships. */
export async function assertUnused(reader: AcademicReader, scope: string, kind: string, id: string) {
  const checks: { collection: string; field: string; op?: StoreFilter['op'] }[] = [];
  const field = kind === 'departments' ? 'departmentId' : kind === 'classrooms' ? 'classroomId' : kind === 'subjects' ? 'subjectId' : kind === 'users' ? 'studentId' : '';
  if (kind !== 'departments' && field) for (const collection of ['attendanceRecords','attendanceSessions','attendanceRevisions','assessments','assessmentAttempts','assessmentResultRevisions','academicSupportNotes','academicIntelligence','intelligenceHistory','digitalTwins','agentPracticeDrafts','agentProposals']) checks.push({ collection, field });
  if (kind === 'departments') for (const collection of ['classrooms','subjects','users']) checks.push({ collection, field: 'departmentId' });
  if (kind === 'classrooms') for (const collection of ['subjects','enrollments']) checks.push({ collection, field: 'classroomId' });
  if (kind === 'subjects') checks.push({ collection: 'subjects', field: 'definitionId' });
  if (kind === 'users') {
    checks.push({ collection: 'enrollments', field: 'studentId' }, { collection: 'agentWorkflowRuns', field: 'studentId' });
    for (const collection of ['subjects','classrooms']) checks.push({ collection, field: 'facultyIds', op: 'array-contains' });
    for (const collection of ['attendanceSessions','attendanceRecords']) checks.push({ collection, field: 'recordedBy' });
    for (const collection of ['agentWorkflowRuns','agentWorkflowEvents','agentProposals','agentPracticeDrafts','agentPracticeAttempts','agentPracticeSecrets','agentPracticeEvaluationRuns']) checks.push({ collection, field: 'ownerId' });
    checks.push({ collection: 'assessments', field: 'createdBy' }, { collection: 'assessmentAttempts', field: 'gradedBy' }, { collection: 'academicSupportNotes', field: 'facultyId' }, { collection: 'personalGoals', field: 'studentId' });
  }
  if (kind === 'subjects' || kind === 'classrooms') for (const collection of ['agentWorkflowRuns','agentPracticeDrafts']) checks.push({ collection, field: `access.${field}` });
  for (const check of checks) {
    let rows: StoredRecord[];
    try { rows = await reader.query({ collection: check.collection, filters: [{ field: 'institutionId', op: '==', value: scope }, { field: check.field, op: check.op ?? '==', value: id }], limit: 1 }); }
    catch { throw new ApiError(503, 'DELETE_REFERENCE_CHECK', 'Dependencies could not be verified. Review connectivity, permissions and the reviewed Firestore index definitions. No deletion was authorized.'); }
    if (rows.length) throw new ApiError(409, 'DELETE_DEPENDENCIES', 'Deletion blocked by academic history or dependent relationships. Preserve history; archive/suspend this record, or explicitly remove unused relationships first. Nothing was cascade-deleted.');
  }
}
