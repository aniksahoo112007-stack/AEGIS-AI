import type { RequestHandler } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { roleSchema, type Role, type UserProfile } from '@aegis/shared';
import type { UserRepository } from '../repositories/users.js';
import { ApiError, errorCode } from '../utils/errors.js';

export interface Principal { uid: string; role: Role; institutionId: string | null; emailVerified: boolean; profile: UserProfile }
export type TokenVerifier = (token: string) => Promise<DecodedIdToken>;
export function authenticate(verify: TokenVerifier, users: UserRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '');
      if (!match?.[1]) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in to continue.');
      let token: DecodedIdToken;
      try { token = await verify(match[1]); }
      catch (error) {
        const code = errorCode(error);
        if (['auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled', 'auth/argument-error', 'auth/invalid-id-token'].includes(code)) {
          throw new ApiError(401, 'AUTH_INVALID', 'Your session is invalid or expired. Sign in again.');
        }
        throw new ApiError(503, 'AUTH_UNAVAILABLE', 'Authentication is temporarily unavailable. Try again shortly.');
      }
      if (!token.uid || !Number.isFinite(token.exp) || token.exp * 1000 <= Date.now()) throw new ApiError(401, 'AUTH_INVALID', 'Your session has expired. Sign in again.');
      req.requestSignal.throwIfAborted();
      const profile = await users.ensure(token);
      if (profile.id !== token.uid) throw new ApiError(403, 'SCOPE_MISMATCH', 'This profile is unavailable.');
      if (profile.status !== 'active') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Account access is suspended.');
      const claimRole = roleSchema.safeParse(token.role ?? 'student');
      if (!claimRole.success || claimRole.data !== profile.role || (token.institutionId ?? null) !== profile.institutionId) {
        throw new ApiError(401, 'CLAIMS_STALE', 'Your access changed. Refresh your session.');
      }
      req.principal = { uid: token.uid, role: profile.role, institutionId: profile.institutionId, emailVerified: token.email_verified === true, profile };
      next();
    } catch (error) { next(error); }
  };
}
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.principal) return next(new ApiError(401, 'AUTH_REQUIRED', 'Please sign in.'));
    if (!roles.includes(req.principal.role)) return next(new ApiError(403, 'FORBIDDEN', 'You do not have access to this area.'));
    next();
  };
}
export function principalOf(req: Express.Request): Principal {
  if (!req.principal) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in.');
  return req.principal;
}
