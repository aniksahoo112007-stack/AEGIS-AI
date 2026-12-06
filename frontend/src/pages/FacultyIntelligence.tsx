import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Building2, ShieldCheck } from 'lucide-react';
import { classroomDirectorySchema, facultyClassIntelligenceSchema } from '@aegis/shared';
import { refreshAcademicData } from '../lib/academic-cache';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, EvidenceChart, Metrics, PageControls, isAccessDenied, percent } from '../components/AcademicUI';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ErrorState, Loading } from '../components/States';
import { AttendanceRegister } from './FacultyCenter';
import IntelligenceTwin from './IntelligenceTwin';
import FacultyEarlyWarning from '../components/FacultyEarlyWarning';
import TeachingDeskIntro from '../components/TeachingDeskIntro';

export default function FacultyIntelligence({
  view = 'overview',
}: {
  view?: 'overview' | 'classrooms' | 'attendance' | 'assessments' | 'intelligence' | 'support' | 'early-warning';
}) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [params] = useSearchParams();
  const [classroomId, setClassroomId] = useState(params.get('classroom') ?? '');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const after = cursors.at(-1) ?? '';

  const rooms = useQuery({
    queryKey: ['faculty', user?.uid, 'classrooms', after, search],
    queryFn: ({ signal }) =>
      api(
        `/faculty/classrooms?limit=20&search=${encodeURIComponent(search)}${after ? `&after=${after}` : ''}`,
        classroomDirectorySchema,
        { signal },
      ),
    enabled: !!user,
  });

  const title = {
    'early-warning': 'Faculty Early Warning Center',
    overview: 'Faculty operations',
    classrooms: 'Assigned classroom directory',
    attendance: 'Attendance workspace',
    assessments: 'Assessment operations',
    intelligence: 'Student evidence intelligence',
    support: 'Academic support workspace',
  }[view];

  return (
    <AcademicFrame
      eyebrow="FACULTY TEACHING WORKSPACE"
      title={title}
      description="Teaching operations and explainable evidence within your assigned classrooms and subjects."
      pending={rooms.isPending}
      error={rooms.error}
      hasData={!!rooms.data}
      refreshing={rooms.isFetching}
      refresh={() => {
        void refreshAcademicData(cache, user?.uid);
      }}
    >
      {(view === 'overview' || view === 'classrooms') && <TeachingDeskIntro classroomId={classroomId} />}

      <section className="classroom-context-bar" aria-label="Classroom selector">
        <div className="classroom-context-controls">
          <label>
            Assigned classroom
            <select value={classroomId} onChange={e => setClassroomId(e.target.value)}>
              <option value="">Choose a classroom</option>
              {rooms.data?.items.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Search this classroom page
            <input
              type="search"
              placeholder="Filter assigned classrooms…"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setCursors([]);
              }}
            />
          </label>
        </div>
        <PageControls
          canBack={cursors.length > 0}
          pending={rooms.isFetching}
          next={rooms.data?.nextCursor ?? null}
          back={() => setCursors(values => values.slice(0, -1))}
          forward={() => {
            if (rooms.data?.nextCursor) setCursors(values => [...values, rooms.data.nextCursor!]);
          }}
        />
      </section>

      {classroomId ? (
        view === 'early-warning' ? (
          <FacultyEarlyWarning key={classroomId} classroomId={classroomId} />
        ) : view === 'intelligence' ? (
          <StudentEvidence key={classroomId} classroomId={classroomId} />
        ) : view === 'overview' || view === 'classrooms' ? (
          <ClassroomSummary key={classroomId} classroomId={classroomId} />
        ) : (
          <AttendanceRegister
            key={`${classroomId}-${view}`}
            classroomId={classroomId}
            initialTab={view === 'support' ? 'support' : view === 'assessments' ? 'assessments' : 'attendance'}
          />
        )
      ) : (
        <div className="panel academic-empty">
          <Building2 size={30} style={{ color: 'var(--accent)' }} />
          <h2>Your teaching workspace</h2>
          <p className="muted">Choose an assigned classroom above. No unselected classroom evidence is fetched.</p>
        </div>
      )}
    </AcademicFrame>
  );
}

