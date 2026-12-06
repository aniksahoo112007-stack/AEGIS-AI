import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, useTheme } from '../providers/ThemeProvider';
function Probe() { const theme = useTheme(); return <><p>{theme.theme}</p><button onClick={theme.toggle}>Toggle theme</button><button onClick={() => theme.restoreSavedTheme('dark')}>Restore saved profile</button></>; }
beforeEach(() => { localStorage.clear(); });
describe('Phase05.1 light-first theme preservation', () => {
  it('uses light for a new user and keeps a saved explicit dark preference', () => {
    const first = render(<ThemeProvider><Probe/></ThemeProvider>); expect(screen.getByText('light')).toBeInTheDocument(); first.unmount();
    localStorage.setItem('aegis-theme', 'dark'); render(<ThemeProvider><Probe/></ThemeProvider>); expect(screen.getByText('dark')).toBeInTheDocument();
  });
  it('restores an existing profile preference only when no local preference was saved', async () => {
    const user = userEvent.setup(); render(<ThemeProvider><Probe/></ThemeProvider>);
    await user.click(screen.getByRole('button', { name: 'Restore saved profile' })); expect(screen.getByText('dark')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Toggle theme' })); expect(localStorage.getItem('aegis-theme')).toBe('light');
    await user.click(screen.getByRole('button', { name: 'Restore saved profile' })); expect(screen.getByText('light')).toBeInTheDocument();
  });
});
