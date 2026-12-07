import { offeringWriteSchema, adminDeleteSchema } from '@aegis/shared';
import { administrativeDirectoryQuerySchema, teachingAssignmentSchema } from '@aegis/shared';
import { institutionSettingsWriteSchema, governanceReviewSchema } from '@aegis/shared';
import { Router, type RequestHandler } from 'express';
import { agentWorkflowRoutes } from './agent-workflows.js';
import { z } from 'zod';
import { attendanceWriteSchema, goalWriteSchema, idSchema, pageQuerySchema, assessmentWriteSchema, marksWriteSchema } from '@aegis/shared';
import { principalOf, requireRole } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
import { supportNoteWriteSchema } from '@aegis/shared';
import { policyWriteSchema, reconcileSchema, acknowledgeSchema, auditQuerySchema } from '@aegis/shared';
import { departmentWriteSchema, classroomWriteSchema, subjectWriteSchema, enrollmentWriteSchema, userDirectoryQuerySchema } from '@aegis/shared';
import type { CommandCenterRepository } from '../repositories/command-center.js';

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Check the allowed fields, pagination and values.');
  return result.data;
}
export function commandCenterRoutes(repository: CommandCenterRepository) {
  const router = Router();
  const intelligence = repository.intelligence();
  router.use(agentWorkflowRoutes(repository.workflows()));
  const handle = (work: (request: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => (request, response, next) => {
    void Promise.resolve().then(() => work(request)).then(data => {
      if (!response.headersSent && !request.requestSignal.aborted) response.json({ success: true, data, requestId: request.requestId });
    }).catch(next);
  };
  router.get('/student/academics', requireRole('student'), handle(request => { parse(z.strictObject({}), request.query); return repository.studentOverview(principalOf(request)); }));
  router.get('/admin/directory/:kind/:id', requireRole('administrator'), handle(request => { parse(z.strictObject({}), request.query); return repository.configurationRecord(principalOf(request), parse(z.enum(['departments', 'classrooms', 'subjects']), request.params.kind), parse(idSchema, request.params.id)); }));
  router.get('/student/predictive', requireRole('student'), handle(request => { parse(z.strictObject({}), request.query); return intelligence.predictive(principalOf(request)); }));
  router.get('/faculty/classrooms/:classroomId/students/:studentId/predictive', requireRole('faculty'), handle(request => { parse(z.strictObject({}), request.query); return intelligence.predictive(principalOf(request), { classroomId: parse(idSchema, request.params.classroomId), studentId: parse(idSchema, request.params.studentId) }); }));
  router.get('/student/intelligence', requireRole('student'), handle(request => { parse(z.strictObject({}), request.query); return intelligence.twin(principalOf(request)); }));
  router.patch('/student/intelligence/reconcile', requireRole('student'), handle(request => intelligence.reconcile(principalOf(request), parse(reconcileSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/intelligence/policy', handle(request => { parse(z.strictObject({}), request.query); return intelligence.policy(principalOf(request)); }));
  router.patch('/admin/intelligence/policy', requireRole('administrator'), handle(request => intelligence.savePolicy(principalOf(request), parse(policyWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/admin/intelligence', requireRole('administrator'), handle(request => { parse(z.strictObject({}), request.query); return intelligence.institution(principalOf(request)); }));
  router.get('/faculty/classrooms/:classroomId/students/:studentId/intelligence', requireRole('faculty'), handle(request => { parse(z.strictObject({}), request.query); return intelligence.twin(principalOf(request), { classroomId: parse(idSchema, request.params.classroomId), studentId: parse(idSchema, request.params.studentId) }); }));
  router.patch('/faculty/classrooms/:classroomId/students/:studentId/intelligence/reconcile', requireRole('faculty'), handle(request => intelligence.reconcile(principalOf(request), parse(reconcileSchema, request.body), { requestId: request.requestId, signal: request.requestSignal }, { classroomId: parse(idSchema, request.params.classroomId), studentId: parse(idSchema, request.params.studentId) })));
  router.patch('/faculty/classrooms/:classroomId/students/:studentId/intelligence/acknowledge', requireRole('faculty'), handle(request => intelligence.acknowledge(principalOf(request), { classroomId: parse(idSchema, request.params.classroomId), studentId: parse(idSchema, request.params.studentId) }, parse(acknowledgeSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/student/goals/:goalId', requireRole('student'), handle(request => repository.writeGoal(
    principalOf(request), parse(idSchema, request.params.goalId), parse(goalWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal },
  )));
  router.get('/faculty/classrooms', requireRole('faculty'), handle(request => repository.classrooms(principalOf(request), parse(pageQuerySchema, request.query))));
  router.get('/faculty/classrooms/:classroomId/roster', requireRole('faculty'), handle(request => repository.roster(principalOf(request), parse(idSchema, request.params.classroomId))));
  router.get('/admin/classrooms/:classroomId/roster', requireRole('administrator'), handle(request => { parse(z.strictObject({}), request.query); return repository.roster(principalOf(request), parse(idSchema, request.params.classroomId)); }));
  router.get('/faculty/classrooms/:classroomId/intelligence', requireRole('faculty'), handle(request => { parse(z.strictObject({}), request.query); return repository.facultyClassIntelligence(principalOf(request), parse(idSchema, request.params.classroomId)); }));
  router.get('/faculty/classrooms/:classroomId/attendance', requireRole('faculty'), handle(request => repository.sessions(principalOf(request), parse(idSchema, request.params.classroomId), parse(pageQuerySchema, request.query))));
  router.patch('/faculty/attendance/sessions', requireRole('faculty'), handle(request => repository.writeAttendance(principalOf(request), parse(attendanceWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/faculty/classrooms/:classroomId/assessments', requireRole('faculty'), handle(request => repository.facultyAssessments(principalOf(request), parse(idSchema, request.params.classroomId))));
  router.patch('/faculty/assessments/:assessmentId', requireRole('faculty'), handle(request => repository.writeAssessment(principalOf(request), parse(idSchema, request.params.assessmentId), parse(assessmentWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/faculty/assessment-results', requireRole('faculty'), handle(request => repository.writeMarks(principalOf(request), parse(marksWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/faculty/classrooms/:classroomId/students/:studentId', requireRole('faculty'), handle(request => repository.facultyStudent(principalOf(request), parse(idSchema, request.params.classroomId), parse(idSchema, request.params.studentId))));
  router.get('/faculty/classrooms/:classroomId/support-notes', requireRole('faculty'), handle(request => repository.notes(principalOf(request), parse(idSchema, request.params.classroomId), parse(pageQuerySchema, request.query))));
  router.patch('/faculty/support-notes/:id', requireRole('faculty'), handle(request => repository.saveSupportNote(principalOf(request), parse(idSchema, request.params.id), parse(supportNoteWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/admin/institution', requireRole('administrator'), handle(request => { parse(z.strictObject({}), request.query); return repository.institutionSettings(principalOf(request)); }));
  router.patch('/admin/institution/data-governance', requireRole('administrator'), handle(request => repository.requestDataGovernance(principalOf(request), parse(governanceReviewSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/institution', requireRole('administrator'), handle(request => repository.saveInstitution(principalOf(request), parse(institutionSettingsWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/admin/academics/overview', requireRole('administrator'), handle(request => repository.institutionOverview(principalOf(request))));
  router.get('/admin/classrooms', requireRole('administrator'), handle(request => repository.classrooms(principalOf(request), parse(pageQuerySchema, request.query))));
  router.get('/admin/audit', requireRole('administrator'), handle(request => repository.auditLogs(principalOf(request), parse(auditQuerySchema, request.query))));
  router.get('/admin/directory/departments', requireRole('administrator'), handle(request => repository.configurationDirectory(principalOf(request), 'departments', parse(administrativeDirectoryQuerySchema, request.query))));
  router.get('/admin/directory/classrooms', requireRole('administrator'), handle(request => repository.configurationDirectory(principalOf(request), 'classrooms', parse(administrativeDirectoryQuerySchema, request.query))));
  router.get('/admin/directory/subjects', requireRole('administrator'), handle(request => repository.configurationDirectory(principalOf(request), 'subjects', parse(administrativeDirectoryQuerySchema, request.query))));
  router.get('/admin/users', requireRole('administrator'), handle(request => repository.users(principalOf(request), parse(userDirectoryQuerySchema, request.query))));
  router.patch('/admin/departments/:id', requireRole('administrator'), handle(request => repository.saveDepartment(principalOf(request), parse(idSchema, request.params.id), parse(departmentWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/classrooms/:id', requireRole('administrator'), handle(request => repository.saveClassroom(principalOf(request), parse(idSchema, request.params.id), parse(classroomWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/subjects/:id', requireRole('administrator'), handle(request => repository.saveSubject(principalOf(request), parse(idSchema, request.params.id), parse(subjectWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/subjects/:id/offerings', requireRole('administrator'), handle(request => repository.addOffering(principalOf(request), parse(idSchema, request.params.id), parse(offeringWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/records/:kind/:id/delete', requireRole('administrator'), handle(request => repository.deleteConfiguration(principalOf(request), parse(z.enum(['departments','classrooms','subjects','enrollments']), request.params.kind), parse(idSchema, request.params.id), parse(adminDeleteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/teaching-assignments', requireRole('administrator'), handle(request => repository.assignTeaching(principalOf(request), parse(teachingAssignmentSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.patch('/admin/enrollments', requireRole('administrator'), handle(request => repository.saveEnrollment(principalOf(request), parse(enrollmentWriteSchema, request.body), { requestId: request.requestId, signal: request.requestSignal })));
  router.get('/admin/classrooms/:classroomId/enrollments', requireRole('administrator'), handle(request => repository.enrollments(principalOf(request), parse(idSchema, request.params.classroomId), parse(pageQuerySchema, request.query))));
  return router;
}
