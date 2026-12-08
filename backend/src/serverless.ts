import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { withExecutionContext } from './utils/execution-context.js';
import { logger } from './utils/logger.js';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;
/** The SDK hook is supplied only by the Vercel entry; local/Render do not import it. */
export function createServerlessHandler(initialize: () => Promise<Handler>, waitUntil: (work: Promise<unknown>) => void): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  let initialization: Promise<Handler> | undefined;
  return (request, response) =>
    withExecutionContext({ retain: waitUntil }, async () => {
      try {
        // One initialization per warm instance, including concurrent cold requests.
        initialization ??= initialize().catch(error => { initialization = undefined; throw error; });
        const app = await initialization;
        app(request, response);
      } catch {
        // Never log configuration exceptions, credential JSON or private keys.
        const requestId = randomUUID();
        logger.error({ requestId, code: 'BACKEND_INITIALIZATION_FAILED' }, 'Backend initialization unavailable');
        if (!response.headersSent) {
          response.statusCode = 503;
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('X-Request-Id', requestId);
          response.end(JSON.stringify({ success: false, error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'The API is temporarily unavailable. Review server configuration privately.' }, requestId }));
        }
      }
    });
}
