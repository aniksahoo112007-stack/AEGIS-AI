import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { applyActionCode, confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth';
import { passwordValueSchema } from '@aegis/shared';
import { requireAuth, demoMode } from '../lib/firebase';
import { Brand } from '../components/Brand';
export default function AuthAction() {
  const [action] = useState(() => { const query = new URLSearchParams(window.location.search); return { mode: query.get('mode'), code: query.get('oobCode') }; });
  const [password, setPassword] = useState(''), [confirm, setConfirm] = useState(''), [pending, setPending] = useState(false), [done, setDone] = useState(false), [message, setMessage] = useState('');
  useEffect(() => { window.history.replaceState(null, '', window.location.pathname); }, []);
  const supported = (action.mode === 'verifyEmail' || action.mode === 'resetPassword') && !!action.code && action.code.length <= 1024;
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!supported || !action.code || pending) return;
    if (action.mode === 'resetPassword' && (!passwordValueSchema.safeParse(password).success || password !== confirm)) { setMessage('Use matching strong personal passwords of12-128 characters, including uppercase, lowercase, number and symbol.'); return; }
    setPending(true); setMessage('');
    try {
      const auth = await requireAuth();
      if (action.mode === 'verifyEmail') await applyActionCode(auth, action.code);
      else { await verifyPasswordResetCode(auth, action.code); await confirmPasswordReset(auth, action.code, password); }
      setDone(true); setMessage(action.mode === 'verifyEmail' ? 'Firebase confirmed your email. Return to your signed-in workspace and refresh verification, or sign in again.' : 'Firebase confirmed your password reset. Sign in again with your personal password.');
    } catch (error) { const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''; setMessage(['auth/weak-password','auth/password-does-not-meet-requirements'].includes(code) ? 'This password does not meet the Firebase project policy. Choose a stronger personal password; the action is not marked complete.' : 'This secure action could not be confirmed. It may be expired or already used. Request a new approved action; no account activation is assumed.'); }
    finally { setPassword(''); setConfirm(''); setPending(false); }
  }
  return <main className="auth-layout auth-action-layout"><aside className="auth-story"><Brand/><div><span className="eyebrow">YOUR PRIVATE ACADEMIC SPACE</span><h1>A secure next step.</h1><p>Firebase verifies this account action. AEGIS never stores the action code or your personal password.</p></div></aside><section className="auth-main"><article className="auth-card"><h2>{action.mode === 'resetPassword' ? 'Choose a personal password' : 'Confirm your email'}</h2>{demoMode && <p className="demo-note">Local emulator simulation. No real email delivery or cloud ownership verification is claimed.</p>}{!supported && <p role="alert">No supported secure account action was provided. Request a new link.</p>}{supported && !done && <form onSubmit={e => { void submit(e); }}><fieldset disabled={pending}>{action.mode === 'resetPassword' && <><label>New personal password<input required type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label><label>Confirm personal password<input required type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)}/></label></>}<button className="button" type="submit">{pending ? 'Confirming secure action…' : action.mode === 'verifyEmail' ? 'Verify this email address' : 'Save my personal password'}</button></fieldset></form>}{message && <p role={done ? 'status' : 'alert'}>{message}</p>}<div className="academic-toolbar"><Link className="text-link" to="/login">Return to sign in</Link><Link className="text-link" to="/app">Return to workspace</Link></div></article></section></main>;
}
