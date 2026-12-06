import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
type Theme = 'dark' | 'light';
interface ThemeValue { theme: Theme; toggle(): void; restoreSavedTheme(theme: Theme): void }
const Context = createContext<ThemeValue>({ theme: 'light', toggle: () => {}, restoreSavedTheme: () => {} });
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem('aegis-theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
  });
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const restoreSavedTheme = useCallback((preference: Theme) => {
    try { const saved = localStorage.getItem('aegis-theme'); if (saved === 'light' || saved === 'dark') return; } catch { /* Saved profile preference still works without browser storage. */ }
    setTheme(preference);
  }, []);
  const toggle = () => setTheme(current => { const next = current === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('aegis-theme', next); } catch { /* Theme still works without storage. */ } return next; });
  return <Context.Provider value={{ theme, toggle, restoreSavedTheme }}>{children}</Context.Provider>;
}
export const useTheme = () => useContext(Context);
