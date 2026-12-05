import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { academicOverviewSchema, calculateIntelligence, DEFAULT_SUPPORT_POLICY, reconcileSchema, twinResponseSchema, facultyAssessmentsSchema, rosterSchema } from '@aegis/shared';
import BatchGrading from '../components/BatchGrading';
import IntelligenceTwin from '../pages/IntelligenceTwin';
import IntelligenceShell from '../layouts/IntelligenceShell';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student' }, me: { mode: 'emulator', profile: { role: 'student', displayName: 'Demo Student' } }, logout: async () => undefined }) }));
vi.mock('../providers/ThemeProvider', () => ({ useTheme: () => ({ theme: 'dark', toggle: () => undefined }) }));
const at = '2026-12-04T12:00:00.000Z';
const base = { institutionId: 'institution', createdAt: at, updatedAt: at, synthetic: true };
function response() {
  const data = academicOverviewSchema.parse({ calculatedAt: at, source: 'persisted_records', truncated: false, attendance: { present: 0, absent: 0, excused: 0, conducted: 0, percentage: null }, attendanceRecords: [], subjects: [{ ...base, id: 'python', name: 'Python', code: 'PY', classroomId: 'room', facultyIds: ['faculty'], status: 'active' }], assessments: [], results: [], goals: [], topicMastery: [], completion: { completed: 0, total: 0, percentage: null }, evidenceIds: [], freshness: null, missing: ['Attendance records'] });
  return twinResponseSchema.parse({ snapshot: calculateIntelligence(data, DEFAULT_SUPPORT_POLICY, at), policy: DEFAULT_SUPPORT_POLICY, fingerprint: 'a'.repeat(64), persisted: false, savedAt: null, stale: false, history: [] });
}
function mount() {
  const client = createQueryClient();
  render(<QueryClientProvider client={client}><IntelligenceTwin/></QueryClientProvider>);
  return client;
}
beforeEach(() => {
  mocks.api.mockReset();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => vi.unstubAllGlobals());
describe('Phase 03 evidence interface', () => {
  it('keeps closed mobile navigation inert and disables background interaction while its drawer is open', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const user = userEvent.setup(); render(<MemoryRouter><IntelligenceShell/></MemoryRouter>);
    const sidebar = document.querySelector('aside');
    expect(sidebar).toHaveAttribute('inert'); expect(sidebar).toHaveAttribute('aria-hidden', 'true');
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(sidebar).not.toHaveAttribute('inert'); expect(sidebar).toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector('.workspace-body')).toHaveAttribute('inert');
    await user.keyboard('{Escape}'); expect(sidebar).toHaveAttribute('inert');
  });
  it('validates batch marks and requires confirmation before saving an official zero', async () => {
    const user = userEvent.setup(), client = createQueryClient();
    const assessment = facultyAssessmentsSchema.shape.assessments.element.parse({ ...base, id: 'assessment', subjectId: 'python', classroomId: 'room', title: 'Published assessment', dueAt: at, maxScore: 100, status: 'published', createdBy: 'faculty', revision: 1 });
    const roster = rosterSchema.parse({ classroomId: 'room', subjects: [], students: [{ id: 'student', displayName: 'Demo Student' }], limited: false });
    mocks.api.mockResolvedValue({ id: 'assessment', revision: 1, replayed: false });
    render(<QueryClientProvider client={client}><BatchGrading assessment={assessment} roster={roster} results={[]} disabled={false}/></QueryClientProvider>);
    await user.type(screen.getByRole('spinbutton', { name: 'Marks for Demo Student' }), '0');
    await user.click(screen.getByRole('button', { name: 'Review batch marks' }));
    expect(mocks.api).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm submission' }));
    expect(await screen.findByText('Official marks saved.')).toBeInTheDocument();
    const input = z.object({ patch: z.object({ records: z.array(z.object({ score: z.number() })) }) }).parse(mocks.api.mock.calls[0]?.[2]);
    expect(input.patch.records[0]?.score).toBe(0);
  });
  it('keeps missing evidence explicit and node selection read-only', async () => {
    mocks.api.mockResolvedValue(response()); const user = userEvent.setup(); mount();
    const node = await screen.findByRole('button', { name: /Topic evidence/ });
    await user.click(node);
    expect(within(screen.getByLabelText('Selected evidence inspector')).getByText('No authorized topic evidence is available.')).toBeInTheDocument();
    expect(node).toHaveAttribute('data-status', 'missing'); expect(node).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.api).toHaveBeenCalledTimes(1); expect(mocks.api.mock.calls[0]?.[0]).toBe('/student/intelligence');
    expect(screen.getByText(/not failure probabilities/)).toBeInTheDocument();
  });
  it('reuses the same operation identifier when retrying a failed reconciliation', async () => {
    const data = response(), user = userEvent.setup(); let writes = 0;
    mocks.api.mockImplementation(async path => { if (path === '/student/intelligence') return data; if (++writes === 1) throw new Error('Temporary save failure'); return { ...data, persisted: true, savedAt: at }; });
    mount(); await user.click(await screen.findByRole('button', { name: 'Save evidence snapshot' }));
    await user.click(await screen.findByRole('button', { name: 'Retry saved operation' }));
    expect(await screen.findByText('Saved evidence verified')).toBeInTheDocument();
    const requests = mocks.api.mock.calls.filter(call => call[0] === '/student/intelligence/reconcile');
    const parse = (input: unknown) => z.object({ patch: reconcileSchema }).parse(input);
    expect(requests).toHaveLength(2); expect(parse(requests[0]?.[2]).patch.operationId).toBe(parse(requests[1]?.[2]).patch.operationId);
  });
  it('hides cached intelligence after access is revoked', async () => {
    const data = response(), user = userEvent.setup(); mocks.api.mockResolvedValueOnce(data).mockRejectedValue(new ApiError(403, 'SCOPE_DENIED', 'Scope revoked'));
    mount(); await screen.findByRole('button', { name: /Topic evidence/ }); await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Scope revoked');
    expect(screen.queryByLabelText('Interactive academic evidence map')).not.toBeInTheDocument();
  });
  it('opens authorized page navigation with Ctrl+K and never searches academic data', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/app/student']}><IntelligenceShell/></MemoryRouter>);
    await user.keyboard('{Control>}k{/Control}');
    const dialog = screen.getByRole('dialog', { name: 'Authorized workspace navigation' });
    expect(within(dialog).getByRole('button', { name: 'Academic Digital Twin' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'User directory' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Search authorized pages' }), 'policy');
    expect(within(dialog).getByText('No authorized page matches this search.')).toBeInTheDocument();
    expect(mocks.api).not.toHaveBeenCalled();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
