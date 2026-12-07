import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import InstitutionSettings from '../components/InstitutionSettings';
import { createQueryClient } from '../lib/query';
const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' } }) }));
const governance = { classification: 'institutional', mode: 'protected', revision: 0, externalAIEligible: false, globalPolicy: 'synthetic_only', blockers: ['Global policy prohibits institutional processing.'], updatedAt: null };
beforeEach(() => { vi.clearAllMocks(); });
describe('Institution Settings governance controls, mocked API only', () => {
  it('displays blockers and records only a review request, never an approval or reclassification grant', async () => {
    mocks.api.mockImplementation(async (path: string) => path.endsWith('/data-governance') ? { state: 'review_requested', message: 'Review saved. No external permission granted.', revision: 0 } : { id: 'institution', name: 'Existing Institution', status: 'active', revision: 0, governance });
    const client = createQueryClient(), view = render(<QueryClientProvider client={client}><InstitutionSettings/></QueryClientProvider>);
    expect(await screen.findByText('Global policy prohibits institutional processing.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Request operator review' }));
    expect(await screen.findByRole('status')).toHaveTextContent('No external permission granted');
    const calls = mocks.api.mock.calls.filter(call => call[2]?.patch);
    expect(calls).toHaveLength(1); expect(calls[0]?.[2]).toEqual({ patch: { operationId: expect.any(String), expectedRevision: 0, requestedMode: 'institutional_approved' } });
    expect(JSON.stringify(calls[0]?.[2])).not.toMatch(/externalAI|operatorApproval|institutionId|classification/);
    view.unmount(); client.clear();
  });
  it('allows an explicit protective block and keeps readiness refresh available', async () => {
    mocks.api.mockImplementation(async (path: string) => path.endsWith('/data-governance') ? { state: 'blocked', message: 'External processing blocked.', revision: 2 } : { id: 'institution', name: 'Existing Institution', status: 'active', revision: 0, governance: { ...governance, classification: 'synthetic_demo', mode: 'synthetic_demo', externalAIEligible: true, revision: 1, blockers: [] } });
    const client = createQueryClient(), view = render(<QueryClientProvider client={client}><InstitutionSettings/></QueryClientProvider>), user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Policy action'), 'protected');
    await user.click(screen.getByRole('button', { name: 'Apply protective block' }));
    await waitFor(() => expect(mocks.api.mock.calls.some(call => call[2]?.patch?.requestedMode === 'protected')).toBe(true));
    expect(await screen.findByRole('status')).toHaveTextContent('External processing blocked');
    expect(screen.getByRole('button', { name: 'Refresh governance and AI readiness' })).toBeEnabled();
    view.unmount(); client.clear();
  });
});
