import { randomUUID } from 'node:crypto';
import { withExecutionContext } from './utils/execution-context.js';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { profilePatchSchema, dashboardSchema } from '@aegis/shared';
import { authenticate, enforceAccountSetup, principalOf, requireRole, type TokenVerifier } from './middleware/auth.js';
import type { UserRepository } from './repositories/users.js';
import type { AcademicRepository } from './repositories/academics.js';
import type { Env } from './config/env.js';
import { ApiError, errorCode } from './utils/errors.js';
import { logger } from './utils/logger.js';
import { commandCenterRoutes } from './routes/command-center.js';
import { accountProvisioningRoutes } from './routes/account-provisioning.js';
import type { AccountProvisioningRepository } from './repositories/account-provisioning.js';
import type { CommandCenterRepository } from './repositories/command-center.js';
import type { AccountSecurityRepository } from './repositories/account-security.js';
import { accountSecurityRoutes } from './routes/account-security.js';
import { accountManagementRoutes } from './routes/account-management.js';
import type { AccountManagementRepository } from './repositories/account-management.js';
import type { AccountEmailRepository } from './repositories/account-email.js';
import { accountEmailRoutes, publicAccountRecoveryRoutes } from './routes/account-email.js';

export interface AppDependencies { env: Env; verifyToken: TokenVerifier; users: UserRepository; academics: AcademicRepository; commandCenter?: CommandCenterRepository; provisioning?: AccountProvisioningRepository; accountSecurity?: AccountSecurityRepository; accountManagement?: AccountManagementRepository; accountEmail?: AccountEmailRepository; ready?: () => Promise<void> }
// Express 4 does not forward rejected route promises to error middleware.
function asyncRoute(handler: (req: express.Request, res: express.Response) => Promise<void>): RequestHandler {
  return (req, res, next) => { void Promise.resolve().then(() => handler(req, res)).catch(next); };
}
export function createApp({ env, verifyToken, users, academics, commandCenter, provisioning, accountSecurity, accountManagement, accountEmail, ready }: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('Cache-Control', 'no-store');
    const started = Date.now();
    const controller = new AbortController(); req.requestSignal = controller.signal;
    const timer = setTimeout(() => {
      controller.abort();
      if (!res.headersSent) res.status(504).json({ success: false, error: { code: 'REQUEST_TIMEOUT', message: 'The request took too long. Please try again.' }, requestId: req.requestId });
    }, env.REQUEST_TIMEOUT_MS);
    res.on('close', () => { clearTimeout(timer); controller.abort(); });
    res.on('finish', () => {
      clearTimeout(timer);
      logger.info({ requestId: req.requestId, method: req.method, status: res.statusCode, durationMs: Date.now() - started }, 'request');
    });
    withExecutionContext({ requestId: req.requestId }, next);
  });
  app.use(helmet());
  const origins = env.CORS_ORIGINS.split(',').map(s => s.trim());
  app.use(cors({ origin: (origin, cb) => {
    if (!origin || origins.includes(origin)) cb(null, true);
    else cb(new ApiError(403, 'ORIGIN_FORBIDDEN', 'This origin is not allowed.'));
  }, exposedHeaders: ['Retry-After', 'X-Request-Id'], methods: ['GET', 'PATCH', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization'] }));
  app.use(express.json({ limit: '16kb' }));
  const limiter = (limit: number) => rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait before trying again.' }, requestId: req.requestId }),
  });
  const send = (req: express.Request, res: express.Response, data: unknown) => {
    if (!res.headersSent && !req.requestSignal.aborted) res.json({ success: true, data, requestId: req.requestId });
  };
  app.get('/health', (req, res) => send(req, res, { status: 'ok', service: 'aegis-api', phase: '05.2', mode: env.FIREBASE_MODE, aiMode: env.AI_PROVIDER }));
  app.get('/ready', asyncRoute(async (req, res) => {
    try { await ready?.(); send(req, res, { status: 'ready' }); }
    catch { throw new ApiError(503, 'DEPENDENCY_UNAVAILABLE', 'A required service is unavailable.'); }
  }));
  app.use('/api/v1', publicAccountRecoveryRoutes(accountEmail));
  app.use('/api/v1', limiter(env.RATE_LIMIT_MAX), authenticate(verifyToken, users), enforceAccountSetup);
  app.get('/api/v1/auth/me', (req, res) => {
    const actor = principalOf(req);
    send(req, res, { profile: actor.profile, emailVerified: actor.emailVerified, mode: env.FIREBASE_MODE });
  });
  app.get('/api/v1/auth/password-policy', (req, res) => send(req, res, { minimumLength: env.ACCOUNT_PASSWORD_MIN_LENGTH, maximumLength: 128, uppercase: true, lowercase: true, number: true, symbol: true }));
  app.use('/api/v1', accountSecurityRoutes(accountSecurity));
  app.use('/api/v1', accountManagementRoutes(accountManagement));
  app.use('/api/v1', accountEmailRoutes(accountEmail));
  app.get('/api/v1/profile', (req, res) => send(req, res, principalOf(req).profile));
  app.patch('/api/v1/profile', limiter(30), asyncRoute(async (req, res) => {
    const parsed = profilePatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'The supplied data is invalid. Check the allowed fields and values.');
    const patch = parsed.data;
    const updated = await users.updateOwn(principalOf(req).uid, patch, req.requestSignal);
    send(req, res, updated);
  }));
  app.get('/api/v1/dashboard', asyncRoute(async (req, res) => send(req, res, dashboardSchema.parse(await academics.dashboard(principalOf(req))))));
  // The admin overview has a separate guard in addition to scoped repository checks.
  app.get('/api/v1/admin/overview', requireRole('administrator'), asyncRoute(async (req, res) => send(req, res, dashboardSchema.parse(await academics.dashboard(principalOf(req))))));
  if (commandCenter) app.use('/api/v1', commandCenterRoutes(commandCenter));
  app.use('/api/v1', accountProvisioningRoutes(provisioning));
  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'This endpoint does not exist.')));
  const errors: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    if (res.headersSent) return;
    let safe = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
    if (error instanceof SyntaxError && 'body' in error) safe = new ApiError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large') safe = new ApiError(413, 'BODY_TOO_LARGE', 'The request body is too large.');
    logger.warn({ requestId: req.requestId, code: safe.code, internalCode: errorCode(error), status: safe.status }, 'request failed');
    res.status(safe.status).json({ success: false, error: { code: safe.code, message: safe.message, ...(safe.deletion ? { deletion: safe.deletion } : {}) }, requestId: req.requestId });
  };
  app.use(errors);
  return app;
}
