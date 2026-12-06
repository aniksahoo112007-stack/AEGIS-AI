type BadgeTone = 'emerald' | 'indigo' | 'teal' | 'amber' | 'crimson' | 'neutral';

const toneMap: Record<string, BadgeTone> = {
  active: 'emerald',
  completed: 'emerald',
  ready: 'emerald',
  present: 'emerald',
  graded: 'emerald',
  student: 'indigo',
  faculty: 'teal',
  administrator: 'indigo',
  submitted: 'indigo',
  upcoming: 'teal',
  attention: 'amber',
  setup_required: 'amber',
  insufficient_data: 'amber',
  multiple_factors: 'crimson',
  suspended: 'crimson',
  missed: 'crimson',
  absent: 'crimson',
  archived: 'neutral',
  withdrawn: 'neutral',
  no_observation: 'neutral',
};

export function StatusBadge({ value, label, tone }: { value: string; label?: string; tone?: BadgeTone }) {
  const key = value.toLowerCase().replace(/\s+/g, '_');
  const resolved = tone ?? toneMap[key] ?? 'neutral';
  return (
    <span className={`status-badge tone-${resolved}`}>
      {label ?? value.replaceAll('_', ' ')}
    </span>
  );
}
