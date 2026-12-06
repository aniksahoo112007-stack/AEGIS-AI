import { assertUnused } from './deletion-dependencies.js';
import { adminDeleteSchema, adminDeleteResultSchema } from '@aegis/shared';
import { createHash, randomUUID } from 'node:crypto';
import { userSchema, passwordValueSchema, idSchema } from '@aegis/shared';
import type { AcademicStore, AcademicReader } from './academic-store.js';
import type { Principal } from '../middleware/auth.js';
import type { WriteContext } from './command-center.js';
import type { AccountIdentity } from '../services/account-identity.js';
import { ApiError } from '../utils/errors.js';
const hash = (...v: string[]) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export class AccountManagementRepository {
  constructor(private store: AcademicStore, private identity: AccountIdentity, private minimumLength = 12) {}
  private async access(reader: AcademicReader, actor: Principal, uid: string) {
    const a = userSchema.safeParse((await reader.get(`users/${actor.uid}`))?.data), t = userSchema.safeParse((await reader.get(`users/${uid}`))?.data);
    if (!a.success || !t.success) throw new ApiError(403, 'ACCOUNT_MANAGEMENT_SCOPE', 'This institutional account action is unavailable.');
    const admin = a.data, target = t.data, institution = actor.institutionId ? await reader.get(`institutions/${actor.institutionId}`) : null;
    if (actor.role !== 'administrator' || !actor.emailVerified || admin.id !== actor.uid || admin.role !== actor.role || admin.status !== 'active' || admin.passwordChangeRequired || admin.institutionId !== actor.institutionId || !actor.institutionId || institution?.data.status !== 'active' || target.id !== uid || target.institutionId !== actor.institutionId || !['student','faculty'].includes(target.role)) throw new ApiError(403, 'ACCOUNT_MANAGEMENT_SCOPE', 'This institutional account action is unavailable.');
    if (target.deletionOperation) throw new ApiError(409, 'ACCOUNT_DELETION_PENDING', 'Resume the saved account deletion; Suspend/Restore cannot reactivate a deleting account.');
    return target;
  }
  async deleteAccount(actor: Principal, uid: string, raw: ReturnType<typeof adminDeleteSchema.parse>, context: WriteContext) {
    uid = idSchema.parse(uid); const command = adminDeleteSchema.parse(raw), id = hash(actor.institutionId ?? '', actor.uid, uid, command.operationId), path = `accountDeletionOperations/${id}`;
    if (!this.identity.remove || !this.identity.setDisabled || !this.identity.revoke) throw new ApiError(503, 'ACCOUNT_DELETE_UNAVAILABLE', 'Trusted account deletion is not configured.');
    const administrator = async (reader: AcademicReader) => {
      const p = userSchema.safeParse((await reader.get(`users/${actor.uid}`))?.data), institution = actor.institutionId ? await reader.get(`institutions/${actor.institutionId}`) : null;
      if (!p.success || p.data.id !== actor.uid || p.data.role !== 'administrator' || actor.role !== 'administrator' || !actor.emailVerified || p.data.status !== 'active' || p.data.passwordChangeRequired || p.data.institutionId !== actor.institutionId || !actor.institutionId || institution?.data.status !== 'active' || institution.data.ownerId === uid) throw new ApiError(403, 'ACCOUNT_DELETE_SCOPE', 'This account cannot be deleted by this administrator. Institution owners and administrator accounts are protected.');
      return actor.institutionId;
    };
    const admitted = await this.store.transaction(async tx => {
      const scope = await administrator(tx), previous = await tx.get(path), target = userSchema.safeParse((await tx.get(`users/${uid}`))?.data), lock = await tx.get(`accountLifecycleLocks/${uid}`);
      if (previous?.data.state === 'deleted') return false;
      if (!target.success || target.data.id !== uid || target.data.institutionId !== scope || !['student','faculty'].includes(target.data.role)) throw new ApiError(403, 'ACCOUNT_DELETE_SCOPE', 'Only an owned institutional Student or Faculty account may be deleted.');
      if (command.confirmation !== (target.data.email ?? target.data.displayName)) throw new ApiError(400, 'DELETE_CONFIRMATION', 'Type the exact displayed account email or name to confirm permanent deletion.');
      if (target.data.deletionOperation && target.data.deletionOperation !== id || lock && Number(lock.data.until) > Date.now()) throw new ApiError(409, 'ACCOUNT_OPERATION_BUSY', 'Another account operation is active. Resume the saved deletion reference.');
      if (target.data.provisioningOperation) { const provisioning = await tx.get(`accountProvisioning/${target.data.provisioningOperation}`); if (provisioning?.data.state !== 'completed') throw new ApiError(409, 'PROVISIONING_INCOMPLETE', 'Resolve the existing provisioning operation before deleting this account.'); }
      await assertUnused(tx, scope, 'users', uid, { recoveryRequired: target.data.deletionOperation === id });
      context.signal.throwIfAborted();
      tx.set(path, { uid, institutionId: scope, ownerId: actor.uid, state: 'deleting', operationId: command.operationId });
      tx.set(`users/${uid}`, { ...target.data, status: 'suspended', deletionOperation: id, sessionAfter: Math.floor(Date.now()/1000)+1, updatedAt: new Date().toISOString() }); return true;
    });
    if (!admitted) return adminDeleteResultSchema.parse({ id: uid, state: 'deleted', replayed: true });
    try {
      await administrator(this.store);
      const identity = await this.identity.get(uid), profile = userSchema.parse((await this.store.get(`users/${uid}`))?.data);
      if (profile.deletionOperation !== id || !['student','faculty'].includes(profile.role)) throw new ApiError(409, 'ACCOUNT_DELETE_CONFLICT', 'Current profile requires trusted reconciliation.');
      if (identity && (identity.claims.institutionId !== actor.institutionId || identity.claims.role !== profile.role)) throw new ApiError(409, 'ACCOUNT_IDENTITY_CONFLICT', 'Identity claims need trusted reconciliation.');
      context.signal.throwIfAborted();
      if (identity) { await this.identity.setDisabled(uid, true); await this.identity.revoke(uid); await this.identity.remove(uid); }
      await this.store.transaction(async tx => {
        const scope = await administrator(tx), row = await tx.get(path), current = userSchema.safeParse((await tx.get(`users/${uid}`))?.data);
        if (row?.data.state === 'deleted') return;
        if (!current.success || current.data.deletionOperation !== id || current.data.institutionId !== scope || current.data.status !== 'suspended' || !['student','faculty'].includes(current.data.role)) throw new ApiError(409, 'ACCOUNT_DELETE_CONFLICT', 'Saved deletion requires reconciliation.');
        await assertUnused(tx, scope, 'users', uid, { recoveryRequired: true });
        const identifierPath = current.data.institutionIdentifier ? `accountIdentifiers/${hash(scope, current.data.institutionIdentifier)}` : null, identifier = identifierPath ? await tx.get(identifierPath) : null;
        context.signal.throwIfAborted();
        if (identifierPath && identifier?.data.uid === uid) tx.set(identifierPath, { ...identifier.data, state: 'released' });
        tx.delete(`users/${uid}`); tx.set(path, { ...row?.data, state: 'deleted' });
        tx.create(`auditLogs/${id}`, { institutionId: scope, actorId: actor.uid, action: 'account.deleted', targetType: 'user', targetId: uid, result: 'success', createdAt: new Date().toISOString(), requestId: context.requestId, fields: [] });
      });
      return adminDeleteResultSchema.parse({ id: uid, state: 'deleted', replayed: false });
    } catch (error) {
      const row = await this.store.get(path);
      if (row?.data.state === 'deleted') return adminDeleteResultSchema.parse({ id: uid, state: 'deleted', replayed: true });
      throw new ApiError(503, 'ACCOUNT_DELETE_INCOMPLETE', 'Deletion is incomplete. The account remains restricted; retry this SAME saved operation. Auth and Firestore cannot commit atomically. No academic history was deleted.', error instanceof ApiError ? error.deletion : undefined, { cause: error });
    }
  }
  async apply(actor: Principal, uid: string, operationId: string, command: { status: 'active' | 'suspended' } | { temporaryPassword: string }, context: WriteContext) {
    const replacement = 'temporaryPassword' in command;
    if (replacement && !passwordValueSchema.min(this.minimumLength).safeParse(command.temporaryPassword).success) throw new ApiError(400, 'ACCOUNT_PASSWORD_POLICY', `Use at least ${this.minimumLength} characters and all required character classes.`);
    if (!this.identity.revoke || replacement && !this.identity.replaceTemporary || !replacement && !this.identity.setDisabled) throw new ApiError(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE', 'The trusted identity service is unavailable. No success is claimed.');
    const id = hash(actor.institutionId ?? '', actor.uid, uid, operationId), path = `accountLifecycleOperations/${id}`, token = randomUUID(), fingerprint = hash(uid, replacement ? 'replace_unused_credential' : command.status);
    const admitted = await this.store.transaction(async tx => {
      const target = await this.access(tx, actor, uid), previous = await tx.get(path), lock = await tx.get(`accountLifecycleLocks/${uid}`);
      if (previous && previous.data.fingerprint !== fingerprint) throw new ApiError(409, 'ACCOUNT_OPERATION_CONFLICT', 'This operation belongs to another account action.');
      if (previous?.data.state === 'completed') return { execute: false, status: target.status, replayed: true };
      if (lock && Number(lock.data.until) > Date.now()) throw new ApiError(409, 'ACCOUNT_OPERATION_BUSY', 'Another account action is active. Refresh before retrying.');
      const attempts = Number(previous?.data.attempts ?? 0) + 1;
      if (attempts > 3) throw new ApiError(409, 'ACCOUNT_OPERATION_LIMIT', 'Three attempts are exhausted. Request trusted reconciliation.');
      if (replacement && !target.passwordChangeRequired) throw new ApiError(409, 'PERSONAL_PASSWORD_PROTECTED', 'An existing personal password cannot be replaced through first-login credential recovery.');
      context.signal.throwIfAborted();
      tx.set(path, { institutionId: actor.institutionId, ownerId: actor.uid, uid, operationId, fingerprint, state: 'prepared', attempts, desiredStatus: replacement ? previous?.data.desiredStatus ?? target.status : command.status, credentialReplacement: replacement });
      tx.set(`accountLifecycleLocks/${uid}`, { operation: id, token, until: Date.now() + 60000 });
      tx.set(`users/${uid}`, { ...target, status: 'suspended', sessionAfter: Math.floor(Date.now() / 1000) + 1, updatedAt: new Date().toISOString() });
      return { execute: true, status: target.status, replayed: false };
    });
    if (!admitted.execute) return { state: 'completed', uid, status: admitted.status, replayed: true, message: 'This action was already completed. A replay never applies or reveals a new credential.' };
    try {
      const target = await this.access(this.store, actor, uid), identity = await this.identity.get(uid);
      if (!identity || identity.claims.role !== target.role || identity.claims.institutionId !== target.institutionId) throw new ApiError(409, 'ACCOUNT_IDENTITY_CONFLICT', 'Trusted identity claims require reconciliation. No unrelated identity is adopted.');
      context.signal.throwIfAborted();
      if (replacement && this.identity.replaceTemporary) await this.identity.replaceTemporary(uid, command.temporaryPassword);
      if (!replacement && this.identity.setDisabled) await this.identity.setDisabled(uid, command.status === 'suspended');
      await this.identity.revoke(uid);
      return await this.store.transaction(async tx => {
        const current = await this.access(tx, actor, uid), operation = await tx.get(path), lock = await tx.get(`accountLifecycleLocks/${uid}`);
        if (lock?.data.token !== token || lock.data.operation !== id || Number(lock.data.until) <= Date.now()) throw new ApiError(409, 'ACCOUNT_OPERATION_BUSY', 'This account action requires reconciliation.');
        const status = operation?.data.desiredStatus === 'active' ? 'active' : 'suspended', at = new Date().toISOString();
        context.signal.throwIfAborted();
        tx.set(`users/${uid}`, { ...current, status, sessionAfter: Math.floor(Date.now() / 1000) + 1, updatedAt: at });
        if (replacement) tx.set(`accountSetupLocks/${uid}`, { operationId: null, institutionId: actor.institutionId });
        tx.set(path, { ...operation?.data, state: 'completed' }); tx.set(`accountLifecycleLocks/${uid}`, { operation: id, token: null, until: 0 });
        tx.create(`auditLogs/${id}`, { institutionId: actor.institutionId, actorId: actor.uid, action: replacement ? 'account.temporary_credential_replaced' : `account.${status}`, targetType: 'user', targetId: uid, createdAt: at, result: 'success', requestId: context.requestId, fields: ['status','sessionAfter'] });
        return { state: 'completed', uid, status, replayed: false, message: replacement ? 'Replacement temporary credential applied. First-login personal password change remains mandatory. Communicate it only through a trusted separate channel.' : 'Account access state saved. Existing academic records are preserved.' };
      });
    } catch {
      // A lost commit response must not erase confirmed success or claim suspension.
      let completed: boolean;
      try {
        completed = await this.store.transaction(async tx => {
          const lock = await tx.get(`accountLifecycleLocks/${uid}`), row = await tx.get(path);
          if (row?.data.state === 'completed') return true;
          if (lock?.data.token === token) { tx.set(path, { ...row?.data, state: 'needs_repair' }); tx.set(`accountLifecycleLocks/${uid}`, { operation: id, token: null, until: 0 }); tx.create(`auditLogs/${hash(id, token)}`, { institutionId: actor.institutionId, actorId: actor.uid, action: 'account.management_incomplete', targetType: 'user', targetId: uid, createdAt: new Date().toISOString(), result: 'incomplete', requestId: context.requestId, fields: [] }); }
          return false;
        });
      } catch { throw new ApiError(503, 'ACCOUNT_STATUS_UNKNOWN', 'The saved account state could not be confirmed. Refresh and retain this operation reference before any retry.'); }
      if (completed) { const target = await this.access(this.store, actor, uid); return { state: 'completed', uid, status: target.status, replayed: true, message: 'The completed account action was recovered from saved state. No new credential is revealed or reapplied.' }; }
      throw new ApiError(503, 'ACCOUNT_ACTION_INCOMPLETE', 'The account remains restricted. Retry the same operation or request trusted reconciliation; no academic records were deleted.');
    }
  }
}
