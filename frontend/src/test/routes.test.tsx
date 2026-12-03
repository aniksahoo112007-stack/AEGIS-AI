import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../app/Router';
const state = vi.hoisted(() => ({ value: { user: null as object | null, me: undefined as undefined | { profile: { role: string } }, loading: false, error: null as Error | null, refresh: vi.fn(), logout: vi.fn() } }));
vi.mock('../providers/AuthProvider', () => ({ useAuth: () => state.value }));
beforeEach(() => { state.value.user = null; state.value.me = undefined; state.value.loading = false; state.value.error = null; });
function view() { return render(<MemoryRouter initialEntries={['/protected']}><Routes><Route element={<ProtectedRoute role="administrator"/>}><Route path="/protected" element={<div>Admin content</div>}/></Route><Route path="/login" element={<div>Login destination</div>}/><Route path="/unauthorized" element={<div>Forbidden destination</div>}/></Routes></MemoryRouter>); }
describe('protected routes', () => {
  it('redirects a signed-out visitor to login', () => { view(); expect(screen.getByText('Login destination')).toBeInTheDocument(); });
  it('blocks the wrong role', () => { state.value.user = {}; state.value.me = { profile: { role: 'student' } }; view(); expect(screen.getByText('Forbidden destination')).toBeInTheDocument(); expect(screen.queryByText('Admin content')).not.toBeInTheDocument(); });
  it('renders the matching authorized role', () => { state.value.user = {}; state.value.me = { profile: { role: 'administrator' } }; view(); expect(screen.getByText('Admin content')).toBeInTheDocument(); });
  it('keeps an authenticated API outage on a retry screen', () => { state.value.user = {}; state.value.error = new Error('Temporary API outage'); view(); expect(screen.getByRole('alert')).toHaveTextContent('Temporary API outage'); expect(screen.queryByText('Login destination')).not.toBeInTheDocument(); });
});
