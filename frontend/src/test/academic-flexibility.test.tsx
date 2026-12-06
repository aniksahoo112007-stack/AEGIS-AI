import { ApiError } from '../services/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import AdminDelete from '../components/AdminDelete';
import { createQueryClient } from '../lib/query';
const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' } }) }));
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.setAttribute('open',''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.removeAttribute('open'); } });
});
describe('permanent administrator deletion confirmation, mocked API only', () => {
  it('requires exact typed account confirmation and reports success through the parent', async () => {
    mocks.api.mockResolvedValue({ id: 'unused', state: 'deleted', replayed: false }); const notify = vi.fn();
    render(<QueryClientProvider client={createQueryClient()}><AdminDelete kind="users" id="unused" name="Unused Teacher" confirmation="teacher@example.test" onDeleted={notify}/></QueryClientProvider>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('button', { name: 'Permanently delete' })).toBeDisabled(); expect(mocks.api).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Permanent deletion confirmation'), 'teacher@example.test'); await user.click(screen.getByRole('button', { name: 'Permanently delete' }));
    expect(await screen.findByText('Deletion confirmed. Directories refreshed.')).toBeInTheDocument();
    expect(mocks.api.mock.calls[0]?.[0]).toBe('/admin/users/unused/delete'); expect(notify).toHaveBeenCalledWith(expect.stringContaining('Unused Teacher'));
  });
  it('shows verified blockers and admits a fresh deletion after their explicit resolution', async () => {
    const details = { recoveryRequired: false, dependencies: [{ category: 'Classroom enrollments', kind: 'relationship' as const, count: 1, countExact: true, names: ['Mechanical Section 1'], action: 'Remove the unused enrollment first.' }] };
    mocks.api.mockRejectedValueOnce(new ApiError(409, 'DELETE_DEPENDENCIES', 'Deletion blocked.', 0, details)).mockResolvedValueOnce({ id: 'unused', state: 'deleted', replayed: false });
    render(<QueryClientProvider client={createQueryClient()}><AdminDelete kind="users" id="unused" name="Unused Student" confirmation="student@example.test"/></QueryClientProvider>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.type(screen.getByLabelText('Permanent deletion confirmation'), 'student@example.test'); await user.click(screen.getByRole('button', { name: 'Permanently delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Classroom enrollments — 1 (Mechanical Section 1)');
    const retry = await screen.findByRole('button', { name: 'Check deletion again' });
    await user.click(retry); await screen.findByText('Deletion confirmed. Directories refreshed.');
    expect(mocks.api.mock.calls[0]?.[2].patch.operationId).not.toBe(mocks.api.mock.calls[1]?.[2].patch.operationId);
  });
  it('retains the same operation when an account deletion was genuinely interrupted', async () => {
    mocks.api.mockRejectedValueOnce(new ApiError(503, 'ACCOUNT_DELETE_INCOMPLETE', 'Resume saved deletion.')).mockResolvedValueOnce({ id: 'unused', state: 'deleted', replayed: true });
    render(<QueryClientProvider client={createQueryClient()}><AdminDelete kind="users" id="unused" name="Unused Student" confirmation="student@example.test"/></QueryClientProvider>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Delete' })); await user.type(screen.getByLabelText('Permanent deletion confirmation'), 'student@example.test'); await user.click(screen.getByRole('button', { name: 'Permanently delete' }));
    await user.click(await screen.findByRole('button', { name: 'Retry same deletion' })); await screen.findByText('Deletion confirmed. Directories refreshed.');
    expect(mocks.api.mock.calls[0]?.[2].patch.operationId).toBe(mocks.api.mock.calls[1]?.[2].patch.operationId);
  });
  it('does not dispatch a cancelled deletion', async () => {
    render(<QueryClientProvider client={createQueryClient()}><AdminDelete kind="subjects" id="offering" name="Mathematics"/></QueryClientProvider>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Delete' })); await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.api).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
