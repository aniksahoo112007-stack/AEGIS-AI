import type { Auth } from 'firebase-admin/auth';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';
import { emailBounded, emailStage, EmailStageError, type BrevoCode } from './email-diagnostics.js';
export type MailKind = 'welcome' | 'verification' | 'password_reset' | 'security_notice';
export class MailDeliveryError extends ApiError {
  constructor(status: number, public retryAfterMs: number, public knownRejected: boolean, public diagnostic = new EmailStageError('provider_response', knownRejected ? 'upstream_rejected' : 'upstream_unconfirmed', knownRejected, status), options?: ErrorOptions) { super(status, 'EMAIL_REQUEST_REJECTED', 'Email request was not confirmed. Review sender, quota and approval before an explicit resend.', undefined, options); }
}
export interface MailTransport { send(input: { recipient: string; name: string; subject: string; html: string; text: string; idempotencyKey: string; authorization?: { recipient: string; uid: string; institutionId: string } }, signal: AbortSignal): Promise<{ messageId: string }> }
export interface AccountEmailActions {
  identity(uid: string): Promise<{ uid: string; email: string | null; verified: boolean; disabled: boolean; claims: Record<string, unknown> }>;
  verifiedUid(email: string): Promise<string | null>;
  action(kind: 'verification' | 'password_reset', email: string): Promise<string>;
}
const escape = (text: string) => text.replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value] ?? '');
export function accountEmailTemplate(kind: MailKind, name: string, url: string) {
  const title = { welcome: 'Welcome to AEGIS AI', verification: 'Verify your AEGIS email', password_reset: 'Reset your AEGIS password', security_notice: 'Your AEGIS account security' }[kind];
  const explanation = { welcome: 'Your institution has prepared your account. Sign in using the initial credential communicated separately, choose a private personal password and verify your email.', verification: 'Confirm that this email address belongs to you. If you did not request this action, ignore this message.', password_reset: 'A password recovery action was requested. Use this secure Firebase action only if you requested it.', security_notice: 'Review a recent security-sensitive account action. Contact your institution if you did not authorize it.' }[kind];
  return { subject: title, text: `Hello ${name}. ${explanation} ${url} AEGIS AI — Team Zero Recoil. Predict. Prevent. Recover.`, html: `<div style="font-family:Arial,sans-serif;color:#243449;background:#f3f6fa;padding:32px"><div style="max-width:540px;margin:auto;background:white;padding:32px;border-radius:18px"><p>AEGIS AI · ZERO RECOIL</p><h1>${title}</h1><p>Hello ${escape(name)},</p><p>${explanation}</p><p><a href="${escape(url)}" style="color:#285b91">${kind === 'welcome' || kind === 'security_notice' ? 'Open AEGIS' : 'Continue secure account action'}</a></p><p>Passwords and academic records are never included in this email.</p><small>Predict. Prevent. Recover.</small></div></div>` };
}
async function readMailResponse(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let bytes = 0, text = '';
  try {
    while (true) {
      const part = await emailBounded(reader.read(), signal);
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 16000) throw new Error('Email response exceeds the allowed size.');
      text += decoder.decode(part.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { void reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
export function brevoTransport(env: Env): MailTransport {
  return { send: async (input, signal) => {
    if (!env.EMAIL_ENABLED || !env.EMAIL_LIVE_APPROVED || env.FIREBASE_MODE !== 'production' || !env.FIREBASE_CLOUD_APPROVED || !env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL || (!env.EMAIL_APPROVED_RECIPIENTS.split(',').map(v => v.trim().toLowerCase()).includes(input.recipient.toLowerCase()) && !(input.authorization?.recipient === input.recipient && input.authorization.uid && input.authorization.institutionId))) throw new ApiError(503, 'EMAIL_NOT_APPROVED', 'Email delivery is not configured and approved for this recipient. No delivery is claimed.');
    // The repository persists one provider UUID for this admitted operation.
    if (!z.uuid().safeParse(input.idempotencyKey).success) throw new ApiError(503, 'EMAIL_NOT_APPROVED', 'A valid durable email operation is required. No email was requested.');
    if (signal.aborted) throw new MailDeliveryError(503, 60000, true, new EmailStageError('transport', 'cancelled', true));
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
    const response = await emailStage('transport', () => fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': env.BREVO_API_KEY ?? '' }, body: JSON.stringify({ sender: { name: env.BREVO_SENDER_NAME, email: env.BREVO_SENDER_EMAIL }, to: [{ email: input.recipient, name: input.name }], subject: input.subject, htmlContent: input.html, textContent: input.text, headers: { idempotencyKey: input.idempotencyKey } }), signal: bounded, redirect: 'error' }).catch((error: unknown) => {
        const timeout = bounded.aborted || error instanceof Error && error.name === 'TimeoutError';
        throw new MailDeliveryError(503, 60000, false, new EmailStageError('transport', timeout ? 'timeout' : 'network', false), { cause: error });
      }));
    return emailStage('provider_response', async () => {
      const value = response.headers.get('Retry-After'), seconds = value ? Number(value) : Number.NaN;
      const wait = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - Date.now() : 0;
      const delay = Number.isFinite(wait) ? Math.max(60000, wait) : 60000;
      const definitiveStatus = [401, 403, 429].includes(response.status);
      let raw: string;
      try { raw = await readMailResponse(response, bounded); }
      catch (error) { throw new MailDeliveryError(response.status === 429 ? 429 : 503, delay, definitiveStatus, new EmailStageError('provider_response', definitiveStatus ? 'upstream_rejected' : bounded.aborted ? 'timeout' : 'invalid_response', definitiveStatus, response.status), { cause: error }); }
      const decoded: unknown = (() => { try { return JSON.parse(raw); } catch { return null; } })();
      if (!response.ok) {
        const parsed = z.object({ code: z.string() }).safeParse(decoded);
        const allowed: BrevoCode[] = ['unauthorized', 'permission_denied', 'invalid_parameter', 'missing_parameter', 'not_enough_credits', 'duplicate_parameter', 'account_under_validation'];
        const providerCode = allowed.find(value => value === (parsed.success ? parsed.data.code : undefined));
        const rejected = definitiveStatus || response.status >= 400 && response.status < 500 && response.status !== 408 && providerCode !== undefined && providerCode !== 'duplicate_parameter';
        throw new MailDeliveryError(response.status === 429 ? 429 : 503, delay, rejected, new EmailStageError('provider_response', providerCode === 'duplicate_parameter' ? 'duplicate' : rejected ? 'upstream_rejected' : 'upstream_unconfirmed', rejected, response.status, providerCode));
      }
      const accepted = z.object({ messageId: z.string().min(1).max(300) }).safeParse(decoded);
      if (!accepted.success) throw new MailDeliveryError(503, 60000, false, new EmailStageError('provider_response', 'invalid_response', false, response.status));
      return accepted.data;
    });
  } };
}
export function firebaseEmailActions(env: Env, auth: Auth): AccountEmailActions {
  return {
    identity: async uid => { const user = await auth.getUser(uid); return { uid: user.uid, email: user.email ?? null, verified: user.emailVerified, disabled: user.disabled, claims: z.record(z.string(), z.unknown()).parse(user.customClaims ?? {}) }; },
    verifiedUid: async email => { try { const user = await auth.getUserByEmail(email); return user.emailVerified && !user.disabled ? user.uid : null; } catch { return null; } },
    action: async (kind, email) => {
      const source = new URL(kind === 'verification' ? await auth.generateEmailVerificationLink(email) : await auth.generatePasswordResetLink(email));
      const mode = kind === 'verification' ? 'verifyEmail' : 'resetPassword', code = source.searchParams.get('oobCode');
      if (source.searchParams.get('mode') !== mode || !code || code.length > 1024) throw new ApiError(503, 'EMAIL_ACTION_UNAVAILABLE', 'Firebase could not prepare a secure account action.');
      if (env.FIREBASE_MODE === 'production' && (source.protocol !== 'https:' || source.username || source.password)) throw new ApiError(503, 'EMAIL_ACTION_UNAVAILABLE', 'The secure Firebase action origin could not be confirmed.');
      if (env.FIREBASE_MODE === 'emulator' && (!['127.0.0.1','localhost'].includes(source.hostname) || source.protocol !== 'http:' || source.port !== new URL(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}`).port)) throw new ApiError(503, 'EMAIL_ACTION_UNAVAILABLE', 'The local action could not be confirmed.');
      const origin = env.APP_BASE_URL ?? (env.FIREBASE_MODE === 'emulator' ? env.CORS_ORIGINS.split(',').find(v => v.startsWith('http://127.0.0.1:') || v.startsWith('http://localhost:')) : undefined);
      if (!origin) throw new ApiError(503, 'EMAIL_ACTION_CONFIGURATION', 'An approved application origin is required.');
      const target = new URL('/auth/action', origin); target.searchParams.set('mode', mode); target.searchParams.set('oobCode', code); return target.href;
    },
  };
}
