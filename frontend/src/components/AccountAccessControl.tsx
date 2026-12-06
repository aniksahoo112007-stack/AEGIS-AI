import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { accountManagementResultSchema } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { api } from '../services/api';
import { ConfirmDialog } from './AcademicUI';
import { refreshAcademicData } from '../lib/academic-cache';
export default function AccountAccessControl({ uid, name, status }: { uid: string; name: string; status: 'active' | 'suspended' }) {
  const { user } = useAuth(), cache = useQueryClient(), [intent, setIntent] = useState<{ operationId: string; status: 'active' | 'suspended' } | null>(null), [message, setMessage] = useState('');
  const mutation = useMutation({ mutationFn: (input: { operationId: string; status: 'active' | 'suspended' }) => api(`/admin/users/${encodeURIComponent(uid)}/status`, accountManagementResultSchema, { patch: input }), onSuccess: async result => { setMessage(result.message); setIntent(null); await refreshAcademicData(cache, user?.uid); }, onError: () => { void refreshAcademicData(cache, user?.uid); } });
  const desired = status === 'active' ? 'suspended' : 'active';
  return <div><button type="button" className={`text-link${status === 'active' ? ' danger-link' : ''}`} disabled={mutation.isPending} onClick={() => { mutation.reset(); setIntent({ operationId: crypto.randomUUID(), status: desired }); }}>{status === 'active' ? 'Suspend account' : 'Restore account'}</button>{message && <p role="status">{message}</p>}{intent && <ConfirmDialog tone={intent.status === 'suspended' ? 'destructive' : 'default'} title={`${intent.status === 'suspended' ? 'Suspend' : 'Restore'} ${name}?`} pending={mutation.isPending} cancel={() => setIntent(null)} confirm={() => mutation.mutate(intent)}><p>Only this institutional account's access state changes. Academic history remains intact. Sessions are revoked and a fresh sign-in is required. Mandatory password setup and email verification still apply.</p>{mutation.error && <p role="alert">{mutation.error.message} Retrying uses this same saved operation.</p>}</ConfirmDialog>}</div>;
}
