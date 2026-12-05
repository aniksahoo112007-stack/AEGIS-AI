import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { academicOverviewSchema, calculateIntelligence, DEFAULT_SUPPORT_POLICY, twinResponseSchema, workflowDetailSchema, workflowStartSchema } from '@aegis/shared';
import AgentCopilot from '../pages/AgentCopilot';
import AgentMissionControl from '../components/AgentMissionControl';
import AgentOperations from '../pages/AgentOperations';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student' }, me: { profile: { role: 'student', displayName: 'Test Student' } } }) }));
const at = new Date().toISOString(), base = { institutionId: 'institution', createdAt: at, updatedAt: at, synthetic: true };
function evidence() {
  const data = academicOverviewSchema.parse({ calculatedAt: at, source: 'persisted_records', truncated: false, attendance: { present: 0, absent: 0, excused: 0, conducted: 0, percentage: null }, attendanceRecords: [], subjects: [{ ...base, id: 'python', name: 'Python', code: 'PY', classroomId: 'room', facultyIds: ['faculty'], status: 'active' }], assessments: [], results: [], goals: [], topicMastery: [], completion: { completed: 0, total: 0, percentage: null }, evidenceIds: [], freshness: null, missing: ['Attendance records'] });
  return twinResponseSchema.parse({ snapshot: calculateIntelligence(data, DEFAULT_SUPPORT_POLICY, at), policy: DEFAULT_SUPPORT_POLICY, fingerprint: 'a'.repeat(64), persisted: false, savedAt: null, stale: false, history: [] });
}
function detail(status: 'running' | 'completed' | 'failed' = 'completed') {
  return workflowDetailSchema.parse({ run: {
    id: 'run-test', workflow: 'evidence_review', status, providerMode: 'mock', model: 'deterministic-local-mock', createdAt: at, startedAt: at, completedAt: status === 'running' ? null : at, leaseExpiresAt: new Date(Date.now() + 60000).toISOString(), evidenceFingerprint: 'a'.repeat(64), evidenceIds: ['e001'], evidenceGroups: [{ id: 'e001', metric: 'scorePercent', value: 24, sourceIds: ['actual-result'], label: 'Recorded assessment' }], selectedAgents: ['guardian', 'diagnostic'], eventCount: 2,
    usage: { tools: 1, modelRequests: 1, modelAttempts: 0, reservedAttempts: 2, reportedInputTokens: null, reportedOutputTokens: null, reportedTotalTokens: null, usageComplete: false, durationMs: status === 'running' ? null : 25 },
    result: status === 'completed' ? { agents: [{ agent: 'guardian', summary: 'Recorded authorized evidence summary.', evidenceIds: ['e001'], limitations: ['Limited evidence'], findings: [], recommendations: [] }], calculation: null, proposalId: null, practiceId: null } : null,
    error: status === 'failed' ? { code: 'AI_INVALID_OUTPUT', message: 'Model output rejected.' } : null,
  }, events: [{ id: 'event1', sequence: 1, at, type: 'agent_completed', agent: 'guardian', tool: null, message: 'Guardian completed.' }, { id: 'event2', sequence: 2, at, type: 'agent_started', agent: 'diagnostic', tool: null, message: 'Diagnostic started.' }] });
}
function mount() {
  const client = createQueryClient();
  render(<QueryClientProvider client={client}><AgentCopilot/></QueryClientProvider>);
  return client;
}
beforeEach(() => {
  mocks.api.mockReset();
  mocks.api.mockImplementation(async (path: string, _schema: unknown, options?: { patch?: unknown }) => {
    if (path === '/ai/configuration') return { provider: 'mock', model: null, enabled: true, maxCalls: 3, maxTools: 8, timeoutMs: 30000, maxConcurrentPerUser: 2 };
    if (path === '/student/intelligence') return evidence();
    if (path.startsWith('/ai/proposals?')) return { items: [], nextCursor: null };
    if (path.startsWith('/ai/runs?')) return { items: [detail().run], nextCursor: null };
    if (path === '/ai/runs' && options?.patch) return detail().run;
    if (path === '/ai/runs/run-test') return detail();
    throw new Error(`Unexpected test path ${path}`);
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
});
describe('Phase 04 evidence-based Copilot', () => {
  it('discloses mock mode and does not start a workflow on mount', async () => {
    mount(); await screen.findByText('Explicit mock mode');
    expect(screen.getByText(/Local demonstration.+no Gemini calls/)).toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(call => call[0] === '/ai/runs')).toHaveLength(0);
    expect(mocks.api.mock.calls.filter(call => call[0] === '/student/intelligence')).toHaveLength(1);
  });
  it('explains data-policy readiness blockers while retaining deterministic attendance actions', async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation(async (...args) => args[0] === '/ai/configuration' ? { provider: 'auto', model: null, enabled: true, routingReady: false, unavailableReasons: ['External AI is not approved for this account academic data.'], maxCalls: 3, maxTools: 8, timeoutMs: 30000, maxConcurrentPerUser: 2 } : original(...args));
    const user = userEvent.setup(); mount();
    expect(await screen.findByText('External AI is not approved for this account academic data.')).toBeInTheDocument();
    expect(screen.getByText('AI services not ready')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Attendance recovery/i }));
    expect(screen.getByRole('button', { name: 'Start selected workflow' })).toBeEnabled();
    expect(mocks.api.mock.calls.filter(call => call[0] === '/ai/runs')).toHaveLength(0);
  });
  it('reuses the operation ID on an explicit retry after a lost start response', async () => {
    const original = mocks.api.getMockImplementation()!; let writes = 0;
    mocks.api.mockImplementation(async (...args) => { if (args[0] === '/ai/runs' && ++writes === 1) throw new Error('Start response lost'); return original(...args); });
    const user = userEvent.setup(); mount();
    await user.click(await screen.findByRole('button', { name: 'Start selected workflow' }));
    await user.click(await screen.findByRole('button', { name: 'Retry the same operation' }));
    await screen.findByText('Recorded authorized evidence summary.');
    const calls = mocks.api.mock.calls.filter(call => call[0] === '/ai/runs'), read = (value: unknown) => z.object({ patch: workflowStartSchema }).parse(value);
    expect(calls).toHaveLength(2); expect(read(calls[0]?.[2]).patch.operationId).toBe(read(calls[1]?.[2]).patch.operationId);
  });
  it('does not poll terminal results', async () => {
    const user = userEvent.setup(); mount(); await user.click(await screen.findByRole('button', { name: /evidence review/ }));
    await screen.findByText('Recorded authorized evidence summary.');
    const before = mocks.api.mock.calls.filter(call => call[0] === '/ai/runs/run-test').length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2200)); });
    expect(mocks.api.mock.calls.filter(call => call[0] === '/ai/runs/run-test')).toHaveLength(before);
  });
  it('hides cached run evidence after a forbidden refresh', async () => {
    const user = userEvent.setup(); mount(); await user.click(await screen.findByRole('button', { name: /evidence review/ }));
    await screen.findByText('Recorded authorized evidence summary.');
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation(async (...args) => { if (args[0] === '/ai/runs/run-test') throw new ApiError(403, 'SCOPE_DENIED', 'Workflow access revoked'); return original(...args); });
    await user.click(screen.getByRole('button', { name: 'Refresh execution' }));
    expect(await screen.findByText('Workflow access revoked')).toBeInTheDocument();
    expect(screen.queryByText('Recorded authorized evidence summary.')).not.toBeInTheDocument();
  });
  it('retains previous evidence and pauses status polling after a transient failure', async () => {
    const original = mocks.api.getMockImplementation()!; let reads = 0;
    mocks.api.mockImplementation(async (...args) => { if (args[0] === '/ai/runs/run-test') { if (++reads === 1) return detail('running'); throw new ApiError(503, 'TEMPORARY', 'Temporarily unavailable'); } return original(...args); });
    const user = userEvent.setup(); mount(); await user.click(await screen.findByRole('button', { name: /evidence review/ }));
    await screen.findByLabelText('Actual agent selection and execution status');
    await user.click(screen.getByRole('button', { name: 'Refresh execution' }));
    await screen.findByText(/Last loaded state is retained/);
    const before = reads; await act(async () => { await new Promise(resolve => setTimeout(resolve, 2200)); });
    expect(reads).toBe(before); expect(screen.getByLabelText('Actual agent selection and execution status')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel execution' })).toBeEnabled();
  });
  it('shows failed and unselected agents from persisted events without fabricated activity', () => {
    render(<AgentMissionControl detail={detail('failed')} paused={false} cancel={() => undefined} cancelling={false}/>);
    expect(screen.getByRole('button', { name: /Diagnostic/ })).toHaveAttribute('data-state', 'failed');
    expect(screen.getByRole('button', { name: /Examiner/ })).toHaveAttribute('data-state', 'not selected');
    expect(screen.getByText(/MOCK.+no Gemini call/)).toBeInTheDocument();
  });
  it('resolves citations to real source identifiers through the evidence inspector', async () => {
    const user = userEvent.setup(); render(<AgentMissionControl detail={detail()} paused={false} cancel={() => undefined} cancelling={false}/>);
    await user.click(screen.getByRole('button', { name: /e001.*Recorded assessment/ }));
    expect(screen.getByText('actual-result')).toBeInTheDocument();
  });
  it('labels an actual fallback provider correctly instead of calling it deterministic', async () => {
    const user = userEvent.setup(), saved = detail(); saved.run.providerMode = 'groq'; saved.run.model = 'configured-groq';
    saved.run.providerAttempts = [{ id: crypto.randomUUID(), sequence: 2, provider: 'groq', configuredModel: 'configured-groq', actualModel: 'configured-groq', upstream: null, state: 'succeeded', startedAt: at, completedAt: at, latencyMs: 20, error: null, reason: 'AI_TIMEOUT', remainingAttempts: 1, remainingMs: 4000, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }, agent: 'diagnostic' }];
    render(<AgentMissionControl detail={saved} paused={false} cancel={() => undefined} cancelling={false}/>);
    expect(screen.getByText(/GROQ.*configured-groq/)).toBeInTheDocument(); expect(screen.queryByText(/DETERMINISTIC.*no model/)).not.toBeInTheDocument();
    await user.click(screen.getByText('Provider routing and recorded attempts')); expect(screen.getByText(/GROQ.*succeeded/)).toBeInTheDocument(); expect(screen.getByText(/AI_TIMEOUT/)).toBeInTheDocument();
  });
  it('labels legacy successful fallback reasons as previous-attempt context rather than current failure', async () => {
    const user = userEvent.setup(), saved = detail(); saved.run.providerMode = 'cloudflare';
    saved.run.providerAttempts = [{ id: crypto.randomUUID(), sequence: 2, provider: 'cloudflare', configuredModel: 'configured-cloudflare', actualModel: null, upstream: null, state: 'succeeded', startedAt: at, completedAt: at, latencyMs: 20, error: null, reason: 'AI_OUTPUT_VALIDATION_FAILED', remainingAttempts: 1, remainingMs: 4000, usage: null, agent: 'diagnostic' }];
    render(<AgentMissionControl detail={saved} paused={false} cancel={() => undefined} cancelling={false}/>);
    await user.click(screen.getByText('Provider routing and recorded attempts'));
    expect(screen.getByText(/No failure recorded for this successful attempt/)).toBeInTheDocument();
    expect(screen.getByText('Previous attempt failure (fallback context): AI_OUTPUT_VALIDATION_FAILED')).toBeInTheDocument();
    expect(screen.queryByText(/Validation stage:/)).not.toBeInTheDocument();
  });
  it('shows sanitized Groq issues only on failed attempt rows', async () => {
    const user = userEvent.setup(), saved = detail();
    saved.run.providerAttempts = [{ id: crypto.randomUUID(), sequence: 1, provider: 'groq', configuredModel: 'configured-groq', actualModel: null, upstream: null, state: 'failed', startedAt: at, completedAt: at, latencyMs: 20, error: 'AI_OUTPUT_VALIDATION_FAILED', reason: null, remainingAttempts: 2, remainingMs: 4000, usage: null, agent: 'diagnostic', validation: { stage: 'citations', issues: [{ path: 'evidenceIds', code: 'unknown_evidence' }] } }];
    render(<AgentMissionControl detail={saved} paused={false} cancel={() => undefined} cancelling={false}/>);
    await user.click(screen.getByText('Provider routing and recorded attempts'));
    expect(screen.getByText('Validation stage: citations')).toBeInTheDocument(); expect(screen.getByText('evidenceIds: unknown_evidence')).toBeInTheDocument();
  });
  it('renders measured administrator aggregates without student conversations', async () => {
    mocks.api.mockResolvedValue({ measuredAt: at, provider: 'mock', configuredModel: null, enabled: true, sampleLimit: 100, limited: false, counts: { queued: 0, running: 0, awaiting_approval: 1, completed: 2, failed: 0, cancelled: 0, expired: 0 }, quotaFailures: 0, meanRecordedDurationMs: null, reportedTokens: null, usageComplete: false, proposalCounts: { awaiting_review: 1 }, limitations: ['Latest bounded sample only.'] });
    const client = createQueryClient(); render(<MemoryRouter><QueryClientProvider client={client}><AgentOperations/></QueryClientProvider></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('3 recorded workflows in this sample')).toBeInTheDocument());
    expect(within(screen.getByRole('table')).getByText('awaiting review')).toBeInTheDocument();
    expect(mocks.api.mock.calls[0]?.[0]).toBe('/admin/ai/operations');
  });
});
