import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import FirstLoginPassword from '../components/FirstLoginPassword';
import { ProtectedRoute } from '../app/Router';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';
const mocks = vi.hoisted(() => ({ api: vi.fn(), logout: vi.fn(), error: null as Error | null }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student' }, me: { profile: { role: 'student', passwordChangeRequired: true } }, loading: false, error: mocks.error, refresh: vi.fn(), logout: mocks.logout }) }));
const policy = { minimumLength: 12, maximumLength: 128, uppercase: true, lowercase: true, number: true, symbol: true };
const pending = { required: true, operationId: null, state: 'idle', reauthenticate: false, message: 'Choose a personal password.' };
beforeEach(() => { vi.clearAllMocks(); mocks.error = null; mocks.logout.mockResolvedValue(undefined); mocks.api.mockImplementation(async (path: string) => path === '/auth/password-policy' ? policy : pending); });
describe('Phase05.2 first-login experience, mocked API only', () => {
  it('submits transient credentials once, clears them and waits for explicit fresh sign-in', async () => {
    mocks.api.mockImplementation(async (path: string, _schema: unknown, options?: { patch?: unknown }) => path === '/auth/password-policy' ? policy : options?.patch ? { required: false, operationId: '73009c6f-7b4a-4c1d-a7fa-bb7edaf2b012', state: 'completed', reauthenticate: true, message: 'Personal password confirmed. Sign in again.' } : pending);
    const client = createQueryClient(); render(<QueryClientProvider client={client}><FirstLoginPassword/></QueryClientProvider>); const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Current temporary password'), 'aA7!' + 'x'.repeat(20)); await user.type(screen.getByLabelText('New personal password'), 'bB8?' + 'y'.repeat(20)); await user.type(screen.getByLabelText('Confirm personal password'), 'bB8?' + 'y'.repeat(20));
    await user.click(screen.getByRole('button', { name: 'Set my personal password' }));
    expect(await screen.findByText('Personal password confirmed. Sign in again.')).toBeInTheDocument(); expect(screen.queryByLabelText('Current temporary password')).not.toBeInTheDocument(); expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.api.mock.calls.filter(call => call[2]?.patch)).toHaveLength(1); expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toContain('aA7!' + 'x'.repeat(20));
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' })); await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(1));
  });
  it('confirms interrupted saved setup without reopening an editable password submission', async () => {
    const id = '73009c6f-7b4a-4c1d-a7fa-bb7edaf2b012'; mocks.api.mockImplementation(async (path: string, _schema: unknown, options?: { patch?: unknown }) => path === '/auth/password-policy' ? policy : options?.patch ? { ...pending, operationId: id, state: 'completed', required: false, reauthenticate: true } : { ...pending, operationId: id, state: 'awaiting_confirmation' });
    render(<QueryClientProvider client={createQueryClient()}><FirstLoginPassword/></QueryClientProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Confirm saved password change' }));
    expect(mocks.api.mock.calls.find(call => String(call[0]).endsWith('/complete'))?.[2]).toEqual({ patch: { operationId: id } }); expect(screen.queryByLabelText('New personal password')).not.toBeInTheDocument();
  });
  it('withholds cached private content on confirmed authentication denial', () => {
    mocks.error = new ApiError(401, 'AUTH_FRESH_SIGN_IN', 'Fresh sign-in required.');
    render(<QueryClientProvider client={createQueryClient()}><MemoryRouter initialEntries={['/private']}><Routes><Route element={<ProtectedRoute/>}><Route path="/private" element={<p>PRIVATE ACADEMIC CONTENT</p>}/></Route></Routes></MemoryRouter></QueryClientProvider>);
    expect(screen.queryByText('PRIVATE ACADEMIC CONTENT')).not.toBeInTheDocument(); expect(screen.getByRole('alert')).toHaveTextContent('Fresh sign-in required.');
  });
});
