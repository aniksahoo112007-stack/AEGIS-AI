import { recordSynthetic } from '../services/institution-governance.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { accountProvisionSchema, accountProvisionResultSchema, classroomSchema, subjectRecordSchema, userSchema, type AccountProvision, passwordValueSchema } from '@aegis/shared';
import type { Principal } from '../middleware/auth.js';
import type { Env } from '../config/env.js';
import type { AccountIdentity } from '../services/account-identity.js';
import type { AcademicReader, AcademicStore, AcademicTransaction } from './academic-store.js';
import type { WriteContext } from './command-center.js';
import { ApiError, errorCode } from '../utils/errors.js';
import { AccountManagementRepository } from './account-management.js';

const ledgerSchema = accountProvisionResultSchema.extend({ institutionId: z.string(), ownerId: z.string(), fingerprint: z.string(), leaseOwner: z.string().nullable(), leaseUntil: z.number(), credentialMode: z.enum(['temporary','email_action']).default('email_action') });
type Ledger = z.infer<typeof ledgerSchema>;
interface Dependencies {
  authorize(reader: AcademicReader, actor: Principal): Promise<string>;
  key(...parts: string[]): string;
  invalidate(tx: AcademicTransaction, institutionId: string, students: string[], classrooms: string[], at: string): Promise<() => void>;
}
const manualConflicts = new Set(['PROVISIONING_IDENTITY_CONFLICT', 'PROVISIONING_PROFILE_CONFLICT', 'PROVISIONING_ENROLLMENT_CONFLICT']);
const denied = () => new ApiError(403, 'ACCOUNT_SCOPE_DENIED', 'This account or academic association is unavailable in your institution.');
const serialize = (value: Ledger): Record<string, unknown> => ({ ...value });
export class AccountProvisioningRepository {
  constructor(private store: AcademicStore, private env: Env, private identity: AccountIdentity, private dependencies: Dependencies) {}
  private key(actor: Principal, operationId: string) { return this.dependencies.key(actor.institutionId ?? '', actor.uid, z.uuid().parse(operationId)); }
  private result(row: Ledger) {
    const active = row.leaseOwner !== null && row.leaseUntil > Date.now();
    const canResume = !['completed', 'conflict'].includes(row.state) && !active && row.attempts < 3 && !manualConflicts.has(row.error ?? '');
    const nextAction = row.state === 'completed' ? 'Account and academic assignments are saved. The user must choose a personal password at first sign-in and verify their email. Communicate the initial credential only through a trusted separate channel. No email delivery is claimed.' : row.state === 'conflict' ? 'No existing identity was adopted. Correct the duplicate email and start a new operation; the unused identifier reservation was released.' : manualConflicts.has(row.error ?? '') ? 'An identity or profile conflict requires trusted reconciliation. No existing account will be overwritten.' : active ? 'This saved operation is in progress. Refresh before retrying; an interrupted lease becomes resumable after at most one minute.' : row.attempts >= 3 ? 'Three explicit attempts are exhausted. A trusted operator must reconcile this saved operation; do not create a duplicate identity.' : ['PROVISIONING_SERVICE_PERMISSION', 'PROVISIONING_SERVICE_CONFIGURATION'].includes(row.error ?? '') ? 'An operator must repair Firebase Admin permissions/configuration before resuming this same operation. No academic access was granted.' : 'Setup did not finish. Resume the same saved request after checking its academic associations. Partial profiles cannot access academic records.';
    return accountProvisionResultSchema.parse({ ...row, canResume, nextAction });
  }
  private async references(reader: AcademicReader, scope: string, command: AccountProvision) {
    const department = await reader.get(`departments/${command.departmentId}`);
    if (department?.data.institutionId !== scope || department.data.id !== command.departmentId || department.data.status !== 'active') throw denied();
    const ids = command.role === 'student' ? [command.classroomId] : command.classroomIds;
    const rooms: z.infer<typeof classroomSchema>[] = [], subjects: z.infer<typeof subjectRecordSchema>[] = [];
    for (const id of ids) {
      const row = await reader.get(`classrooms/${id}`), parsed = classroomSchema.safeParse(row?.data);
      if (!parsed.success || parsed.data.id !== id || parsed.data.institutionId !== scope || parsed.data.departmentId !== command.departmentId || parsed.data.status !== 'active') throw denied();
      rooms.push(parsed.data);
    }
    if (command.role === 'faculty') for (const id of command.subjectIds) {
      const row = await reader.get(`subjects/${id}`), parsed = subjectRecordSchema.safeParse(row?.data);
      if (!parsed.success || parsed.data.id !== id || parsed.data.institutionId !== scope || !ids.includes(parsed.data.classroomId) || parsed.data.departmentId !== command.departmentId || parsed.data.status !== 'active') throw denied();
      subjects.push(parsed.data);
    }
    return { rooms, subjects };
  }
  private async owned(reader: AcademicReader, actor: Principal, key: string) {
    const scope = await this.dependencies.authorize(reader, actor), record = await reader.get(`accountProvisioning/${key}`);
    if (!record) throw new ApiError(404, 'PROVISIONING_NOT_FOUND', 'No saved operation was found. If the original request was not admitted, retry its original form.');
    const row = ledgerSchema.parse(record.data);
    if (row.ownerId !== actor.uid || row.institutionId !== scope) throw denied();
    return row;
  }
  private fence(row: Ledger, token: string) {
    if (row.state === 'completed' || row.leaseOwner !== token || row.leaseUntil <= Date.now()) throw new ApiError(409, 'PROVISIONING_BUSY', 'This operation changed or its lease expired. Refresh its saved status.');
  }
  async status(actor: Principal, operationId: string) { return this.result(await this.owned(this.store, actor, this.key(actor, operationId))); }
  async replaceTemporary(actor: Principal, operationId: string, command: { operationId: string; temporaryPassword: string }, context: WriteContext) {
    const row = await this.owned(this.store, actor, this.key(actor, operationId));
    if (row.state !== 'completed') throw new ApiError(409, 'PROVISIONING_INCOMPLETE', 'Complete the saved account and assignments before replacing its unused credential.');
    return new AccountManagementRepository(this.store, this.identity, this.env.ACCOUNT_PASSWORD_MIN_LENGTH).apply(actor, row.uid, command.operationId, { temporaryPassword: command.temporaryPassword }, context);
  }
  async resume(actor: Principal, operationId: string, context: WriteContext, temporaryPassword?: string) { const saved = await this.owned(this.store, actor, this.key(actor, operationId)); return this.provision(actor, saved.request, context, temporaryPassword); }
  async provision(actor: Principal, raw: AccountProvision, context: WriteContext, temporaryPassword?: string) {
    if (temporaryPassword !== undefined && !passwordValueSchema.min(this.env.ACCOUNT_PASSWORD_MIN_LENGTH).safeParse(temporaryPassword).success) throw new ApiError(400, 'ACCOUNT_PASSWORD_POLICY', `Use at least ${this.env.ACCOUNT_PASSWORD_MIN_LENGTH} characters and all required character classes.`);
    const command = accountProvisionSchema.parse(raw), key = this.key(actor, command.operationId), fingerprint = this.dependencies.key(JSON.stringify(command)), token = randomUUID();
    const admitted = await this.store.transaction(async tx => {
      const scope = await this.dependencies.authorize(tx, actor), previous = await tx.get(`accountProvisioning/${key}`), now = new Date().toISOString();
      if (previous) {
        const row = ledgerSchema.parse(previous.data);
        if (row.ownerId !== actor.uid || row.institutionId !== scope || row.fingerprint !== fingerprint || row.mode !== this.env.FIREBASE_MODE) throw new ApiError(409, 'PROVISIONING_OPERATION_CONFLICT', 'This operation ID belongs to a different account request.');
        if (['completed', 'conflict'].includes(row.state) || manualConflicts.has(row.error ?? '') || row.leaseUntil > Date.now()) return { row, execute: false };
        if (row.attempts >= 3) throw new ApiError(409, 'PROVISIONING_RETRY_LIMIT', 'Three explicit attempts have been used. Keep the operation reference for trusted reconciliation.');
      }
      await this.references(tx, scope, command);
      const uniquePath = `accountIdentifiers/${this.dependencies.key(scope, command.identifier)}`, unique = await tx.get(uniquePath);
      const uid = `aegis-${key.slice(0, 40)}`;
      if (unique && unique.data.operationKey !== key && unique.data.state !== 'released') throw new ApiError(409, 'ACCOUNT_IDENTIFIER_EXISTS', 'This institutional identifier is already assigned or reserved. Resume its existing operation instead.');
      const legacy = await tx.query({ collection: 'users', filters: [{ field: 'institutionId', op: '==', value: scope }, { field: 'institutionIdentifier', op: '==', value: command.identifier }], limit: 2 });
      if (legacy.some(row => row.id !== uid)) throw new ApiError(409, 'ACCOUNT_IDENTIFIER_EXISTS', 'This identifier already belongs to an institutional account.');
      const prior = previous ? ledgerSchema.parse(previous.data) : null;
      const row = ledgerSchema.parse({ operationId: command.operationId, uid, role: command.role, displayName: command.displayName, email: command.email, identifier: command.identifier, state: 'reserved', attempts: (prior?.attempts ?? 0) + 1, mode: this.env.FIREBASE_MODE, error: null, nextAction: '', createdAt: prior?.createdAt ?? now, updatedAt: now, request: command, institutionId: scope, ownerId: actor.uid, fingerprint, credentialMode: prior?.credentialMode ?? (temporaryPassword ? 'temporary' : 'email_action'), leaseOwner: token, leaseUntil: Date.now() + 60000 });
      context.signal.throwIfAborted();
      tx.set(`accountProvisioning/${key}`, serialize(row)); tx.set(uniquePath, { institutionId: scope, operationKey: key, uid, state: 'reserved' });
      return { row, execute: true };
    });
    if (!admitted.execute) return this.result(admitted.row);
    let identityKnown = false;
    try {
      const row = admitted.row;
      context.signal.throwIfAborted();
      let account = await this.identity.get(row.uid);
      if (!account) {
        if (row.credentialMode === 'temporary' && !temporaryPassword) throw new ApiError(409, 'PROVISIONING_CREDENTIAL_REQUIRED', 'Provide a new temporary credential to resume identity creation. No previous password is stored.');
        try { await this.identity.create({ uid: row.uid, email: row.email, displayName: row.displayName, ...(temporaryPassword ? { temporaryPassword } : {}) }); }
        catch (error) { if (errorCode(error) !== 'auth/uid-already-exists') throw error; }
        account = await this.identity.get(row.uid);
      }
      const marked = account?.claims.aegisProvisioning === key;
      const claimsConflict = account && (marked ? account.claims.role !== row.role || account.claims.institutionId !== row.institutionId : Object.keys(account.claims).length > 0 || !account.disabled);
      if (!account || account.email?.toLowerCase() !== row.email || claimsConflict) throw new ApiError(409, 'PROVISIONING_IDENTITY_CONFLICT', 'The reserved identity requires trusted reconciliation. No existing account was adopted.');
      identityKnown = true;
      await this.store.transaction(async tx => {
        const current = await this.owned(tx, actor, key); this.fence(current, token); context.signal.throwIfAborted();
        const profile = await tx.get(`users/${row.uid}`);
        if (profile && (profile.data.provisioningOperation !== key || profile.data.status !== 'suspended')) throw new ApiError(409, 'PROVISIONING_PROFILE_CONFLICT', 'An existing profile cannot be replaced by provisioning.');
        if (!profile) tx.create(`users/${row.uid}`, userSchema.parse({ id: row.uid, email: row.email, displayName: row.displayName, role: row.role, institutionId: row.institutionId, status: 'suspended', academicGoal: '', theme: 'light', synthetic: await recordSynthetic(tx, this.env, row.institutionId), createdAt: row.createdAt, updatedAt: new Date().toISOString(), institutionIdentifier: row.identifier, departmentId: row.request.departmentId, onboarding: 'setup_required', passwordChangeRequired: true, provisioningOperation: key }));
        tx.set(`accountProvisioning/${key}`, serialize({ ...current, state: 'profile_staged', updatedAt: new Date().toISOString() }));
      });
      const beforeClaims = await this.owned(this.store, actor, key); this.fence(beforeClaims, token); context.signal.throwIfAborted();
      await this.identity.setClaims(row.uid, { role: row.role, institutionId: row.institutionId, aegisProvisioning: key });
      await this.store.transaction(async tx => { const current = await this.owned(tx, actor, key); this.fence(current, token); tx.set(`accountProvisioning/${key}`, serialize({ ...current, state: 'claims_applied', updatedAt: new Date().toISOString() })); });
      const beforeEnable = await this.owned(this.store, actor, key); this.fence(beforeEnable, token); context.signal.throwIfAborted();
      // If finalization fails after enabling Auth, the suspended canonical profile
      // still denies every academic request. A retry reconciles the same identity.
      await this.identity.enable(row.uid);
      const completed = await this.store.transaction(async tx => {
        const current = await this.owned(tx, actor, key); this.fence(current, token);
        const { rooms, subjects } = await this.references(tx, current.institutionId, command), profile = await tx.get(`users/${row.uid}`);
        const uniquePath = `accountIdentifiers/${this.dependencies.key(current.institutionId, current.identifier)}`, unique = await tx.get(uniquePath);
        if (!profile || profile.data.provisioningOperation !== key || profile.data.status !== 'suspended' || unique?.data.operationKey !== key) throw new ApiError(409, 'PROVISIONING_PROFILE_CONFLICT', 'Provisioning state changed. Refresh for trusted reconciliation.');
        let enrollmentId: string | null = null;
        if (command.role === 'student') {
          enrollmentId = this.dependencies.key(current.institutionId, command.classroomId, row.uid);
          const existing = await tx.query({ collection: 'enrollments', filters: [{ field: 'institutionId', op: '==', value: current.institutionId }, { field: 'classroomId', op: '==', value: command.classroomId }, { field: 'studentId', op: '==', value: row.uid }], limit: 2 });
          if (existing.length) throw new ApiError(409, 'PROVISIONING_ENROLLMENT_CONFLICT', 'An enrollment already exists outside this finalization. Request trusted reconciliation.');
        }
        if (command.role === 'faculty' && (rooms.some(room => !room.facultyIds.includes(row.uid) && room.facultyIds.length >= 30) || subjects.some(subject => !subject.facultyIds.includes(row.uid) && subject.facultyIds.length >= 30))) throw new ApiError(409, 'ASSIGNMENT_CAPACITY', 'A selected classroom or subject has reached its faculty assignment limit.');
        const at = new Date().toISOString(), invalidate = await this.dependencies.invalidate(tx, current.institutionId, command.role === 'student' ? [row.uid] : [], rooms.map(room => room.id), at);
        const active = userSchema.parse({ ...profile.data, status: 'active', passwordChangeRequired: true, updatedAt: at });
        context.signal.throwIfAborted(); invalidate();
        tx.set(`users/${row.uid}`, active);
        if (command.role === 'student' && enrollmentId) tx.create(`enrollments/${enrollmentId}`, { id: enrollmentId, institutionId: current.institutionId, classroomId: command.classroomId, studentId: row.uid, status: 'active', revision: 0, synthetic: active.synthetic, createdAt: at, updatedAt: at });
        if (command.role === 'faculty') {
          for (const room of rooms) tx.set(`classrooms/${room.id}`, { ...room, facultyIds: [...new Set([...room.facultyIds, row.uid])], revision: (room.revision ?? 0) + 1, updatedAt: at });
          for (const subject of subjects) tx.set(`subjects/${subject.id}`, { ...subject, facultyIds: [...new Set([...subject.facultyIds, row.uid])], revision: (subject.revision ?? 0) + 1, updatedAt: at });
        }
        const finished: Ledger = { ...current, state: 'completed', leaseOwner: null, leaseUntil: 0, error: null, updatedAt: at };
        tx.set(uniquePath, { institutionId: current.institutionId, operationKey: key, uid: row.uid, state: 'active' }); tx.set(`accountProvisioning/${key}`, serialize(finished));
        tx.create(`auditLogs/${this.dependencies.key(key, 'completed')}`, { institutionId: current.institutionId, actorId: actor.uid, action: 'account.provisioned', targetType: 'user', targetId: row.uid, result: 'success', requestId: context.requestId, createdAt: at, fields: ['role', 'departmentId', 'institutionIdentifier', 'assignments'] });
        return finished;
      });
      return this.result(completed);
    } catch (error) {
      const duplicate = errorCode(error) === 'auth/email-already-exists' && !identityKnown;
      const safeCode = duplicate ? 'ACCOUNT_EMAIL_EXISTS' : error instanceof ApiError ? error.code : errorCode(error) === 'auth/insufficient-permission' ? 'PROVISIONING_SERVICE_PERMISSION' : ['app/invalid-credential', 'auth/invalid-credential'].includes(errorCode(error)) ? 'PROVISIONING_SERVICE_CONFIGURATION' : 'PROVISIONING_RETRY_REQUIRED';
      try {
        const saved = await this.store.transaction(async tx => {
          const current = await this.owned(tx, actor, key);
          if (current.state === 'completed' || current.leaseOwner !== token) return current;
          const failed: Ledger = { ...current, state: duplicate ? 'conflict' : 'needs_repair', error: safeCode, leaseOwner: null, leaseUntil: 0, updatedAt: new Date().toISOString() };
          tx.set(`accountProvisioning/${key}`, serialize(failed));
          if (duplicate) tx.set(`accountIdentifiers/${this.dependencies.key(current.institutionId, current.identifier)}`, { institutionId: current.institutionId, operationKey: key, uid: current.uid, state: 'released' });
          tx.create(`auditLogs/${this.dependencies.key(key, 'attempt', String(current.attempts))}`, { institutionId: current.institutionId, actorId: actor.uid, action: 'account.provisioning_incomplete', targetType: 'user', targetId: current.uid, result: 'failure', code: safeCode, createdAt: failed.updatedAt, requestId: context.requestId });
          return failed;
        });
        return this.result(saved);
      } catch { throw new ApiError(503, 'PROVISIONING_STATUS_UNKNOWN', 'Provisioning status could not be confirmed. Keep this operation reference, refresh and resume it; do not create another account.'); }
    }
  }
  async localSetup(actor: Principal, operationId: string, context?: WriteContext) {
    if (this.env.FIREBASE_MODE !== 'emulator' || this.env.NODE_ENV === 'production' || !this.env.FIREBASE_AUTH_EMULATOR_HOST) throw new ApiError(403, 'EMULATOR_ONLY', 'Local setup links are available only for the local Auth emulator. Production uses Firebase password setup email.');
    const row = await this.owned(this.store, actor, this.key(actor, operationId));
    if (row.state !== 'completed') throw new ApiError(409, 'PROVISIONING_INCOMPLETE', 'Complete account provisioning before requesting onboarding.');
    const profile = userSchema.safeParse((await this.store.get(`users/${row.uid}`))?.data);
    if (row.credentialMode !== 'email_action' || !profile.success || !profile.data.passwordChangeRequired) throw new ApiError(409, 'PERSONAL_PASSWORD_PROTECTED', 'Use the initial credential and first-login screen. Only explicit unused-credential recovery is supported; personal passwords cannot be reset through this legacy local action.');
    try {
      const url = new URL(await this.identity.passwordSetup(row.email)), expected = new URL(`http://${this.env.FIREBASE_AUTH_EMULATOR_HOST}`);
      if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== expected.port || url.username || url.password) throw new Error('Nonlocal setup action');
      await this.store.transaction(async tx => {
        const current = await this.owned(tx, actor, this.key(actor, operationId));
        if (current.state !== 'completed') throw new Error('Operation state changed');
        context?.signal.throwIfAborted();
        tx.create(`auditLogs/${randomUUID()}`, { institutionId: current.institutionId, actorId: actor.uid, action: 'account.password_setup_requested', targetType: 'user', targetId: current.uid, result: 'success', createdAt: new Date().toISOString(), ...(context ? { requestId: context.requestId } : {}), fields: [] });
      });
      return { mode: 'emulator' as const, url: url.href, message: 'Local-only password setup action; no production email was sent. Email verification is still required after sign-in. This action link is not stored.' };
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) throw error;
      throw new ApiError(503, 'LOCAL_SETUP_UNAVAILABLE', 'A local password setup action could not be confirmed. Check Auth emulator connectivity and Admin permissions; the saved account is preserved. No production link is exposed.');
    }
  }
}
