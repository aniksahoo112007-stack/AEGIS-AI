import { useEffect, useState } from 'react';
import { accountEmailResultSchema } from '@aegis/shared';
import { useAuth } from '../providers/AuthProvider';
import { api } from '../services/api';
export default function EmailVerification() {
  const { user, refresh } = useAuth(), [pending, setPending] = useState(true), [message, setMessage] = useState(''), [localUrl, setLocalUrl] = useState('');
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let current = true;
    void api('/auth/email/automatic-verification', accountEmailResultSchema, { patch: {} }).then(result => { if (current) { setMessage(result.message); setLocalUrl(result.localUrl ?? ''); } }).catch(error => { if (current) setMessage(error instanceof Error ? error.message : 'Automatic verification could not be requested. Use Request verification link to retry explicitly.'); }).finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [uid]);
  async function act(recheck: boolean) {
    if (!user || pending) return; setPending(true); setMessage(''); setLocalUrl('');
    try {
      if (recheck) { await user.reload(); await user.getIdToken(true); refresh(); setMessage('Verification refreshed. Academic access still requires genuine verified email and current assignments.'); }
      else { const result = await api('/auth/email', accountEmailResultSchema, { patch: { operationId: crypto.randomUUID(), kind: 'verification' } }); setMessage(result.message); setLocalUrl(result.localUrl ?? ''); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Verification could not be requested. No delivery or activation is claimed.'); }
    finally { setPending(false); }
  }
  return <section className="panel verification-workspace"><span className="eyebrow">YOUR SECURE ACCOUNT</span><h1>One last step: your email.</h1><p>Your personal account remains protected until Firebase confirms email ownership. An administrator's approval does not replace verification.</p><div className="academic-toolbar"><button type="button" className="button" disabled={pending} onClick={() => { void act(false); }}>Request verification link</button><button type="button" className="button secondary" disabled={pending} onClick={() => { void act(true); }}>I have verified my email</button></div>{message && <p role="status">{message}</p>}{localUrl && <a className="button secondary" href={localUrl} target="_blank" rel="noreferrer">Open local verification simulation</a>}<p className="muted">Real delivery requires configured and approved transactional email. Local verification uses a clearly labelled AEGIS simulation page.</p></section>;
}
