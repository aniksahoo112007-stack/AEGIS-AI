import type { Auth } from 'firebase-admin/auth';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';
export type MailKind = 'welcome' | 'verification' | 'password_reset' | 'security_notice';
export class MailDeliveryError extends ApiError {
  constructor(status: number, public retryAfterMs: number, public knownRejected: boolean) { super(status, 'EMAIL_REQUEST_REJECTED', 'Email request was not confirmed. Review sender, quota and approval before an explicit resend.'); }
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
export function brevoTransport(env: Env): MailTransport {
  return { send: async (input, signal) => {
    if (!env.EMAIL_ENABLED || !env.EMAIL_LIVE_APPROVED || env.FIREBASE_MODE !== 'production' || !env.FIREBASE_CLOUD_APPROVED || !env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL || (!env.EMAIL_APPROVED_RECIPIENTS.split(',').map(v => v.trim().toLowerCase()).includes(input.recipient.toLowerCase()) && !(input.authorization?.recipient === input.recipient && input.authorization.uid && input.authorization.institutionId))) throw new ApiError(503, 'EMAIL_NOT_APPROVED', 'Email delivery is not configured and approved for this recipient. No delivery is claimed.');
    const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': env.BREVO_API_KEY }, body: JSON.stringify({ sender: { name: env.BREVO_SENDER_NAME, email: env.BREVO_SENDER_EMAIL }, to: [{ email: input.recipient, name: input.name }], subject: input.subject, htmlContent: input.html, textContent: input.text, headers: { IdempotencyKey: input.idempotencyKey } }), signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), redirect: 'error' });
    if (!response.ok) { const value = response.headers.get('Retry-After'), seconds = value ? Number(value) : Number.NaN, delay = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - Date.now() : 0; await response.body?.cancel(); throw new MailDeliveryError(response.status === 429 ? 429 : 503, Number.isFinite(delay) ? Math.max(60000, delay) : 60000, response.status < 500); }
    const raw = await response.text(); if (raw.length > 16000) throw new Error('Unconfirmed email response');
    return z.object({ messageId: z.string().min(1).max(300) }).parse(JSON.parse(raw));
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
