import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Building2, GraduationCap, Layers, Users } from 'lucide-react';

export default function InstitutionSetupJourney({
  counts,
}: {
  counts: { departments: number; classrooms: number; subjects: number; faculty: number; activeStudents: number };
}) {
  const steps = [
    {
      route: 'departments',
      label: 'Departments',
      description: 'Organize academic teams',
      count: counts.departments,
      icon: Building2,
    },
    {
      route: 'classrooms',
      label: 'Classrooms',
      description: 'Connect cohorts and faculty',
      count: counts.classrooms,
      icon: Layers,
    },
    {
      route: 'subjects',
      label: 'Subjects',
      description: 'Define explicit teaching access',
      count: counts.subjects,
      icon: BookOpen,
    },
    {
      route: 'faculty',
      label: 'Faculty',
      description: 'Create trusted teaching accounts',
      count: counts.faculty,
      icon: Users,
    },
    {
      route: 'students',
      label: 'Students',
      description: 'Welcome your learning community',
      count: counts.activeStudents,
      icon: GraduationCap,
    },
  ];

  return (
    <section className="institution-journey" aria-label="Institution management entry points">
      <div className="journey-heading">
        <span className="eyebrow">A CONNECTED ACADEMIC COMMUNITY</span>
        <h2>Build the connections that matter.</h2>
        <p>One institution. Shared records. Explicit teaching permissions.</p>
      </div>
      <nav>
        {steps.map(({ route, label, description, count, icon: Icon }) => (
          <Link key={route} to={`/app/administrator/${route}`} className="journey-step">
            <div className="journey-step-top">
              <span className="journey-icon">
                <Icon size={18} />
              </span>
              <ArrowUpRight size={15} />
            </div>
            <div>
              <strong>{label}</strong>
              <small>{description}</small>
            </div>
            <span className="journey-count">
              {count}
              <small>active records</small>
            </span>
          </Link>
        ))}
      </nav>
      <div className="journey-footer">
        <Link to="/app/administrator/enrollments">
          Manage enrollment and named rosters <ArrowUpRight size={14} />
        </Link>
        <Link to="/app/administrator/system">
          Institution settings <ArrowUpRight size={14} />
        </Link>
      </div>
    </section>
  );
}
