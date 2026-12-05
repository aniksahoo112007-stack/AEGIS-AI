import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { z } from 'zod';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import SavedPractice from '../components/SavedPractice';
import PracticeLearningHub from '../pages/PracticeLearningHub';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student' } }) }));
const at = new Date().toISOString();
function saved(status: 'pending' | 'failed' | 'evaluated' = 'pending') { return { id: 'owned-practice', runId: 'generation-run', topic: 'Python functions', difficulty: 'introductory', providerMode: 'groq', official: false, createdAt: at, subjectId: 'python', questions: [{ id: 'question-1', prompt: 'Explain a return value.' }], submitted: true, status, submission: { runId: 'evaluation-run', createdAt: at, leaseExpiresAt: new Date(Date.now() + 60000).toISOString(), answers: [{ questionId: 'question-1', response: 'My persisted student response.' }], error: status === 'failed' ? 'Evaluation interrupted.' : null }, evaluation: status === 'evaluated' ? { score: 82, feedback: 'Review the returned value.', answers: [{ questionId: 'question-1', response: 'My persisted student response.', referenceAnswer: 'A return passes a value to the caller.', rubric: 'Explain the caller.' }], limitations: ['Advisory only.'] } : null }; }
function mount(element = <SavedPractice id="owned-practice"/>) { return render(<MemoryRouter initialEntries={['/app/student/learning?practice=owned-practice']}><QueryClientProvider client={createQueryClient()}>{element}</QueryClientProvider></MemoryRouter>); }
beforeEach(() => { mocks.api.mockReset(); mocks.api.mockResolvedValue(saved()); });
describe('Saved student Practice & Learning Hub', () => {
  it.each(['pending', 'failed'] as const)('restores %s responses without editable fields or answer keys after remount', async status => {
    mocks.api.mockResolvedValue(saved(status)); const first = mount();
    expect(await screen.findByText('My persisted student response.')).toBeInTheDocument(); expect(screen.queryByRole('textbox')).not.toBeInTheDocument(); expect(screen.queryByText(/Reference answer:/)).not.toBeInTheDocument();
    first.unmount(); mount(); expect(await screen.findByText('My persisted student response.')).toBeInTheDocument();
  });
  it('renders completed feedback and reference answers without another submission form', async () => {
    mocks.api.mockResolvedValue(saved('evaluated')); mount();
    expect(await screen.findByText('Advisory practice score 82/100')).toBeInTheDocument(); expect(screen.getByText('Reference answer: A return passes a value to the caller.')).toBeInTheDocument(); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  it('hides saved content after an ownership refresh denial', async () => {
    const user = userEvent.setup(); mount(); await screen.findByText('My persisted student response.'); mocks.api.mockRejectedValue(new ApiError(403, 'AI_SCOPE_DENIED', 'Access revoked.'));
    await user.click(screen.getByRole('button', { name: 'Refresh saved assessment' })); await screen.findByText('Access revoked.'); expect(screen.queryByText('My persisted student response.')).not.toBeInTheDocument();
  });
  it('shows actual Hub metrics and restores a selected saved draft from the URL', async () => {
    mocks.api.mockImplementation(async (path: string) => path.startsWith('/ai/practice?') ? { items: [{ ...saved(), submission: undefined, evaluation: undefined, questions: undefined }], counts: { generated: 1, evaluated: 0, pending: 1, failed: 0, unattempted: 0 }, subjects: [{ id: 'python', name: 'Python' }], scope: 'Metrics cover all currently authorized saved drafts.', limited: false, nextCursor: null } : saved());
    mount(<PracticeLearningHub/>); expect(await screen.findByText('My persisted student response.')).toBeInTheDocument(); expect(screen.getByRole('link', { name: /Generate New Practice/ })).toHaveAttribute('href', '/app/student/copilot?workflow=practice'); expect(screen.getByRole('button', { name: 'View Submission' })).toBeInTheDocument();
  });
  it('reuses the recovery operation ID after a lost retry response while keeping answers locked', async () => {
    const failed = saved('failed'); let requests = 0;
    mocks.api.mockImplementation(async (path: string) => {
      if (path.endsWith('/recover')) { if (++requests === 1) throw new Error('Recovery response lost.'); return { id: 'new-evaluation' }; }
      return { ...failed, submission: { ...failed.submission, canRetry: true, retryCount: 0 } };
    });
    const user = userEvent.setup(); mount();
    await user.click(await screen.findByRole('button', { name: 'Retry saved evaluation' }));
    await user.click(await screen.findByRole('button', { name: 'Retry same recovery operation' }));
    const calls = mocks.api.mock.calls.filter(call => String(call[0]).endsWith('/recover'));
    const read = (value: unknown) => z.object({ patch: z.object({ operationId: z.uuid() }) }).parse(value).patch.operationId;
    expect(calls).toHaveLength(2); expect(read(calls[0]?.[2])).toBe(read(calls[1]?.[2])); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
