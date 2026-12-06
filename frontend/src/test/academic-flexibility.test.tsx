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
  it('does not dispatch a cancelled deletion', async () => {
    render(<QueryClientProvider client={createQueryClient()}><AdminDelete kind="subjects" id="offering" name="Mathematics"/></QueryClientProvider>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Delete' })); await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.api).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
