import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Fingerprint,
  GraduationCap,
  ShieldCheck,
  Users,
  Waypoints,
} from 'lucide-react';
import { Brand } from '../components/Brand';
import { ConceptScene } from '../components/ConceptScene';
import { demoMode } from '../lib/firebase';

export default function Landing() {
  return (
    <div className="landing">
      <a className="skip-link" href="#product">
        Skip to product information
      </a>

      <header className="landing-nav">
        <Brand />
        <nav aria-label="Main navigation">
          <a href="#approach">The intelligence</a>
          <a href="#roles">Your workspace</a>
          <a href="#foundation">Trust &amp; architecture</a>
        </nav>
        <Link className="button small" to="/login">
          Enter workspace <ArrowUpRight size={15} />
        </Link>
      </header>

      <main id="product">
        <section className="hero">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38 }}
            className="hero-copy"
          >
            <span className="hero-kicker">
              <span className="status-dot" /> ACADEMIC EVIDENCE · HUMAN UNDERSTANDING
            </span>
            <h1>
              See the signals.
              <br />
              Support the <span>student.</span>
            </h1>
            <p className="hero-description">
              Attendance, assessments and academic support connected in one explainable workspace. Understand what
              changed, inspect the underlying evidence and decide what comes next.
            </p>
            <div className="hero-actions">
              <Link className="button" to="/login">
                Open command center <ArrowRight size={16} />
              </Link>
              <a className="button secondary" href="#approach">
                Explore the Digital Twin <ArrowUpRight size={15} />
              </a>
            </div>
            <div className="hero-proof">
              <span>
                <ShieldCheck size={15} /> Institution-scoped access
              </span>
              <span>
                <Fingerprint size={15} /> Evidence before inference
              </span>
            </div>
          </motion.div>
          <ConceptScene />
        </section>

        <div className="principle-strip">
          <span>TEAM ZERO RECOIL</span>
          <p>
            Predict.
            <i /> Prevent.
            <i /> Recover.
          </p>
          <span>HUMAN SUPPORT, AT THE CENTER</span>
        </div>

        <section className="approach-section" id="approach">
          <div className="section-heading">
            <div>
              <span className="eyebrow">THE ACADEMIC DIGITAL TWIN</span>
              <h2>
                A clearer picture.
                <br />
                An inspectable explanation.
              </h2>
            </div>
            <p>
              A connected evidence map, with the limits visible. No invented activity and no black-box student labels.
            </p>
          </div>

          <div className="feature-grid">
            {[
              {
                icon: Fingerprint,
                name: 'An evidence constellation',
                text: 'Explore attendance, assessment results, subjects, recorded topic evidence and voluntary goals. Each view strictly respects your authorized scope.',
              },
              {
                icon: Waypoints,
                name: 'Changes you can trace',
                text: 'Compare chronological assessment windows, inspect source references and save reproducible evidence snapshots. Stale snapshots are labeled explicitly.',
              },
              {
                icon: ShieldCheck,
                name: 'Support you can explain',
                text: 'Every observation exposes the recorded metric, configured threshold and evidence limitations. Support indices are advisory demonstration heuristics, never validated probabilities.',
              },
            ].map(({ icon: Icon, name, text }, i) => (
              <motion.article
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.28 }}
                className="feature-card"
                key={name}
              >
                <div className="feature-card-top">
                  <span className="feature-icon-box">
                    <Icon size={21} />
                  </span>
                  <span className="mono muted">0{i + 1}</span>
                </div>
                <h3>{name}</h3>
                <p>{text}</p>
              </motion.article>
            ))}
          </div>
        </section>

        <section className="approach-section" id="roles">
          <div className="section-heading">
            <div>
              <span className="eyebrow">THREE PERSPECTIVES · ONE EVIDENCE SYSTEM</span>
              <h2>A workspace designed around each role.</h2>
            </div>
          </div>

          <div className="feature-grid">
            {[
              {
                icon: GraduationCap,
                role: 'Student',
                title: 'Understand your journey',
                text: 'Your records, weighted subject performance, upcoming deadlines, personal goals and conditional attendance recovery—without private faculty notes.',
              },
              {
                icon: Users,
                role: 'Faculty',
                title: 'Turn evidence into support',
                text: 'Assigned classroom operations, attendance registration, batch grading and student evidence inspection with strict subject-level authorization.',
              },
              {
                icon: Building2,
                role: 'Administrator',
                title: 'Govern with clarity',
                text: 'Institutional directories, enrollments, measured record aggregates, versioned support policies and human-readable audit activity.',
              },
            ].map(({ icon: Icon, role, title, text }) => (
              <article className="feature-card" key={role}>
                <div className="feature-card-top">
                  <span className="feature-icon-box">
                    <Icon size={21} />
                  </span>
                  <span className="eyebrow">{role}</span>
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
                <Link className="text-link" to="/login" style={{ alignSelf: 'flex-start', paddingLeft: 0 }}>
                  Enter your workspace <ArrowUpRight size={14} />
                </Link>
              </article>
            ))}
          </div>
        </section>

        <section className="foundation-banner" id="foundation">
          <div>
            <span className="eyebrow">EXPLAINABILITY &amp; PRIVACY</span>
            <h2>
              Evidence first.
              <br />
              People decide.
            </h2>
            <p>
              AEGIS verifies identity, role and institution on the server. Academic data is accessed exclusively through
              authorized APIs. Personal goals never penalize an institutional support index, and no autonomous academic
              or external actions are enabled.
            </p>
            <Link className="button secondary small" to="/register">
              Create a Student account <ArrowRight size={15} />
            </Link>
          </div>
          <div>
            <h3>Google Cloud &amp; Firebase foundation</h3>
            <div className="architecture-flow">
              <span>React workspace</span>
              <ArrowRight size={15} style={{ color: 'var(--ink-faint)' }} />
              <span>Verified REST API</span>
              <ArrowRight size={15} style={{ color: 'var(--ink-faint)' }} />
              <span>Firebase Auth + Firestore</span>
            </div>
            <p>
              {demoMode
                ? 'This local demonstration connects to Firebase emulators. It is not a cloud production deployment.'
                : 'Firebase Authentication and Firestore are configured by the deployment operator. Cloud deployment and live integration acceptance are separate from source implementation.'}
            </p>
            <p className="muted">
              The evidence engine is deterministic. Optional AI workflows stay bounded behind explicit user actions and
              never modify official records automatically.
            </p>
          </div>
        </section>

        <section className="approach-section" style={{ paddingTop: 28, paddingBottom: 40 }}>
          <div className="panel">
            <span className="eyebrow">IMPLEMENTATION TRANSPARENCY</span>
            <p className="muted">
              Academic workspaces, evidence-linked Twin intelligence and bounded Copilot workflows are implemented in
              source. Saved evidence distributions are bounded samples, not live institutional risk censuses.
            </p>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <Brand compact />
        <span>Team Zero Recoil · Predict. Prevent. Recover.</span>
        <span>
          {demoMode ? 'LOCAL DEMO · SYNTHETIC RECORDS' : 'ACADEMIC INTELLIGENCE'} · EVIDENCE FIRST
        </span>
      </footer>
    </div>
  );
}
