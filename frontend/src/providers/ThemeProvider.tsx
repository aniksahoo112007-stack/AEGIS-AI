import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
type Theme = 'dark' | 'light';
const Context = createContext({ theme: 'dark' as Theme, toggle: () => {} });
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem('aegis-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const toggle = () => setTheme(current => { const next = current === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('aegis-theme', next); } catch { /* Theme still works without storage. */ } return next; });
  return <Context.Provider value={{ theme, toggle }}>{children}</Context.Provider>;
}
export const useTheme = () => useContext(Context);
