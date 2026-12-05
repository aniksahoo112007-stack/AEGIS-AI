import { useState } from 'react';
import { Activity, Fingerprint, GraduationCap, ShieldCheck } from 'lucide-react';
export function ConceptScene() {
  const [selected, setSelected] = useState(0);
  const layers = [
    { icon: Activity, title: 'Attendance evidence', detail: 'Authorized class records. Transparent recovery mathematics.' },
    { icon: GraduationCap, title: 'Assessment evidence', detail: 'Weighted results. Chronological comparisons. Missing evidence stays visible.' },
    { icon: ShieldCheck, title: 'Explainable support', detail: 'Configurable heuristics linked to evidence. Decisions stay with people.' },
  ];
  const current = layers[selected];
  return <div className="hero-visual concept-scene"><div className="visual-grid"/><div className="orbit orbit-1"/><div className="orbit orbit-2"/><div className="orbit orbit-3"/><div className="twin-core"><img src="/aegis.svg" alt="AEGIS academic intelligence emblem"/><span>EVIDENCE → UNDERSTANDING</span><small>One journey. A clearer picture.</small></div><div className="concept-controls" aria-label="Explore system evidence layers">{layers.map(({ icon: Icon, title }, i) => <button key={title} aria-pressed={selected === i} onClick={() => setSelected(i)}><Icon size={16}/><span>{title}</span></button>)}</div><div className="concept-description" aria-live="polite"><Fingerprint size={17}/><p>{current?.detail}</p></div><div className="visual-caption"><span className="mono">AEGIS / EVIDENCE ARCHITECTURE</span><span>Concept illustration · no student metrics</span></div></div>;
}
