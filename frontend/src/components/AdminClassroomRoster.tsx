import { useQuery } from '@tanstack/react-query';
import { rosterSchema } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { api } from '../services/api';
import { isAccessDenied, RecordTable } from './AcademicUI';
import { ErrorState, Loading } from './States';

/** Read the existing canonical roster only after an administrator opens it. */
export default function AdminClassroomRoster({ classroomId }: { classroomId: string }) {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['institution', user?.uid, 'roster', classroomId], queryFn: ({ signal }) => api(`/admin/classrooms/${encodeURIComponent(classroomId)}/roster`, rosterSchema, { signal }), retry: false });
  if (query.isPending) return <Loading text="Reading the current classroom roster."/>;
  if (!query.data || isAccessDenied(query.error)) return <ErrorState error={query.error ?? new Error('Classroom roster unavailable.')} retry={() => { void query.refetch(); }}/>;
  return <div><div className="academic-toolbar"><h3>Current active roster</h3><button type="button" className="button secondary small" disabled={query.isFetching} onClick={() => { void query.refetch(); }}>Refresh classroom roster</button></div>{query.error && <p role="alert">Refresh failed. Previously loaded authorized roster retained.</p>}{query.data.limited && <p role="alert">This roster window is limited to100 active students and subjects; it is not a full classroom total.</p>}<RecordTable caption="Active students enrolled in this classroom" columns={['Student', 'Reference']} rows={query.data.students.map(student => ({ key: student.id, cells: [student.displayName, student.id] }))}/><p>Active subjects: {query.data.subjects.map(subject => subject.name).join(', ') || 'No active subjects assigned yet.'}</p></div>;
}
