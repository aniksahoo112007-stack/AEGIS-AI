import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ReferencePicker } from '../pages/InstitutionManagement';
import IntelligenceShell from '../layouts/IntelligenceShell';
import { createQueryClient } from '../lib/query';
const mocks = vi.hoisted(() => ({ api: vi.fn(), logout: vi.fn() }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' }, me: { mode: 'emulator', profile: { role: 'administrator', theme: 'light', displayName: 'Institution Admin' } }, logout: mocks.logout }) }));
vi.mock('../providers/ThemeProvider', () => ({ useTheme: () => ({ theme: 'light', toggle: vi.fn(), restoreSavedTheme: vi.fn() }) }));
beforeEach(() => { vi.clearAllMocks(); mocks.logout.mockResolvedValue(undefined); });
describe('targeted administrator workflow regressions, mocked services only', () => {
  it('requests department-scoped active classrooms and separates cached options when the parent changes', async () => {
    mocks.api.mockImplementation(async (path: string) => ({ items: [{ id: path.includes('departmentId=first') ? 'room-one' : 'room-two', name: path.includes('departmentId=first') ? 'First classroom' : 'Second classroom', departmentId: path.includes('departmentId=first') ? 'first' : 'second', status: 'active' }], nextCursor: null }));
    const client = createQueryClient(), change = vi.fn();
    const view = render(<QueryClientProvider client={client}><ReferencePicker label="Classroom enrollment" kind="classrooms" departmentId="first" value={[]} change={change}/></QueryClientProvider>);
    await userEvent.setup().click(await screen.findByRole('checkbox', { name: 'First classroom' })); expect(change).toHaveBeenCalledWith(['room-one']);
    view.rerender(<QueryClientProvider client={client}><ReferencePicker label="Classroom enrollment" kind="classrooms" departmentId="second" value={[]} change={change}/></QueryClientProvider>);
    expect(await screen.findByRole('checkbox', { name: 'Second classroom' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'First classroom' })).not.toBeInTheDocument();
    expect(mocks.api.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining([expect.stringContaining('departmentId=first'), expect.stringContaining('departmentId=second')]));
    expect(mocks.api.mock.calls.every(call => String(call[0]).includes('status=active'))).toBe(true);
    expect(screen.queryByText('room-two')).not.toBeInTheDocument();
  });
  it('invokes the real profile-menu handler once and navigates only after successful logout', async () => {
    render(<MemoryRouter initialEntries={['/app/administrator']}><Routes><Route path="/app/administrator" element={<IntelligenceShell/>}/><Route path="/login" element={<p>Signed-out login page</p>}/></Routes></MemoryRouter>);
    const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
    const menu = screen.getByText('Manage profile').parentElement;
    if (!menu) throw new Error('Profile menu missing');
    await user.click(within(menu).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Signed-out login page')).toBeInTheDocument(); expect(mocks.logout).toHaveBeenCalledTimes(1);
  });
});
