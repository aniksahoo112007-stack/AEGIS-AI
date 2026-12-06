import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { predictiveBaselineSchema } from '@aegis/shared';
import PredictiveLab from '../pages/PredictiveLab';
import FacultyEarlyWarning from '../components/FacultyEarlyWarning';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn(), uid: 'student' }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: mocks.uid } }) }));
const at = '2026-12-06T04:00:00.000Z';
function baseline() { return predictiveBaselineSchema.parse({ version: '5.0.0', fingerprint: 'source-revision-a', calculatedAt: at, sourceFreshness: at, complete: true,
  overall: { present: 60, conducted: 100, percentage: 60, aggregation: 'recorded_class_ratio_not_official_policy' },
  policy: { name: 'Institution support policy', version: 1, configured: true, attendanceRequirement: 65, attendanceWarning: 75, lowPerformance: 50 },
  subjects: [{ id: 'python', name: 'Python', present: 60, conducted: 100, excused: 0, scheduledRemaining: null, gradingBasis: 'recorded_points_only', recorded: [{ id: 'graded', score: 355, maxScore: 400, weight: null }], pending: [], risk: { subjectId: 'python', name: 'Python', classification: 'attention', attendance: 60, conducted: 100, requiredConsecutive: 15, target: 65, factors: [], missing: ['Future schedule unavailable.'], evaluatedAt: at, sourceFreshness: at } }], limitations: ['Future schedules are hypothetical; no official grade policy is assumed.'] }); }
function mount() { return render(<MemoryRouter><QueryClientProvider client={createQueryClient()}><PredictiveLab/></QueryClientProvider></MemoryRouter>); }
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => { mocks.uid = 'student'; vi.stubGlobal('ResizeObserver', class { observe() { /* JSDOM has no layout; real geometry remains operator acceptance. */ } unobserve() { /* No observed targets in this fixture. */ } disconnect() { /* No browser observer to release. */ } }); mocks.api.mockReset(); mocks.api.mockResolvedValue(baseline()); });

