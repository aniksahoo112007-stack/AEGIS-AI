import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  attendanceWriteSchema,
  classroomDirectorySchema,
  rosterSchema,
  sessionPageSchema,
  writeResultSchema,
  type AttendanceWrite,
} from '@aegis/shared';
import { refreshAcademicData } from '../lib/academic-cache';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, ConfirmDialog, isAccessDenied, PageControls, RecordTable } from '../components/AcademicUI';
import { ErrorState, Loading } from '../components/States';
import FacultyAssessments from './FacultyAssessments';
import FacultySupport from './FacultySupport';

export default function FacultyCenter() {
  const { user } = useAuth();
  const [cursors, setCursors] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [classroom, setClassroom] = useState('');
  const after = cursors.at(-1) ?? '';

  const query = useQuery({
    queryKey: ['faculty', user?.uid, 'classrooms', after, search],
    queryFn: ({ signal }) =>
      api(
        `/faculty/classrooms?limit=20${after ? `&after=${after}` : ''}&search=${encodeURIComponent(search)}`,
        classroomDirectorySchema,
        { signal },
      ),
    enabled: !!user,
  });

  return (
    <AcademicFrame
      eyebrow="FACULTY OPERATIONS"
      title="Faculty command center"
      description="Assigned classrooms. Authorized subjects. Traceable academic records."
      pending={query.isPending}
      error={query.error}
      hasData={!!query.data}
      refreshing={query.isFetching}
      refresh={() => {
        void query.refetch();
      }}
    >
      <article className="panel directory-panel">
        <div className="directory-bar">
          <h2 style={{ fontSize: 16 }}>Assigned classrooms</h2>
          <label className="academic-search" style={{ minWidth: 240 }}>
            <span className="sr-only">Search this directory page</span>
            <input
              type="search"
              placeholder="Search assigned classrooms…"
              value={search}
              onChange={event => {
                setSearch(event.target.value);
                setCursors([]);
              }}
            />
          </label>
        </div>
        <RecordTable
          caption="Active classrooms explicitly assigned to you"
          columns={['Classroom', 'Department', 'Action']}
          rows={
            query.data?.items.map(room => ({
              key: room.id,
              cells: [
                <strong>{room.name}</strong>,
                room.departmentId,
                <button type="button" className="text-link" onClick={() => setClassroom(room.id)}>
                  Open attendance register
                </button>,
              ],
            })) ?? []
          }
        />
        <div className="directory-footer">
          <span>{query.data?.items.length ?? 0} assigned classrooms</span>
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
      {classroom && <AttendanceRegister key={classroom} classroomId={classroom} />}
      <p className="academic-freshness">
        Classroom, subject, student profile and private note access is checked again on the server for each request.
        Cross-user changes appear after refresh.
      </p>
    </AcademicFrame>
  );
}

