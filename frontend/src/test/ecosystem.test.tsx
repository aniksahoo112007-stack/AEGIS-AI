import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { accountProvisionSchema, accountProvisionResultSchema, type AccountProvision } from '@aegis/shared';
import AccountProvisioning from '../components/AccountProvisioning';
import InstitutionManagement, { EnrollmentManagement } from '../pages/InstitutionManagement';
import { createQueryClient } from '../lib/query';
const mocks = vi.hoisted(() => ({ api: vi.fn(), reset: vi.fn(), auth: { name: 'unchanged-admin-session' } }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' } }) }));
vi.mock('../lib/firebase', () => ({ requireAuth: async () => mocks.auth }));
vi.mock('firebase/auth', () => ({ sendPasswordResetEmail: mocks.reset }));
const at = '2026-12-06T00:00:00.000Z', operation = '73009c6f-7b4a-4c1d-a7fa-bb7edaf2b012';
const room = { id: 'room', name: 'Year One', departmentId: 'department', facultyIds: ['faculty-good'], status: 'active', revision: 0 };
function completed(request: AccountProvision, mode: 'emulator' | 'production' = 'emulator') {
  return accountProvisionResultSchema.parse({ ...request, uid: 'created-student', state: 'completed', attempts: 1, mode, error: null, canResume: false, nextAction: 'Request password setup, then email verification.', createdAt: at, updatedAt: at, request });
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.removeAttribute('open'); } });
  mocks.api.mockImplementation(async (path: string) => {
    if (path === '/auth/password-policy') return { minimumLength: 12, maximumLength: 128, uppercase: true, lowercase: true, number: true, symbol: true };
    if (path === '/auth/email/status') return { enabled: false, mode: 'emulator', message: 'No production email is sent locally.' };
    if (path.startsWith('/admin/directory/departments')) return { items: [{ id: 'department', name: 'Computing', status: 'active' }], nextCursor: null };
    if (path.startsWith('/admin/directory/classrooms/')) return room;
    if (path.startsWith('/admin/directory/classrooms')) return { items: [room], nextCursor: null };
    if (path.startsWith('/admin/users')) return { items: [{ id: 'faculty-good', displayName: 'Assigned Teacher', departmentId: 'department' }, { id: 'faculty-other', displayName: 'Other Teacher', departmentId: 'department' }], nextCursor: null };
    if (path.startsWith('/admin/directory/subjects')) return { items: [], nextCursor: null };
    throw new Error(`Unexpected fixture path: ${path}`);
  });
});
function wrap(children: ReactNode) { const client = createQueryClient(); return { ...render(<QueryClientProvider client={client}>{children}</QueryClientProvider>), client }; }
describe('Phase05.1 administrator academic actions', () => {
  it('opens a named canonical classroom roster only on explicit inspection and preserves navigation context', async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (path: string, schema: unknown, options?: unknown) => {
      if (path.startsWith('/admin/classrooms/room/enrollments')) return { items: [], nextCursor: null };
      if (path === '/admin/classrooms/room/roster') return { classroomId: 'room', subjects: [{ id: 'python', name: 'Python' }], students: [{ id: 'student', displayName: 'New Learner' }], limited: false };
      return original?.(path, schema, options);
    });
    wrap(<MemoryRouter initialEntries={['/app/administrator/enrollments?classroom=room']}><EnrollmentManagement/></MemoryRouter>);
    const button = await screen.findByRole('button', { name: 'Inspect named classroom roster' });
    expect(mocks.api.mock.calls.some(call => String(call[0]).endsWith('/roster'))).toBe(false);
    await userEvent.setup().click(button);
    expect(await screen.findByText('New Learner')).toBeInTheDocument(); expect(screen.getByRole('table', { name: 'Active students enrolled in this classroom' })).toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(call => String(call[0]).endsWith('/roster'))).toHaveLength(1);
    expect(mocks.api.mock.calls.some(call => String(call[0]).includes('/ai/'))).toBe(false);
  });
  it('derives subject department from the selected classroom and only offers its assigned teachers', async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (path: string, schema: unknown, options?: { patch?: unknown }) => path === '/admin/subjects' || path.startsWith('/admin/subjects/') ? { id: 'new-subject', revision: 0, replayed: false } : original?.(path, schema, options));
    wrap(<InstitutionManagement kind="subjects"/>); const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Python Seminar'); await user.type(screen.getByLabelText('Institutional code'), 'PYS');
    await user.click(await within(screen.getByRole('group', { name: 'Department association' })).findByRole('checkbox', { name: /Computing/ }));
    await user.click(await within(screen.getByRole('group', { name: 'Classroom association' })).findByRole('checkbox', { name: /Year One/ }));
    expect(await screen.findByRole('checkbox', { name: /Assigned Teacher/ })).toBeEnabled();
    expect(screen.queryByRole('checkbox', { name: /Other Teacher/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Assigned Teacher/ })); await user.click(screen.getByRole('button', { name: 'Save institutional record' }));
    await screen.findByText(/Institutional record saved/);
    expect(mocks.api.mock.calls.find(call => String(call[0]).startsWith('/admin/subjects/'))?.[2]).toMatchObject({ patch: { value: { classroomId: 'room', departmentId: 'department', facultyIds: ['faculty-good'] } } });
  });
  it('creates a student through the backend without creating a browser Auth identity or sending an automatic email', async () => {
    const original = mocks.api.getMockImplementation(); let saved: ReturnType<typeof completed> | null = null;
    mocks.api.mockImplementation(async (path: string, schema: unknown, options?: { patch?: AccountProvision & { temporaryPassword?: string } }) => {
      if (path === '/admin/accounts' && options?.patch) { const { temporaryPassword: _credential, ...request } = options.patch; saved = completed(accountProvisionSchema.parse(request)); return saved; }
      if (path.startsWith('/admin/accounts/')) { if (!saved) throw new Error('Operation not saved yet'); return saved; }
      return original?.(path, schema, options);
    });
    function Form() { const [id, setId] = useState(''); return <AccountProvisioning initialRole="student" operationId={id} onOperation={setId} close={() => {}}/>; }
    wrap(<Form/>); const user = userEvent.setup();
    await user.type(screen.getByLabelText('Full name'), 'New Learner'); await user.type(screen.getByLabelText('Email address'), 'learner@example.test'); await user.type(screen.getByLabelText('Student / enrollment identifier'), 'ST-2026');
    await user.click(await screen.findByRole('checkbox', { name: /Computing/ })); await user.click(await screen.findByRole('checkbox', { name: /Year One/ }));
    await user.type(screen.getByLabelText('Temporary password'), 'aA7!' + 'x'.repeat(20));
    await user.click(screen.getByRole('button', { name: 'Create account and assignments' }));
    await screen.findByText('Account and academic assignments saved. Personal password change and email verification are still required.');
    expect(mocks.api.mock.calls.find(call => call[0] === '/admin/accounts')?.[2]).toMatchObject({ patch: { role: 'student', classroomId: 'room', departmentId: 'department', identifier: 'ST-2026', operationId: expect.any(String) } });
    expect(mocks.reset).not.toHaveBeenCalled(); expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume same account setup' })).not.toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(call => call[0] === '/admin/accounts')).toHaveLength(1);
    await waitFor(() => expect(screen.getByLabelText('Temporary password')).toHaveValue(''));
  });
  it('restores a saved production operation and requests password-free account instructions only on explicit action', async () => {
    const request: AccountProvision = { operationId: operation, displayName: 'Saved Learner', email: 'saved@example.test', identifier: 'ST-2', departmentId: 'department', role: 'student', classroomId: 'room' };
    mocks.api.mockImplementation(async (path: string) => path === '/auth/password-policy' ? { minimumLength: 12, maximumLength: 128, uppercase: true, lowercase: true, number: true, symbol: true } : path === '/auth/email/status' ? { enabled: true, mode: 'production', message: 'Approved email is available.' } : path.endsWith('/email') ? { state: 'accepted', delivery: 'unconfirmed', message: 'Brevo accepted the email request. Delivery has not been verified.' } : completed(request, 'production'));
    wrap(<AccountProvisioning initialRole="student" operationId={operation} onOperation={() => {}} close={() => {}}/>);
    const button = await screen.findByRole('button', { name: 'Request account instructions email' }); expect(mocks.reset).not.toHaveBeenCalled();
    await userEvent.setup().click(button);
    expect(await screen.findByText(/Delivery has not been verified/)).toBeInTheDocument();
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(mocks.api.mock.calls.find(call => String(call[0]).endsWith('/email'))?.[2]).toMatchObject({ patch: { kind: 'welcome' } });
    expect(screen.queryByRole('link', { name: 'Open local password setup' })).not.toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(call => call[2]?.patch !== undefined)).toHaveLength(1);
    expect(JSON.stringify(mocks.api.mock.calls.find(call => String(call[0]).endsWith('/email'))?.[2])).not.toMatch(/password|credential/i);
  });
  it('resumes a failed saved operation with its original immutable request instead of generating a second identity', async () => {
    const request: AccountProvision = { operationId: operation, displayName: 'Interrupted Learner', email: 'saved@example.test', identifier: 'ST-2', departmentId: 'department', role: 'student', classroomId: 'room' };
    mocks.api.mockImplementation(async (path: string) => path === '/auth/password-policy' ? { minimumLength: 12, maximumLength: 128, uppercase: true, lowercase: true, number: true, symbol: true } : path === '/auth/email/status' ? { enabled: false, mode: 'emulator', message: 'Local only.' } : path.endsWith('/resume') ? completed(request) : { ...completed(request), state: 'needs_repair', canResume: true, error: 'PROVISIONING_RETRY_REQUIRED' });
    wrap(<AccountProvisioning initialRole="student" operationId={operation} onOperation={() => {}} close={() => {}}/>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Resume same account setup' }));
    await screen.findByText('Account and academic assignments saved. Personal password change and email verification are still required.');
    expect(mocks.api.mock.calls.filter(call => call[2]?.patch !== undefined).map(call => [call[0], call[2].patch])).toEqual([[`/admin/accounts/${operation}/resume`, {}]]);
  });
});
