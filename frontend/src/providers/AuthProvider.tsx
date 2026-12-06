import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { meSchema, type Me } from '@aegis/shared';
import { auth, authSetupError } from '../lib/firebase';
import { api } from '../services/api';
import { ApiError } from '../services/api-client';

interface AuthState { user: User | null; loading: boolean; me?: Me; error: Error | null; refresh(): void; logout(): Promise<void> }
const Context = createContext<AuthState | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(auth !== null);
  const [listenerError, setListenerError] = useState<Error | null>(authSetupError ? new Error(authSetupError) : null);
  const previousUid = useRef<string | null>(null);
  const client = useQueryClient();
  useEffect(() => {
    if (!auth) return;
    return onIdTokenChanged(auth, current => {
      if (previousUid.current !== (current?.uid ?? null)) { void client.cancelQueries(); client.clear(); }
      previousUid.current = current?.uid ?? null;
      setUser(current); setLoading(false); setListenerError(null);
    }, () => { setListenerError(new Error('Your session could not be restored. Please sign in again.')); setLoading(false); });
  }, [client]);
  const query = useQuery({ queryKey: ['me', user?.uid], queryFn: ({ signal }) => api('/auth/me', meSchema, { signal }), enabled: !!user });
  useEffect(() => {
    if (query.error instanceof ApiError && [401,403].includes(query.error.status)) {
      void client.cancelQueries({ predicate: q => q.queryKey[0] !== 'me' });
      client.removeQueries({ predicate: q => q.queryKey[0] !== 'me' });
    }
  }, [query.error, client]);
  const refresh = () => { void query.refetch(); };
  const logout = async () => { if (auth) await signOut(auth); previousUid.current = null; setUser(null); setListenerError(null); await client.cancelQueries(); client.clear(); };
  return <Context.Provider value={{ user, loading: loading || (!!user && query.isPending), me: query.data, error: listenerError ?? query.error, refresh, logout }}>{children}</Context.Provider>;
}
export function useAuth() { const value = useContext(Context); if (!value) throw new Error('AuthProvider is required'); return value; }
