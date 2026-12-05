import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { policyResponseSchema, policyWriteSchema, type SupportPolicy } from '@aegis/shared';
import { ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, ConfirmDialog } from '../components/AcademicUI';

export default function IntelligencePolicy() {
  const { user } = useAuth(), client = useQueryClient();
  const query = useQuery({ queryKey: ['support-policy', user?.uid], queryFn: ({ signal }) => api('/intelligence/policy', policyResponseSchema, { signal }) });
  return <AcademicFrame title="Academic support policy" description="Versioned institutional thresholds, evidence requirements and transparent scoring. Administrator access only." pending={query.isPending} error={query.error} hasData={!!query.data} refreshing={query.isFetching} refresh={() => { void query.refetch(); }}>
    {query.data && <PolicyEditor key={`${query.data.configured}-${query.data.updatedAt}`} initial={query.data.policy} expectedVersion={query.data.configured ? query.data.policy.version : 0} saved={data => { client.setQueryData(['support-policy', user?.uid], data); void client.invalidateQueries({ queryKey: ['intelligence'] }); }}/>}</AcademicFrame>;
}
function PolicyEditor({ initial, expectedVersion, saved }: { initial: SupportPolicy; expectedVersion: number; saved(data: ReturnType<typeof policyResponseSchema.parse>): void }) {
  const [draft, setDraft] = useState<SupportPolicy>({ ...initial, version: expectedVersion + 1 }), [validation, setValidation] = useState('');
  const [command, setCommand] = useState<ReturnType<typeof policyWriteSchema.parse> | null>(null);
  const mutation = useMutation({ mutationFn: (input: ReturnType<typeof policyWriteSchema.parse>) => api('/admin/intelligence/policy', policyResponseSchema, { patch: input }), onSuccess: saved });
  const fields = [
    ['attendanceWarning', 'Attendance review threshold %', 0, 100], ['lowPerformance', 'Low performance threshold %', 0, 100],
    ['significantDrop', 'Significant decline (percentage points)', 0, 100], ['minimumAttendance', 'Minimum attendance observations', 1, 100],
    ['minimumGrades', 'Minimum graded results', 2, 100], ['recentWindow', 'Recent window (records)', 2, 30],
    ['historicalWindow', 'Preceding window (records)', 3, 100], ['repeatedAbsences', 'Repeated absence count', 2, 30], ['minimumGroupSize', 'Minimum aggregate group size', 5, 100],
  ] as const;
  function submit(event: FormEvent) {
    event.preventDefault();
    const result = policyWriteSchema.safeParse({ operationId: crypto.randomUUID(), expectedVersion, policy: draft });
    if (!result.success) { setValidation(result.error.issues.map(i => i.message).join('. ')); return; }
    setValidation(''); setCommand(result.data);
  }
  return <article className="panel"><div className="policy-summary"><ShieldCheck size={26}/><div><strong>{expectedVersion ? `Current stored version ${expectedVersion}` : 'Demonstration defaults · no stored institution policy'}</strong><p>Saving creates version {expectedVersion + 1}, preserves revision history and records an audit event. Categories are advisory heuristics.</p></div></div><form onSubmit={submit}><fieldset disabled={mutation.isPending || mutation.isError}><div className="academic-form-grid"><label>Policy name<input required minLength={3} maxLength={100} value={draft.name} onChange={e => setDraft(v => ({ ...v, name: e.target.value }))}/></label><label>Institutional attendance requirement % (optional)<input type="number" min="0" max="100" placeholder="Not configured" value={draft.attendanceRequirement ?? ''} onChange={e => setDraft(v => ({ ...v, attendanceRequirement: e.target.value === '' ? null : Number(e.target.value) }))}/></label>{fields.map(([key, label, min, max]) => <label key={key}>{label}<input required type="number" min={min} max={max} step="1" value={draft[key]} onChange={e => setDraft(v => ({ ...v, [key]: Number(e.target.value) }))}/></label>)}</div><h2>Support component weights</h2><p>All weights must sum to 1. Personal goals never contribute.</p><div className="academic-form-grid">{(['attendance', 'performance', 'completion'] as const).map(key => <label key={key}>{key} weight<input required type="number" min="0" max="1" step="0.01" value={draft.weights[key]} onChange={e => setDraft(v => ({ ...v, weights: { ...v.weights, [key]: Number(e.target.value) } }))}/></label>)}</div><h2>Category boundaries</h2><div className="academic-form-grid">{(['watch', 'elevated', 'priority'] as const).map(key => <label key={key}>{key} minimum index<input required type="number" min="0" max="100" value={draft.boundaries[key]} onChange={e => setDraft(v => ({ ...v, boundaries: { ...v.boundaries, [key]: Number(e.target.value) } }))}/></label>)}</div><button className="button">Review policy revision</button></fieldset></form>{validation && <p role="alert" className="inline-error">{validation}</p>}{mutation.isError && <p role="alert" className="inline-error">{mutation.error.message}<button className="text-link" onClick={() => { if (mutation.variables) mutation.mutate(mutation.variables); }}>Retry same operation</button><button className="text-link" onClick={() => mutation.reset()}>Return to editing</button></p>}{command && !mutation.isError && <ConfirmDialog title="Publish support policy revision?" pending={mutation.isPending} cancel={() => setCommand(null)} confirm={() => mutation.mutate(command)}><p>New snapshots will use these thresholds. Saved snapshots from previous policy versions become stale; official academic records are unchanged.</p></ConfirmDialog>}</article>;
}
