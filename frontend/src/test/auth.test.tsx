import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import type { User } from 'firebase/auth';
import { AuthProvider, useAuth } from '../providers/AuthProvider';
import { createQueryClient } from '../lib/query';
import AuthPage from '../pages/AuthPage';
const mocks = vi.hoisted(() => ({ listener: undefined as undefined | ((user: User | null) => void), unsubscribe: vi.fn(), signin: vi.fn(), signup: vi.fn(), reset: vi.fn(), recovery: vi.fn(), google: vi.fn(), update: vi.fn(), verify: vi.fn(), signout: vi.fn(), me: vi.fn() }));
vi.mock('../services/account-recovery', () => ({ requestAccountRecovery: mocks.recovery }));
vi.mock('../lib/firebase', () => ({ auth: {}, authSetupError: null, demoMode: true, requireAuth: async () => ({}) }));
vi.mock('../services/api', async importOriginal => ({ ...await importOriginal<typeof import('../services/api')>(), api: (...args: unknown[]) => mocks.me(...args) }));
vi.mock('firebase/auth', () => ({ onIdTokenChanged: vi.fn((_auth, callback) => { mocks.listener = callback; return mocks.unsubscribe; }), signInWithEmailAndPassword: mocks.signin, createUserWithEmailAndPassword: mocks.signup, sendPasswordResetEmail: mocks.reset, signInWithPopup: mocks.google, GoogleAuthProvider: class {}, updateProfile: mocks.update, sendEmailVerification: mocks.verify, signOut: mocks.signout }));
beforeEach(() => { vi.clearAllMocks(); mocks.listener = undefined; });
function renderForm(mode: 'login' | 'register' | 'reset') {
  return render(<QueryClientProvider client={createQueryClient()}><AuthProvider><MemoryRouter><Routes><Route path="/" element={<AuthPage mode={mode}/>}/><Route path="/app" element={<div>Workspace reached</div>}/></Routes></MemoryRouter></AuthProvider></QueryClientProvider>);
}
describe('authentication UI', () => {
  it('subscribes once and cleans up its auth listener', () => { const view = renderForm('login'); expect(mocks.unsubscribe).not.toHaveBeenCalled(); view.unmount(); expect(mocks.unsubscribe).toHaveBeenCalledTimes(1); });
  it('signs in through Firebase with entered credentials', async () => { const input = userEvent.setup(); mocks.signin.mockResolvedValue({}); renderForm('login'); act(() => mocks.listener?.(null)); await input.type(screen.getByLabelText('Email address'), 'student@example.test'); await input.type(screen.getByLabelText('Password'), 'AegisStrongPassword!'); await input.click(screen.getByRole('button', { name: /sign in to workspace/i })); await screen.findByText('Workspace reached'); expect(mocks.signin).toHaveBeenCalledWith(expect.anything(), 'student@example.test', 'AegisStrongPassword!'); });
  it('registers without any user-selected role', async () => { const input = userEvent.setup(); mocks.signup.mockResolvedValue({ user: {} }); mocks.update.mockResolvedValue(undefined); mocks.verify.mockResolvedValue(undefined); renderForm('register'); act(() => mocks.listener?.(null)); await input.type(screen.getByLabelText('Full name'), 'Student Example'); await input.type(screen.getByLabelText('Email address'), 'student@example.test'); await input.type(screen.getByLabelText('Password'), 'AegisStrongPassword!'); await input.click(screen.getByRole('button', { name: /create student account/i })); await screen.findByText('Workspace reached'); expect(mocks.signup).toHaveBeenCalledWith(expect.anything(), 'student@example.test', 'AegisStrongPassword!'); expect(screen.queryByLabelText(/role/i)).not.toBeInTheDocument(); });
  it('requests a password reset and gives neutral feedback', async () => { const input = userEvent.setup(); mocks.recovery.mockResolvedValue({ message: 'If an account exists for this email, a secure recovery request was processed. Delivery is unconfirmed.' }); renderForm('reset'); act(() => mocks.listener?.(null)); await input.type(screen.getByLabelText('Email address'), 'student@example.test'); await input.click(screen.getByRole('button', { name: /send reset link/i })); expect(await screen.findByRole('status')).toHaveTextContent('If an account exists'); expect(mocks.recovery).toHaveBeenCalledWith('student@example.test'); expect(mocks.reset).not.toHaveBeenCalled(); });
  it('does not treat an API outage as a signed-out user', async () => {
    mocks.me.mockRejectedValue(new Error('API unavailable'));
    function Probe() { const value = useAuth(); return <span>{value.user ? 'Signed in' : 'Signed out'} / {value.error?.message}</span>; }
    render(<QueryClientProvider client={createQueryClient()}><AuthProvider><Probe/></AuthProvider></QueryClientProvider>);
    act(() => mocks.listener?.({ uid: 'student-a' } as User));
    await waitFor(() => expect(screen.getByText(/Signed in \/ API unavailable/)).toBeInTheDocument());
  });
});
