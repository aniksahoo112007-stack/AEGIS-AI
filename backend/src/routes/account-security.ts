import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { passwordChangeSchema } from '@aegis/shared';
import type { AccountSecurityRepository } from '../repositories/account-security.js';
import { principalOf } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
export function accountSecurityRoutes(repository?: AccountSecurityRepository) {
  const router = Router(), admission = rateLimit({ windowMs: 60000, limit: 5, keyGenerator: req => principalOf(req).uid, standardHeaders: 'draft-8', legacyHeaders: false, handler: (req, res) => { res.status(429).json({ success: false, error: { code: 'ACCOUNT_SETUP_RATE_LIMIT', message: 'Wait before another security action. Saved setup is preserved.' }, requestId: req.requestId }); } });
  function parse<T>(schema: z.ZodType<T>, raw: unknown) { const parsed = schema.safeParse(raw); if (!parsed.success) throw new ApiError(400, 'ACCOUNT_SETUP_INPUT', 'Use a different personal password of12-128 characters with uppercase, lowercase, number and symbol; check the permitted setup fields.'); return parsed.data; }
  const handle = (work: (service: AccountSecurityRepository, req: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => (req, res, next) => { void Promise.resolve().then(() => { if (!repository) throw new ApiError(503, 'ACCOUNT_SETUP_UNAVAILABLE', 'Account security setup is unavailable. No activation was performed.'); return work(repository, req); }).then(data => { if (!res.headersSent && !req.requestSignal.aborted) res.json({ success: true, data, requestId: req.requestId }); }).catch(next); };
  const proof = (req: Parameters<RequestHandler>[0]) => { if (!req.authEvidence) throw new ApiError(401, 'AUTH_REQUIRED', 'Sign in again.'); return req.authEvidence; };
  router.get('/auth/account-setup', handle((service, req) => { parse(z.strictObject({}), req.query); return service.status(principalOf(req)); }));
  router.patch('/auth/account-setup/change', admission, handle((service, req) => service.change(principalOf(req), proof(req), parse(passwordChangeSchema, req.body), { signal: req.requestSignal, requestId: req.requestId })));
  router.patch('/auth/account-setup/complete', admission, handle((service, req) => service.confirm(principalOf(req), proof(req), parse(z.strictObject({ operationId: z.uuid() }), req.body).operationId, { signal: req.requestSignal, requestId: req.requestId })));
  return router;
}
