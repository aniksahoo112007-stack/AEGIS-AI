import type { Auth } from 'firebase-admin/auth';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';
export interface AuthProof { idToken: string; authTime: number; issuedAt: number; provider: string }
export interface CredentialProof { idToken: string; passwordUpdatedAt: number }
export interface CredentialService {
  inspect(uid: string, idToken: string, signal: AbortSignal): Promise<number>;
  prove(uid: string, email: string, password: string, signal: AbortSignal): Promise<CredentialProof>;
  change(uid: string, credential: CredentialProof, password: string, signal: AbortSignal): Promise<void>;
  revoke(uid: string): Promise<void>;
}
/** Auth REST only; never logs requests, raw errors, ID/refresh tokens or passwords. */
export function firebaseCredentials(env: Env, auth: Pick<Auth, 'verifyIdToken' | 'revokeRefreshTokens'>): CredentialService {
  const base = env.FIREBASE_MODE === 'emulator' ? `http://${env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1';
  const apiKey = env.FIREBASE_MODE === 'emulator' ? 'demo-public-key' : env.FIREBASE_WEB_API_KEY;
  async function request(method: string, body: Record<string, unknown>, signal: AbortSignal) {
    if (!apiKey || env.FIREBASE_MODE === 'production' && !env.FIREBASE_CLOUD_APPROVED) throw new ApiError(503, 'ACCOUNT_AUTH_CONFIGURATION', 'Account setup needs approved Firebase configuration.');
    const response = await fetch(`${base}/accounts:${method}?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), redirect: 'error' });
    if (!response.ok) { await response.body?.cancel(); throw new ApiError(response.status === 429 ? 429 : response.status >= 500 ? 503 : 400, 'ACCOUNT_CREDENTIAL_REJECTED', 'Firebase could not confirm this account action. Check the current password, policy and request limits. No raw response is exposed.'); }
    const text = await response.text(); if (text.length > 64000) throw new ApiError(503, 'ACCOUNT_AUTH_RESPONSE', 'Firebase account confirmation was unavailable.');
    return z.record(z.string(), z.unknown()).parse(JSON.parse(text));
  }
  async function inspect(uid: string, idToken: string, signal: AbortSignal) {
    const raw = await request('lookup', { idToken }, signal);
    const users = z.object({ users: z.array(z.object({ localId: z.string(), passwordUpdatedAt: z.coerce.number().finite().positive() })).length(1) }).safeParse(raw);
    const user = users.success ? users.data.users[0] : undefined;
    if (!user || user.localId !== uid) throw new ApiError(503, 'ACCOUNT_AUTH_RESPONSE', 'The account password revision could not be confirmed.');
    return user.passwordUpdatedAt;
  }
  return {
    inspect,
    prove: async (uid, email, password, signal) => {
      const raw = await request('signInWithPassword', { email, password, returnSecureToken: true }, signal), token = z.object({ idToken: z.string().min(1) }).parse(raw).idToken;
      const verified = await auth.verifyIdToken(token, true);
      if (verified.uid !== uid || verified.firebase.sign_in_provider !== 'password') throw new ApiError(403, 'ACCOUNT_CREDENTIAL_SCOPE', 'The current credential does not belong to this account.');
      return { idToken: token, passwordUpdatedAt: await inspect(uid, token, signal) };
    },
    change: async (uid, credential, password, signal) => {
      const raw = await request('update', { idToken: credential.idToken, password, returnSecureToken: true }, signal), token = z.object({ idToken: z.string().min(1) }).parse(raw).idToken;
      const verified = await auth.verifyIdToken(token, true);
      if (verified.uid !== uid) throw new ApiError(403, 'ACCOUNT_CREDENTIAL_SCOPE', 'The changed credential could not be confirmed.');
      const updated = await inspect(uid, token, signal);
      if (updated <= credential.passwordUpdatedAt) throw new ApiError(409, 'PASSWORD_REVISION_UNCONFIRMED', 'The password revision has not advanced. Sign in again before confirming saved setup.');
    },
    revoke: uid => auth.revokeRefreshTokens(uid),
  };
}
