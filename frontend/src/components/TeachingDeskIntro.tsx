import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpenCheck, ClipboardCheck, HeartHandshake } from 'lucide-react';

export default function TeachingDeskIntro({ classroomId }: { classroomId: string }) {
  const query = classroomId ? `?classroom=${encodeURIComponent(classroomId)}` : '';
  return (
    <section className="teaching-desk-intro">
      <div>
        <span className="eyebrow">YOUR TEACHING DESK</span>
        <h2>
          A clearer view.
          <br />A more useful next step.
        </h2>
        <p className="muted">
          Start with an assigned classroom. Attendance, grading and student evidence stay limited to your explicit
          subjects.
        </p>
      </div>
      <nav aria-label="Faculty teaching actions">
        <Link to={`/app/faculty/attendance${query}`}>
          <ClipboardCheck size={20} />
          <span>
            <strong>Attendance</strong>
            <small>Record an authorized session</small>
          </span>
          <ArrowUpRight size={15} style={{ marginTop: 'auto', color: 'var(--ink-faint)' }} />
        </Link>
        <Link to={`/app/faculty/assessments${query}`}>
          <BookOpenCheck size={20} />
          <span>
            <strong>Assessments &amp; grading</strong>
            <small>Work within assigned subjects</small>
          </span>
          <ArrowUpRight size={15} style={{ marginTop: 'auto', color: 'var(--ink-faint)' }} />
        </Link>
        <Link to={`/app/faculty/early-warning${query}`}>
          <HeartHandshake size={20} />
          <span>
            <strong>Academic support</strong>
            <small>See evidence before deciding</small>
          </span>
          <ArrowUpRight size={15} style={{ marginTop: 'auto', color: 'var(--ink-faint)' }} />
        </Link>
      </nav>
    </section>
  );
}
