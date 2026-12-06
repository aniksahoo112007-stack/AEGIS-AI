import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { classroomDirectorySchema, institutionOverviewSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, Metrics, PageControls, RecordTable, percent } from '../components/AcademicUI';
import AuditActivity from './AuditActivity';
import InstitutionSettings from '../components/InstitutionSettings';
import InstitutionSetupJourney from '../components/InstitutionSetupJourney';

export default function AdministratorCenter({ view = 'overview' }: { view?: 'overview' | 'audit' | 'classrooms' | 'system' }) {
  if (view === 'audit') return <AuditActivity/>;
  if (view === 'classrooms') return <ClassroomDirectory/>;
  return <InstitutionOverview system={view === 'system'}/>;
}
function InstitutionOverview({ system }: { system: boolean }) {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['institution', user?.uid, 'overview'], queryFn: ({ signal }) => api('/admin/academics/overview', institutionOverviewSchema, { signal }) });
  const data = query.data;
  return <AcademicFrame title={system ? 'System & evidence status' : 'Institution intelligence'} description="Measured academic aggregates within your institution." pending={query.isPending} refreshing={query.isFetching} error={query.error} hasData={!!data} refresh={() => { void query.refetch(); }}>{system && <InstitutionSettings/>}{data && <>{!system && <InstitutionSetupJourney counts={data}/>}<Metrics items={[
    { title: 'Active students', value: data.activeStudents, detail: 'Active institutional profiles' }, { title: 'Active faculty', value: data.faculty, detail: 'Trusted institution-managed accounts' },
    { title: 'Attendance', value: percent(data.attendance.percentage), detail: `${data.attendance.present} present / ${data.attendance.conducted} conducted` }, { title: 'Graded results', value: data.gradedResults, detail: `${data.assessments} currently published assessments` },
  ]}/><section className="academic-grid"><article className="panel"><h2>Academic connections</h2><RecordTable caption="Active institutional structure" columns={['Entity', 'Measured count']} rows={[{ key: 'departments', cells: ['Departments', data.departments] }, { key: 'rooms', cells: ['Classrooms', data.classrooms] }, { key: 'subjects', cells: ['Subjects', data.subjects] }]}/><p>Use the institution management pages to configure departments, classrooms, subjects and enrollments. Use Student and Faculty management for trusted account creation. Administrator ownership and role migrations remain trusted-CLI operations.</p></article><article className="panel"><h2>System & evidence status</h2><p>Database aggregates returned at {new Date(data.measuredAt).toLocaleString()}.</p><dl><dt>Configured Firebase mode</dt><dd>{data.configured.firebaseMode}</dd><dt>Configured AI provider</dt><dd>{data.configured.aiProvider} — no live AI workflow</dd><dt>Application version</dt><dd>{data.configured.version}</dd></dl><ul>{data.limitations.map(item => <li key={item}>{item}</li>)}</ul><p>No CPU usage, uptime or agent activity is inferred from these settings.</p></article></section></>}</AcademicFrame>;
}
function ClassroomDirectory() {
  const { user } = useAuth(); const [cursors, setCursors] = useState<string[]>([]); const after = cursors.at(-1) ?? '';
  const query = useQuery({ queryKey: ['institution', user?.uid, 'classrooms', after], queryFn: ({ signal }) => api(`/admin/classrooms?limit=20${after ? `&after=${after}` : ''}`, classroomDirectorySchema, { signal }) });
  return <AcademicFrame title="Classroom directory" description="Active classrooms in your institution. This directory is read-only." pending={query.isPending} refreshing={query.isFetching} error={query.error} hasData={!!query.data} refresh={() => { void query.refetch(); }}><article className="panel"><RecordTable caption="Institution-scoped classroom associations" columns={['Classroom', 'Department', 'Assigned faculty', 'Status']} rows={query.data?.items.map(row => ({ key: row.id, cells: [row.name, row.departmentId, row.facultyIds.join(', ') || 'No assigned faculty', row.status] })) ?? []}/><PageControls canBack={cursors.length > 0} next={query.data?.nextCursor ?? null} pending={query.isFetching} back={() => setCursors(values => values.slice(0, -1))} forward={() => { if (query.data?.nextCursor) setCursors(values => [...values, query.data.nextCursor!]); }}/></article></AcademicFrame>;
}
