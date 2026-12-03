import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { createApiClient } from './api-client';
export { ApiError, parseRetryAfter } from './api-client';

const defaultBase = import.meta.env.DEV || import.meta.env.MODE === 'demo' ? 'http://127.0.0.1:5000' : '';
const base = (import.meta.env.VITE_API_BASE_URL ?? defaultBase).replace(/\/$/, '');
export const api = createApiClient({
  baseUrl: base, production: !(import.meta.env.DEV || import.meta.env.MODE === 'demo'),
  getUser: () => auth?.currentUser ?? null,
  signOut: async expected => { if (auth && auth.currentUser === expected) await signOut(auth); },
});
