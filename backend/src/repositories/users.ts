import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { profilePatchSchema, userSchema, type ProfilePatch, type UserProfile } from '@aegis/shared';
import { ApiError } from '../utils/errors.js';

export interface UserRepository {
  ensure(token: DecodedIdToken): Promise<UserProfile>;
  updateOwn(uid: string, patch: ProfilePatch, signal?: AbortSignal): Promise<UserProfile>;
}
export class FirestoreUserRepository implements UserRepository {
  constructor(private db: Firestore, _synthetic: boolean) {}
  async ensure(token: DecodedIdToken) {
    const ref = this.db.collection('users').doc(token.uid);
    const managed = (data: unknown) => {
      if (!data) throw new ApiError(403, 'ACCOUNT_NOT_PROVISIONED', 'Ask your institution administrator to provision this account.');
      const profile = userSchema.parse(data);
      if (!profile.institutionId) throw new ApiError(403, 'ACCOUNT_NOT_PROVISIONED', 'Ask your institution administrator to provision this account.');
      if (profile.id !== token.uid) throw new ApiError(403, 'SCOPE_MISMATCH', 'This profile is unavailable.');
      return profile;
    };
    const needsTransition = (profile: UserProfile) => !profile.passwordChangeRequired && (!profile.sessionAfter || token.auth_time >= profile.sessionAfter && token.iat >= profile.sessionAfter) && profile.onboarding === 'setup_required' && profile.status === 'active' && token.email_verified === true && token.role === profile.role && token.institutionId === profile.institutionId;
    // A fresh strongly-consistent read on every request; never cache authorization.
    const current = managed((await ref.get()).data());
    if (!needsTransition(current)) return current;
    // Only the one-time onboarding write needs a transaction and a fenced reread.
    return this.db.runTransaction(async tx => {
      const profile = managed((await tx.get(ref)).data());
      if (!needsTransition(profile)) return profile;
      const ready = userSchema.parse({ ...profile, onboarding: 'ready', updatedAt: new Date().toISOString() });
      tx.set(ref, ready); return ready;
    });
  }

  async updateOwn(uid: string, patch: ProfilePatch, signal?: AbortSignal) {
    const allowed = profilePatchSchema.parse(patch);
    const ref = this.db.collection('users').doc(uid);
    return this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
      const previous = userSchema.parse(snap.data());
      if (previous.id !== uid) throw new ApiError(403, 'SCOPE_MISMATCH', 'This profile is unavailable.');
      if (previous.status !== 'active') throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'Account access is suspended.');
      const updated = userSchema.parse({ ...previous, ...allowed, updatedAt: new Date().toISOString() });
      signal?.throwIfAborted();
      tx.set(ref, updated);
      tx.create(this.db.collection('auditLogs').doc(), {
        actorId: uid, institutionId: previous.institutionId, action: 'profile.updated',
        targetType: 'user', targetId: uid, fields: Object.keys(allowed), createdAt: updated.updatedAt,
      });
      return updated;
    });
  }
}
