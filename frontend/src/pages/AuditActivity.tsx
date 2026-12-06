import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { auditPageSchema } from '@aegis/shared';
import { Activity, CheckCheck, Copy, GraduationCap, Settings2, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { AcademicFrame, PageControls } from '../components/AcademicUI';

const titles: Record<string, string> = {
  'institution.bootstrapped': 'Institution ownership established', 'institution.updated': 'Institution name updated', 'account.active': 'Account access restored', 'account.suspended': 'Account access suspended', 'account.temporary_credential_replaced': 'Unused initial credential replaced', 'account.personal_password_confirmed': 'Personal password and fresh-session requirement confirmed', 'account.email_request_accepted': 'Email request accepted; delivery unconfirmed', 'account.email_verification_simulated': 'Local verification action requested',
  'account.provisioned': 'Account and academic assignments created', 'account.provisioning_incomplete': 'Account setup needs attention', 'account.password_setup_requested': 'Local password setup action requested',
  'agent_workflow.queued': 'Academic assistance requested', 'agent_workflow.result_saved': 'Academic assistance result saved',
  'agent_workflow.failed': 'Academic assistance could not complete', 'agent_workflow.cancelled': 'Academic assistance cancelled', 'agent_workflow.expired': 'Academic assistance deadline reached',
  'agent_approval.accept': 'Student accepted a voluntary plan', 'agent_approval.decline': 'Student declined a voluntary plan', 'agent_approval.approve': 'Faculty approved an advisory proposal', 'agent_approval.reject': 'Faculty rejected an advisory proposal', 'agent_approval.cancel': 'Advisory proposal cancelled', 'agent_approval.stale_cancelled': 'Outdated advisory proposal cancelled',
  'attendance.recorded': 'Attendance recorded', 'attendance.corrected': 'Attendance corrected', 'attendance.updated': 'Attendance updated',
  'assessment.created': 'Assessment created', 'assessment.updated': 'Assessment updated', 'marks.recorded': 'Assessment marks recorded',
  'marks.updated': 'Assessment marks updated', 'goal.updated': 'Personal goal updated', 'support_note.updated': 'Private support record updated',
  'department.updated': 'Department updated', 'classroom.updated': 'Classroom updated', 'subject.updated': 'Subject updated',
  'enrollment.updated': 'Enrollment updated', 'support_policy.updated': 'Support policy revised',
  'intelligence.reconciled': 'Academic evidence snapshot saved', 'support_signal.acknowledged': 'Support observation acknowledged', 'access.provisioned': 'Workspace access provisioned',
};
function relative(at: string) {
  const seconds = (Date.parse(at) - Date.now()) / 1000;
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return format.format(Math.round(seconds), 'second');
  if (Math.abs(seconds) < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86400), 'day');
}
export default function AuditActivity() {
  const { user } = useAuth(), [draft, setDraft] = useState({ action: '', actor: '', from: '', to: '' }), [filters, setFilters] = useState(draft), [cursors, setCursors] = useState<string[]>([]), [feedback, setFeedback] = useState('');
  const after = cursors.at(-1) ?? '', params = new URLSearchParams({ limit: '20' });
  if (after) params.set('after', after);
  if (filters.action) params.set('action', filters.action);
  if (filters.actor) params.set('actor', filters.actor);
  if (filters.from) params.set('from', `${filters.from}T00:00:00.000Z`);
  if (filters.to) params.set('to', `${filters.to}T23:59:59.999Z`);
  const query = useQuery({ queryKey: ['institution', user?.uid, 'audit-activity', after, filters], queryFn: ({ signal }) => api(`/admin/audit?${params}`, auditPageSchema, { signal }) });
  function submit(event: FormEvent) { event.preventDefault(); setFilters({ ...draft }); setCursors([]); }
  async function copy(value: string) { try { await navigator.clipboard.writeText(value); setFeedback('Request identifier copied.'); } catch { setFeedback('Clipboard unavailable. Select the request identifier in the details.'); } }
  return <AcademicFrame title="Institution activity & audit" description="A readable timeline of immutable operation metadata. Newest events appear first." pending={query.isPending} error={query.error} hasData={!!query.data} refreshing={query.isFetching} refresh={() => { void query.refetch(); }}><article className="panel"><form onSubmit={submit}><div className="academic-form-grid"><label>Exact action key<input maxLength={80} pattern="[a-zA-Z0-9_.-]+" placeholder="e.g. attendance.recorded" value={draft.action} onChange={e => setDraft(v => ({ ...v, action: e.target.value }))}/></label><label>Actor user identifier<input maxLength={128} value={draft.actor} onChange={e => setDraft(v => ({ ...v, actor: e.target.value }))}/></label><label>From date (UTC)<input type="date" value={draft.from} max={draft.to || undefined} onChange={e => setDraft(v => ({ ...v, from: e.target.value }))}/></label><label>Through date (UTC)<input type="date" value={draft.to} min={draft.from || undefined} onChange={e => setDraft(v => ({ ...v, to: e.target.value }))}/></label></div><div className="academic-toolbar"><button className="button secondary small">Apply server filters</button><button type="button" className="text-link" onClick={() => { const empty = { action: '', actor: '', from: '', to: '' }; setDraft(empty); setFilters(empty); setCursors([]); }}>Clear filters</button></div></form><div className="audit-feed">{query.data?.items.map(event => {
    const Icon = event.action.includes('assessment') || event.action.includes('marks') ? GraduationCap : event.action.includes('policy') ? Settings2 : event.action.includes('acknowledged') ? CheckCheck : event.action.includes('access') ? ShieldCheck : Activity;
    const title = titles[event.action] ?? event.action.replaceAll(/[._]/g, ' ').replace(/^./, c => c.toUpperCase());
    return <article className="audit-event" key={event.id}><Icon size={20}/><div><h2>{title}</h2><p><strong>{event.actorName ?? `Actor ${event.actorId}`}</strong> · {event.entityDescription ?? `${event.targetType.replaceAll('_', ' ')} · ${event.targetId}`}</p><time dateTime={event.createdAt} title={new Date(event.createdAt).toLocaleString()}>{relative(event.createdAt)} · {new Date(event.createdAt).toLocaleString()}</time><p>Result: {event.result}</p><details><summary>Technical event details</summary><dl><dt>Original action</dt><dd>{event.action}</dd><dt>Actor identifier</dt><dd>{event.actorId}</dd><dt>Entity identifier</dt><dd>{event.targetType}: {event.targetId}</dd><dt>Exact timestamp</dt><dd>{event.createdAt}</dd><dt>Field names</dt><dd>{event.fields.join(', ') || 'No field names recorded'}</dd><dt>Request identifier</dt><dd>{event.requestId ?? 'Not recorded in this legacy event'} {event.requestId && <button aria-label={`Copy request identifier ${event.requestId}`} className="icon-button" onClick={() => { void copy(event.requestId!); }}><Copy size={13}/></button>}</dd><dt>Event identifier</dt><dd>{event.id}</dd></dl></details></div></article>;
  })}{query.data && !query.data.items.length && <p className="academic-empty">No events match these server filters.</p>}</div>{feedback && <p role="status">{feedback}</p>}<PageControls canBack={cursors.length > 0} next={query.data?.nextCursor ?? null} pending={query.isFetching} back={() => setCursors(values => values.slice(0, -1))} forward={() => { if (query.data?.nextCursor) setCursors(values => [...values, query.data.nextCursor!]); }}/><p className="muted">Display names are resolved only from currently authorized institutional records. Missing names remain identifiers. Original audit records are never changed.</p></article></AcademicFrame>;
}
