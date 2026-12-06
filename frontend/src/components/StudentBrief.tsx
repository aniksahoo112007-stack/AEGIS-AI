import { Link } from 'react-router-dom';
import { ArrowUpRight, Fingerprint, TrendingUp } from 'lucide-react';
import type { AcademicOverview } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { ProgressRing } from './IntelligenceVisuals';
import { percent } from './AcademicUI';
import { StatusBadge } from './ui/StatusBadge';

export function StudentBrief({ data }: { data: AcademicOverview }) {
  const { me } = useAuth();
  const due = data.assessments
    .filter(a => Date.parse(a.dueAt) >= Date.now() && !data.results.some(r => r.assessmentId === a.id))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  const events = [
    ...data.attendanceRecords.map(r => ({
      id: r.id,
      at: r.date,
      kind: r.status,
      description: `${data.subjects.find(s => s.id === r.subjectId)?.name ?? r.subjectId}: ${r.status}`,
    })),
    ...data.results.map(r => ({
      id: r.id,
      at: r.updatedAt,
      kind: r.status,
      description: `${data.assessments.find(a => a.id === r.assessmentId)?.title ?? 'Assessment'}: ${r.status === 'graded' ? `${r.score}/${r.maxScore}` : 'Submitted; awaiting grading'}`,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);

  return (
    <>
      <section className="student-hero">
        <ProgressRing value={data.attendance.percentage} label="Recorded attendance" />

        <div className="student-hero-copy">
          <span className="eyebrow">YOUR EVIDENCE, CONNECTED</span>
          <h2>Hello, {me?.profile.displayName.split(' ')[0] ?? 'student'}.</h2>
          <p className="muted">
            {data.subjects.length} connected subjects · {data.completion.completed} submitted or graded assessments ·{' '}
            {data.goals.filter(g => g.status === 'active').length} active personal goals. Start with the evidence;
            choose your next practical step.
          </p>
          <div className="student-actions">
            <Link className="button small" to="/app/student/twin">
              <Fingerprint size={15} /> Open your Digital Twin
            </Link>
            <Link className="button secondary small" to="/app/student/predictive">
              <TrendingUp size={14} /> What-if Lab
            </Link>
            <Link className="button secondary small" to="/app/student/attendance">
              Explore recovery <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>

        <aside className="student-day-focus">
          <span className="eyebrow">YOUR NEXT OPEN DEADLINE</span>
          <strong>{due[0]?.title ?? 'A little room to plan'}</strong>
          <p>
            {due[0]
              ? new Date(due[0].dueAt).toLocaleString()
              : 'No upcoming uncompleted deadline is recorded. Explore your planning and learning space at your own pace.'}
          </p>
          <Link
            className="text-link"
            style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
            to={due[0] ? '/app/student/assessments' : '/app/student/learning'}
          >
            {due[0] ? 'Open assessments' : 'Open Practice & Learning'} <ArrowUpRight size={14} />
          </Link>
        </aside>
      </section>

      <section className="academic-grid">
        <article className="panel">
          <div className="panel-header">
            <div>
              <span className="eyebrow">ENROLLED COURSES</span>
              <h2>Subject performance</h2>
            </div>
            <span className="code-chip">{data.subjects.length} subjects</span>
          </div>

          <div className="subject-bars">
            {data.subjects.map(s => {
              const rows = data.results.filter(r => r.subjectId === s.id && r.status === 'graded');
              const max = rows.reduce((n, r) => n + r.maxScore, 0);
              const value = max ? (rows.reduce((n, r) => n + r.score, 0) / max) * 100 : null;
              return (
                <div key={s.id}>
                  <div className="subject-bar-label">
                    <strong>{s.name}</strong>
                    <span>{percent(value)}</span>
                  </div>
                  {value !== null && <progress aria-label={`${s.name} weighted marks`} value={value} max={100} />}
                  <small className="muted">{rows.length} graded results · earned marks / maximum marks</small>
                </div>
              );
            })}
            {!data.subjects.length && <p className="muted">No active subjects are connected.</p>}
          </div>

          <div className="academic-toolbar" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
            <Link className="text-link" to="/app/student/copilot?workflow=evidence_review">
              Explain my academic performance <ArrowUpRight size={13} />
            </Link>
            <Link className="text-link" to="/app/student/copilot?workflow=practice">
              Create a practice assessment <ArrowUpRight size={13} />
            </Link>
          </div>
          <p className="muted">Choose a request in Copilot before starting AI assistance.</p>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <span className="eyebrow">DEADLINES &amp; PERSONAL PLAN</span>
              <h2>Upcoming academic obligations</h2>
            </div>
          </div>

          {due.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {due.slice(0, 6).map(a => (
                <div className="inspector-row" key={a.id}>
                  <strong>{a.title}</strong>
                  <span className="mono" style={{ fontSize: 12 }}>
                    {new Date(a.dueAt).toLocaleString()}
                  </span>
                  <small>{data.subjects.find(s => s.id === a.subjectId)?.name ?? a.subjectId}</small>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">No upcoming published deadlines are recorded in this evidence window.</p>
          )}

          <h3>Personal goal progress</h3>
          {data.goals
            .filter(g => g.status === 'active')
            .slice(0, 3)
            .map(g => (
              <div className="inspector-row" key={g.id}>
                <span>{g.title}</span>
                <strong>
                  {g.progress}/{g.target}
                </strong>
              </div>
            ))}
          {!data.goals.some(g => g.status === 'active') && (
            <Link className="text-link" to="/app/student/goals" style={{ alignSelf: 'flex-start', paddingLeft: 0 }}>
              Set a voluntary personal goal <ArrowUpRight size={14} />
            </Link>
          )}
        </article>
      </section>

      <article className="panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">CHRONOLOGICAL EVIDENCE</span>
            <h2>Recent recorded academic activity</h2>
          </div>
        </div>
        {events.length ? (
          <ol className="activity-timeline">
            {events.map(e => (
              <li key={e.id}>
                <div className="academic-toolbar" style={{ gap: 8 }}>
                  <time dateTime={e.at}>{new Date(e.at).toLocaleDateString()}</time>
                  <StatusBadge value={e.kind} />
                </div>
                <p>{e.description}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">No attendance or assessment activity is recorded yet.</p>
        )}
        <p className="muted">
          Attendance uses class dates; assessment activity uses recorded update timestamps. Support observations and
          evidence limitations are available in your Digital Twin.
        </p>
      </article>
    </>
  );
}
