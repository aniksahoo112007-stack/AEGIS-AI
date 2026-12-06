import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { accountProvisionSchema, accountProvisionSubmissionSchema, passwordValueSchema, accountCredentialReplacementSchema } from '@aegis/shared';
import type { AccountProvisioningRepository } from '../repositories/account-provisioning.js';
import { principalOf, requireRole } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';

export function accountProvisioningRoutes(repository?: AccountProvisioningRepository) {
  const router = Router();
  router.use('/admin/accounts', requireRole('administrator'));
  const admission = rateLimit({ windowMs: 60000, limit: 6, keyGenerator: request => principalOf(request).uid, standardHeaders: 'draft-8', legacyHeaders: false, handler: (request, response) => { response.status(429).json({ success: false, error: { code: 'ACCOUNT_PROVISIONING_RATE_LIMIT', message: 'Wait before another provisioning or recovery request. Saved operations remain available.' }, requestId: request.requestId }); } });
  const handle = (work: (service: AccountProvisioningRepository, request: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => (request, response, next) => {
    void Promise.resolve().then(async () => {
      if (!repository) throw new ApiError(503, 'PROVISIONING_UNAVAILABLE', 'Server account provisioning is not configured. No account was created.');
      return work(repository, request);
    }).then(data => { if (!response.headersSent && !request.requestSignal.aborted) response.json({ success: true, data, requestId: request.requestId }); }).catch(next);
  };
  function command<T>(schema: z.ZodType<T>, value: unknown) { const result = schema.safeParse(value); if (!result.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Check the permitted account fields, associations and values.'); return result.data; }
  const operation = (request: Parameters<RequestHandler>[0]) => command(z.uuid(), request.params.operationId);
  router.patch('/admin/accounts', admission, handle((service, request) => { const { temporaryPassword, ...input } = command(accountProvisionSubmissionSchema, request.body); return service.provision(principalOf(request), accountProvisionSchema.parse(input), { requestId: request.requestId, signal: request.requestSignal }, temporaryPassword); }));
  router.get('/admin/accounts/:operationId', handle((service, request) => { command(z.strictObject({}), request.query); return service.status(principalOf(request), operation(request)); }));
  router.patch('/admin/accounts/:operationId/resume', admission, handle((service, request) => { const input = command(z.strictObject({ temporaryPassword: passwordValueSchema.optional() }), request.body); return service.resume(principalOf(request), operation(request), { requestId: request.requestId, signal: request.requestSignal }, input.temporaryPassword); }));
  router.patch('/admin/accounts/:operationId/temporary-credential', admission, handle((service, request) => service.replaceTemporary(principalOf(request), operation(request), command(accountCredentialReplacementSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/accounts/:operationId/local-setup', admission, handle((service, request) => { command(z.strictObject({}), request.body); return service.localSetup(principalOf(request), operation(request), { requestId: request.requestId, signal: request.requestSignal }); }));
  return router;
}
