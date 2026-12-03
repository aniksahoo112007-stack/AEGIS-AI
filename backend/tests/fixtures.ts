import type { DecodedIdToken } from 'firebase-admin/auth';

export const localEnv = { NODE_ENV: 'test', FIREBASE_MODE: 'emulator', FIREBASE_PROJECT_ID: 'demo-aegis-ai', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' };

// Complete decoded-token shape for injected verifiers; this is not a signed token.
export function decodedToken(uid: string, claims: Partial<DecodedIdToken> = {}): DecodedIdToken {
  const now = Math.floor(Date.now() / 1000);
  return {
    aud: localEnv.FIREBASE_PROJECT_ID, auth_time: now, exp: now + 3600, iat: now,
    iss: `https://securetoken.google.com/${localEnv.FIREBASE_PROJECT_ID}`, sub: uid, uid,
    firebase: { identities: {}, sign_in_provider: 'password' },
    ...claims,
  };
}
