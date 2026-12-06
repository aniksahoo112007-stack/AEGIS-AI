import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  academicOverviewSchema,
  attendanceMetrics,
  goalInputSchema,
  recoverAttendance,
  writeResultSchema,
  type AcademicOverview,
  type GoalInput,
} from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, EvidenceChart, Metrics, RecordTable, percent } from '../components/AcademicUI';
import { StatusBadge } from '../components/ui/StatusBadge';
import { StudentBrief } from '../components/StudentBrief';
import { EvidenceLine } from '../components/IntelligenceVisuals';

export type StudentView = 'overview' | 'subjects' | 'attendance' | 'assessments' | 'goals';
const titles: Record<StudentView, string> = {
  overview: 'Your academic command center',
  subjects: 'Subject intelligence',
  attendance: 'Attendance & recovery',
  assessments: 'Assessment center',
  goals: 'Your academic goals',
};

export function StudentCenter({ view = 'overview' }: { view?: StudentView }) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['academics', user?.uid],
    queryFn: ({ signal }) => api('/student/academics', academicOverviewSchema, { signal }),
    enabled: !!user,
  });
  const data = query.data;

  return (
    <AcademicFrame
      eyebrow="STUDENT ACADEMIC WORKSPACE"
      title={titles[view]}
      description="Your records, your evidence, your next practical step."
      pending={query.isPending}
      refreshing={query.isFetching}
      error={query.error}
      hasData={!!data}
      refresh={() => {
        void query.refetch();
      }}
    >
      {data && (
        <>
          {data.truncated && (
            <p role="alert" className="inline-error">
              This evidence window is incomplete. Metrics below describe the displayed records and are not full-history
              totals.
            </p>
          )}
          {view === 'overview' && <StudentBrief data={data} />}
          {view === 'attendance' && (
            <Metrics
              items={[
                {
                  title: 'Recorded attendance',
                  value: percent(data.attendance.percentage),
                  detail: `${data.attendance.present} present / ${data.attendance.conducted} conducted; ${data.attendance.excused} excused excluded`,
                },
                {
                  title: 'Assessment completion',
                  value: percent(data.completion.percentage),
                  detail: `${data.completion.completed} submitted or graded / ${data.completion.total} published or closed`,
                },
                {
                  title: 'Connected subjects',
                  value: data.subjects.length,
                  detail: 'From active classroom enrollments',
                },
                {
                  title: 'Personal goals',
                  value: data.goals.filter(goal => goal.status === 'active').length,
                  detail: 'Independent of official academic records',
                },
              ]}
            />
          )}
          {view === 'subjects' && <SubjectDetails data={data} />}
          {view === 'attendance' && (
            <>
              <AttendanceRecovery data={data} />
              <AttendanceHistory data={data} />
            </>
          )}
          {view === 'assessments' && <Assessments data={data} />}
          {view === 'goals' && <Goals data={data} />}
          <p className="academic-freshness">
            Calculated within active classroom enrollments and active subjects. Cross-user changes appear after Refresh
            records.
          </p>
        </>
      )}
    </AcademicFrame>
  );
}