describe('Phase05 offline-capable What-if Lab', () => {
  it('updates exact charts and metrics locally without requests on slider interaction', async () => {
    const user = userEvent.setup(); mount();
    await user.type(await screen.findByLabelText('How many classes are left? (assumption)'), '20');
    fireEvent.change(screen.getByRole('slider', { name: 'Expected absences slider' }), { target: { value: '2' } });
    expect(screen.getAllByText('65.0%').length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: /Hypothetical attendance by future class count/ })).toBeInTheDocument();
    await user.click(screen.getByText(/Chart values and target/));
    const table = screen.getByRole('table', { name: 'Calculated attendance values; sampled class counts, not dates' });
    expect(within(table).getAllByText('65.0%').length).toBeGreaterThan(0);
    expect(mocks.api).toHaveBeenCalledTimes(1); expect(mocks.api.mock.calls[0]?.[0]).toBe('/student/predictive');
    expect(mocks.api.mock.calls.some(call => String(call[0]).includes('/ai/'))).toBe(false);
  });
  it('compares multiple hypothetical assessments without changing official values and resets assumptions', async () => {
    const user = userEvent.setup(); mount();
    await user.type(await screen.findByLabelText('How many classes are left? (assumption)'), '20');
    await user.click(screen.getByRole('button', { name: 'Add hypothetical assessment' }));
    await user.type(screen.getByLabelText('Maximum marks 1'), '100'); await user.type(screen.getByLabelText('Expected marks 1'), '24');
    expect(screen.getAllByText('75.8%').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Add hypothetical assessment' }));
    await user.type(screen.getByLabelText('Maximum marks 2'), '50'); await user.type(screen.getByLabelText('Expected marks 2'), '50');
    expect(screen.getAllByText('78.0%').length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText('Comparison name'), 'Two assessment strategy');
    await user.click(screen.getByRole('button', { name: /Compare current assumptions/ }));
    expect(screen.getByText('Two assessment strategy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset to recorded baseline' }));
    expect(screen.queryByLabelText('Expected marks 1')).not.toBeInTheDocument(); expect(screen.queryByText('Two assessment strategy')).not.toBeInTheDocument();
    expect(screen.getByLabelText('How many classes are left? (assumption)')).toHaveValue(null); expect(mocks.api).toHaveBeenCalledTimes(1);
  });
  it('keeps valid loaded evidence on transient refresh failure but hides it on authorization denial', async () => {
    const user = userEvent.setup(); mount(); await screen.findByLabelText('How many classes are left? (assumption)');
    mocks.api.mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'Transient baseline error.'));
    await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    await screen.findByText(/Previously loaded records are still displayed/); expect(screen.getByLabelText('How many classes are left? (assumption)')).toBeInTheDocument();
    mocks.api.mockRejectedValue(new ApiError(403, 'ACADEMIC_SCOPE_DENIED', 'Academic access revoked.'));
    await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    await screen.findByText('Academic access revoked.'); expect(screen.queryByLabelText('How many classes are left? (assumption)')).not.toBeInTheDocument();
  });
  it('refreshes and clears comparisons after an evidence revision, without persisting a scenario', async () => {
    const user = userEvent.setup(); mount(); await screen.findByLabelText('How many classes are left? (assumption)');
    await user.type(screen.getByLabelText('Comparison name'), 'Old evidence scenario'); await user.click(screen.getByRole('button', { name: /Compare current assumptions/ }));
    expect(screen.getByText('Old evidence scenario')).toBeInTheDocument(); mocks.api.mockResolvedValue({ ...baseline(), fingerprint: 'source-revision-b' });
    await user.click(screen.getByRole('button', { name: 'Refresh records' }));
    await waitFor(() => expect(screen.queryByText('Old evidence scenario')).not.toBeInTheDocument());
    expect(mocks.api.mock.calls.every(call => call[2]?.patch === undefined)).toBe(true);
  });
  it('shows honest insufficient-data states instead of fabricated academic evidence', async () => {
    const empty = baseline(); empty.subjects = []; empty.overall = { present: 0, conducted: 0, percentage: null, aggregation: 'recorded_class_ratio_not_official_policy' }; mocks.api.mockResolvedValue(empty); mount();
    expect(await screen.findByText('No enrolled subject evidence')).toBeInTheDocument(); expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });
  it('withholds full-record projections when the authorized evidence window is incomplete', async () => {
    mocks.api.mockResolvedValue({ ...baseline(), complete: false }); mount();
    expect(await screen.findByText('Forecast withheld for incomplete evidence')).toBeInTheDocument(); expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });
  it('filters assigned faculty evidence locally and only requests a scoped baseline after explicit inspection', async () => {
    mocks.uid = 'faculty';
    const risk = baseline().subjects[0]?.risk; if (!risk) throw new Error('Fixture risk missing');
    const summary = { measuredAt: at, classroomId: 'room', limited: false, pendingGrades: 0, subjects: [{ id: 'python', name: 'Python', attendance: 60, performance: 75, graded: 3 }], students: [
      { id: 'student', displayName: 'Student A', attendance: 60, performance: 75, category: 'watch', evidenceComplete: true, signals: [], forecast: [risk] },
      { id: 'other', displayName: 'Student B', attendance: 90, performance: 80, category: 'routine_monitoring', evidenceComplete: true, signals: [], forecast: [{ ...risk, classification: 'no_observation', attendance: 90 }] },
    ], limitations: [] };
    mocks.api.mockImplementation(async (path: string) => path.endsWith('/predictive') ? baseline() : summary);
    render(<MemoryRouter><QueryClientProvider client={createQueryClient()}><FacultyEarlyWarning classroomId="room"/></QueryClientProvider></MemoryRouter>);
    const user = userEvent.setup(); await screen.findByText('Early Warning Center');
    await user.selectOptions(screen.getByLabelText('Support indicator'), 'no_observation');
    const table = screen.getByRole('table', { name: /1 student-subject rows/ });
    expect(within(table).queryByText(/Student A/)).not.toBeInTheDocument(); expect(within(table).getByText(/Student B/)).toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'View student recovery options' }));
    await screen.findByRole('heading', { name: 'Student B · Python' });
    await waitFor(() => expect(mocks.api.mock.calls.some(call => call[0] === '/faculty/classrooms/room/students/other/predictive')).toBe(true));
    const advanced = screen.getByText('Open advanced recovery calculation');
    expect(advanced.parentElement).not.toHaveAttribute('open');
    await user.click(advanced); expect(advanced.parentElement).toHaveAttribute('open');
    await user.type(screen.getByLabelText('How many classes are left? (assumption)'), '20');
    expect(screen.getByRole('table', { name: 'Recovery calculation for Student B: Python' })).toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledTimes(2);
    expect(mocks.api.mock.calls.some(call => String(call[0]).includes('/ai/'))).toBe(false);
  });
});
