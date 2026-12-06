import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AuthAction from '../pages/AuthAction';
const mocks = vi.hoisted(() => ({ apply: vi.fn(), verifyReset: vi.fn(), reset: vi.fn(), auth: {} }));
vi.mock('firebase/auth', () => ({ applyActionCode: mocks.apply, verifyPasswordResetCode: mocks.verifyReset, confirmPasswordReset: mocks.reset }));
vi.mock('../lib/firebase', () => ({ requireAuth: async () => mocks.auth, demoMode: true }));
beforeEach(() => { vi.clearAllMocks(); window.history.replaceState(null, '', '/'); mocks.apply.mockResolvedValue(undefined); mocks.verifyReset.mockResolvedValue('synthetic@example.test'); mocks.reset.mockResolvedValue(undefined); });
describe('Phase05.2 branded Firebase account action handler', () => {
  it('strips action code from the visible URL and waits for explicit verification', async () => {
    window.history.replaceState(null, '', '/auth/action?mode=verifyEmail&oobCode=synthetic-code'); render(<MemoryRouter><AuthAction/></MemoryRouter>);
    expect(window.location.search).toBe(''); expect(mocks.apply).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Verify this email address' })); expect(mocks.apply).toHaveBeenCalledWith(mocks.auth, 'synthetic-code'); expect(await screen.findByRole('status')).toHaveTextContent('Firebase confirmed your email');
  });
  it('does not offer an unsupported action or assume verification success', () => {
    window.history.replaceState(null, '', '/auth/action?mode=unknown&oobCode=synthetic-code'); render(<MemoryRouter><AuthAction/></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('No supported secure account action'); expect(mocks.apply).not.toHaveBeenCalled(); expect(mocks.reset).not.toHaveBeenCalled();
  });
});
