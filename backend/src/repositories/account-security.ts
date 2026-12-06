import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { passwordChangeSchema, passwordValueSchema, accountSetupStatusSchema, userSchema } from '@aegis/shared';
import type { Principal } from '../middleware/auth.js';
import type { AcademicReader, AcademicStore } from './academic-store.js';
import type { WriteContext } from './command-center.js';
import type { AuthProof, CredentialService } from '../services/firebase-credentials.js';
import { ApiError } from '../utils/errors.js';
const ledger = z.object({ operationId: z.uuid(), uid: z.string(), institutionId: z.string().nullable(), state: z.enum(['prepared','dispatched','awaiting_confirmation','completed']), baseline: z.number().nullable(), attempts: z.number().int(), lease: z.string().nullable(), leaseUntil: z.number(), createdAt: z.number(), updatedAt: z.string() });
type Ledger = z.infer<typeof ledger>;
const key = (uid: string, op: string) => createHash('sha256').update(`${uid}:${op}`).digest('hex');
export class AccountSecurityRepository {
  constructor(private store: AcademicStore, private credentials: CredentialService, private minimumLength = 12) {}
  private async owner(reader: AcademicReader, actor: Principal) {
    const row = await reader.get(`users/${actor.uid}`), parsed = userSchema.safeParse(row?.data);
    if (!parsed.success) throw new ApiError(403, 'ACCOUNT_SETUP_SCOPE', 'This account setup is unavailable.');
    const user = parsed.data;
    if (user.id !== actor.uid || user.institutionId !== actor.institutionId || user.role !== actor.role || user.status !== 'active') throw new ApiError(403, 'ACCOUNT_SETUP_SCOPE', 'This account setup is unavailable.');
    return user;
  }
  private fresh(proof: AuthProof) { const now = Date.now() / 1000; if (proof.provider !== 'password' || !Number.isFinite(proof.authTime) || !Number.isFinite(proof.issuedAt) || now - proof.authTime > 300 || proof.authTime > now + 30) throw new ApiError(401, 'ACCOUNT_RECENT_LOGIN', 'Sign in again with your current password before changing it.'); }
  private result(required: boolean, row: Ledger | null) {
    return accountSetupStatusSchema.parse({ required, operationId: row?.operationId ?? null, state: row?.state ?? 'idle', reauthenticate: row?.state === 'completed', message: row?.state === 'completed' ? 'Personal password confirmed. Sign out, wait a moment, then sign in again. Email verification remains required.' : row?.state === 'dispatched' || row?.state === 'awaiting_confirmation' ? 'A password update was dispatched. Sign in with the password that currently works, then confirm this saved change. Do not start duplicate changes.' : required ? 'Choose a new personal password. Current credential proof and Firebase confirmation are required.' : 'No first-login password change is required for this account.' });
  }
  async status(actor: Principal) {
    const user = await this.owner(this.store, actor), lock = await this.store.get(`accountSetupLocks/${actor.uid}`), id = z.uuid().safeParse(lock?.data.operationId), row = id.success ? await this.store.get(`accountPasswordOperations/${key(actor.uid, id.data)}`) : null;
    const saved = row ? ledger.parse(row.data) : null;
    if (saved && (saved.uid !== actor.uid || saved.institutionId !== actor.institutionId)) throw new ApiError(403, 'ACCOUNT_SETUP_SCOPE', 'This saved setup is unavailable.');
    return this.result(user.passwordChangeRequired === true, saved);
  }
  async change(actor: Principal, proof: AuthProof, raw: z.infer<typeof passwordChangeSchema>, context: WriteContext) {
    this.fresh(proof); const command = passwordChangeSchema.parse(raw), path = `accountPasswordOperations/${key(actor.uid, command.operationId)}`, lease = randomUUID();
    if (!passwordValueSchema.min(this.minimumLength).safeParse(command.newPassword).success) throw new ApiError(400, 'ACCOUNT_PASSWORD_POLICY', `Use at least ${this.minimumLength} characters and all required character classes.`);
    const admitted = await this.store.transaction(async tx => {
      const user = await this.owner(tx, actor), prior = await tx.get(path), lock = await tx.get(`accountSetupLocks/${actor.uid}`);
      const row = prior ? ledger.parse(prior.data) : null;
      if (row && (row.uid !== actor.uid || row.institutionId !== actor.institutionId)) throw new ApiError(403, 'ACCOUNT_SETUP_SCOPE', 'This saved setup is unavailable.');
      if (row?.state === 'completed') {
        if (user.passwordChangeRequired || lock?.data.operationId !== command.operationId) throw new ApiError(409, 'ACCOUNT_SETUP_SUPERSEDED', 'This historical setup no longer represents the current account setup. Refresh the saved state.');
        return row;
      }
      if (!user.passwordChangeRequired || !user.email) throw new ApiError(409, 'ACCOUNT_SETUP_NOT_REQUIRED', 'This account is not awaiting a first-login password change.');
      if (lock?.data.operationId && lock.data.operationId !== command.operationId) throw new ApiError(409, 'ACCOUNT_SETUP_IN_PROGRESS', 'Resume the saved account setup instead of creating a second operation.');
      if (row && (row.state !== 'prepared' || row.leaseUntil > Date.now())) return row;
      if ((row?.attempts ?? 0) >= 3) throw new ApiError(409, 'ACCOUNT_SETUP_RETRY_LIMIT', 'Credential proof attempts are exhausted. Contact the institution administrator.');
      const next = ledger.parse({ operationId: command.operationId, uid: actor.uid, institutionId: actor.institutionId, state: 'prepared', baseline: null, attempts: (row?.attempts ?? 0) + 1, lease, leaseUntil: Date.now() + 60000, createdAt: row?.createdAt ?? Date.now(), updatedAt: new Date().toISOString() });
      context.signal.throwIfAborted(); tx.set(path, next); tx.set(`accountSetupLocks/${actor.uid}`, { operationId: command.operationId, institutionId: actor.institutionId }); return next;
    });
    if (admitted.lease !== lease || admitted.state !== 'prepared') return this.status(actor);
    try {
      const user = await this.owner(this.store, actor);
      if (!user.email) throw new ApiError(409, 'ACCOUNT_EMAIL_REQUIRED', 'A configured account email is required.');
      const credential = await this.credentials.prove(actor.uid, user.email, command.currentPassword, context.signal);
      await this.store.transaction(async tx => {
        await this.owner(tx, actor); const current = ledger.parse((await tx.get(path))?.data);
        if (current.lease !== lease || current.leaseUntil <= Date.now() || current.state !== 'prepared') throw new ApiError(409, 'ACCOUNT_SETUP_BUSY', 'Refresh saved account setup.');
        context.signal.throwIfAborted(); tx.set(path, { ...current, state: 'dispatched', baseline: credential.passwordUpdatedAt, updatedAt: new Date().toISOString() });
      });
      await this.credentials.change(actor.uid, credential, command.newPassword, context.signal);
      return await this.finalize(actor, command.operationId, context);
    } catch (error) {
      const saved = await this.store.transaction(async tx => {
        const current = ledger.parse((await tx.get(path))?.data);
        if (current.state === 'completed' || current.lease !== lease) return current;
        tx.set(path, { ...current, state: current.state === 'prepared' ? 'prepared' : 'awaiting_confirmation', lease: null, leaseUntil: 0, updatedAt: new Date().toISOString() });
        return current;
      });
      if (saved.state === 'completed') return this.status(actor);
      if (error instanceof ApiError) throw error;
      throw new ApiError(503, 'ACCOUNT_SETUP_INTERRUPTED', 'Account setup was interrupted. Passwords were not stored. Sign in with the current working password and confirm saved setup.');
    }
  }
  async confirm(actor: Principal, proof: AuthProof, operationId: string, context: WriteContext) {
    this.fresh(proof); const user = await this.owner(this.store, actor);
    const row = ledger.parse((await this.store.get(`accountPasswordOperations/${key(actor.uid, z.uuid().parse(operationId))}`))?.data);
    const lock = await this.store.get(`accountSetupLocks/${actor.uid}`);
    if (row.state === 'completed') {
      if (user.passwordChangeRequired || row.uid !== actor.uid || row.institutionId !== actor.institutionId || lock?.data.operationId !== operationId) throw new ApiError(409, 'ACCOUNT_SETUP_SUPERSEDED', 'This historical setup no longer represents the current account setup. Refresh the saved state.');
      return this.result(false, row);
    }
    if (row.uid !== actor.uid || row.institutionId !== actor.institutionId || lock?.data.operationId !== row.operationId || row.baseline === null || !['dispatched','awaiting_confirmation'].includes(row.state)) throw new ApiError(409, 'ACCOUNT_SETUP_UNCONFIRMED', 'No dispatched password change can be confirmed for this account.');
    if (row.lease !== null && row.leaseUntil > Date.now()) throw new ApiError(409, 'ACCOUNT_SETUP_BUSY', 'The saved password update is still in progress. Refresh before confirming.');
    const revision = await this.credentials.inspect(actor.uid, proof.idToken, context.signal);
    if (revision <= row.baseline) throw new ApiError(409, 'PASSWORD_NOT_CHANGED', 'Firebase has not confirmed a changed password. The account remains restricted. Ask the administrator to reconcile an interrupted update; do not bypass setup.');
    return this.finalize(actor, operationId, context);
  }
  private async finalize(actor: Principal, operationId: string, context: WriteContext) {
    // Revocation is checked by verifyIdToken(..., true), with an additional
    // per-profile second boundary to reject old/same-second sessions.
    context.signal.throwIfAborted();
    const saved = ledger.parse((await this.store.get(`accountPasswordOperations/${key(actor.uid, operationId)}`))?.data);
    if (saved.state === 'completed') {
      const user = await this.owner(this.store, actor), lock = await this.store.get(`accountSetupLocks/${actor.uid}`);
      if (user.passwordChangeRequired || saved.uid !== actor.uid || saved.institutionId !== actor.institutionId || lock?.data.operationId !== operationId) throw new ApiError(409, 'ACCOUNT_SETUP_SUPERSEDED', 'This historical setup no longer represents the current account setup. Refresh the saved state.');
      return this.result(false, saved);
    }
    await this.credentials.revoke(actor.uid); const sessionAfter = Math.floor(Date.now() / 1000) + 1;
    const done = await this.store.transaction(async tx => {
      const user = await this.owner(tx, actor), path = `accountPasswordOperations/${key(actor.uid, operationId)}`, row = ledger.parse((await tx.get(path))?.data), lock = await tx.get(`accountSetupLocks/${actor.uid}`);
      if (row.state === 'completed') {
        if (user.passwordChangeRequired || lock?.data.operationId !== operationId) throw new ApiError(409, 'ACCOUNT_SETUP_SUPERSEDED', 'This historical setup no longer represents the current account setup. Refresh the saved state.');
        return row;
      }
      if (!user.passwordChangeRequired || row.uid !== actor.uid || row.institutionId !== actor.institutionId || lock?.data.operationId !== operationId || row.baseline === null || !['dispatched','awaiting_confirmation'].includes(row.state)) throw new ApiError(409, 'ACCOUNT_SETUP_UNCONFIRMED', 'Current setup state requires reconciliation.');
      const at = new Date().toISOString(), next: Ledger = { ...row, state: 'completed', lease: null, leaseUntil: 0, updatedAt: at };
      context.signal.throwIfAborted(); tx.set(`users/${actor.uid}`, { ...user, passwordChangeRequired: false, sessionAfter, updatedAt: at }); tx.set(path, next);
      tx.create(`auditLogs/${key(actor.uid, operationId)}`, { institutionId: actor.institutionId, actorId: actor.uid, action: 'account.personal_password_confirmed', targetType: 'user', targetId: actor.uid, result: 'success', createdAt: at, requestId: context.requestId, fields: ['passwordChangeRequired','sessionAfter'] }); return next;
    });
    return this.result(false, done);
  }
}
