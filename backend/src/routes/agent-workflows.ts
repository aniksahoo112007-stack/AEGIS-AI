import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { practiceHistoryQuerySchema, workflowStartSchema, workflowDecisionSchema, practiceSubmitSchema, pageQuerySchema, idSchema, providerDiagnosticRequestSchema } from '@aegis/shared';
import { principalOf, requireRole } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
import type { WorkflowRepository } from '../repositories/workflows.js';

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Check the permitted workflow, academic scope and input values.');
  return result.data;
}
export function agentWorkflowRoutes(repository: WorkflowRepository) {
  const router = Router();
  const handle = (work: (request: Parameters<RequestHandler>[0]) => Promise<unknown>, status = 200): RequestHandler => (request, response, next) => {
    void Promise.resolve().then(() => work(request)).then(data => { if (!response.headersSent && !request.requestSignal.aborted) response.status(status).json({ success: true, data, requestId: request.requestId }); }).catch(next);
  };
  const context = (request: Parameters<RequestHandler>[0]) => ({ requestId: request.requestId, signal: request.requestSignal });
  const empty = z.strictObject({});
  router.get('/ai/configuration', requireRole('student', 'faculty'), handle(request => { parse(empty, request.query); return repository.configuration(principalOf(request)); }));
  router.patch('/ai/runs', requireRole('student', 'faculty'), handle(request => repository.start(principalOf(request), parse(workflowStartSchema, request.body), context(request)), 202));
  router.get('/ai/runs', requireRole('student', 'faculty'), handle(request => repository.history(principalOf(request), parse(pageQuerySchema.omit({ search: true }), request.query))));
  router.get('/ai/runs/:id', requireRole('student', 'faculty'), handle(request => { parse(empty, request.query); return repository.detail(principalOf(request), parse(idSchema, request.params.id)); }));
  router.patch('/ai/runs/:id/cancel', requireRole('student', 'faculty'), handle(request => { parse(empty, request.body); return repository.cancel(principalOf(request), parse(idSchema, request.params.id), context(request)); }));
  router.get('/ai/proposals', requireRole('student', 'faculty'), handle(request => {
    const query = parse(pageQuerySchema.omit({ search: true }).extend({ classroomId: idSchema.optional(), subjectId: idSchema.optional(), studentId: idSchema.optional() }), request.query);
    const selection = query.classroomId && query.subjectId && query.studentId ? { classroomId: query.classroomId, subjectId: query.subjectId, studentId: query.studentId } : undefined;
    return repository.proposals(principalOf(request), { limit: query.limit, after: query.after }, selection);
  }));
  router.get('/ai/proposals/:id', requireRole('student', 'faculty'), handle(request => { parse(empty, request.query); return repository.proposal(principalOf(request), parse(idSchema, request.params.id)); }));
  router.patch('/ai/proposals/:id/decision', requireRole('student', 'faculty'), handle(request => repository.decide(principalOf(request), parse(idSchema, request.params.id), parse(workflowDecisionSchema, request.body), context(request))));
  router.get('/ai/practice', requireRole('student'), handle(request => repository.practiceHistory(principalOf(request), parse(practiceHistoryQuerySchema, request.query))));
  router.patch('/ai/practice/:id/recover', requireRole('student'), handle(request => { const body = parse(z.strictObject({ operationId: z.uuid().optional() }), request.body); return repository.recoverPractice(principalOf(request), parse(idSchema, request.params.id), context(request), body.operationId); }));
  router.get('/ai/practice/:id', requireRole('student'), handle(request => { parse(empty, request.query); return repository.practice(principalOf(request), parse(idSchema, request.params.id)); }));
  router.patch('/ai/practice/:id/submit', requireRole('student'), handle(request => repository.submitPractice(principalOf(request), parse(idSchema, request.params.id), parse(practiceSubmitSchema, request.body), context(request)), 202));
  router.get('/admin/ai/operations', requireRole('administrator'), handle(request => { parse(empty, request.query); return repository.operations(principalOf(request)); }));
  router.get('/admin/ai/providers', requireRole('administrator'), handle(request => { parse(empty, request.query); return repository.providers(principalOf(request)); }));
  router.patch('/admin/ai/providers/diagnose', requireRole('administrator'), handle(request => repository.diagnoseProvider(principalOf(request), parse(providerDiagnosticRequestSchema, request.body), context(request))));
  return router;
}
