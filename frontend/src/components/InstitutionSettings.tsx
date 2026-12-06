import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { institutionSettingsSchema, institutionSettingsWriteSchema, writeResultSchema } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { api } from '../services/api';
import { isAccessDenied } from './AcademicUI';
import { ErrorState, Loading } from './States';
import { refreshAcademicData } from '../lib/academic-cache';
export default function InstitutionSettings() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['institution', user?.uid, 'settings'], queryFn: ({ signal }) => api('/admin/institution', institutionSettingsSchema, { signal }), retry: false });
  if (query.isPending) return <Loading text="Reading institution configuration."/>;
  if (!query.data || isAccessDenied(query.error)) return <ErrorState error={query.error ?? new Error('Institution configuration unavailable.')} retry={() => { void query.refetch(); }}/>;
  return <InstitutionName key={query.data.revision} name={query.data.name} revision={query.data.revision}/>;
}
function InstitutionName({ name, revision }: { name: string; revision: number }) {
  const { user } = useAuth(), cache = useQueryClient(), [value, setValue] = useState(name), [message, setMessage] = useState('');
  const mutation = useMutation({ mutationFn: (input: { operationId: string; expectedRevision: number; name: string }) => api('/admin/institution', writeResultSchema, { patch: input }), onSuccess: async () => { setMessage('Institution name saved. Ownership and authorization remain unchanged.'); await refreshAcademicData(cache, user?.uid); } });
  function submit(event: FormEvent) { event.preventDefault(); const input = institutionSettingsWriteSchema.safeParse({ operationId: crypto.randomUUID(), expectedRevision: revision, name: value }); if (!input.success) { setMessage('Use an institution name of2-100 characters.'); return; } mutation.mutate(input.data); }
  return <article className="panel"><span className="eyebrow">INSTITUTION CONFIGURATION</span><h2>A name your community knows</h2><form onSubmit={submit}><fieldset disabled={mutation.isPending || mutation.isError}><label>Institution name<input required minLength={2} maxLength={100} value={value} onChange={e => setValue(e.target.value)}/></label><button className="button" type="submit">Save institution name</button></fieldset></form>{message && <p role="status">{message}</p>}{mutation.error && <p role="alert">{mutation.error.message}<button type="button" className="text-link" onClick={() => { if (mutation.variables) mutation.mutate(mutation.variables); }}>Retry same name update</button><button type="button" className="text-link" onClick={() => { mutation.reset(); void refreshAcademicData(cache, user?.uid); }}>Refresh before editing</button></p>}<p className="muted">Only the display name can change here. Trusted ownership, institutional identity and administrator roles cannot be reassigned.</p></article>;
}
