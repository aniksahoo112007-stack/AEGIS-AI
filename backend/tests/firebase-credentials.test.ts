import { describe, expect, it, vi } from 'vitest';
import { firebaseCredentials } from '../src/services/firebase-credentials.js';
import { parseEnv } from '../src/config/env.js';
import { decodedToken, localEnv } from './fixtures.js';
describe('Phase05.2 Firebase credential protocol, mocked fetch only', () => {
  it('binds current credential and password revision to the intended verified UID', async () => {
    const verify = vi.fn(async (_token: string, _revoked?: boolean) => decodedToken('student'));
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.returnSecureToken) return Response.json({ idToken: body.idToken ? 'changed-synthetic-token' : 'current-synthetic-token' });
      return Response.json({ users: [{ localId: 'student', passwordUpdatedAt: body.idToken === 'changed-synthetic-token' ? 2000 : 1000 }] });
    }); vi.stubGlobal('fetch', fetcher);
    try {
      const service = firebaseCredentials(parseEnv(localEnv), { verifyIdToken: verify, revokeRefreshTokens: async () => {} }), signal = new AbortController().signal;
      const proof = await service.prove('student', 'student@example.test', 'aA7!' + 'x'.repeat(20), signal);
      await service.change('student', proof, 'bB8?' + 'y'.repeat(20), signal);
      expect(verify.mock.calls.every(call => call[1] === true)).toBe(true); expect(fetcher).toHaveBeenCalledTimes(4);
      expect(fetcher.mock.calls.every(call => call[0].startsWith('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:'))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects a foreign account and does not treat missing password revision as zero evidence', async () => {
    const verify = vi.fn(async () => decodedToken('foreign'));
    const fetcher = vi.fn(async () => Response.json({ idToken: 'synthetic-token', users: [{ localId: 'student', passwordUpdatedAt: null }] })); vi.stubGlobal('fetch', fetcher);
    try {
      const service = firebaseCredentials(parseEnv(localEnv), { verifyIdToken: verify, revokeRefreshTokens: async () => {} }), signal = new AbortController().signal;
      await expect(service.prove('student', 'student@example.test', 'aA7!' + 'x'.repeat(20), signal)).rejects.toMatchObject({ code: 'ACCOUNT_CREDENTIAL_SCOPE' });
      await expect(service.inspect('student', 'synthetic-token', signal)).rejects.toMatchObject({ code: 'ACCOUNT_AUTH_RESPONSE' });
    } finally { vi.unstubAllGlobals(); }
  });
});
