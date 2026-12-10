import { authorizeEmailRecipient } from '../services/email-recipient.js';
import { createHash, randomUUID } from 'node:crypto';
import { emailBounded, emailFailure, emailStage, reportEmailFailure, type EmailStage } from '../services/email-diagnostics.js';
import { accountEmailResultSchema, userSchema } from '@aegis/shared';
import type { AcademicStore } from './academic-store.js';
import type { Principal } from '../middleware/auth.js';
import type { Env } from '../config/env.js';
import type { AccountEmailActions, MailTransport, MailKind } from '../services/account-email.js';
import { accountEmailTemplate, MailDeliveryError } from '../services/account-email.js';
import { ApiError } from '../utils/errors.js';
const key = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export class EmailAdmissionError extends ApiError {
  constructor(code: 'EMAIL_COOLDOWN' | 'EMAIL_HOURLY_LIMIT', message: string, public retryAfterMs: number) { super(429, code, message); }
}
export class AccountEmailRepository {
  constructor(private store: AcademicStore, private env: Env, private actions: AccountEmailActions, private transport: MailTransport) {}
  capability() { return { enabled: this.env.EMAIL_ENABLED, mode: this.env.FIREBASE_MODE, message: this.env.FIREBASE_MODE === 'emulator' ? 'Local verification uses a simulated app action. No production email delivery.' : this.env.EMAIL_ENABLED ? 'Approved transactional email requests are available. Acceptance does not confirm delivery.' : 'Transactional email is not configured. Contact your institution; no delivery is claimed.' }; }
  async request(actor: Principal, uid: string, kind: MailKind, operationId: string, signal: AbortSignal, automatic = false) {
    const ownerRow = userSchema.safeParse((await this.store.get(`users/${actor.uid}`))?.data), targetRow = userSchema.safeParse((await this.store.get(`users/${uid}`))?.data);
    if (!ownerRow.success || !targetRow.success) throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'This current account email action is unavailable.');
    const owner = ownerRow.data, target = targetRow.data;
    const institution = owner.institutionId ? await this.store.get(`institutions/${owner.institutionId}`) : null;
    if (owner.institutionId && institution?.data.status !== 'active') throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'This institutional account action is unavailable.');
    if (owner.id !== actor.uid || target.id !== uid || owner.status !== 'active' || owner.passwordChangeRequired || owner.role !== actor.role || owner.institutionId !== actor.institutionId || target.status !== 'active' || (uid !== actor.uid && (actor.role !== 'administrator' || !actor.emailVerified || !actor.institutionId || target.institutionId !== actor.institutionId || kind !== 'welcome')) || kind === 'welcome' && actor.role !== 'administrator') throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'This account email action is unavailable.');
    const identity = await emailStage('recipient_authorization', () => this.actions.identity(uid));
    if (!target.email || target.email.toLowerCase() !== identity.email?.toLowerCase() || identity.disabled || kind === 'password_reset' && !identity.verified) throw new ApiError(403, 'EMAIL_OWNERSHIP_REQUIRED', 'A current verified recovery address is required for recovery.');
    const recipient = target.email;
    if (kind === 'verification' && identity.verified) return accountEmailResultSchema.parse({ state: 'not_sent', delivery: 'not_sent', message: 'This email is already verified. Refresh your signed-in session.' });
    if (this.env.FIREBASE_MODE === 'emulator') {
      if (kind !== 'verification' || uid !== actor.uid) throw new ApiError(503, 'EMAIL_DISABLED_LOCALLY', 'No real email is sent from local development. Initial credentials are communicated separately.');
      const localUrl = await this.actions.action('verification', recipient);
      signal.throwIfAborted();
      await this.store.transaction(async tx => { const id = key(uid, kind, operationId, 'local'), prior = await tx.get(`auditLogs/${id}`); if (!prior) tx.create(`auditLogs/${id}`, { institutionId: target.institutionId, actorId: actor.uid, action: 'account.email_verification_simulated', targetType: 'user', targetId: uid, result: 'local_simulation', createdAt: new Date().toISOString(), fields: [] }); });
      return accountEmailResultSchema.parse({ state: 'local_action', delivery: 'local_simulation', localUrl, message: 'Local verification simulation only. Open the AEGIS action page; no real email or ownership delivery is claimed.' });
    }
    if (!this.env.EMAIL_ENABLED || !this.env.EMAIL_LIVE_APPROVED || !this.env.FIREBASE_CLOUD_APPROVED) throw new ApiError(503, 'EMAIL_NOT_APPROVED', 'Email is not configured and approved for this recipient. No email was requested.');
    await emailStage('recipient_authorization', () => authorizeEmailRecipient(this.store, this.env, target, identity));
    const id = key(uid, kind, operationId), path = `accountEmailOperations/${id}`, rate = `accountEmailLimits/${key(uid, kind)}`;
    const providerOperationId = randomUUID(); let retryAfterMs = 0;
    const admitted = await emailStage('admission', () => this.store.transaction(async tx => {
      const previous = await tx.get(path), limit = await tx.get(rate), profile = userSchema.parse((await tx.get(`users/${uid}`))?.data), currentOwner = userSchema.parse((await tx.get(`users/${actor.uid}`))?.data), currentInstitution = actor.institutionId ? await tx.get(`institutions/${actor.institutionId}`) : null;
      if (currentOwner.id !== actor.uid || currentOwner.status !== 'active' || currentOwner.passwordChangeRequired || currentOwner.role !== actor.role || currentOwner.institutionId !== actor.institutionId || actor.institutionId && currentInstitution?.data.status !== 'active' || profile.id !== uid || profile.institutionId !== target.institutionId || profile.status !== 'active' || profile.email !== recipient) throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'Account state changed.');
      await authorizeEmailRecipient(tx, this.env, profile, identity);
      retryAfterMs = Math.max(0, Number(limit?.data.until ?? 0) - Date.now());
      if (previous) return previous.data.state === 'accepted' ? 'accepted' : previous.data.state === 'not_sent' ? 'not_sent' : 'existing';
      if (automatic && limit) { signal.throwIfAborted(); tx.set(path, { uid, institutionId: target.institutionId, kind, state: 'covered', delivery: 'unconfirmed', createdAt: new Date().toISOString() }); return 'existing'; }
      if (limit && Number(limit.data.until) > Date.now()) throw new EmailAdmissionError('EMAIL_COOLDOWN', 'Wait before another explicit email request. Existing account setup remains saved.', retryAfterMs);
      const count = limit && Number(limit.data.windowUntil) > Date.now() ? Number(limit.data.count) : 0;
      if (count >= 2) throw new EmailAdmissionError('EMAIL_HOURLY_LIMIT', 'Two requests for this account action were admitted this hour. Contact your institution if mail is delayed.', Math.max(0, Number(limit?.data.windowUntil ?? 0) - Date.now()));
      signal.throwIfAborted(); tx.set(path, { uid, institutionId: target.institutionId, kind, providerOperationId, state: 'preparing', delivery: 'unconfirmed', createdAt: new Date().toISOString() }); tx.set(rate, { uid, institutionId: target.institutionId, until: Date.now() + 60000, windowUntil: count ? limit?.data.windowUntil : Date.now() + 3600000, count: count + 1 }); return 'dispatch';
    }));
    if (admitted !== 'dispatch') return accountEmailResultSchema.parse({ state: admitted === 'accepted' ? 'accepted' : admitted === 'not_sent' ? 'not_sent' : 'unknown', delivery: admitted === 'not_sent' ? 'not_sent' : 'unconfirmed', retryAfterMs, message: admitted === 'accepted' ? 'Saved API acceptance is confirmed; delivery is unconfirmed. No resend occurred.' : 'This email request was already admitted. It is not automatically resent; acceptance and delivery remain separate.' });
    // Admission is durable. A browser disconnect must not abort an authorized send
    // or its receipt persistence. The existing HTTP budget still bounds preparation/transport.
    const deliverySignal = AbortSignal.timeout(this.env.REQUEST_TIMEOUT_MS);
    let dispatched = false, acceptance: { messageId: string } | null = null, stage: EmailStage = 'firebase_action';
    const saveAcceptance = (messageId: string) => emailStage('persistence', () => this.store.transaction(async tx => {
      const previous = await tx.get(path), auditPath = `auditLogs/${key(id, 'accepted')}`, audit = await tx.get(auditPath);
      if (!previous || previous.data.uid !== uid || previous.data.institutionId !== target.institutionId || previous.data.kind !== kind || previous.data.providerOperationId !== providerOperationId) throw new ApiError(409, 'EMAIL_STATE_CONFLICT', 'The email operation requires review. No resend occurred.');
      if (previous.data.state === 'accepted') return;
      const at = new Date().toISOString();
      tx.set(path, { ...previous.data, state: 'accepted', delivery: 'unconfirmed', messageId, updatedAt: at });
      if (!audit) tx.create(auditPath, { institutionId: target.institutionId, actorId: actor.uid, action: 'account.email_request_accepted', targetType: 'user', targetId: uid, result: 'accepted_delivery_unconfirmed', createdAt: at, fields: [] });
    }));
    try {
      const url = await emailStage('firebase_action', () => emailBounded(kind === 'verification' || kind === 'password_reset' ? this.actions.action(kind, recipient) : Promise.resolve(new URL('/login', this.env.APP_BASE_URL).href), deliverySignal));
      const template = accountEmailTemplate(kind, target.displayName, url);
      stage = 'recipient_authorization';
      const managed = await emailStage(stage, async () => {
        const current = userSchema.safeParse((await emailBounded(this.store.get(`users/${uid}`), deliverySignal, 'recipient_authorization'))?.data);
        if (!current.success || current.data.email !== recipient || current.data.institutionId !== target.institutionId) throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'Account state changed before email dispatch.');
        return emailBounded(authorizeEmailRecipient(this.store, this.env, current.data, await emailBounded(this.actions.identity(uid), deliverySignal, 'recipient_authorization')), deliverySignal, 'recipient_authorization');
      });
      deliverySignal.throwIfAborted();
      stage = 'persistence';
      await emailStage(stage, () => this.store.transaction(async tx => {
        const operation = await tx.get(path);
        if (!operation || operation.data.providerOperationId !== providerOperationId || operation.data.state !== 'preparing') throw new ApiError(409, 'EMAIL_STATE_CONFLICT', 'This email operation requires review. No resend occurred.');
        deliverySignal.throwIfAborted(); tx.set(path, { ...operation.data, state: 'dispatching', dispatchStartedAt: new Date().toISOString() });
      }));
      deliverySignal.throwIfAborted(); stage = 'transport'; dispatched = true;
      acceptance = await this.transport.send({ recipient, name: target.displayName, ...template, idempotencyKey: providerOperationId, ...(managed && target.institutionId ? { authorization: { recipient, uid, institutionId: target.institutionId } } : {}) }, deliverySignal);
      stage = 'persistence'; await saveAcceptance(acceptance.messageId);
      return accountEmailResultSchema.parse({ state: 'accepted', delivery: 'unconfirmed', message: 'Brevo accepted the email request. Delivery has not been verified.' });
    } catch (error) {
      // One receipt-only recovery, never a second send, even after an uncertain commit.
      if (acceptance) {
        try { await saveAcceptance(acceptance.messageId); return accountEmailResultSchema.parse({ state: 'accepted', delivery: 'unconfirmed', message: 'Saved API acceptance was recovered. Delivery remains unconfirmed; no resend occurred.' }); }
        catch { /* Persist an uncertain outcome below; never infer delivery. */ }
      }
      reportEmailFailure(error, stage);
      const failure = emailFailure(error, stage), delay = error instanceof MailDeliveryError ? error.retryAfterMs : 60000;
      const notSent = !dispatched || error instanceof MailDeliveryError && error.knownRejected || failure.reason === 'configuration' && failure.knownRejected;
      const diagnostic = { stage: failure.stage, code: failure.reason, knownRejected: notSent, ...(failure.upstreamStatus !== undefined ? { upstreamStatus: failure.upstreamStatus } : {}), ...(failure.providerCode ? { providerCode: failure.providerCode } : {}) };
      const recorded = await emailStage('persistence', () => this.store.transaction(async tx => {
        const existing = await tx.get(path), cooldown = await tx.get(rate);
        if (existing?.data.state === 'accepted') return true;
        if (!existing || existing.data.providerOperationId !== providerOperationId) throw new ApiError(409, 'EMAIL_STATE_CONFLICT', 'The saved email operation requires review. No resend occurred.');
        tx.set(path, { ...existing.data, state: notSent ? 'not_sent' : 'unknown', delivery: notSent ? 'not_sent' : 'unconfirmed', diagnostic, updatedAt: new Date().toISOString() });
        tx.set(rate, { ...cooldown?.data, until: Math.max(Number(cooldown?.data.until ?? 0), Date.now() + delay) }); return false;
      }));
      if (recorded) return accountEmailResultSchema.parse({ state: 'accepted', delivery: 'unconfirmed', message: 'Saved API acceptance was recovered. Delivery remains unconfirmed; no resend occurred.' });
      return accountEmailResultSchema.parse({ state: notSent ? 'not_sent' : 'unknown', delivery: notSent ? 'not_sent' : 'unconfirmed', retryAfterMs: delay, message: notSent ? 'This email request was not accepted. Wait for the cooldown, then use Request verification link to retry explicitly. Contact your institution if it fails again.' : 'The email outcome is unconfirmed. No automatic resend occurred. Check your inbox before an explicit resend after the cooldown; at most two requests per hour are admitted.' });
    }
  }

  async automaticVerification(actor: Principal, signal: AbortSignal) {
    if (this.env.FIREBASE_MODE !== 'production') return accountEmailResultSchema.parse({ state: 'not_sent', delivery: 'not_sent', message: 'Automatic live email is disabled locally. Use Request verification link for the labelled local simulation.' });
    const profile = userSchema.safeParse((await this.store.get(`users/${actor.uid}`))?.data);
    if (!profile.success || !profile.data.email || profile.data.passwordChangeRequired) throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'Complete personal password setup before requesting verification.');
    // Durable key is shared across logins, StrictMode and tabs; never a hidden resend.
    return this.request(actor, actor.uid, 'verification', `automatic-verification-v1:${profile.data.email.toLowerCase()}`, signal, true);
  }
  async recovery(email: string, operationId: string, signal: AbortSignal) {
    if (this.env.FIREBASE_MODE !== 'production' || !this.env.EMAIL_ENABLED) throw new ApiError(503, 'RECOVERY_UNAVAILABLE', 'Email recovery is not configured. Contact the institution for a safe account recovery process.');
    const uid = await this.actions.verifiedUid(email);
    if (uid) {
      const profile = userSchema.safeParse((await this.store.get(`users/${uid}`))?.data);
      if (profile.success && profile.data.email?.toLowerCase() === email.toLowerCase() && !profile.data.passwordChangeRequired && profile.data.status === 'active') {
        const actor: Principal = { uid, role: profile.data.role, institutionId: profile.data.institutionId, emailVerified: true, profile: profile.data };
        try { await this.request(actor, uid, 'password_reset', operationId, signal); } catch { /* Neutral response avoids account/allowlist disclosure. */ }
      }
    }
    return accountEmailResultSchema.parse({ state: 'unknown', delivery: 'unconfirmed', message: 'If a securely verified eligible account matches, its recovery request was processed. Delivery is not confirmed.' });
  }
}