function SubjectDetails({ data }: { data: AcademicOverview }) {
  const rows = data.subjects.map(subject => {
    const records = data.results.filter(result => result.subjectId === subject.id && result.status === 'graded');
    const marks = records.reduce((sum, record) => sum + record.score, 0);
    const maximum = records.reduce((sum, record) => sum + record.maxScore, 0);
    return { subject, records, marks, maximum, percentage: maximum ? (marks / maximum) * 100 : null };
  });

  return (
    <section className="academic-grid">
      <EvidenceChart
        title="Subject performance"
        data={rows.flatMap(row => (row.percentage === null ? [] : [{ name: row.subject.name, percentage: row.percentage }]))}
      />
      <article className="panel">
        <h2>Enrolled subjects</h2>
        {!rows.length && <p className="academic-empty">No active subjects are connected to your enrollment.</p>}
        {rows.map(row => (
          <details className="academic-subject" key={row.subject.id}>
            <summary>
              <span>
                {row.subject.name} <span className="code-chip" style={{ marginLeft: 6 }}>{row.subject.code}</span>
              </span>
              <strong>{percent(row.percentage)}</strong>
            </summary>
            <p className="muted" style={{ marginBottom: 6 }}>
              Attendance: {percent(attendanceMetrics(data.attendanceRecords.filter(record => record.subjectId === row.subject.id)).percentage)}. Marks:{' '}
              {row.maximum ? `${row.marks} / ${row.maximum}` : 'Not recorded'}.
            </p>
            <p className="muted" style={{ marginBottom: 10 }}>
              Assigned faculty:{' '}
              {row.subject.facultyIds
                .map(id => data.faculty.find(person => person.id === id)?.displayName ?? id)
                .join(', ') || 'Not recorded'}
              . {row.records.length} graded assessments.
            </p>
            <RecordTable
              caption="Recorded assessment history"
              columns={['Recorded date', 'Marks']}
              rows={[...row.records]
                .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
                .map(result => ({
                  key: result.id,
                  cells: [new Date(result.updatedAt).toLocaleDateString(), `${result.score} / ${result.maxScore}`],
                }))}
            />
            <p className="muted" style={{ marginTop: 8 }}>
              Subject targets are personal goals; they do not change official marks.
            </p>
          </details>
        ))}
      </article>
    </section>
  );
}

function AttendanceHistory({ data }: { data: AcademicOverview }) {
  const months = [...new Set(data.attendanceRecords.map(record => record.date.slice(0, 7)))].sort();
  return (
    <section className="academic-grid">
      <EvidenceChart
        title="Monthly attendance"
        data={months.flatMap(month => {
          const value = attendanceMetrics(data.attendanceRecords.filter(record => record.date.startsWith(month))).percentage;
          return value === null ? [] : [{ name: month, percentage: value }];
        })}
      />
      <article className="panel directory-panel">
        <div className="directory-bar">
          <h2 style={{ fontSize: 16 }}>Attendance history</h2>
        </div>
        <RecordTable
          caption="Date-wise recorded attendance"
          columns={['Date', 'Subject', 'Status']}
          rows={[...data.attendanceRecords]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map(record => ({
              key: record.id,
              cells: [
                <span className="mono">{record.date}</span>,
                data.subjects.find(subject => subject.id === record.subjectId)?.name ?? record.subjectId,
                <StatusBadge value={record.status} />,
              ],
            }))}
        />
      </article>
    </section>
  );
}

