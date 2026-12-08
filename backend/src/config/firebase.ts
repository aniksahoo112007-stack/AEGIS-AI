import { applicationDefault, cert, getApps, initializeApp, type Credential } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { Env } from './env.js';
import { parseServiceAccount } from './service-account.js';

export function firebaseServices(env: Env) {
  // Env is validated before the Admin SDK reads process-wide emulator configuration.
  if (env.FIREBASE_MODE === 'emulator') {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = env.FIRESTORE_EMULATOR_HOST;
  }
  if (env.FIREBASE_MODE === 'production' && (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST)) throw new Error('Cloud Firebase refuses process-wide emulator configuration. Use an isolated process.');
  const existing = getApps()[0];
  if (existing && existing.options.projectId !== env.FIREBASE_PROJECT_ID) throw new Error('Existing Firebase app belongs to another project. Use an isolated process.');
  let credential: Credential | undefined;
  try { credential = env.FIREBASE_MODE === 'production' ? env.FIREBASE_SERVICE_ACCOUNT_JSON ? cert(parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON, env.FIREBASE_PROJECT_ID)) : applicationDefault() : undefined; }
  catch { throw new Error('Trusted Firebase Admin credentials could not be loaded. Review private server or ADC configuration.'); }
  const app = existing ?? initializeApp({
    projectId: env.FIREBASE_PROJECT_ID,
    ...(credential ? { credential } : {}),
  });
  const db = getFirestore(app);
  // google-gax checks the universe before opening an emulator channel. Supplying
  // it explicitly prevents ADC/instance-metadata discovery for this local mode.
  // Production uses server-only credentials or existing Application Default Credentials.
  if (env.FIREBASE_MODE === 'emulator' && !existing) db.settings({ universeDomain: 'googleapis.com' });
  return { auth: getAuth(app), db, verifyCredentials: async () => { if (credential) { try { const token = await credential.getAccessToken(); if (!token.access_token) throw new Error('No token'); await db.collection('systemSettings').doc('health').get(); try { await getAuth(app).getUser('aegis-readiness-probe'); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'auth/user-not-found')) throw new Error('Auth permission unavailable', { cause: error }); } } catch { throw new Error('Approved Firebase readiness could not be verified. Review credentials, IAM and Firestore setup privately; no credential details are exposed.'); } } } };
}
