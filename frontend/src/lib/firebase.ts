import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, setPersistence, browserLocalPersistence, type Auth } from 'firebase/auth';
import { z } from 'zod';

const configSchema = z.object({
  mode: z.enum(['emulator', 'production']), projectId: z.string().min(5),
  apiKey: z.string().min(1), authDomain: z.string().min(1),
});
const local = import.meta.env.DEV || import.meta.env.MODE === 'demo';
const config = configSchema.safeParse({
  mode: import.meta.env.VITE_FIREBASE_MODE ?? (local ? 'emulator' : 'production'),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? (local ? 'demo-aegis-ai' : ''),
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? (local ? 'demo-aegis-public-config' : ''),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? (local ? 'demo-aegis-ai.firebaseapp.com' : ''),
});
export const demoMode = config.success && config.data.mode === 'emulator';
let initialized: Auth | null = null;
let issue: string | null = null;
let persistence: Promise<void> = Promise.resolve();
if (!config.success) issue = 'Firebase is not configured. Add the public web configuration described in GOOGLE_CLOUD_SETUP.md.';
else if (demoMode && (!local || !config.data.projectId.startsWith('demo-'))) issue = 'Emulator mode requires an explicit local demo build and a demo project.';
else if (!demoMode && config.data.projectId.startsWith('demo-')) issue = 'A demo project cannot be used in production mode.';
else if (!demoMode && (import.meta.env.VITE_FIREBASE_CLOUD_APPROVED !== 'true' || import.meta.env.VITE_AUTH_EMULATOR_URL)) issue = 'Cloud authentication needs explicit approved configuration in an isolated environment without emulator URLs.';
else {
  try {
    const app = initializeApp({ apiKey: config.data.apiKey, authDomain: config.data.authDomain, projectId: config.data.projectId });
    initialized = getAuth(app);
    if (demoMode) {
      const url = new URL(import.meta.env.VITE_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099');
      if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('Invalid emulator host');
      connectAuthEmulator(initialized, url.origin, { disableWarnings: true });
    }
    persistence = setPersistence(initialized, browserLocalPersistence);
    // Preserve a rejected persistence promise for sign-in callers without an unhandled rejection.
    void persistence.catch(() => { issue = 'Browser storage is unavailable. Enable site storage to sign in.'; });
  } catch { issue = 'Authentication could not initialize. Check the application configuration.'; initialized = null; }
}
export const auth = initialized;
export const authSetupError = issue;
export async function requireAuth(): Promise<Auth> {
  if (!auth) throw new Error(authSetupError ?? 'Authentication is unavailable.');
  await persistence; return auth;
}
