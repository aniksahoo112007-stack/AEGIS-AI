import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { assessmentWriteSchema, facultyAssessmentsSchema, marksWriteSchema, writeResultSchema, type rosterSchema } from '@aegis/shared';
import type { z } from 'zod';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { ErrorState, Loading } from '../components/States';
import { RecordTable, isAccessDenied, percent } from '../components/AcademicUI';
import BatchGrading from '../components/BatchGrading';

type Assessment = z.infer<typeof facultyAssessmentsSchema>['assessments'][number];
export default function FacultyAssessments({ classroomId, roster }: { classroomId: string; roster: z.infer<typeof rosterSchema> }) {
  const { user } = useAuth(), cache = useQueryClient();
  const query = useQuery({ queryKey: ['faculty', user?.uid, 'assessments', classroomId], queryFn: ({ signal }) => api(`/faculty/classrooms/${classroomId}/assessments`, facultyAssessmentsSchema, { signal }) });
  const [title, setTitle] = useState(''), [subjectId, setSubject] = useState(''), [due, setDue] = useState(''), [maximum, setMaximum] = useState('100'), [editing, setEditing] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState(''), [studentId, setStudent] = useState(''), [score, setScore] = useState(''), [feedback, setFeedback] = useState(''), [reason, setReason] = useState(''), [validation, setValidation] = useState('');
  const refresh = () => Promise.all([cache.invalidateQueries({ queryKey: ['faculty', user?.uid, 'assessments', classroomId] }), cache.invalidateQueries({ queryKey: ['faculty', user?.uid, 'intelligence', classroomId] }), cache.invalidateQueries({ queryKey: ['intelligence', user?.uid, classroomId] })]);
  const author = useMutation({ mutationFn: (input: { id: string; body: z.infer<typeof assessmentWriteSchema> }) => api(`/faculty/assessments/${input.id}`, writeResultSchema, { patch: input.body }), onSuccess: async () => { setEditing(null); setTitle(''); await refresh(); } });
  const grading = useMutation({ mutationFn: (input: z.infer<typeof marksWriteSchema>) => api('/faculty/assessment-results', writeResultSchema, { patch: input }), onSuccess: async () => { setScore(''); setFeedback(''); setReason(''); await refresh(); } });
  function create(event: FormEvent) {
    event.preventDefault();
    const dueDate = new Date(due);
    if (!Number.isFinite(dueDate.getTime())) { setValidation('Select a valid assessment deadline.'); return; }
    const parsed = assessmentWriteSchema.safeParse({ operationId: crypto.randomUUID(), expectedRevision: editing?.revision, assessment: { classroomId, subjectId, title, dueAt: dueDate.toISOString(), maxScore: Number(maximum), status: 'draft' } });
    if (!parsed.success) { setValidation(parsed.error.issues.map(issue => issue.message).join('. ')); return; }
    setValidation(''); author.mutate({ id: editing?.id ?? crypto.randomUUID(), body: parsed.data });
  }
  function transition(row: Assessment, status: 'published' | 'closed') {
    author.mutate({ id: row.id, body: { operationId: crypto.randomUUID(), expectedRevision: row.revision, assessment: { classroomId: row.classroomId, subjectId: row.subjectId, title: row.title, dueAt: row.dueAt, maxScore: row.maxScore, status } } });
  }
  const assessment = query.data?.assessments.find(row => row.id === selected);
  const previous = query.data?.results.find(row => row.assessmentId === selected && row.studentId === studentId);
  function grade(event: FormEvent) {
    event.preventDefault();
    const parsed = marksWriteSchema.safeParse({ operationId: crypto.randomUUID(), assessmentId: selected, reason: previous ? reason : undefined, records: [{ studentId, score: score === '' ? undefined : Number(score), feedback, expectedRevision: previous?.revision }] });
    if (!parsed.success) { setValidation(parsed.error.issues.map(issue => issue.message).join('. ')); return; }
    setValidation(''); grading.mutate(parsed.data);
  }
  if (query.isPending) return <Loading text="Reading your authorized assessments."/>;
  if (!query.data || isAccessDenied(query.error)) return <ErrorState error={query.error ?? new Error('Assessments unavailable')} retry={() => { void query.refetch(); }}/>;
  const data = query.data, disabled = author.isPending || grading.isPending || author.isError || grading.isError;
  return <section className="academic-register"><article className="panel"><h2>Assessment management</h2>{query.error && <p role="alert">Refresh failed. Previously loaded assessments remain displayed.</p>}{data.limited && <p role="alert">This bounded assessment evidence window is incomplete. Distributions describe loaded results only.</p>}
    <form onSubmit={create}><fieldset disabled={disabled || !roster.subjects.length} className="academic-form-grid"><label>Assessment title<input required minLength={2} maxLength={160} value={title} onChange={event => setTitle(event.target.value)}/></label><label>Subject<select required value={subjectId} disabled={!!editing} onChange={event => setSubject(event.target.value)}><option value="">Select authorized subject</option>{roster.subjects.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label><label>Submission deadline<input required type="datetime-local" value={due} onChange={event => setDue(event.target.value)}/></label><label>Maximum marks<input required type="number" min="0.01" max="10000" step="any" value={maximum} onChange={event => setMaximum(event.target.value)}/></label><button className="button">{editing ? 'Save draft changes' : 'Create draft assessment'}</button>{editing && <button type="button" className="button secondary" onClick={() => { setEditing(null); setTitle(''); }}>Cancel editing</button>}</fieldset></form>
    <RecordTable caption="Owned assessments in your assigned subjects" columns={['Assessment', 'Deadline', 'Status', 'Recorded distribution', 'Actions']} rows={data.assessments.map(row => {
      const results = data.results.filter(result => result.assessmentId === row.id && result.status === 'graded'), total = results.reduce((sum, result) => sum + result.score, 0), max = results.reduce((sum, result) => sum + result.maxScore, 0);
      return { key: row.id, cells: [row.title, new Date(row.dueAt).toLocaleString(), row.status, results.length ? `${results.length} graded; mean ${percent(total / max * 100)}; range ${Math.min(...results.map(result => result.score))}–${Math.max(...results.map(result => result.score))}` : 'No graded evidence', <div className="academic-toolbar">{row.status === 'draft' && <><button disabled={disabled} className="text-link" onClick={() => { setEditing(row); setTitle(row.title); setSubject(row.subjectId); const date = new Date(row.dueAt); setDue(new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)); setMaximum(String(row.maxScore)); }}>Edit draft</button><button disabled={disabled} className="text-link" onClick={() => transition(row, 'published')}>Publish</button></>}{row.status === 'published' && <button disabled={disabled} className="text-link" onClick={() => transition(row, 'closed')}>Close assessment</button>}</div>] };
    })}/></article>
    <article className="panel"><h2>Record marks & feedback</h2><form onSubmit={grade}><fieldset disabled={disabled || roster.limited} className="academic-form-grid"><label>Published assessment<select required value={selected} onChange={event => { setSelected(event.target.value); setScore(''); setFeedback(''); setReason(''); }}><option value="">Choose assessment</option>{data.assessments.filter(row => ['published', 'closed'].includes(row.status)).map(row => <option value={row.id} key={row.id}>{row.title}</option>)}</select></label><label>Enrolled student<select required value={studentId} onChange={event => { setStudent(event.target.value); setScore(''); setFeedback(''); setReason(''); }}><option value="">Choose student</option>{roster.students.map(row => <option value={row.id} key={row.id}>{row.displayName}</option>)}</select></label><label>Obtained marks{assessment ? ` / ${assessment.maxScore}` : ''}<input required type="number" min="0" max={assessment?.maxScore} step="any" value={score} onChange={event => setScore(event.target.value)}/></label><label>Faculty feedback<textarea maxLength={1000} value={feedback} onChange={event => setFeedback(event.target.value)}/></label>{previous && <label>Correction reason (required)<input required minLength={5} maxLength={240} value={reason} onChange={event => setReason(event.target.value)}/></label>}<button className="button" disabled={!assessment || !studentId}>{previous ? 'Save audited correction' : 'Save official marks'}</button></fieldset></form>{previous && <p>Current result: {previous.score} / {previous.maxScore}. Feedback: {previous.feedback || 'Not recorded'}. Revision {previous.revision}.</p>}
    {validation && <p role="alert" className="inline-error">{validation}</p>}{author.isSuccess && <p role="status" className="inline-success">Assessment saved.</p>}{grading.isSuccess && <p role="status" className="inline-success">Marks saved. The student can refresh their academic view.</p>}
    {author.isError && <div role="alert" className="inline-error">{author.error.message}<button className="button small" onClick={() => { if (author.variables) author.mutate(author.variables); }}>Retry same assessment operation</button><button className="button secondary small" onClick={() => { author.reset(); void refresh(); }}>Refresh before editing</button></div>}
    {grading.isError && <div role="alert" className="inline-error">{grading.error.message}<button className="button small" onClick={() => { if (grading.variables) grading.mutate(grading.variables); }}>Retry same marks operation</button><button className="button secondary small" onClick={() => { grading.reset(); void refresh(); }}>Refresh before editing</button></div>}
    </article>{assessment && <BatchGrading key={assessment.id} assessment={assessment} roster={roster} results={data.results} disabled={disabled || data.limited}/>}</section>;
}
