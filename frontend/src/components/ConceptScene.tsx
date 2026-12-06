import { useState } from 'react';
import { Activity, Fingerprint, GraduationCap, ShieldCheck } from 'lucide-react';

export function ConceptScene() {
  const [selected, setSelected] = useState(0);
  const layers = [
    {
      icon: Activity,
      title: 'Attendance evidence',
      detail: 'Authorized class records. Transparent recovery mathematics without invented timetables.',
    },
    {
      icon: GraduationCap,
      title: 'Assessment evidence',
      detail: 'Weighted results. Chronological comparisons. Missing evidence stays explicitly visible.',
    },
    {
      icon: ShieldCheck,
      title: 'Explainable support',
      detail: 'Configurable heuristics linked directly to source records. Decisions stay with people.',
    },
  ];
  const current = layers[selected];

  return (
    <div className="concept-scene">
      <div className="concept-header">
        <span className="eyebrow">ACADEMIC EVIDENCE ARCHITECTURE</span>
        <div className="concept-window-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>

      <div className="concept-core-card">
        <span className="concept-core-badge">
          <img src="/aegis.svg" alt="AEGIS academic intelligence emblem" />
        </span>
        <div>
          <strong>Evidence → Understanding</strong>
          <small>One institution-scoped journey. Explainable signals before inference.</small>
        </div>
      </div>

      <div className="concept-controls" aria-label="Explore system evidence layers">
        {layers.map(({ icon: Icon, title }, i) => (
          <button key={title} type="button" aria-pressed={selected === i} onClick={() => setSelected(i)}>
            <Icon size={17} />
            <span>{title}</span>
          </button>
        ))}
      </div>

      <div className="concept-description" aria-live="polite">
        <Fingerprint size={18} />
        <p>{current?.detail}</p>
      </div>

      <div className="visual-caption">
        <span className="mono">AEGIS / EVIDENCE ENGINE</span>
        <span>Concept architecture · no synthetic metrics</span>
      </div>
    </div>
  );
}
