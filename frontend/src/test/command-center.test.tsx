import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { academicOverviewSchema, goalWriteSchema, rosterSchema } from '@aegis/shared';
import { z } from 'zod';
import type { ReactNode } from 'react';
import { StudentCenter, RecoveryCalculator } from '../pages/StudentCenter';
import FacultyCenter from '../pages/FacultyCenter';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn<(...args: unknown[]) => Promise<unknown>>() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student' } }) }));
const now = '2026-12-04T06:00:00.000Z';
const base = { institutionId: 'institution', synthetic: true, createdAt: now, updatedAt: now };
function overview() { return academicOverviewSchema.parse({ calculatedAt: now, source: 'persisted_records', truncated: false, attendance: { present: 0, absent: 0, excused: 0, conducted: 0, percentage: null }, attendanceRecords: [], subjects: [], assessments: [], results: [], goals: [], completion: { completed: 0, total: 0, percentage: null }, evidenceIds: [], freshness: null, missing: ['Attendance records'] }); }
function mount(element: ReactNode, setup?: ReturnType<typeof createQueryClient>) {
  const client = setup ?? createQueryClient();
  return { client, ...render(<QueryClientProvider client={client}>{element}</QueryClientProvider>) };
}
beforeEach(() => { mocks.api.mockReset(); });
describe('connected academic frontend', () => {
  it('calculates recovery from actual counts and labels hypothetical schedules', async () => {
    const user = userEvent.setup(); mount(<RecoveryCalculator attended={12} conducted={25}/>);
    expect(screen.getByText('40 consecutive attended classes needed')).toBeInTheDocument();
    expect(screen.getByText(/No future schedule is connected/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Hypothetical remaining classes'), '20');
    expect(screen.getByText('Target mathematically unreachable under these assumptions')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Target percentage')); await user.type(screen.getByLabelText('Target percentage'), '0');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a target above 0');
  });
  it('retains loaded goals during refresh errors instead of showing an empty state', async () => {
    const user = userEvent.setup(), client = createQueryClient(), data = overview();
    data.goals = [{ ...base, id: 'goal', studentId: 'student', revision: 0, title: 'Existing study target', kind: 'study', target: 4, progress: 1, targetDate: null, subjectId: null, status: 'active' }];
    // Isolate the explicit refresh; production academic queries also revalidate on mount.
    client.setQueryDefaults(['academics', 'student'], { refetchOnMount: false });
    client.setQueryData(['academics', 'student'], data); mocks.api.mockRejectedValue(new Error('Temporary service outage'));
    mount(<StudentCenter view="goals"/>, client); await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Previously loaded records are still displayed');
    expect(screen.getByText('Existing study target')).toBeInTheDocument(); expect(mocks.api).toHaveBeenCalledTimes(1);
  });
  it('hides previously loaded academic data when access is revoked', async () => {
    const user = userEvent.setup(), client = createQueryClient(), data = overview();
    data.goals = [{ ...base, id: 'private-goal', studentId: 'student', revision: 0, title: 'Previously authorized private goal', kind: 'study', target: 4, progress: 1, targetDate: null, subjectId: null, status: 'active' }];
    // Isolate the explicit refresh; production academic queries also revalidate on mount.
    client.setQueryDefaults(['academics', 'student'], { refetchOnMount: false });
    client.setQueryData(['academics', 'student'], data); mocks.api.mockRejectedValue(new ApiError(403, 'ACADEMIC_SCOPE_DENIED', 'Access is no longer available.'));
    mount(<StudentCenter view="goals"/>, client); expect(screen.getByText('Previously authorized private goal')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Access is no longer available');
    expect(screen.queryByText('Previously authorized private goal')).not.toBeInTheDocument(); expect(mocks.api).toHaveBeenCalledTimes(1);
  });
  it('prevents duplicate goal submissions and invalidates the user-scoped query after success', async () => {
    const user = userEvent.setup(), data = overview(), gate: { release?: () => void } = {};
    mocks.api.mockImplementation(async (path, _schema, options) => {
      if (path === '/student/academics') return structuredClone(data);
      await new Promise<void>(resolve => { gate.release = resolve; });
      const input = z.object({ patch: goalWriteSchema }).parse(options);
      data.goals = [{ ...base, id: 'new-goal', studentId: 'student', revision: 0, ...input.patch.goal }];
      return { id: 'new-goal', revision: 0, replayed: false };
    });
    mount(<StudentCenter view="goals"/>); await screen.findByLabelText('Goal title');
    await user.type(screen.getByLabelText('Goal title'), 'Four focused sessions');
    await user.dblClick(screen.getByRole('button', { name: 'Save goal' }));
    expect(mocks.api.mock.calls.filter(call => String(call[0]).startsWith('/student/goals/'))).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await act(async () => { gate.release?.(); });
    expect(await screen.findByText('Goal saved.')).toBeInTheDocument();
    expect(await screen.findByText('Four focused sessions')).toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(call => call[0] === '/student/academics')).toHaveLength(2);
  });
  it('requires attendance confirmation and sends one bounded operation', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
    const user = userEvent.setup();
    const roster = rosterSchema.parse({ classroomId: 'room', subjects: [{ ...base, id: 'subject', name: 'Python', code: 'CS101', classroomId: 'room', facultyIds: ['faculty'], status: 'active' }], students: [{ id: 'student', displayName: 'Student One' }], limited: false });
    mocks.api.mockImplementation(async path => {
      if (String(path).startsWith('/faculty/classrooms?')) return { items: [{ id: 'room', name: 'Classroom', departmentId: 'department', facultyIds: ['faculty'], status: 'active' }], nextCursor: null };
      if (String(path).endsWith('/roster')) return roster;
      if (String(path).endsWith('/assessments')) return { assessments: [], results: [], limited: false };
      if (String(path).startsWith('/faculty/attendance/sessions')) return { id: 'session', revision: 0, replayed: false };
      return { items: [], nextCursor: null };
    });
    mount(<FacultyCenter/>); await user.click(await screen.findByRole('button', { name: 'Open attendance register' }));
    const register = (await screen.findByRole('heading', { name: 'Record attendance' })).parentElement;
    if (!register) throw new Error('Attendance register missing');
    await user.selectOptions(within(register).getByLabelText('Authorized subject'), 'subject');
    await user.click(screen.getByRole('button', { name: 'Mark all present' }));
    await user.click(screen.getByRole('button', { name: 'Review attendance submission' }));
    const dialog = await screen.findByRole('dialog');
    expect(mocks.api.mock.calls.filter(call => call[0] === '/faculty/attendance/sessions')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Confirm submission' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Attendance saved'));
    expect(mocks.api.mock.calls.filter(call => call[0] === '/faculty/attendance/sessions')).toHaveLength(1);
  });
});
