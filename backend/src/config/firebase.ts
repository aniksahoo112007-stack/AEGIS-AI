import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { Env } from './env.js';

export function firebaseServices(env: Env) {
  // Env is validated before the Admin SDK reads process-wide emulator configuration.
  if (env.FIREBASE_MODE === 'emulator') {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;
  }
  const existing = getApps()[0];
  const app = existing ?? initializeApp({
    projectId: env.FIREBASE_PROJECT_ID,
    ...(env.FIREBASE_MODE === 'production' ? { credential: applicationDefault() } : {}),
  });
  const db = getFirestore(app);
  // google-gax checks the universe before opening an emulator channel. Supplying
  // it explicitly prevents ADC/instance-metadata discovery for this local mode.
  // Production continues to use the existing Application Default Credentials.
  if (env.FIREBASE_MODE === 'emulator' && !existing) db.settings({ universeDomain: 'googleapis.com' });
  return { auth: getAuth(app), db };
}
