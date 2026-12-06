import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { accountPasswordPolicySchema, accountSetupStatusSchema, passwordChangeSchema, passwordValueSchema } from '@aegis/shared';
import { api } from '../services/api';
import { useAuth } from '../providers/AuthProvider';
export default function FirstLoginPassword() {
  const { user, logout } = useAuth(), [current, setCurrent] = useState(''), [next, setNext] = useState(''), [confirm, setConfirm] = useState(''), [visible, setVisible] = useState(false), [pending, setPending] = useState(false), [message, setMessage] = useState(''), [signOutFailed, setSignOutFailed] = useState(false), [completed, setCompleted] = useState(false);
  const finished = useRef(false);
  const policy = useQuery({ queryKey: ['account-password-policy', user?.uid], queryFn: ({ signal }) => api('/auth/password-policy', accountPasswordPolicySchema, { signal }), retry: false, staleTime: 300000, refetchOnMount: 'always' });
  const minimum = policy.data?.minimumLength ?? 12;
  const status = useQuery({ queryKey: ['account-setup', user?.uid], queryFn: ({ signal }) => api('/auth/account-setup', accountSetupStatusSchema, { signal }), retry: false, refetchOnMount: 'always' });
  async function leave() { try { await logout(); } catch { setSignOutFailed(true); } }
  async function change(event: FormEvent) {
    event.preventDefault(); if (pending) return;
    const input = passwordChangeSchema.safeParse({ operationId: status.data?.operationId ?? crypto.randomUUID(), currentPassword: current, newPassword: next });
    if (!input.success || !passwordValueSchema.min(minimum).safeParse(next).success || next !== confirm) { setMessage(`Use a different password of ${minimum}-128 characters with uppercase, lowercase, number and symbol. Both new-password fields must match.`); return; }
    setPending(true); setMessage('');
    try { const result = await api('/auth/account-setup/change', accountSetupStatusSchema, { patch: input.data }); setMessage(result.message); if (result.reauthenticate) { finished.current = true; setCompleted(true); } }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Setup could not be confirmed.'); }
    finally { setCurrent(''); setNext(''); setConfirm(''); setPending(false); if (!finished.current) void status.refetch(); }
  }
  async function finish() {
    if (!status.data?.operationId || pending) return; setPending(true); setMessage('');
    try { const result = await api('/auth/account-setup/complete', accountSetupStatusSchema, { patch: { operationId: status.data.operationId } }); setMessage(result.message); if (result.reauthenticate) { finished.current = true; setCompleted(true); } }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Saved setup could not be confirmed.'); }
    finally { setPending(false); if (!finished.current) void status.refetch(); }
  }
  const dispatched = status.data?.state === 'dispatched' || status.data?.state === 'awaiting_confirmation';
  return <section className="account-setup-workspace"><div className="account-setup-story"><span className="eyebrow"><ShieldCheck size={16}/> YOUR ACCOUNT, SECURED</span><h1>Make this space yours.</h1><p>Your institution supplied an initial credential. Choose a private personal password before opening your academic workspace.</p><ol className="setup-steps"><li>Confirm the current credential</li><li>Choose your personal password</li><li>Sign in again and verify your email</li></ol><p className="muted">Academic access stays restricted while setup is incomplete. Your institutional records remain unchanged.</p></div><article className="panel account-setup-card"><LockKeyhole size={26}/><h2>Your first personal password</h2>{status.error && <p role="alert">{status.error.message}</p>}{policy.error && <p role="alert">{policy.error.message}</p>}{!dispatched && !completed && <form onSubmit={change}><fieldset disabled={pending || status.isPending || !!status.error || policy.isPending || !!policy.error}><label>Current temporary password<input required type={visible ? 'text' : 'password'} autoComplete="current-password" maxLength={4096} value={current} onChange={e => setCurrent(e.target.value)}/></label><label>New personal password<input required type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={minimum} maxLength={128} value={next} onChange={e => setNext(e.target.value)}/></label><label>Confirm personal password<input required type={visible ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)}/></label><label className="checkbox-label"><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)}/>Show passwords while entering</label><button className="button" type="submit">{pending ? 'Confirming secure setup…' : 'Set my personal password'}</button></fieldset></form>}{dispatched && !completed && <div><p>{status.data?.message}</p><button type="button" className="button" disabled={pending} onClick={() => { void finish(); }}>Confirm saved password change</button><p className="muted">If your earlier request was interrupted, sign in with the password that currently works. The server checks Firebase's password revision; this button cannot bypass setup.</p></div>}{message && <p role="status">{message}</p>}{completed && <button type="button" className="button" onClick={() => { void leave(); }}>Continue to sign in</button>}{signOutFailed && <p role="alert">Sign out could not finish. Use Sign out below, wait one moment, then sign in with your new password.</p>}<div className="academic-toolbar"><button type="button" className="text-link" disabled={pending} onClick={() => { if (!finished.current) void status.refetch(); void policy.refetch(); }}>Refresh saved setup</button><button type="button" className="text-link" disabled={pending} onClick={() => { void leave(); }}>Sign out</button></div></article></section>;
}