export function RecoveryCalculator({ attended, conducted }: { attended: number; conducted: number }) {
  const [target, setTarget] = useState('80');
  const [remaining, setRemaining] = useState('');
  const [commitment, setCommitment] = useState('100');

  let result: ReturnType<typeof recoverAttendance> | undefined;
  let error = '';
  try {
    result = recoverAttendance({
      attended,
      conducted,
      target: Number(target),
      remaining: remaining === '' ? null : Number(remaining),
      commitment: Number(commitment),
    });
  } catch {
    error = 'Enter a target above 0 and at most 100, a whole non-negative class count and a commitment from 0 to 100.';
  }

  const count = Number(remaining);
  const steps =
    !error && remaining !== ''
      ? [...new Set(Array.from({ length: Math.min(40, count) + 1 }, (_, i) => Math.round((i * count) / (Math.min(40, count) || 1))))]
      : [];
  const points = steps.flatMap(classes => {
    const value =
      conducted + classes
        ? ((attended + Math.floor((classes * Number(commitment)) / 100)) / (conducted + classes)) * 100
        : null;
    return value === null ? [] : [{ label: `${classes} future classes`, value }];
  });

  return (
    <article className="panel recovery-workspace">
      <span className="eyebrow">CONDITIONAL ACADEMIC SIMULATION</span>
      <h2>Attendance recovery calculator</h2>
      <p>
        Starting evidence: {attended} attended of {conducted} conducted. No future schedule is connected; entered future
        classes are a hypothetical simulation.
      </p>
      <p className="muted">
        The editable target starts at an example 80%; it is a personal simulation target, not an institutional
        attendance requirement.
      </p>
      <div className="academic-form-grid">
        <label>
          Target percentage
          <input type="number" min="1" max="100" value={target} onChange={event => setTarget(event.target.value)} />
        </label>
        <label>
          Hypothetical remaining classes
          <input
            type="number"
            min="0"
            max="1000000"
            step="1"
            placeholder="Unknown"
            value={remaining}
            onChange={event => setRemaining(event.target.value)}
          />
        </label>
        <label>
          Future attendance commitment %
          <input
            type="number"
            min="0"
            max="100"
            value={commitment}
            onChange={event => setCommitment(event.target.value)}
          />
        </label>
        <label>
          Adjust hypothetical commitment
          <input
            aria-label="Adjust hypothetical commitment"
            type="range"
            min="0"
            max="100"
            step="1"
            value={commitment}
            onChange={event => setCommitment(event.target.value)}
          />
        </label>
      </div>
      {error ? (
        <p role="alert" className="inline-error">
          {error}
        </p>
      ) : (
        result && (
          <>
            <div className="academic-calculation" aria-live="polite">
              <strong>
                {result.impossible
                  ? 'Target mathematically unreachable under these assumptions'
                  : result.requiredConsecutive === 0
                    ? 'Current recorded attendance meets the target'
                    : `${result.requiredConsecutive} consecutive attended classes needed`}
              </strong>
              <p>
                Current: {conducted ? percent((attended / conducted) * 100) : 'No conducted classes'}. Personal
                simulation target: {target}%.
              </p>
              <p>
                Conditional projection: {percent(result.projected)}. Best possible with entered classes:{' '}
                {percent(result.maximum)}.
              </p>
              {result.impossible && result.requiredConsecutive !== null && (
                <p>
                  Assuming additional future classes were available: {result.requiredConsecutive} consecutive attended
                  classes would reach the target.
                </p>
              )}
              {result.requiredConsecutive === null && (
                <p>A 100% cumulative target cannot be recovered after a recorded absence in a finite number of classes.</p>
              )}
              <small>
                {remaining === ''
                  ? 'Future schedule unknown. Consecutive-class calculation assumes unlimited future classes.'
                  : 'Expected attended classes are rounded down to whole sessions.'}{' '}
                Academic outcomes are not guaranteed.
              </small>
            </div>
            <EvidenceLine title="Conditional attendance projection" hypothetical points={points} />
            <p className="muted">
              Dashed line: hypothetical cumulative attendance at your selected commitment. The chart shows no invented
              timetable or predicted attendance.
            </p>
          </>
        )
      )}
    </article>
  );
}

