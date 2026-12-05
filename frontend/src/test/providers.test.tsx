import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { providerOperationsSchema, providerDiagnosticRequestSchema } from '@aegis/shared';
import { z } from 'zod';
import ProviderOperations from '../pages/ProviderOperations';
import { createQueryClient } from '../lib/query';
import { ApiError } from '../services/api-client';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'admin' }, me: { profile: { role: 'administrator' } } }) }));
const at = new Date().toISOString();
function operations() { return providerOperationsSchema.parse({ measuredAt: at, selection: 'mock', priority: ['gemini', 'groq', 'openrouter', 'cloudflare', 'local'], freeOnly: true, dataPolicy: 'synthetic_only', healthScope: 'process_local', limits: { maxAttempts: 3, attemptTimeoutMs: 10000, workflowTimeoutMs: 30000, circuitThreshold: 2, circuitCooldownMs: 30000 }, providers: ['gemini', 'groq', 'openrouter', 'cloudflare', 'deepseek', 'xai', 'local'].map(id => ({ id, configured: id === 'gemini', enabled: !['deepseek', 'xai', 'local'].includes(id), approved: id === 'gemini', models: id === 'gemini' ? [{ id: 'configured-model', structured: 'json_schema', freeEligible: true }] : [], missing: id === 'gemini' ? [] : ['MODEL'], state: id === 'gemini' ? 'configured_untested' : 'not_configured', circuit: 'closed', failures: 0, fallbackCount: 0, lastSuccessAt: null, lastFailure: null, lastLatencyMs: null, cooldownUntil: null, structuredVerified: false, connectivityAt: null, limitations: ['Process-local observations only.'] })), limitations: ['No background probes.'] }); }
function mount() { const client = createQueryClient(); render(<QueryClientProvider client={client}><ProviderOperations/></QueryClientProvider>); return client; }
beforeEach(() => {
  mocks.api.mockReset(); mocks.api.mockImplementation(async (path: string) => path === '/admin/ai/providers' ? operations() : ({ provider: 'gemini', kind: 'connectivity', at, success: true, latencyMs: 12, error: null, message: 'Connectivity succeeded; generation remains unverified.', actualModel: null }));
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
});
describe('Phase 04.1 Provider Operations', () => {
  it('shows configured untested states without invented uptime, probes or successful latency', async () => {
    mount(); await screen.findByText('Google Gemini'); expect(screen.getByText('configured untested')).toBeInTheDocument();
    expect(screen.queryByText(/^healthy$/i)).not.toBeInTheDocument(); expect(screen.getAllByText('Not measured')).toHaveLength(7);
    expect(mocks.api).toHaveBeenCalledTimes(1); expect(mocks.api.mock.calls[0]?.[0]).toBe('/admin/ai/providers');
    expect(screen.getAllByRole('button', { name: 'Connectivity only' }).filter(button => !button.hasAttribute('disabled'))).toHaveLength(1);
  });
  it('requires an explicit confirmation and preserves the distinction between connectivity and inference', async () => {
    const user = userEvent.setup(); mount(); await screen.findByText('Google Gemini');
    const gemini = screen.getByText('Google Gemini').closest('article'); if (!gemini) throw new Error('Provider card missing');
    await user.click(within(gemini).getByRole('button', { name: 'Connectivity only' })); expect(mocks.api).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toHaveTextContent('no text generation');
    await user.click(screen.getByRole('button', { name: 'Confirm submission' })); await screen.findByText('Connectivity succeeded; generation remains unverified.');
    const call = mocks.api.mock.calls.find(call => call[0] === '/admin/ai/providers/diagnose');
    expect(z.object({ patch: providerDiagnosticRequestSchema }).parse(call?.[2]).patch).toMatchObject({ provider: 'gemini', kind: 'connectivity' });
    expect(screen.queryByText(/^healthy$/i)).not.toBeInTheDocument();
  });
  it('hides cached provider metadata after administrator access is revoked', async () => {
    const user = userEvent.setup(); mount(); await screen.findByText('Google Gemini'); mocks.api.mockRejectedValue(new ApiError(403, 'ADMIN_REVOKED', 'Administrator access revoked'));
    await user.click(screen.getByRole('button', { name: 'Refresh records' })); expect(await screen.findByText('Administrator access revoked')).toBeInTheDocument(); expect(screen.queryByText('configured-model')).not.toBeInTheDocument();
  });
  it('retains observed provider data after a transient refresh failure without retry storms', async () => {
    const user = userEvent.setup(); mount(); await screen.findByText('Google Gemini'); mocks.api.mockRejectedValue(new ApiError(503, 'TEMPORARY', 'Temporary metadata failure'));
    await user.click(screen.getByRole('button', { name: 'Refresh records' })); await screen.findByText(/Temporary metadata failure/); expect(screen.getByText('Google Gemini')).toBeInTheDocument(); expect(mocks.api).toHaveBeenCalledTimes(2);
  });
  it('invalidates Copilot readiness and disables new diagnostics during the internal cooldown', async () => {
    let checked = false;
    mocks.api.mockImplementation(async (path: string) => {
      if (path === '/admin/ai/providers') { const data = operations(); if (checked) data.providers[0]!.diagnosticRetryAt = new Date(Date.now() + 30000).toISOString(); return data; }
      checked = true; return { provider: 'gemini', kind: 'connectivity', at, success: true, latencyMs: 12, error: null, message: 'Synthetic connectivity completed.', actualModel: null, transportAttempts: 1, upstreamStatus: null };
    });
    const user = userEvent.setup(), client = mount(); client.setQueryData(['agent-configuration', 'student'], { routingReady: false }); await screen.findByText('Google Gemini');
    const card = screen.getByText('Google Gemini').closest('article'); if (!card) throw new Error('Provider card missing');
    await user.click(within(card).getByRole('button', { name: 'Connectivity only' })); await user.click(screen.getByRole('button', { name: 'Confirm submission' }));
    await screen.findByText(/AEGIS diagnostic cooldown until/);
    expect(within(card).getByRole('button', { name: 'Minimal inference' })).toBeDisabled(); expect(within(card).getByRole('button', { name: 'Structured compatibility' })).toBeDisabled();
    expect(client.getQueryState(['agent-configuration', 'student'])?.isInvalidated).toBe(true);
    expect(mocks.api.mock.calls.filter(call => call[0] === '/admin/ai/providers/diagnose')).toHaveLength(1);
  });
  it('renders actual upstream provenance and keeps HTTP 503 distinct from rate limiting', async () => {
    mocks.api.mockImplementation(async (path: string) => path === '/admin/ai/providers' ? operations() : { provider: 'gemini', kind: 'inference', at, success: false, latencyMs: 12, error: 'AI_PROVIDER_UNAVAILABLE', errorOrigin: 'upstream', upstreamStatus: 503, transportAttempts: 1, retryAfterMs: 0, message: 'Provider returned HTTP 503 (AI_PROVIDER_UNAVAILABLE).', actualModel: null });
    const user = userEvent.setup(); mount(); await screen.findByText('Google Gemini');
    const card = screen.getByText('Google Gemini').closest('article'); if (!card) throw new Error('Provider card missing');
    await user.click(within(card).getByRole('button', { name: 'Minimal inference' })); await user.click(screen.getByRole('button', { name: 'Confirm submission' }));
    expect(await screen.findByText('Provider returned HTTP 503 (AI_PROVIDER_UNAVAILABLE).')).toBeInTheDocument();
    expect(screen.getByText(/Error origin: upstream\. Transport attempts: 1\. Upstream HTTP status: 503/)).toBeInTheDocument(); expect(screen.queryByText(/AI_RATE_LIMIT/)).not.toBeInTheDocument();
  });
});
