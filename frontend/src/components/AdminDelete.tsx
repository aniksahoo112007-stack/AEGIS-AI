import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { adminDeleteResultSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
import { refreshAcademicData } from '../lib/academic-cache';
export default function AdminDelete({ kind, id, name, confirmation = name, revision = 0, onDeleted }: { kind: 'departments' | 'classrooms' | 'subjects' | 'enrollments' | 'users'; id: string; name: string; confirmation?: string; revision?: number; onDeleted?(message: string): void }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="text-link" onClick={() => setOpen(true)}>Delete</button>{open && <DeletionDialog kind={kind} id={id} name={name} confirmation={confirmation} revision={revision} onDeleted={onDeleted} close={() => setOpen(false)}/>}</>;
}
function DeletionDialog({ kind, id, name, confirmation, revision, onDeleted, close }: { kind: string; id: string; name: string; confirmation: string; revision: number; onDeleted?(message: string): void; close(): void }) {
  const { user } = useAuth(), cache = useQueryClient(), dialog = useRef<HTMLDialogElement>(null), [typed, setTyped] = useState('');
  const key = `aegis-delete:${user?.uid}:${kind}:${id}`;
  const [operationId] = useState(() => { try { return sessionStorage.getItem(key) || crypto.randomUUID(); } catch { return crypto.randomUUID(); } });
  useEffect(() => { const previous = document.activeElement, current = dialog.current; current?.showModal(); return () => { current?.close(); if (previous instanceof HTMLElement) previous.focus(); }; }, []);
  const mutation = useMutation({ mutationFn: () => {
    try { sessionStorage.setItem(key, operationId); } catch { /* Non-secret reference only. */ }
    return api(kind === 'users' ? `/admin/users/${encodeURIComponent(id)}/delete` : `/admin/records/${kind}/${encodeURIComponent(id)}/delete`, adminDeleteResultSchema, { patch: { operationId, expectedRevision: revision, confirmation: typed } });
  }, onSuccess: async () => { onDeleted?.(`Deleted ${name}. Protected history and unrelated records were not removed.`); try { sessionStorage.removeItem(key); } catch { /* No credential stored. */ } await refreshAcademicData(cache, user?.uid); }, onError: () => { void refreshAcademicData(cache, user?.uid); } });
  return <dialog ref={dialog} className="academic-dialog" aria-label={`Delete ${name}`} onCancel={event => { event.preventDefault(); if (!mutation.isPending) close(); }}><h2>Delete {name}?</h2><p>Permanent deletion is permitted only without protected history or dependent relationships. History blocks deletion: use Archive, Suspend or Withdraw instead. Nothing is silently cascade-deleted.</p><p>{kind === 'users' ? 'This removes the unused Firebase Authentication identity and institutional profile. Interrupted deletion stays restricted and must resume the same saved operation.' : kind === 'enrollments' ? 'Only this enrollment is removed. The student account is preserved.' : kind === 'subjects' ? 'Only this classroom offering is removed. Other offerings are preserved; a definition with linked offerings cannot be deleted.' : 'Dependent records must be resolved explicitly first.'}</p>{!mutation.isSuccess && <><label>Type {confirmation} to confirm<input aria-label="Permanent deletion confirmation" value={typed} onChange={event => setTyped(event.target.value)} disabled={mutation.isPending}/></label><button type="button" className="button" disabled={typed !== confirmation || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? 'Deleting…' : mutation.isError ? 'Retry same deletion' : 'Permanently delete'}</button></>}{mutation.error && <p role="alert">{mutation.error.message}</p>}{mutation.isSuccess && <p role="status">Deletion confirmed. Directories refreshed.</p>}<button type="button" className="button secondary" disabled={mutation.isPending} onClick={close}>{mutation.isSuccess ? 'Close' : 'Cancel'}</button></dialog>;
}
