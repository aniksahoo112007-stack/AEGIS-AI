import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { accountEmailRequestSchema, idSchema } from '@aegis/shared';
import { EmailAdmissionError, type AccountEmailRepository } from '../repositories/account-email.js';
import { withEmailDiagnostics } from '../services/email-diagnostics.js';
import { retainWorkflow as retainEmailRequest } from '../utils/execution-context.js';
import { principalOf, requireRole } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
const parse = <T>(schema: z.ZodType<T>, input: unknown) => { const result = schema.safeParse(input); if (!result.success) throw new ApiError(400, 'EMAIL_INPUT', 'Check the permitted account email fields.'); return result.data; };
const handler = (service: AccountEmailRepository | undefined, work: (service: AccountEmailRepository, req: Parameters<RequestHandler>[0]) => Promise<unknown> | unknown): RequestHandler => (req, res, next) => {
  let retained = true;
  const pending = withEmailDiagnostics({ requestId: req.requestId }, () => Promise.resolve().then(() => {
    if (!retained) throw new ApiError(503, 'EMAIL_UNAVAILABLE', 'Email execution could not be retained. No new email was admitted.');
    if (!service) throw new ApiError(503, 'EMAIL_UNAVAILABLE', 'Account email is not configured. No delivery is claimed.');
    return work(service, req);
  }).then(data => { if (!res.headersSent && !req.requestSignal.aborted) res.json({ success: true, data, requestId: req.requestId }); }).catch(error => {
    if (req.requestSignal.aborted || res.destroyed || res.writableEnded) return;
    if (!res.headersSent && error instanceof EmailAdmissionError) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
    next(error);
  }));
  // The existing Vercel request-local hook is generic; AI workflow code is unchanged.
  try { retainEmailRequest(pending); } catch { retained = false; }
};
const limit = () => rateLimit({ windowMs: 60000, limit: 4, standardHeaders: 'draft-8', legacyHeaders: false, handler: (req, res) => { res.status(429).json({ success: false, error: { code: 'EMAIL_RATE_LIMIT', message: 'Wait before requesting another account email.' }, requestId: req.requestId }); } });
export function publicAccountRecoveryRoutes(service?: AccountEmailRepository) {
  const router = Router();
  router.patch('/auth/recovery', limit(), handler(service, (mail, req) => { const body = parse(z.strictObject({ email: z.email().max(254).transform(v => v.toLowerCase()), operationId: z.uuid() }), req.body); return mail.recovery(body.email, body.operationId, req.requestSignal); }));
  return router;
}
export function accountEmailRoutes(service?: AccountEmailRepository) {
  const router = Router();
  router.get('/auth/email/status', handler(service, (mail, req) => { parse(z.strictObject({}), req.query); return mail.capability(); }));
  router.patch('/auth/email/automatic-verification', limit(), handler(service, (mail, req) => { parse(z.strictObject({}), req.body); return mail.automaticVerification(principalOf(req), req.requestSignal); }));
  router.patch('/auth/email', limit(), handler(service, (mail, req) => { const body = parse(accountEmailRequestSchema, req.body); if (body.kind === 'welcome') throw new ApiError(403, 'EMAIL_SCOPE_DENIED', 'Use the institution account instructions action.'); return mail.request(principalOf(req), principalOf(req).uid, body.kind, body.operationId, req.requestSignal); }));
  router.patch('/admin/users/:uid/email', requireRole('administrator'), limit(), handler(service, (mail, req) => { const body = parse(z.strictObject({ operationId: z.uuid(), kind: z.literal('welcome') }), req.body); return mail.request(principalOf(req), parse(idSchema, req.params.uid), body.kind, body.operationId, req.requestSignal); }));
  return router;
}