function ClassroomSummary({ classroomId }: { classroomId: string }) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['faculty', user?.uid, 'intelligence', classroomId],
    queryFn: ({ signal }) =>
      api(`/faculty/classrooms/${classroomId}/intelligence`, facultyClassIntelligenceSchema, { signal }),
  });

  if (query.isPending) return <Loading />;
  if (!query.data || isAccessDenied(query.error)) {
    return (
      <ErrorState
        error={query.error ?? new Error('Classroom evidence unavailable')}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const data = query.data;
  const studentsWithSignals = data.students.filter(s => s.signals.length > 0).length;
  const completeCount = data.students.filter(s => s.evidenceComplete).length;
  const chartData = data.subjects.flatMap(s =>
    s.performance === null ? [] : [{ name: s.name, percentage: s.performance }],
  );

  return (
    <>
      {query.error && (
        <p role="alert" className="inline-error">
          Refresh failed. Previously loaded evidence is retained.
        </p>
      )}
      {data.limited && (
        <p className="inline-error">
          This summary is limited by its evidence window. Support indices are unavailable when records are incomplete.
        </p>
      )}

      <Metrics
        items={[
          {
            title: 'Active students',
            value: data.students.length,
            detail: `${completeCount} with sufficient evidence for index`,
          },
          {
            title: 'Assigned subjects',
            value: data.subjects.length,
            detail: 'Explicitly authorized in this classroom',
          },
          {
            title: 'Pending grades',
            value: data.pendingGrades,
            detail: 'Unrecorded results (never invented zeroes)',
          },
          {
            title: 'Support observations',
            value: studentsWithSignals,
            detail: 'Students with evidence-linked signals',
          },
        ]}
      />

      <section className="academic-grid">
        <EvidenceChart title="Subject weighted performance" data={chartData} />

        <article className="panel">
          <div className="panel-header">
            <div>
              <span className="eyebrow">SUBJECT BREAKDOWN</span>
              <h2>Assigned subjects &amp; attendance</h2>
            </div>
            <ShieldCheck size={18} style={{ color: 'var(--teal)' }} />
          </div>
          <div className="subject-bars">
            {data.subjects.map(subject => (
              <div key={subject.id}>
                <div className="subject-bar-label">
                  <strong>{subject.name}</strong>
                  <span>{percent(subject.performance)}</span>
                </div>
                {subject.performance !== null && (
                  <progress aria-label={`${subject.name} classroom weighted marks`} value={subject.performance} max={100} />
                )}
                <small className="muted">
                  Attendance {percent(subject.attendance)} · {subject.graded} graded results
                </small>
              </div>
            ))}
          </div>

          <details>
            <summary>Evidence boundaries ({data.limitations.length})</summary>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {data.limitations.map(l => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>

          <div className="academic-toolbar">
            <Link
              className="button small"
              to={`/app/faculty/intelligence?classroom=${encodeURIComponent(classroomId)}`}
            >
              Inspect student evidence <ArrowUpRight size={14} />
            </Link>
            <Link
              className="button secondary small"
              to={`/app/faculty/early-warning?classroom=${encodeURIComponent(classroomId)}`}
            >
              Open academic support priorities
            </Link>
          </div>
        </article>
      </section>
    </>
  );
}

function StudentEvidence({ classroomId }: { classroomId: string }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [studentId, setStudentId] = useState(params.get('student') ?? '');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [signalType, setSignalType] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [completeness, setCompleteness] = useState('');

  const query = useQuery({
    queryKey: ['faculty', user?.uid, 'intelligence', classroomId],
    queryFn: ({ signal }) =>
      api(`/faculty/classrooms/${classroomId}/intelligence`, facultyClassIntelligenceSchema, { signal }),
  });

  if (!query.data || isAccessDenied(query.error)) {
    return query.isPending ? (
      <Loading />
    ) : (
      <ErrorState
        error={query.error ?? new Error('Classroom evidence unavailable')}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const data = query.data;
  const types = [...new Set(data.students.flatMap(s => s.signals.map(signal => signal.type)))];
  const matches = data.students.filter(
    s =>
      s.displayName.toLowerCase().includes(search.toLowerCase()) &&
      (!category || s.category === category) &&
      (!completeness || s.evidenceComplete === (completeness === 'complete')) &&
      ((!signalType && !subjectId) ||
        s.signals.some(
          signal => (!signalType || signal.type === signalType) && (!subjectId || signal.subjectId === subjectId),
        )),
  );

  return (
    <>
      <article className="panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">CLASSROOM ROSTER INTELLIGENCE</span>
            <h2>Student intelligence directory</h2>
          </div>
          <span className="code-chip">{matches.length} matching</span>
        </div>

        <div className="academic-form-grid">
          <label>
            Filter classroom students
            <input type="search" placeholder="Search by name…" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <label>
            Support category
            <select value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {[...new Set(data.students.map(s => s.category))].map(value => (
                <option key={value} value={value}>
                  {value.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Observation type
            <select value={signalType} onChange={e => setSignalType(e.target.value)}>
              <option value="">All observation types</option>
              {types.map(value => (
                <option key={value} value={value}>
                  {value.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Subject observation filter
            <select value={subjectId} onChange={e => setSubjectId(e.target.value)}>
              <option value="">All assigned subjects</option>
              {data.subjects.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Evidence completeness
            <select value={completeness} onChange={e => setCompleteness(e.target.value)}>
              <option value="">All evidence states</option>
              <option value="complete">Sufficient for configured index</option>
              <option value="missing">Insufficient or limited</option>
            </select>
          </label>
        </div>

        <p className="muted">
          Subject filtering selects students with a matching support observation; all displayed metrics retain the
          authorized classroom scope.
        </p>

        <div className="student-directory-grid">
          {matches.map(s => (
            <button
              key={s.id}
              type="button"
              className={`student-evidence-card ${studentId === s.id ? 'selected' : ''}`}
              aria-pressed={studentId === s.id}
              onClick={() => setStudentId(s.id)}
            >
              <span className="avatar">{s.displayName.slice(0, 2).toUpperCase()}</span>
              <span style={{ flex: 1 }}>
                <strong>{s.displayName}</strong>
                <small>
                  Attendance {percent(s.attendance)} · marks {percent(s.performance)}
                </small>
                <div style={{ marginTop: 6 }}>
                  <StatusBadge value={s.category} label={`${s.signals.length} obs · ${s.category.replaceAll('_', ' ')}`} />
                </div>
              </span>
            </button>
          ))}
        </div>
        {!matches.length && <p className="muted">No active classroom students match these filters.</p>}
      </article>
      {studentId && <IntelligenceTwin key={studentId} classroomId={classroomId} studentId={studentId} />}
    </>
  );
}
