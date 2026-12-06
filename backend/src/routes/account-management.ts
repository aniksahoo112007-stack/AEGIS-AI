import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { idSchema, accountStatusWriteSchema, adminDeleteSchema } from '@aegis/shared';
import type { AccountManagementRepository } from '../repositories/account-management.js';
import { principalOf, requireRole } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
export function accountManagementRoutes(service?: AccountManagementRepository) {
  const router = Router(), admission = rateLimit({ windowMs: 60000, limit: 6, keyGenerator: req => principalOf(req).uid, standardHeaders: 'draft-8', legacyHeaders: false, handler: (req, res) => { res.status(429).json({ success: false, error: { code: 'ACCOUNT_MANAGEMENT_RATE_LIMIT', message: 'Wait before another account access action.' }, requestId: req.requestId }); } });
  router.patch('/admin/users/:uid/status', requireRole('administrator'), admission, ((req, res, next) => {
    void Promise.resolve().then(async () => {
      const uid = idSchema.safeParse(req.params.uid), input = accountStatusWriteSchema.safeParse(req.body);
      if (!uid.success || !input.success) throw new ApiError(400, 'ACCOUNT_STATUS_INPUT', 'Check the permitted account and access status fields.');
      if (!service) throw new ApiError(503, 'ACCOUNT_MANAGEMENT_UNAVAILABLE', 'Trusted account management is not configured.');
      return service.apply(principalOf(req), uid.data, input.data.operationId, { status: input.data.status }, { requestId: req.requestId, signal: req.requestSignal });
    }).then(data => { if (!res.headersSent && !req.requestSignal.aborted) res.json({ success: true, data, requestId: req.requestId }); }).catch(next);
  }) satisfies RequestHandler);
  router.patch('/admin/users/:uid/delete', requireRole('administrator'), admission, ((req, res, next) => {
    void Promise.resolve().then(() => {
      const uid = idSchema.safeParse(req.params.uid), input = adminDeleteSchema.safeParse(req.body);
      if (!uid.success || !input.success) throw new ApiError(400, 'ACCOUNT_DELETE_INPUT', 'Check the account deletion confirmation.');
      if (!service) throw new ApiError(503, 'ACCOUNT_DELETE_UNAVAILABLE', 'Trusted account deletion is unavailable.');
      return service.deleteAccount(principalOf(req), uid.data, input.data, { requestId: req.requestId, signal: req.requestSignal });
    }).then(data => { if (!res.headersSent && !req.requestSignal.aborted) res.json({ success: true, data, requestId: req.requestId }); }).catch(next);
  }) satisfies RequestHandler);
  return router;
}
