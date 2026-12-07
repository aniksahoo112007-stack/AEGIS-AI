import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EmailVerification from '../components/EmailVerification';
const mocks = vi.hoisted(() => ({ api: vi.fn(), refresh: vi.fn() }));
vi.mock('../services/api', () => ({ api: (...args: unknown[]) => mocks.api(...args) }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'student', reload: async () => {}, getIdToken: async () => 'synthetic-token' }, refresh: mocks.refresh }) }));
beforeEach(() => { vi.clearAllMocks(); });
describe('post-password verification component, mocked API only', () => {
  it('requests the durable automatic action, preserves explicit resend and does not refetch on a normal rerender', async () => {
    mocks.api.mockResolvedValue({ state: 'accepted', delivery: 'unconfirmed', message: 'API acceptance confirmed. Delivery is unconfirmed.' });
    const view = render(<StrictMode><EmailVerification/></StrictMode>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request verification link' })).toBeEnabled());
    const automaticCalls = mocks.api.mock.calls.length; expect(automaticCalls).toBeGreaterThan(0);
    expect(mocks.api.mock.calls.every(call => call[0] === '/auth/email/automatic-verification' && Object.keys(call[2].patch).length === 0)).toBe(true);
    view.rerender(<StrictMode><EmailVerification/></StrictMode>); expect(mocks.api).toHaveBeenCalledTimes(automaticCalls);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Request verification link' }));
    expect(mocks.api.mock.calls.at(-1)?.[0]).toBe('/auth/email'); expect(mocks.api.mock.calls.at(-1)?.[2]).toMatchObject({ patch: { kind: 'verification' } });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('keeps verification closed and exposes manual recovery after an automatic email failure', async () => {
    mocks.api.mockRejectedValue(new Error('Email request unavailable. No delivery was confirmed.'));
    render(<EmailVerification/>);
    expect(await screen.findByRole('status')).toHaveTextContent('No delivery was confirmed');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request verification link' })).toBeEnabled());
    expect(mocks.refresh).not.toHaveBeenCalled(); expect(mocks.api).toHaveBeenCalledTimes(1);
  });
});