export function AttendanceRegister({
  classroomId,
  initialTab = 'attendance',
}: {
  classroomId: string;
  initialTab?: 'attendance' | 'assessments' | 'support';
}) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [tab, setTab] = useState<'attendance' | 'assessments' | 'support'>(initialTab);
  const [subjectId, setSubjectId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [session, setSession] = useState('session-1');
  const [statuses, setStatuses] = useState<Record<string, 'present' | 'absent'>>({});
  const [expectedRevision, setRevision] = useState<number | undefined>();
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState<AttendanceWrite | null>(null);
  const [validation, setValidation] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);

  const roster = useQuery({
    queryKey: ['faculty', user?.uid, 'roster', classroomId],
    queryFn: ({ signal }) => api(`/faculty/classrooms/${classroomId}/roster`, rosterSchema, { signal }),
  });

  const after = cursors.at(-1) ?? '';
  const history = useQuery({
    queryKey: ['faculty', user?.uid, 'sessions', classroomId, after],
    queryFn: ({ signal }) =>
      api(`/faculty/classrooms/${classroomId}/attendance?limit=20${after ? `&after=${after}` : ''}`, sessionPageSchema, {
        signal,
      }),
  });

  const mutation = useMutation({
    mutationFn: (input: AttendanceWrite) => api('/faculty/attendance/sessions', writeResultSchema, { patch: input }),
    onError: () => setConfirmation(null),
    onSuccess: async () => {
      setConfirmation(null);
      setRevision(undefined);
      setStatuses({});
      setReason('');
      await refreshAcademicData(cache, user?.uid);
    },
  });

  if (roster.isPending) return <Loading text="Reading the authorized class roster." />;
  if (!roster.data || isAccessDenied(roster.error)) {
    return (
      <ErrorState
        error={roster.error ?? new Error('Roster unavailable')}
        retry={() => {
          void roster.refetch();
        }}
      />
    );
  }
  const data = roster.data;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (data.students.some(student => !statuses[student.id])) {
      setValidation('Mark every student present or absent before submitting.');
      return;
    }
    const parsed = attendanceWriteSchema.safeParse({
      operationId: crypto.randomUUID(),
      classroomId,
      subjectId,
      date,
      session,
      expectedRevision,
      reason: expectedRevision === undefined ? undefined : reason,
      records: data.students.map(student => ({ studentId: student.id, status: statuses[student.id] })),
    });
    if (!parsed.success) {
      setValidation(parsed.error.issues.map(issue => issue.message).join('. '));
      return;
    }
    setValidation('');
    setConfirmation(parsed.data);
  }

  return (
    <section className="academic-register" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <nav className="academic-toolbar" aria-label="Classroom sections">
        {(['attendance', 'assessments', 'support'] as const).map(value => (
          <button
            key={value}
            type="button"
            className={`button ${tab === value ? '' : 'secondary'} small`}
            aria-pressed={tab === value}
            disabled={mutation.isPending}
            onClick={() => setTab(value)}
          >
            {value === 'attendance'
              ? 'Attendance register'
              : value === 'assessments'
                ? 'Assessments & grading'
                : 'Student profiles & support'}
          </button>
        ))}
      </nav>

      {tab === 'attendance' && (
        <>
          <article className="panel">
            <h2>{expectedRevision === undefined ? 'Record attendance' : `Correct attendance · revision ${expectedRevision}`}</h2>
            {roster.error && (
              <p role="alert" className="inline-error">
                Refresh failed: {roster.error.message}. Previous roster retained.
              </p>
            )}
            {!data.subjects.length && (
              <p className="inline-error">
                No active subject is explicitly assigned to you in this classroom. An administrator must configure
                subject assignments before you can record attendance.
              </p>
            )}
            {data.limited && (
              <p role="alert" className="inline-error">
                This roster exceeds the supported 100-student or 100-subject limit. Submission is unavailable.
              </p>
            )}

            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <fieldset
                disabled={mutation.isPending || mutation.isError || data.limited || !data.subjects.length}
                style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
              >
                <div className="academic-form-grid">
                  <label>
                    Authorized subject
                    <select
                      required
                      value={subjectId}
                      disabled={expectedRevision !== undefined}
                      onChange={event => setSubjectId(event.target.value)}
                    >
                      <option value="">Select a subject</option>
                      {data.subjects.map(subject => (
                        <option key={subject.id} value={subject.id}>
                          {subject.name} · {subject.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Class date
                    <input
                      required
                      type="date"
                      max={new Date().toISOString().slice(0, 10)}
                      value={date}
                      disabled={expectedRevision !== undefined}
                      onChange={event => setDate(event.target.value)}
                    />
                  </label>
                  <label>
                    Session identifier
                    <input
                      required
                      maxLength={40}
                      pattern="[a-zA-Z0-9_-]+"
                      value={session}
                      disabled={expectedRevision !== undefined}
                      onChange={event => setSession(event.target.value)}
                    />
                  </label>
                  {expectedRevision !== undefined && (
                    <label>
                      Correction reason
                      <input
                        required
                        minLength={5}
                        maxLength={240}
                        value={reason}
                        onChange={event => setReason(event.target.value)}
                      />
                    </label>
                  )}
                </div>

                <div className="academic-toolbar">
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => setStatuses(Object.fromEntries(data.students.map(student => [student.id, 'present'])))}
                  >
                    Mark all present
                  </button>
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => setStatuses(Object.fromEntries(data.students.map(student => [student.id, 'absent'])))}
                  >
                    Mark all absent
                  </button>
                  <span className="code-chip">
                    {Object.keys(statuses).length} / {data.students.length} marked
                  </span>
                </div>

                <RecordTable
                  caption="Enrollment-validated attendance roster"
                  columns={['Student', 'Attendance']}
                  rows={data.students.map(student => ({
                    key: student.id,
                    cells: [
                      <span className="student-identity">
                        <span className="avatar">{student.displayName.slice(0, 2).toUpperCase()}</span>
                        <span>{student.displayName}</span>
                      </span>,
                      <select
                        aria-label={`Attendance for ${student.displayName}`}
                        className="filter-select-inline"
                        value={statuses[student.id] ?? ''}
                        onChange={event => {
                          const value = event.target.value;
                          if (value === 'present' || value === 'absent') {
                            setStatuses(previous => ({ ...previous, [student.id]: value }));
                          }
                        }}
                      >
                        <option value="">Select status</option>
                        <option value="present">Present</option>
                        <option value="absent">Absent</option>
                      </select>,
                    ],
                  }))}
                />

                <div className="academic-toolbar">
                  <button className="button" disabled={!data.students.length}>
                    Review attendance submission
                  </button>
                  {expectedRevision !== undefined && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => {
                        setRevision(undefined);
                        setReason('');
                        setStatuses({});
                      }}
                    >
                      Cancel correction
                    </button>
                  )}
                </div>
              </fieldset>
            </form>

            {validation && (
              <p role="alert" className="inline-error">
                {validation}
              </p>
            )}
            {mutation.isSuccess && (
              <p role="status" className="inline-success">
                Attendance saved. Student and administrator views can refresh to read the updated records.
              </p>
            )}
            {mutation.isError && (
              <div role="alert" className="inline-error">
                {mutation.error.message}
                <div className="academic-toolbar">
                  <button
                    className="button small"
                    onClick={() => {
                      if (mutation.variables) mutation.mutate(mutation.variables);
                    }}
                  >
                    Retry same operation
                  </button>
                  <button
                    className="button secondary small"
                    onClick={() => {
                      mutation.reset();
                      setConfirmation(null);
                      void history.refetch();
                    }}
                  >
                    Refresh before editing
                  </button>
                </div>
              </div>
            )}

            {confirmation && (
              <ConfirmDialog
                title="Confirm official attendance"
                pending={mutation.isPending}
                cancel={() => setConfirmation(null)}
                confirm={() => mutation.mutate(confirmation)}
              >
                <p>
                  {confirmation.records.length} students ·{' '}
                  {confirmation.records.filter(record => record.status === 'present').length} present ·{' '}
                  {confirmation.date} · {confirmation.session}.
                </p>
                <p>
                  {expectedRevision === undefined
                    ? 'A duplicate session will be rejected.'
                    : 'The previous revision will be preserved.'}{' '}
                  This submission updates official academic records and creates an audit event.
                </p>
              </ConfirmDialog>
            )}
          </article>

          <article className="panel directory-panel">
            <div className="directory-bar">
              <h2 style={{ fontSize: 16 }}>Your recorded sessions</h2>
            </div>
            {history.isPending ? (
              <div style={{ padding: 20 }}>
                <Loading />
              </div>
            ) : history.error && (!history.data || isAccessDenied(history.error)) ? (
              <ErrorState
                error={history.error}
                retry={() => {
                  void history.refetch();
                }}
              />
            ) : (
              <>
                {history.error && (
                  <p role="alert" className="inline-error" style={{ margin: 16 }}>
                    Refresh failed; previously loaded sessions remain displayed.
                  </p>
                )}
                <RecordTable
                  caption="Your sessions in this authorized classroom"
                  columns={['Date', 'Session', 'Subject', 'Revision', 'Action']}
                  rows={
                    history.data?.items.map(row => ({
                      key: row.id,
                      cells: [
                        <span className="mono">{row.date}</span>,
                        <span className="code-chip">{row.session}</span>,
                        data.subjects.find(subject => subject.id === row.subjectId)?.name ?? row.subjectId,
                        row.revision,
                        <button
                          type="button"
                          className="text-link"
                          disabled={mutation.isPending || mutation.isError}
                          onClick={() => {
                            setSubjectId(row.subjectId);
                            setDate(row.date);
                            setSession(row.session);
                            setRevision(row.revision);
                            setReason('');
                            setStatuses(Object.fromEntries(row.records.map(record => [record.studentId, record.status])));
                          }}
                        >
                          Correct with audit history
                        </button>,
                      ],
                    })) ?? []
                  }
                />
                <div className="directory-footer">
                  <span>{history.data?.items.length ?? 0} sessions on this page</span>
                  <PageControls
                    canBack={cursors.length > 0}
                    next={history.data?.nextCursor ?? null}
                    pending={history.isFetching}
                    back={() => setCursors(values => values.slice(0, -1))}
                    forward={() => {
                      if (history.data?.nextCursor) setCursors(values => [...values, history.data.nextCursor!]);
                    }}
                  />
                </div>
              </>
            )}
          </article>
        </>
      )}

      {tab === 'assessments' && <FacultyAssessments classroomId={classroomId} roster={data} />}
      {tab === 'support' && <FacultySupport classroomId={classroomId} roster={data} />}
    </section>
  );
}