function AttendanceRecovery({ data }: { data: AcademicOverview }) {
  const [subjectId, setSubjectId] = useState('');
  const metrics = subjectId
    ? attendanceMetrics(data.attendanceRecords.filter(r => r.subjectId === subjectId))
    : data.attendance;

  return (
    <>
      <article className="panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">SUBJECT ATTENDANCE</span>
            <h2>Breakdown by subject</h2>
          </div>
          <label style={{ minWidth: 220 }}>
            Recovery subject scope
            <select value={subjectId} onChange={e => setSubjectId(e.target.value)}>
              <option value="">All enrolled subjects</option>
              {data.subjects.map(subject => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="subject-bars">
          {data.subjects.map(subject => {
            const value = attendanceMetrics(data.attendanceRecords.filter(r => r.subjectId === subject.id));
            return (
              <div key={subject.id}>
                <div className="subject-bar-label">
                  <strong>{subject.name}</strong>
                  <span>{percent(value.percentage)}</span>
                </div>
                {value.percentage !== null && (
                  <progress aria-label={`${subject.name} attendance`} value={value.percentage} max={100} />
                )}
                <small className="muted">
                  {value.present}/{value.conducted} conducted · {value.excused} excused excluded
                </small>
              </div>
            );
          })}
        </div>
      </article>
      <RecoveryCalculator key={subjectId} attended={metrics.present} conducted={metrics.conducted} />
    </>
  );
}

function Assessments({ data }: { data: AcademicOverview }) {
  const [subject, setSubject] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.assessments
    .map(assessment => {
      const result = data.results.find(record => record.assessmentId === assessment.id);
      const state =
        result?.status === 'graded'
          ? 'Completed'
          : result
            ? 'Submitted'
            : Date.parse(assessment.dueAt) < Date.now()
              ? 'Missed'
              : 'Upcoming';
      return { assessment, result, state };
    })
    .filter(row => (!subject || row.assessment.subjectId === subject) && (!status || row.state === status));

  return (
    <article className="panel directory-panel">
      <div className="directory-bar">
        <h2 style={{ fontSize: 16 }}>Assessment evidence</h2>
        <div className="academic-toolbar">
          <select
            aria-label="Subject filter"
            className="filter-select-inline"
            value={subject}
            onChange={event => setSubject(event.target.value)}
          >
            <option value="">All subjects</option>
            {data.subjects.map(row => (
              <option value={row.id} key={row.id}>
                {row.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Status filter"
            className="filter-select-inline"
            value={status}
            onChange={event => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {['Upcoming', 'Completed', 'Submitted', 'Missed'].map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </div>
      </div>
      <RecordTable
        caption="Published assessments and your results"
        columns={['Assessment', 'Deadline', 'Status', 'Marks', 'Feedback']}
        rows={rows.map(({ assessment, result, state }) => ({
          key: assessment.id,
          cells: [
            <strong>{assessment.title}</strong>,
            <span className="mono" style={{ fontSize: 12 }}>
              {new Date(assessment.dueAt).toLocaleString()}
            </span>,
            <StatusBadge value={state} />,
            result?.status === 'graded' ? `${result.score} / ${result.maxScore}` : 'Not graded',
            result?.feedback ?? 'No recorded feedback',
          ],
        }))}
      />
      <div className="directory-footer">
        <span>
          Missed means the recorded deadline passed without an attempt in this evidence window. Marks and official
          completion records are read-only.
        </span>
      </div>
    </article>
  );
}

function Goals({ data }: { data: AcademicOverview }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [editing, setEditing] = useState<AcademicOverview['goals'][number] | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<GoalInput['kind']>('study');
  const [target, setTarget] = useState('10');
  const [progress, setProgress] = useState('0');
  const [targetDate, setTargetDate] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [validation, setValidation] = useState('');

  const mutation = useMutation({
    mutationFn: (input: { id: string; operationId: string; expectedRevision?: number; goal: GoalInput }) =>
      api(`/student/goals/${input.id}`, writeResultSchema, {
        patch: { operationId: input.operationId, expectedRevision: input.expectedRevision, goal: input.goal },
      }),
    onSuccess: async () => {
      setEditing(null);
      setTitle('');
      setProgress('0');
      await client.invalidateQueries({ queryKey: ['academics', user?.uid] });
      await client.invalidateQueries({ queryKey: ['intelligence', user?.uid] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = goalInputSchema.safeParse({
      title,
      kind,
      target: Number(target),
      progress: Number(progress),
      subjectId: subjectId || null,
      targetDate: targetDate || null,
      status: editing?.status ?? 'active',
    });
    if (!parsed.success) {
      setValidation(parsed.error.issues.map(issue => issue.message).join('. '));
      return;
    }
    setValidation('');
    mutation.mutate({
      id: editing?.id ?? crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      expectedRevision: editing?.revision,
      goal: parsed.data,
    });
  }

  return (
    <section className="academic-grid">
      <article className="panel">
        <h2>{editing ? 'Edit personal goal' : 'Create a personal goal'}</h2>
        <form onSubmit={submit}>
          <fieldset
            disabled={mutation.isPending || mutation.isError}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div className="academic-form-grid">
              <label>
                Goal title
                <input required minLength={2} maxLength={160} value={title} onChange={event => setTitle(event.target.value)} />
              </label>
              <label>
                Goal type
                <select
                  value={kind}
                  onChange={event => {
                    const parsed = goalInputSchema.shape.kind.safeParse(event.target.value);
                    if (parsed.success) setKind(parsed.data);
                  }}
                >
                  <option value="study">Personal study target</option>
                  <option value="attendance">Attendance target</option>
                  <option value="subject">Subject target</option>
                </select>
              </label>
              <label>
                Subject
                <select value={subjectId} onChange={event => setSubjectId(event.target.value)}>
                  <option value="">No subject</option>
                  {data.subjects.map(row => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Target
                <input required type="number" min="0.01" step="any" value={target} onChange={event => setTarget(event.target.value)} />
              </label>
              <label>
                Self-recorded progress
                <input type="number" min="0" step="any" value={progress} onChange={event => setProgress(event.target.value)} />
              </label>
              <label>
                Target date (optional)
                <input type="date" value={targetDate} onChange={event => setTargetDate(event.target.value)} />
              </label>
            </div>
            <div className="academic-toolbar">
              <button className="button">{mutation.isPending ? 'Saving…' : 'Save goal'}</button>
              {editing && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setEditing(null);
                    setTitle('');
                  }}
                >
                  Cancel editing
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
        {mutation.isError && (
          <div role="alert" className="inline-error">
            {mutation.error.message}
            <div className="academic-toolbar">
              <button
                onClick={() => {
                  if (mutation.variables) mutation.mutate(mutation.variables);
                }}
                className="button small"
              >
                Retry saved operation
              </button>
              <button
                onClick={() => {
                  mutation.reset();
                  void client.invalidateQueries({ queryKey: ['academics', user?.uid] });
                }}
                className="button secondary small"
              >
                Refresh before editing
              </button>
            </div>
          </div>
        )}
        {mutation.isSuccess && (
          <p role="status" className="inline-success">
            Goal saved.
          </p>
        )}
      </article>

      <article className="panel directory-panel">
        <div className="directory-bar">
          <h2 style={{ fontSize: 16 }}>Your goals</h2>
        </div>
        <RecordTable
          caption="Personal goals, separate from official academic records"
          columns={['Goal', 'Progress', 'Target date', 'Status', 'Actions']}
          rows={data.goals
            .filter(goal => goal.status !== 'archived')
            .map(goal => ({
              key: goal.id,
              cells: [
                <strong>{goal.title}</strong>,
                <div style={{ minWidth: 120 }}>
                  <progress aria-label={`${goal.title} progress`} value={goal.progress} max={goal.target} />
                  <small className="muted">
                    {goal.progress} / {goal.target} (self-recorded)
                  </small>
                </div>,
                goal.targetDate ?? 'No date',
                <StatusBadge value={goal.status} />,
                <div className="row-actions">
                  <button
                    type="button"
                    disabled={mutation.isPending || mutation.isError}
                    className="text-link"
                    onClick={() => {
                      setEditing(goal);
                      setTitle(goal.title);
                      setKind(goal.kind);
                      setTarget(String(goal.target));
                      setProgress(String(goal.progress));
                      setSubjectId(goal.subjectId ?? '');
                      setTargetDate(goal.targetDate ?? '');
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={mutation.isPending || mutation.isError || goal.status === 'completed'}
                    className="text-link"
                    onClick={() =>
                      mutation.mutate({
                        id: goal.id,
                        operationId: crypto.randomUUID(),
                        expectedRevision: goal.revision,
                        goal: {
                          title: goal.title,
                          kind: goal.kind,
                          subjectId: goal.subjectId,
                          target: goal.target,
                          progress: goal.target,
                          targetDate: goal.targetDate,
                          status: 'completed',
                        },
                      })
                    }
                  >
                    Complete
                  </button>
                </div>,
              ],
            }))}
        />
      </article>
    </section>
  );
}
