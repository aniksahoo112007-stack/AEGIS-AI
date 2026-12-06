import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  updateProfile,
} from 'firebase/auth';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { userSchema } from '@aegis/shared';
import { ArrowRight, ArrowLeft, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { Brand } from '../components/Brand';
import { ConceptScene } from '../components/ConceptScene';
import { useAuth } from '../providers/AuthProvider';
import { demoMode, requireAuth, authSetupError } from '../lib/firebase';
import { api } from '../services/api';
import { requestAccountRecovery } from '../services/account-recovery';
import { ApiError } from '../services/api-client';

type Mode = 'login' | 'register' | 'reset';

function friendly(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  const errors: Record<string, string> = {
    'auth/invalid-credential': 'The email or password is incorrect.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in.',
    'auth/too-many-requests': 'Too many attempts. Please wait before trying again.',
    'auth/network-request-failed': 'Cannot reach authentication. Check your connection and emulator services.',
    'auth/popup-closed-by-user': 'The sign-in window was closed. You can try again.',
    'auth/weak-password': 'Choose a stronger password of at least 12 characters.',
    'auth/operation-not-allowed': 'This sign-in provider has not been enabled by the project administrator.',
  };
  if (error instanceof ApiError) return error.message;
  return errors[code] ?? (authSetupError || 'Unable to complete this request. Please try again.');
}

export default function AuthPage({ mode }: { mode: Mode }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accountCreated, setAccountCreated] = useState(false);
  const client = useQueryClient();
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  if (user && !loading && mode === 'login') return <Navigate to="/app" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    const schema = z.object({
      email: z.email(),
      password: mode === 'register' ? z.string().min(12).max(128) : z.string(),
      name: mode === 'register' ? z.string().trim().min(2).max(80) : z.string(),
    });
    const parsed = schema.safeParse({ email: email.trim(), password, name });
    if (!parsed.success) {
      setError(
        mode === 'register'
          ? 'Use a valid email, a name of 2–80 characters, and a password of at least 12 characters.'
          : 'Enter a valid email address.',
      );
      return;
    }
    setBusy(true);
    let registered = false;
    try {
      if (mode === 'reset') {
        const result = await requestAccountRecovery(parsed.data.email);
        setNotice(result.message);
      } else {
        const auth = await requireAuth();
        if (mode === 'register') {
          const result = await createUserWithEmailAndPassword(auth, parsed.data.email, password);
          registered = true;
          setAccountCreated(true);
          await updateProfile(result.user, { displayName: parsed.data.name });
          await api('/profile', userSchema, { patch: { displayName: parsed.data.name } });
          await client.invalidateQueries({ queryKey: ['me', result.user.uid] });
          navigate('/app', { replace: true });
        } else {
          await signInWithEmailAndPassword(auth, parsed.data.email, password);
          navigate('/app', { replace: true });
        }
      }
    } catch (e) {
      const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
      if (mode === 'reset' && code === 'auth/user-not-found') {
        setNotice('If an account exists for this email, a reset link has been requested.');
      } else {
        setError(
          registered
            ? 'Your account was created, but profile setup did not finish. Open your workspace and retry from My profile.'
            : friendly(e),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setBusy(true);
    setError('');
    try {
      const auth = await requireAuth();
      await signInWithPopup(auth, new GoogleAuthProvider());
      navigate('/app', { replace: true });
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-layout">
      <aside className="auth-story">
        <Brand />
        <div className="auth-story-body">
          <span className="eyebrow">PREDICT · PREVENT · RECOVER</span>
          <h1>
            Potential deserves
            <br />a clearer path.
          </h1>
          <p>A connected academic workspace built around inspectable evidence and calm human support.</p>
          <ConceptScene />
        </div>
        <span className="auth-footer">
          <ShieldCheck size={16} /> Designed around student privacy · Team Zero Recoil
        </span>
      </aside>

      <main className="auth-main">
        <Link className="back-link" to="/">
          <ArrowLeft size={16} /> Back to AEGIS
        </Link>

        <div className="auth-card">
          <div>
            <span className="eyebrow">YOUR ACADEMIC WORKSPACE</span>
            <h1 style={{ marginTop: 4 }}>
              {mode === 'register'
                ? 'Start your journey.'
                : mode === 'reset'
                  ? 'Let’s get you back in.'
                  : 'Welcome back.'}
            </h1>
            <p className="muted" style={{ marginTop: 6 }}>
              {mode === 'register'
                ? 'Create a Student account. Faculty access is provisioned by your institution.'
                : mode === 'reset'
                  ? 'Enter the email associated with your account.'
                  : 'Sign in to inspect your authorized academic records.'}
            </p>
          </div>

          {demoMode && (
            <div className="demo-note">
              <strong>Local demonstration</strong>
              <span>
                Uses local emulator records only. Sign in with your institution-issued credential. Existing synthetic
                fixtures remain optional.
              </span>
              {mode === 'login' && (
                <details style={{ marginTop: 6 }}>
                  <summary>Existing local fixture access</summary>
                  <span>
                    <b>student</b>, <b>faculty</b>, or <b>admin</b>@aegis.demo
                    <br />
                    Password: <code>AegisDemo!2026</code>
                  </span>
                </details>
              )}
            </div>
          )}

          {error && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div className="inline-success" role="status">
              {notice}
            </div>
          )}

          <form
            onSubmit={e => {
              void submit(e);
            }}
          >
            {mode === 'register' && (
              <label>
                Full name
                <input
                  autoComplete="name"
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                  maxLength={80}
                />
              </label>
            )}
            <label>
              Email address
              <input
                type="email"
                autoComplete="email"
                placeholder="you@institution.edu"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
            </label>
            {mode !== 'reset' && (
              <label>
                Password
                <div className="password-input">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    minLength={mode === 'register' ? 12 : 1}
                    maxLength={128}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(v => !v)}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>
            )}
            {mode === 'login' && (
              <Link className="forgot-link" to="/reset-password">
                Forgot password?
              </Link>
            )}
            <button className="button full" disabled={busy || !!authSetupError || accountCreated}>
              {busy
                ? 'Please wait…'
                : mode === 'register'
                  ? 'Create student account'
                  : mode === 'reset'
                    ? 'Send reset link'
                    : 'Sign in to workspace'}
              <ArrowRight size={16} />
            </button>
            {accountCreated && !busy && (
              <Link className="text-link" to="/app">
                Open my workspace <ArrowRight size={15} />
              </Link>
            )}
          </form>

          {mode !== 'reset' && (
            <>
              <div className="divider">
                <span>or continue with</span>
              </div>
              <button
                className="button secondary full"
                onClick={() => {
                  void google();
                }}
                disabled={busy || !!authSetupError}
              >
                <span className="google-mark">G</span> Google
              </button>
            </>
          )}

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                New to AEGIS? <Link to="/register">Create an account</Link>
              </>
            ) : (
              <>
                Already have an account? <Link to="/login">Sign in</Link>
              </>
            )}
          </p>

          {authSetupError && (
            <div className="inline-error" role="alert">
              {authSetupError}
            </div>
          )}

          <small className="privacy-caption">Your academic information belongs in a protected workspace.</small>
        </div>
      </main>
    </div>
  );
}
