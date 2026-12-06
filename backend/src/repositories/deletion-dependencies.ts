import type { AcademicReader, StoreFilter, StoredRecord } from './academic-store.js';
import { deletionDetailsSchema, type DeletionDetails } from '@aegis/shared';
import { ApiError } from '../utils/errors.js';
/** Conservative reference guard: no cascades, including inactive relationships. */
export async function assertUnused(reader: AcademicReader, scope: string, kind: string, id: string, options: { recoveryRequired?: boolean; enrollment?: { studentId: string; classroomId: string } } = {}) {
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

  const labels: Record<string, string> = {
    classrooms: 'Classroom memberships', subjects: 'Subject offerings / teaching assignments', users: 'Home-department accounts', enrollments: 'Classroom enrollments',
    attendanceRecords: 'Attendance records', attendanceSessions: 'Attendance sessions', attendanceRevisions: 'Attendance history', assessments: 'Assessments', assessmentAttempts: 'Grades / assessment submissions', assessmentResultRevisions: 'Grade history', academicSupportNotes: 'Academic support records',
    academicIntelligence: 'Academic evidence snapshots', intelligenceHistory: 'Academic evidence history', digitalTwins: 'Saved academic evidence', agentPracticeDrafts: 'Saved practice assessments', agentPracticeAttempts: 'Practice submissions', agentPracticeSecrets: 'Private practice reference records', agentPracticeEvaluationRuns: 'Practice evaluation history', agentWorkflowRuns: 'Academic workflow history', agentWorkflowEvents: 'Academic workflow events', agentProposals: 'Academic proposals', personalGoals: 'Personal goals',
  };
  const groups = new Map<string, { item: DeletionDetails['dependencies'][number]; ids: Set<string> }>();
  const read = async (collection: string, filters: StoreFilter[], after?: string) => {
    try { return await reader.query({ collection, filters: [{ field: 'institutionId', op: '==', value: scope }, ...filters], limit: 101, ...(after ? { after } : {}) }); }
    catch { throw new ApiError(503, 'DELETE_REFERENCE_CHECK', 'Dependencies could not be verified. Review connectivity, permissions and Firestore indexes. No deletion was authorized.'); }
  };
  const add = async (collection: string, rows: StoredRecord[], exact: boolean) => {
    if (!rows.length) return;
    const relationship = ['classrooms','subjects','users','enrollments'].includes(collection);
    let group = groups.get(collection);
    if (!group) {
      const action = !relationship ? kind === 'users' ? 'Keep this history; use Suspend instead.' : kind === 'enrollments' ? 'Keep this history; use Completed or Withdrawn instead.' : 'Keep this history; use Archive after resolving active relationships.' : collection === 'enrollments' ? 'Remove unused enrollments in Enrollments; use Withdrawn if they have history.' : collection === 'classrooms' && kind === 'users' ? 'Remove this faculty membership through classroom management; the teacher account is preserved.' : collection === 'users' ? 'Resolve the home-department account association before deleting its department.' : collection === 'subjects' ? 'Remove unused teaching assignments / offerings explicitly; archive offerings with history.' : 'Resolve this relationship through classroom management.';
      group = { item: { category: labels[collection] ?? 'Academic records', kind: relationship ? 'relationship' : 'history', count: 1, countExact: true, names: [], action }, ids: new Set() }; groups.set(collection, group);
    }
    group.item.countExact &&= exact;
    for (const row of rows) {
      if (row.data.institutionId !== scope) throw new ApiError(503, 'DELETE_REFERENCE_CHECK', 'Dependency scope could not be verified. No deletion was authorized.');
      group.ids.add(row.id);
      if (group.item.names.length >= 5) continue;
      let name: string | undefined;
      if (['classrooms','subjects'].includes(collection) && typeof row.data.name === 'string') name = row.data.name;
      if (collection === 'subjects' && name && typeof row.data.classroomId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(row.data.classroomId)) {
        const room = await reader.get(`classrooms/${row.data.classroomId}`);
        if (room?.data.institutionId === scope && typeof room.data.name === 'string') name += ` — ${room.data.name}`;
      }
      if (collection === 'users' && typeof row.data.displayName === 'string') name = row.data.displayName;
      if (collection === 'enrollments' && typeof row.data.classroomId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(row.data.classroomId)) {
        const room = await reader.get(`classrooms/${row.data.classroomId}`);
        if (room?.data.institutionId === scope && typeof room.data.name === 'string') name = room.data.name;
      }
      if (name && !group.item.names.includes(name.slice(0,100))) group.item.names.push(name.slice(0,100));
    }
    group.item.count = Math.min(group.ids.size,1000); if (group.ids.size > 1000) group.item.countExact = false;
  };
  for (const check of checks) {
    const rows = await read(check.collection, [{ field: check.field, op: check.op ?? '==', value: id }]);
    await add(check.collection, rows.slice(0,100), rows.length <= 100);
  }
  if (options.enrollment) {
    const enrollment = options.enrollment;
    for (const collection of ['attendanceRecords','assessmentAttempts','academicSupportNotes']) {
      const rows = await read(collection, [{ field: 'studentId', op: '==', value: enrollment.studentId }, { field: 'classroomId', op: '==', value: enrollment.classroomId }]);
      await add(collection, rows.slice(0,100), rows.length <= 100);
    }
    // A room's session is relevant only if its actual roster contains this student.
    let after: string | undefined, finished = false;
    for (let page = 0; page < 10; page++) {
      const rows = await read('attendanceSessions', [{ field: 'classroomId', op: '==', value: enrollment.classroomId }], after), selected = rows.slice(0,100);
      if (selected.some(row => row.data.institutionId !== scope || !Array.isArray(row.data.records) || row.data.records.some(record => typeof record !== 'object' || record === null || !('studentId' in record) || typeof record.studentId !== 'string'))) throw new ApiError(503, 'DELETE_REFERENCE_CHECK', 'Attendance roster integrity could not be verified. Keep the enrollment and request trusted review. No deletion was authorized.');
      const matching = selected.filter(row => Array.isArray(row.data.records) && row.data.records.some(record => typeof record === 'object' && record !== null && 'studentId' in record && record.studentId === enrollment.studentId));
      await add('attendanceSessions', matching, true);
      if (rows.length <= 100) { finished = true; break; } after = selected.at(-1)?.id;
    }
    if (!finished) throw new ApiError(503, 'DELETE_REFERENCE_CHECK', 'Attendance inspection exceeded its safe limit. Keep this enrollment and use Withdrawn, or request a narrower trusted review. No deletion was authorized.');
  }
  if (groups.size) {
    const details = deletionDetailsSchema.parse({ recoveryRequired: options.recoveryRequired ?? false, dependencies: [...groups.values()].map(group => group.item) });
    throw new ApiError(details.recoveryRequired ? 503 : 409, details.recoveryRequired ? 'ACCOUNT_DELETE_INCOMPLETE' : 'DELETE_DEPENDENCIES', details.recoveryRequired ? 'Deletion recovery is blocked by the listed dependencies. Keep the saved operation and request reconciliation.' : 'Deletion is blocked by the listed dependencies. Resolve removable relationships, or preserve history with the indicated alternative.', details);
  }
}
