import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { marksWriteSchema, writeResultSchema, type facultyAssessmentsSchema, type rosterSchema } from '@aegis/shared';
import type { z } from 'zod';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { ConfirmDialog, RecordTable } from './AcademicUI';
import { useToast } from './Toasts';
type Data = z.infer<typeof facultyAssessmentsSchema>;
export default function BatchGrading({ assessment, roster, results, disabled }: { assessment: Data['assessments'][number]; roster: z.infer<typeof rosterSchema>; results: Data['results']; disabled: boolean }) {
  const { user } = useAuth(), client = useQueryClient(), notify = useToast();
  const [drafts, setDrafts] = useState<Record<string, { score: string; feedback: string }>>({}), [reason, setReason] = useState(''), [validation, setValidation] = useState(''), [command, setCommand] = useState<z.infer<typeof marksWriteSchema> | null>(null);
  const mutation = useMutation({ mutationFn: (input: z.infer<typeof marksWriteSchema>) => api('/faculty/assessment-results', writeResultSchema, { patch: input }), onSuccess: async () => {
    await Promise.all([client.invalidateQueries({ queryKey: ['faculty', user?.uid, 'assessments', assessment.classroomId] }), client.invalidateQueries({ queryKey: ['faculty', user?.uid, 'intelligence', assessment.classroomId] }), client.invalidateQueries({ queryKey: ['intelligence', user?.uid, assessment.classroomId] })]);
    setDrafts({}); setReason(''); setCommand(null); notify('Official marks saved.');
  }, onError: () => setCommand(null) });
  function update(studentId: string, field: 'score' | 'feedback', value: string) {
    const previous = results.find(r => r.assessmentId === assessment.id && r.studentId === studentId);
    setDrafts(rows => ({ ...rows, [studentId]: { score: rows[studentId]?.score ?? (previous ? String(previous.score) : ''), feedback: rows[studentId]?.feedback ?? previous?.feedback ?? '', [field]: value } }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const result = marksWriteSchema.safeParse({ operationId: crypto.randomUUID(), assessmentId: assessment.id, reason: reason || undefined,
      records: Object.entries(drafts).filter(([, value]) => value.score !== '').map(([studentId, value]) => ({ studentId, score: Number(value.score), feedback: value.feedback, expectedRevision: results.find(r => r.assessmentId === assessment.id && r.studentId === studentId)?.revision })),
    });
    if (!result.success || result.data.records.some(r => r.score > assessment.maxScore)) { setValidation(result.success ? `Marks must be between 0 and ${assessment.maxScore}.` : result.error.issues.map(i => i.message).join('. ')); return; }
    if (result.data.records.some(r => r.expectedRevision !== undefined) && reason.trim().length < 5) { setValidation('Corrections require a reason of at least five characters.'); return; }
    setValidation(''); setCommand(result.data);
  }
  function nextGrade(event: KeyboardEvent<HTMLInputElement>) {
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const controls = [...(event.currentTarget.form?.querySelectorAll<HTMLInputElement>('input[data-grade]') ?? [])], index = controls.indexOf(event.currentTarget), next = controls[index + (event.key === 'ArrowUp' ? -1 : 1)];
    event.preventDefault(); next?.focus(); next?.select();
  }
  const changed = Object.values(drafts).filter(d => d.score !== '').length;
  return <article className="panel"><span className="eyebrow">CLASSROOM GRADING WORKSPACE</span><h2>{assessment.title}</h2><p>Enter marks for the rows you want to save. Empty new rows remain ungraded. Tab moves between controls; Enter or arrow keys move between marks. Previous grades are preserved until an audited correction is confirmed.</p><form onSubmit={submit}><fieldset disabled={disabled || roster.limited || mutation.isPending || mutation.isError}><RecordTable caption="Batch grading of actively enrolled students" columns={['Student', 'Current result', `Marks / ${assessment.maxScore}`, 'Feedback', 'Save state']} rows={roster.students.map(student => {
    const current = results.find(r => r.assessmentId === assessment.id && r.studentId === student.id), draft = drafts[student.id];
    return { key: student.id, cells: [<span className="student-identity"><span className="avatar">{student.displayName.slice(0, 2).toUpperCase()}</span><span>{student.displayName}</span></span>, current ? `${current.score}/${current.maxScore} · revision ${current.revision}` : 'Not graded', <input data-grade type="number" min="0" max={assessment.maxScore} step="any" aria-label={`Marks for ${student.displayName}`} value={draft?.score ?? ''} placeholder={current ? String(current.score) : 'Not graded'} onKeyDown={nextGrade} onChange={e => update(student.id, 'score', e.target.value)}/>, <input maxLength={1000} aria-label={`Feedback for ${student.displayName}`} value={draft?.feedback ?? current?.feedback ?? ''} onChange={e => update(student.id, 'feedback', e.target.value)}/>, mutation.isPending && draft ? 'Saving…' : draft?.score ? 'Unsaved changes' : current ? 'Saved record' : 'No grade'] };
  })}/><label>Reason for corrections (required when changing existing results)<input minLength={5} maxLength={240} value={reason} onChange={e => setReason(e.target.value)}/></label><div className="academic-toolbar"><span>{changed} rows ready for review</span><button className="button" disabled={!changed}>Review batch marks</button><button type="button" className="button secondary" disabled={!changed} onClick={() => { setDrafts({}); setValidation(''); }}>Discard unsaved changes</button></div></fieldset></form>{validation && <p role="alert" className="inline-error">{validation}</p>}{mutation.isSuccess && <p role="status" className="inline-success">Official marks saved.</p>}{mutation.isError && <div role="alert" className="inline-error">{mutation.error.message}<button className="text-link" onClick={() => { if (mutation.variables) mutation.mutate(mutation.variables); }}>Retry same batch operation</button><button className="text-link" onClick={() => { mutation.reset(); void client.invalidateQueries({ queryKey: ['faculty', user?.uid, 'assessments', assessment.classroomId] }); }}>Refresh before editing</button></div>}{command && <ConfirmDialog title="Save official marks for this batch?" pending={mutation.isPending} cancel={() => setCommand(null)} confirm={() => mutation.mutate(command)}><p>{command.records.length} student results will be saved atomically. Existing grades require their current revision and a correction reason. An immutable audit event will record the operation.</p></ConfirmDialog>}</article>;
}
