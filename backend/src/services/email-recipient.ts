import { accountProvisionResultSchema, type UserProfile } from '@aegis/shared';
import type { AcademicReader } from '../repositories/academic-store.js';
import type { Env } from '../config/env.js';
import type { AccountEmailActions } from './account-email.js';
import { ApiError } from '../utils/errors.js';
/** Repository-only eligibility for durable provisioning or trusted institutional bootstrap. */
export async function authorizeEmailRecipient(reader: AcademicReader, env: Env, profile: UserProfile, identity: Awaited<ReturnType<AccountEmailActions['identity']>>) {
  const institution = profile.institutionId ? await reader.get(`institutions/${profile.institutionId}`) : null;
  if (!profile.email || !profile.institutionId || institution?.data.status !== 'active' || profile.status !== 'active' || profile.deletionOperation || identity.uid !== profile.id || identity.disabled || identity.email?.toLowerCase() !== profile.email.toLowerCase() || identity.claims.role !== profile.role || identity.claims.institutionId !== profile.institutionId) throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'This current institutional identity is not eligible for account email.');
  if (profile.provisioningOperation) {
    if (!/^[a-f0-9]{64}$/.test(profile.provisioningOperation)) throw new ApiError(403, 'EMAIL_PROVISIONING_REQUIRED', 'Account provisioning requires reconciliation.');
    const row = await reader.get(`accountProvisioning/${profile.provisioningOperation}`), parsed = accountProvisionResultSchema.safeParse(row?.data);
    if (parsed.success && parsed.data.state === 'completed' && parsed.data.uid === profile.id && parsed.data.role === profile.role && parsed.data.email.toLowerCase() === profile.email.toLowerCase() && parsed.data.identifier === profile.institutionIdentifier && parsed.data.mode === env.FIREBASE_MODE && parsed.data.operationId === parsed.data.request.operationId && parsed.data.request.role === profile.role && parsed.data.request.email.toLowerCase() === profile.email.toLowerCase() && parsed.data.request.identifier === profile.institutionIdentifier && row?.data.institutionId === profile.institutionId && typeof row.data.ownerId === 'string' && row.data.ownerId.length > 0 && identity.claims.aegisProvisioning === profile.provisioningOperation) return true;
    // A broken/unfinished provenance cannot be repaired by a test allowlist.
    throw new ApiError(403, 'EMAIL_PROVISIONING_REQUIRED', 'Account provisioning must be reconciled before requesting account email.');
  }
  // Explicit testing/legacy trusted-admin channel; never a wildcard or a client recipient.
  if (env.EMAIL_APPROVED_RECIPIENTS.split(',').some(value => value.trim().toLowerCase() === profile.email?.toLowerCase())) return false;
  // The trusted bootstrap owns the institution rather than a Student/Faculty provisioning operation.
  if (profile.role === 'administrator' && identity.verified && institution.data.ownerId === profile.id) return true;
  throw new ApiError(403, 'EMAIL_PROVISIONING_REQUIRED', 'This account does not have trusted provisioning provenance. Contact the institution.');
}
