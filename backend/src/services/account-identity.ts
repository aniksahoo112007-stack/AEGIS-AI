import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Auth } from 'firebase-admin/auth';
export interface AccountIdentity {
  get(uid: string): Promise<{ uid: string; email: string | null; disabled: boolean; claims: Record<string, unknown> } | null>;
  create(input: { uid: string; email: string; displayName: string; temporaryPassword?: string }): Promise<void>;
  setClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
  enable(uid: string): Promise<void>;
  passwordSetup(email: string): Promise<string>;
  replaceTemporary?(uid: string, password: string): Promise<void>;
  setDisabled?(uid: string, disabled: boolean): Promise<void>;
  remove?(uid: string): Promise<void>;
  revoke?(uid: string): Promise<void>;
}
/** Only the trusted Admin SDK creates identities. No browser auth session changes. */
export function firebaseAccountIdentity(auth: Auth): AccountIdentity {
  return {
    get: async uid => {
      try { const user = await auth.getUser(uid); return { uid: user.uid, email: user.email ?? null, disabled: user.disabled, claims: z.record(z.string(), z.unknown()).parse(user.customClaims ?? {}) }; }
      catch (error) { if (error instanceof Error && 'code' in error && error.code === 'auth/user-not-found') return null; throw error; }
    },
    create: async ({ temporaryPassword, ...input }) => { await auth.createUser({ ...input, password: temporaryPassword ?? randomBytes(36).toString('base64url'), disabled: true, emailVerified: false }); },
    setClaims: (uid, claims) => auth.setCustomUserClaims(uid, claims),
    enable: async uid => { await auth.updateUser(uid, { disabled: false }); },
    passwordSetup: email => auth.generatePasswordResetLink(email),
    replaceTemporary: async (uid, password) => { await auth.updateUser(uid, { password }); },
    setDisabled: async (uid, disabled) => { await auth.updateUser(uid, { disabled }); },
    remove: async uid => { try { await auth.deleteUser(uid); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'auth/user-not-found')) throw error; } },
    revoke: uid => auth.revokeRefreshTokens(uid),
  };
}
