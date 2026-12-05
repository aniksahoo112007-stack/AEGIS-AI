import { useId } from 'react';
import { RecordTable, percent } from './AcademicUI';

/** SVG plots expose the exact plotted values in a table and use a fixed 0–100 scale. */
export function EvidenceLine({ title, points, hypothetical = false }: { title: string; points: { label: string; value: number; at?: string }[]; hypothetical?: boolean }) {
  const id = useId(), width = 640, height = 220, left = 44, right = 620, top = 18, bottom = 176;
  const times = points.map((p, i) => p.at ? Date.parse(p.at) : i), minimum = Math.min(...times), maximum = Math.max(...times);
  const x = (i: number) => left + ((times[i] ?? minimum) - minimum) / (maximum - minimum || 1) * (right - left);
  const y = (value: number) => bottom - value / 100 * (bottom - top);
  return <section className="evidence-plot"><h3>{title}</h3>{!points.length ? <p className="academic-empty">No measured history is available.</p> : <><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-title ${id}-description`}><title id={`${id}-title`}>{title}</title><desc id={`${id}-description`}>{hypothetical ? 'Conditional hypothetical future attendance, not a prediction. ' : 'Recorded evidence. '}{points.map(p => `${p.label}: ${p.value.toFixed(1)}%`).join('; ')}</desc>{[0, 25, 50, 75, 100].map(value => <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} className="chart-grid"/><text x={left - 8} y={y(value) + 4} textAnchor="end">{value}%</text></g>)}<polyline className={`evidence-line ${hypothetical ? 'hypothetical-line' : ''}`} points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}/>{points.map((point, i) => <circle key={`${point.label}-${i}`} cx={x(i)} cy={y(point.value)} r="4" className="chart-point"><title>{point.label}: {point.value.toFixed(1)}%</title></circle>)}<text x={left} y="202">{points[0]?.label}</text><text x={right} y="202" textAnchor="end">{points.at(-1)?.label}</text></svg><details><summary>View exact chart values</summary><RecordTable caption={title} columns={[hypothetical ? 'Hypothetical schedule' : 'Academic evidence', 'Percentage']} rows={points.map((p, i) => ({ key: String(i), cells: [p.label, percent(p.value)] }))}/></details></>}</section>;
}

export function ProgressRing({ value, label }: { value: number | null; label: string }) {
  const circumference = 2 * Math.PI * 44;
  return <div className="progress-ring"><svg viewBox="0 0 104 104" aria-hidden="true"><circle cx="52" cy="52" r="44" className="ring-track"/><circle cx="52" cy="52" r="44" className="ring-fill" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - (value ?? 0) / 100)}/></svg><div><strong>{value === null ? '—' : `${value.toFixed(1)}%`}</strong><small>{label}</small></div></div>;
}
