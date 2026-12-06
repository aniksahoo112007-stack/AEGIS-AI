import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight, ShieldCheck, UserPlus } from 'lucide-react';
import { classroomDirectorySchema, institutionOverviewSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, Metrics, PageControls, RecordTable, percent } from '../components/AcademicUI';
import { StatusBadge } from '../components/ui/StatusBadge';
import AuditActivity from './AuditActivity';
import InstitutionSettings from '../components/InstitutionSettings';
import InstitutionSetupJourney from '../components/InstitutionSetupJourney';

export default function AdministratorCenter({
  view = 'overview',
}: {
  view?: 'overview' | 'audit' | 'classrooms' | 'system';
}) {
  if (view === 'audit') return <AuditActivity />;
  if (view === 'classrooms') return <ClassroomDirectory />;
  return <InstitutionOverview system={view === 'system'} />;
}

function InstitutionOverview({ system }: { system: boolean }) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['institution', user?.uid, 'overview'],
    queryFn: ({ signal }) => api('/admin/academics/overview', institutionOverviewSchema, { signal }),
  });
  const data = query.data;

  const structureData = data
    ? [
        { name: 'Departments', count: data.departments },
        { name: 'Classrooms', count: data.classrooms },
        { name: 'Subjects', count: data.subjects },
        { name: 'Faculty', count: data.faculty },
        { name: 'Students', count: data.activeStudents },
      ]
    : [];

  return (
    <AcademicFrame
      eyebrow={system ? 'GOVERNANCE & CONFIGURATION' : 'INSTITUTION OVERVIEW'}
      title={system ? 'System & evidence status' : 'Institution intelligence'}
      description="Measured academic aggregates and institutional structure within your authorized scope."
      actions={
        !system ? (
          <>
            <Link className="button small" to="/app/administrator/users">
              <UserPlus size={14} /> Manage people
            </Link>
            <Link className="button secondary small" to="/app/administrator/enrollments">
              Enrollments <ArrowUpRight size={14} />
            </Link>
          </>
        ) : undefined
      }
      pending={query.isPending}
      refreshing={query.isFetching}
      error={query.error}
      hasData={!!data}
      refresh={() => {
        void query.refetch();
      }}
    >
      {system && <InstitutionSettings />}
      {data && (
        <>
          <Metrics
            items={[
              { title: 'Active students', value: data.activeStudents, detail: 'Active institutional profiles' },
              { title: 'Active faculty', value: data.faculty, detail: 'Trusted institution-managed accounts' },
              {
                title: 'Recorded attendance',
                value: percent(data.attendance.percentage),
                detail: `${data.attendance.present} present / ${data.attendance.conducted} conducted`,
              },
              {
                title: 'Graded results',
                value: data.gradedResults,
                detail: `${data.assessments} currently published assessments`,
              },
            ]}
          />

          {!system && <InstitutionSetupJourney counts={data} />}

          <section className="academic-grid">
            <article className="panel">
              <div className="panel-header">
                <div>
                  <span className="eyebrow">INSTITUTIONAL FOOTPRINT</span>
                  <h2>Academic connections</h2>
                </div>
                <StatusBadge value="active" label="Scoped live counts" />
              </div>
              <div
                className="academic-chart"
                role="img"
                aria-label={`Institutional structure counts: ${structureData.map(r => `${r.name} ${r.count}`).join(', ')}`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={structureData} margin={{ top: 10, right: 8, left: -16, bottom: 2 }}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                    <Tooltip
                      cursor={{ fill: 'color-mix(in srgb, var(--accent) 8%, transparent)' }}
                      contentStyle={{
                        background: 'var(--glass-elevated)',
                        borderColor: 'var(--glass-border)',
                        borderRadius: '12px',
                        color: 'var(--text)',
                        boxShadow: 'var(--shadow)',
                        fontSize: '12.5px',
                      }}
                    />
                    <Bar isAnimationActive={false} dataKey="count" name="Active records" fill="var(--accent)" radius={[8, 8, 0, 0]} maxBarSize={44} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="muted">
                Use the management directories to configure departments, classrooms, subjects and enrollments.
                Administrator ownership and role migrations remain trusted-CLI operations.
              </p>
            </article>

            <article className="panel">
              <div className="panel-header">
                <div>
                  <span className="eyebrow">RUNTIME GOVERNANCE</span>
                  <h2>System &amp; evidence status</h2>
                </div>
                <ShieldCheck size={19} style={{ color: 'var(--teal)' }} />
              </div>
              <p className="muted">Database aggregates returned at {new Date(data.measuredAt).toLocaleString()}.</p>
              <dl>
                <dt>Firebase mode</dt>
                <dd>
                  <span className="code-chip">{data.configured.firebaseMode}</span>
                </dd>
                <dt>AI provider</dt>
                <dd>{data.configured.aiProvider} — no live AI workflow</dd>
                <dt>Version</dt>
                <dd>
                  <span className="code-chip">{data.configured.version}</span>
                </dd>
              </dl>
              <details>
                <summary>Measured scope limitations ({data.limitations.length})</summary>
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {data.limitations.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </details>
              <p className="muted">No CPU usage, uptime or agent activity is inferred from these settings.</p>
            </article>
          </section>
        </>
      )}
    </AcademicFrame>
  );
}

function ClassroomDirectory() {
  const { user } = useAuth();
  const [cursors, setCursors] = useState<string[]>([]);
  const after = cursors.at(-1) ?? '';
  const query = useQuery({
    queryKey: ['institution', user?.uid, 'classrooms', after],
    queryFn: ({ signal }) =>
      api(`/admin/classrooms?limit=20${after ? `&after=${after}` : ''}`, classroomDirectorySchema, { signal }),
  });

  return (
    <AcademicFrame
      title="Classroom directory"
      description="Active classrooms in your institution. This directory is read-only."
      pending={query.isPending}
      refreshing={query.isFetching}
      error={query.error}
      hasData={!!query.data}
      refresh={() => {
        void query.refetch();
      }}
    >
      <article className="panel directory-panel">
        <RecordTable
          caption="Institution-scoped classroom associations"
          columns={['Classroom', 'Department', 'Assigned faculty', 'Status']}
          rows={
            query.data?.items.map(row => ({
              key: row.id,
              cells: [
                <strong>{row.name}</strong>,
                row.departmentId,
                row.facultyIds.join(', ') || 'No assigned faculty',
                <StatusBadge value={row.status} />,
              ],
            })) ?? []
          }
        />
        <div className="directory-footer">
          <span>Read-only directory view</span>
          <PageControls
            canBack={cursors.length > 0}
            next={query.data?.nextCursor ?? null}
            pending={query.isFetching}
            back={() => setCursors(values => values.slice(0, -1))}
            forward={() => {
              if (query.data?.nextCursor) setCursors(values => [...values, query.data.nextCursor!]);
            }}
          />
        </div>
      </article>
    </AcademicFrame>
  );
}
