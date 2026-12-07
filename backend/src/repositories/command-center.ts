import { recordSynthetic, institutionGovernance, governancePath } from '../services/institution-governance.js';
import { assertUnused } from './deletion-dependencies.js';
import { offeringWriteSchema, adminDeleteSchema, adminDeleteResultSchema } from '@aegis/shared';
import { administrativeDirectoryQuerySchema, teachingAssignmentSchema } from '@aegis/shared';
import { institutionSettingsSchema, institutionSettingsWriteSchema, governanceReviewSchema, governanceReviewResultSchema, institutionDataPolicySchema } from '@aegis/shared';
import { createHash } from 'node:crypto';
import { AccountProvisioningRepository } from './account-provisioning.js';
import type { AccountIdentity } from '../services/account-identity.js';
import { IntelligenceRepository } from './intelligence.js';
import { WorkflowRepository, type WorkflowAccess } from './workflows.js';
import { createAIProvider, type AIProvider } from '../services/ai/provider.js';
import { workflowStartSchema, type WorkflowStart } from '@aegis/shared';
import { calculateIntelligence, forecastRisk, facultyClassIntelligenceSchema } from '@aegis/shared';
import packageMetadata from '../../../package.json' with { type: 'json' };
import {
  academicAttendanceSchema, academicOverviewSchema, assessmentRecordSchema, attendanceMetrics, attendanceSessionSchema, auditQuerySchema,
  attendanceWriteSchema, auditPageSchema, classroomDirectorySchema, classroomSchema, goalRecordSchema, goalWriteSchema, assessmentWriteSchema, marksWriteSchema, facultyAssessmentsSchema,
  institutionOverviewSchema, pageQuerySchema, resultRecordSchema, rosterSchema, sessionPageSchema, subjectRecordSchema,
  userSchema, idSchema, type AttendanceWrite, type PageQuery,
  departmentWriteSchema, classroomWriteSchema, subjectWriteSchema, enrollmentWriteSchema, configurationPageSchema, userDirectoryQuerySchema, userDirectorySchema, enrollmentPageSchema,
  supportNoteWriteSchema, supportNoteSchema, supportNotesPageSchema, facultyStudentSchema,
} from '@aegis/shared';
import { z } from 'zod';
import type { Principal } from '../middleware/auth.js';
import type { Env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';
import type { AcademicReader, AcademicStore, AcademicTransaction, StoredRecord, StoreFilter } from './academic-store.js';

const equal = (field: string, value: string): StoreFilter => ({ field, op: '==', value });
export const recordKey = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const unavailable = () => new ApiError(403, 'ACADEMIC_SCOPE_DENIED', 'This academic record is unavailable in your authorized scope.');
const conflict = () => new ApiError(409, 'REVISION_CONFLICT', 'This record changed. Refresh before submitting again.');
type GoalWrite = z.infer<typeof goalWriteSchema>;
export interface WriteContext { requestId: string; signal: AbortSignal }

export class CommandCenterRepository {
  constructor(private store: AcademicStore, private env: Env) {}
  provisioning(identity: AccountIdentity) {
    return new AccountProvisioningRepository(this.store, this.env, identity, {
      authorize: (reader, actor) => this.authorize(reader, actor, ['administrator']), key: recordKey,
      invalidate: (tx, scope, students, classrooms, at) => this.evidenceInvalidation(tx, scope, students, classrooms, at),
    });
  }
  workflows(provider: AIProvider = createAIProvider(this.env)) {
    return new WorkflowRepository(this.store, this.env, provider, {
      authorize: (reader, actor, roles) => this.authorize(reader, actor, roles),
      access: (reader, actor, command) => this.workflowAccess(reader, actor, command),
      twin: (actor, selection) => this.intelligence().twin(actor, selection),
    });
  }
  private async workflowAccess(reader: AcademicReader, actor: Principal, raw: WorkflowStart): Promise<WorkflowAccess> {
    const command = workflowStartSchema.parse(raw), institutionId = await this.authorize(reader, actor, ['student', 'faculty']);
    if (actor.role === 'student' && command.selection || actor.role === 'faculty' && !command.selection) throw unavailable();
    const studentId = actor.role === 'student' ? actor.uid : command.selection!.studentId;
    let rooms: string[];
    if (actor.role === 'faculty' && command.selection) {
      await this.classroom(reader, actor, institutionId, command.selection.classroomId);
      await this.studentInClass(reader, institutionId, command.selection.classroomId, studentId);
      rooms = [command.selection.classroomId];
    } else {
      const enrolled = await reader.query({ collection: 'enrollments', filters: [equal('institutionId', institutionId), equal('studentId', studentId), equal('status', 'active')], limit: 11 });
      if (enrolled.length > 10) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Select a narrower academic scope.');
      rooms = [...new Set(enrolled.map(row => idSchema.parse(row.data.classroomId)))];
    }
    const subjectIds: string[] = [];
    for (const room of rooms) {
      await this.classroom(reader, actor, institutionId, room);
      const filters = [equal('institutionId', institutionId), equal('classroomId', room), equal('status', 'active')];
      if (actor.role === 'faculty') filters.push({ field: 'facultyIds', op: 'array-contains', value: actor.uid });
      const rows = await reader.query({ collection: 'subjects', filters, limit: 101 });
      subjectIds.push(...rows.map(row => idSchema.parse(row.data.id)));
      if (subjectIds.length > 100) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Select a narrower academic scope.');
    }
    let classroomId = command.selection?.classroomId ?? null;
    if (command.subjectId) {
      if (!subjectIds.includes(command.subjectId)) throw unavailable();
      const subject = await reader.get(`subjects/${command.subjectId}`);
      classroomId = idSchema.parse(subject?.data.classroomId);
      await this.subject(reader, actor, institutionId, classroomId, command.subjectId);
    }
    const paths = [`academicEvidenceRevisions/${recordKey(institutionId, studentId)}`, ...rooms.map(room => `academicEvidenceScopes/${recordKey(institutionId, room)}`), `supportPolicies/${institutionId}`];
    const guards = await Promise.all(paths.map(async path => ({ path, stamp: recordKey(JSON.stringify((await reader.get(path))?.data ?? null)) })));
    return { institutionId, studentId, classroomId, subjectId: command.subjectId ?? null, subjectIds: command.subjectId ? [command.subjectId] : subjectIds.sort(), guards };
  }
  intelligence() {
    return new IntelligenceRepository(this.store, (reader, actor, roles) => this.authorize(reader, actor, roles), async (actor, scope) => {
      if (!scope) return this.studentOverview(actor);
      const profile = await this.facultyStudent(actor, scope.classroomId, scope.studentId);
      const assessmentRows = await this.scoped('assessments', actor.institutionId!, [equal('classroomId', scope.classroomId)], 1001);
      const allowed = new Set(profile.subjects.map(s => s.id));
      const assessments = assessmentRows.slice(0, 1000).map(r => assessmentRecordSchema.parse(r.data)).filter(a => allowed.has(a.subjectId) && ['published', 'closed'].includes(a.status));
      const results = profile.results.filter(r => assessments.some(a => a.id === r.assessmentId && a.subjectId === r.subjectId && a.maxScore === r.maxScore));
      const sourceRows = [...profile.attendanceRecords, ...results, ...assessments, ...profile.subjects];
      const completed = new Set(results.map(r => r.assessmentId)).size;
      return academicOverviewSchema.parse({ calculatedAt: new Date().toISOString(), source: 'persisted_records', truncated: profile.limited || assessmentRows.length > 1000, attendance: profile.attendance, attendanceRecords: profile.attendanceRecords, subjects: profile.subjects, assessments, results, goals: [], topicMastery: [], completion: { completed, total: assessments.length, percentage: assessments.length ? completed / assessments.length * 100 : null }, evidenceIds: sourceRows.map(r => r.id), freshness: sourceRows.map(r => r.updatedAt).sort().at(-1) ?? null, missing: [] });
    }, async (reader, actor, selection) => {
      const institutionId = await this.authorize(reader, actor, selection ? ['faculty'] : ['student']);
      const studentId = selection?.studentId ?? actor.uid;
      let classrooms: string[];
      if (selection) {
        await this.classroom(reader, actor, institutionId, selection.classroomId);
        await this.studentInClass(reader, institutionId, selection.classroomId, selection.studentId);
        classrooms = [selection.classroomId];
      } else {
        const enrolled = await reader.query({ collection: 'enrollments', filters: [equal('institutionId', institutionId), equal('studentId', studentId), equal('status', 'active')], limit: 11 });
        if (enrolled.length > 10) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Select a narrower academic scope.');
        classrooms = enrolled.map(row => idSchema.parse(row.data.classroomId));
      }
      const paths = [`academicEvidenceRevisions/${recordKey(institutionId, studentId)}`, ...new Set(classrooms.map(id => `academicEvidenceScopes/${recordKey(institutionId, id)}`))];
      return Promise.all(paths.map(async path => ({ path, fingerprint: recordKey(JSON.stringify((await reader.get(path))?.data ?? null)) })));
    });
  }
  private async evidenceInvalidation(tx: AcademicTransaction, institutionId: string, studentIds: string[], classroomIds: string[], now: string) {
    const paths = [...new Set([...studentIds.map(id => `academicEvidenceRevisions/${recordKey(institutionId, id)}`), ...classroomIds.map(id => `academicEvidenceScopes/${recordKey(institutionId, id)}`)])];
    const records = await Promise.all(paths.map(async path => ({ path, previous: await tx.get(path) })));
    const updates = records.map(({ path, previous }) => ({ path, revision: previous ? z.number().int().nonnegative().parse(previous.data.revision) + 1 : 1 }));
    return () => { for (const update of updates) tx.set(update.path, { institutionId, revision: update.revision, updatedAt: now }); };
  }
  private async authorize(reader: AcademicReader, actor: Principal, roles: readonly Principal['role'][]) {
    if (!roles.includes(actor.role) || !actor.institutionId || !actor.emailVerified || actor.profile.passwordChangeRequired) throw unavailable();
    const row = await reader.get(`users/${actor.uid}`);
    const parsed = userSchema.safeParse(row?.data);
    if (!parsed.success || parsed.data.id !== actor.uid || parsed.data.role !== actor.role || parsed.data.status !== 'active' || parsed.data.passwordChangeRequired || parsed.data.institutionId !== actor.institutionId) throw unavailable();
    const institution = await reader.get(`institutions/${actor.institutionId}`);
    if (institution?.data.status !== 'active') throw unavailable();
    return actor.institutionId;
  }
  private async classroom(reader: AcademicReader, actor: Principal, institutionId: string, id: string) {
    id = idSchema.parse(id);
    const row = await reader.get(`classrooms/${id}`);
    const parsed = classroomSchema.safeParse(row?.data);
    if (!parsed.success || parsed.data.id !== id || parsed.data.institutionId !== institutionId || parsed.data.status !== 'active') throw unavailable();
    if (actor.role === 'faculty' && !parsed.data.facultyIds.includes(actor.uid)) throw unavailable();
    return parsed.data;
  }
  private async subject(reader: AcademicReader, actor: Principal, institutionId: string, classroomId: string, id: string) {
    id = idSchema.parse(id);
    const row = await reader.get(`subjects/${id}`);
    const parsed = subjectRecordSchema.safeParse(row?.data);
    if (!parsed.success || parsed.data.id !== id || parsed.data.institutionId !== institutionId || parsed.data.classroomId !== classroomId || parsed.data.status !== 'active') throw unavailable();
    if (actor.role === 'faculty' && !parsed.data.facultyIds.includes(actor.uid)) throw unavailable();
    return parsed.data;
  }
  private scoped(collection: string, institutionId: string, filters: StoreFilter[] = [], limit = 1001, after?: string) {
    return this.store.query({ collection, filters: [equal('institutionId', institutionId), ...filters], limit, after });
  }
  async studentOverview(actor: Principal) {
    const scope = await this.authorize(this.store, actor, ['student']);
    const enrollments = await this.scoped('enrollments', scope, [equal('studentId', actor.uid), equal('status', 'active')], 11);
    if (enrollments.length > 10) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'More than 10 classroom enrollments require a narrower academic view.');
    const roomIds = new Set(enrollments.map(row => String(row.data.classroomId)));
    // Read each classroom separately; never scan another student's or institution's data.
    const subjectRows: StoredRecord[] = [], assessmentRows: StoredRecord[] = [];
    let truncated = false;
    for (const classroomId of roomIds) {
      await this.classroom(this.store, actor, scope, classroomId);
      const subjectBudget = 100 - subjectRows.length, assessmentBudget = 1000 - assessmentRows.length;
      const subjects = subjectBudget ? await this.scoped('subjects', scope, [equal('classroomId', classroomId), equal('status', 'active')], subjectBudget + 1) : [];
      const assessments = assessmentBudget ? await this.scoped('assessments', scope, [equal('classroomId', classroomId)], assessmentBudget + 1) : [];
      if (!subjectBudget || !assessmentBudget || subjects.length > subjectBudget || assessments.length > assessmentBudget) truncated = true;
      subjectRows.push(...subjects.slice(0, subjectBudget)); assessmentRows.push(...assessments.slice(0, assessmentBudget));
    }
    const [attendanceRows, resultRows, goalRows, masteryRows] = await Promise.all([
      this.scoped('attendanceRecords', scope, [equal('studentId', actor.uid)]),
      this.scoped('assessmentAttempts', scope, [equal('studentId', actor.uid)]),
      this.scoped('personalGoals', scope, [equal('studentId', actor.uid)], 101),
      this.scoped('studentTopicMastery', scope, [equal('studentId', actor.uid)], 101),
    ]);
    truncated ||= attendanceRows.length > 1000 || resultRows.length > 1000 || goalRows.length > 100 || masteryRows.length > 100 || subjectRows.length > 100 || assessmentRows.length > 1000;
    const subjects = subjectRows.slice(0, 100).map(row => subjectRecordSchema.parse({ ...row.data, code: row.data.code ?? row.id, facultyIds: row.data.facultyIds ?? [] }));
    const subjectsInScope = new Set(subjects.map(subject => subject.id));
    const attendance = attendanceRows.slice(0, 1000).map(row => academicAttendanceSchema.parse(row.data)).filter(record => roomIds.has(record.classroomId) && subjectsInScope.has(record.subjectId));
    const assessments = assessmentRows.slice(0, 1000).map(row => assessmentRecordSchema.parse(row.data)).filter(record => ['published', 'closed'].includes(record.status) && subjectsInScope.has(record.subjectId));
    const assessmentIds = new Set(assessments.map(record => record.id));
    const results = resultRows.slice(0, 1000).map(row => resultRecordSchema.parse(row.data)).filter(record => roomIds.has(record.classroomId) && subjectsInScope.has(record.subjectId) && assessmentIds.has(record.assessmentId));
    if (attendance.some(record => record.studentId !== actor.uid) || results.some(record => record.studentId !== actor.uid)) throw unavailable();
    const resultAssessments = results.map(record => record.assessmentId);
    if (new Set(resultAssessments).size !== resultAssessments.length) throw new ApiError(409, 'EVIDENCE_CONFLICT', 'Duplicate official assessment results require trusted reconciliation.');
    if (results.some(record => { const assessment = assessments.find(row => row.id === record.assessmentId); return !assessment || assessment.subjectId !== record.subjectId || assessment.classroomId !== record.classroomId || assessment.maxScore !== record.maxScore; })) throw new ApiError(409, 'EVIDENCE_CONFLICT', 'Assessment evidence has inconsistent associations or maximum marks.');
    const goals = goalRows.slice(0, 100).map(row => goalRecordSchema.parse(row.data));
    const faculty: { id: string; displayName: string }[] = [];
    const facultyIds = [...new Set(subjects.flatMap(subject => subject.facultyIds))];
    truncated ||= facultyIds.length > 100;
    for (const uid of facultyIds.slice(0, 100)) {
      const row = await this.store.get(`users/${uid}`), profile = userSchema.safeParse(row?.data);
      if (profile.success && profile.data.institutionId === scope && profile.data.id === uid && profile.data.role === 'faculty' && profile.data.status === 'active') faculty.push({ id: uid, displayName: profile.data.displayName });
    }
    const topicMastery: z.infer<typeof academicOverviewSchema>['topicMastery'] = [];
    const knownEvidenceIds = new Set([...attendance, ...results].map(record => record.id));
    for (const row of masteryRows.slice(0, 100)) {
      const data = row.data;
      if (!roomIds.has(String(data.classroomId)) || typeof data.topicId !== 'string') continue;
      const topic = await this.store.get(`learningTopics/${data.topicId}`);
      if (!topic || topic.data.institutionId !== scope || !subjectsInScope.has(String(topic.data.subjectId)) || topic.data.status !== 'active') continue;
      const recordedIds = Array.isArray(data.evidenceIds) ? data.evidenceIds.filter((value): value is string => typeof value === 'string').slice(0, 50) : [];
      const evidenceIds = recordedIds.filter(value => knownEvidenceIds.has(value)), evidenceComplete = evidenceIds.length > 0 && evidenceIds.length === recordedIds.length;
      topicMastery.push({ topicId: data.topicId, title: String(topic.data.title ?? 'Recorded topic'), subjectId: String(topic.data.subjectId), percentage: evidenceComplete && typeof data.percentage === 'number' && data.percentage >= 0 && data.percentage <= 100 ? data.percentage : null, evidenceIds, status: evidenceComplete ? String(data.status ?? 'insufficient_data') : 'insufficient_evidence_in_view' });
    }
    const completed = new Set(results.map(record => record.assessmentId)).size;
    const times = [...attendance, ...results, ...assessments].map(record => record.updatedAt).sort();
    return academicOverviewSchema.parse({
      calculatedAt: new Date().toISOString(), source: 'persisted_records', truncated,
      attendance: attendanceMetrics(attendance), attendanceRecords: attendance, subjects, assessments, results, goals, faculty, topicMastery,
      completion: { completed, total: assessments.length, percentage: assessments.length ? completed / assessments.length * 100 : null },
      evidenceIds: [...attendance, ...results, ...assessments].map(record => record.id), freshness: times.at(-1) ?? null,
      missing: [...(!attendance.length ? ['Attendance records'] : []), ...(!results.length ? ['Graded results'] : []), ...(!topicMastery.length ? ['Recorded topic mastery evidence'] : []), ...(truncated ? ['Record window exceeded; metrics describe the displayed evidence only'] : [])],
    });
  }
  private audit(tx: AcademicTransaction, scope: string, actor: Principal, operationKey: string, action: string, targetType: string, targetId: string, context: WriteContext, now: string, fields: string[], extra: Record<string, unknown> = {}) {
    tx.create(`auditLogs/${operationKey}`, { actorId: actor.uid, institutionId: scope, action, targetType, targetId, createdAt: now, requestId: context.requestId, result: 'succeeded', fields, ...extra });
  }
  async writeGoal(actor: Principal, goalId: string, input: GoalWrite, context: WriteContext) {
    goalId = idSchema.parse(goalId);
    const parsed = goalWriteSchema.parse(input);
    const now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['student']);
      const operationKey = recordKey(scope, actor.uid, parsed.operationId);
      const fingerprint = recordKey(goalId, JSON.stringify(parsed));
      const previousOperation = await tx.get(`academicOperations/${operationKey}`);
      if (previousOperation) return this.replay(previousOperation, fingerprint);
      const previous = await tx.get(`personalGoals/${goalId}`);
      if (previous && (previous.data.studentId !== actor.uid || previous.data.institutionId !== scope)) throw unavailable();
      const revision = previous ? goalRecordSchema.parse(previous.data).revision : -1;
      if (previous ? parsed.expectedRevision !== revision : parsed.expectedRevision !== undefined) throw conflict();
      if (parsed.goal.subjectId) {
        const subject = await tx.get(`subjects/${parsed.goal.subjectId}`);
        if (!subject || subject.data.institutionId !== scope || subject.data.status !== 'active') throw unavailable();
        const enrollment = await tx.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('studentId', actor.uid), equal('classroomId', String(subject.data.classroomId)), equal('status', 'active')], limit: 1 });
        if (!enrollment.length) throw unavailable();
      }
      const goal = goalRecordSchema.parse({ ...parsed.goal, id: goalId, studentId: actor.uid, institutionId: scope, synthetic: await recordSynthetic(tx, this.env, scope, previous?.data), createdAt: previous?.data.createdAt ?? now, updatedAt: now, revision: revision + 1 });
      const result = { id: goalId, revision: goal.revision, replayed: false };
      const invalidate = await this.evidenceInvalidation(tx, scope, [actor.uid], [], now);
      context.signal.throwIfAborted(); invalidate();
      tx.set(`personalGoals/${goalId}`, goal);
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, previous ? 'goal.updated' : 'goal.created', 'personalGoal', goalId, context, now, ['title', 'kind', 'target', 'progress', 'status', 'targetDate']);
      return result;
    });
  }
  private replay(operation: StoredRecord, fingerprint: string) {
    if (operation.data.fingerprint !== fingerprint) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This operation identifier was used for a different request.');
    const revision = operation.data.revision, id = operation.data.id;
    if (typeof revision !== 'number' || typeof id !== 'string') throw new Error('Invalid operation ledger');
    return { id, revision, replayed: true };
  }
  async classrooms(actor: Principal, input: PageQuery) {
    const scope = await this.authorize(this.store, actor, ['faculty', 'administrator']);
    const query = pageQuerySchema.parse(input);
    const filters: StoreFilter[] = [equal('status', 'active')];
    if (actor.role === 'faculty') filters.push({ field: 'facultyIds', op: 'array-contains', value: actor.uid });
    const rows = await this.scoped('classrooms', scope, filters, query.limit + 1, query.after);
    const page = rows.slice(0, query.limit);
    return classroomDirectorySchema.parse({ items: page.map(row => classroomSchema.parse(row.data)).filter(room => room.name.toLowerCase().includes(query.search.toLowerCase())), nextCursor: rows.length > query.limit ? page.at(-1)?.id : null });
  }
  async roster(actor: Principal, classroomId: string) {
    const scope = await this.authorize(this.store, actor, ['faculty', 'administrator']);
    await this.classroom(this.store, actor, scope, classroomId);
    const filters: StoreFilter[] = [equal('classroomId', classroomId), equal('status', 'active')];
    const enrollments = await this.scoped('enrollments', scope, filters, 101);
    const subjectFilters = [...filters];
    if (actor.role === 'faculty') subjectFilters.push({ field: 'facultyIds', op: 'array-contains', value: actor.uid });
    const subjects = await this.scoped('subjects', scope, subjectFilters, 101);
    const students: { id: string; displayName: string }[] = [];
    for (const row of enrollments.slice(0, 100)) {
      const user = await this.store.get(`users/${String(row.data.studentId)}`);
      const profile = userSchema.safeParse(user?.data);
      if (profile.success && profile.data.institutionId === scope && profile.data.role === 'student' && profile.data.status === 'active') students.push({ id: profile.data.id, displayName: profile.data.displayName });
    }
    return rosterSchema.parse({ classroomId, subjects: subjects.slice(0, 100).map(row => subjectRecordSchema.parse(row.data)), students, limited: enrollments.length > 100 || subjects.length > 100 });
  }
  async sessions(actor: Principal, classroomId: string, input: PageQuery) {
    const scope = await this.authorize(this.store, actor, ['faculty']);
    await this.classroom(this.store, actor, scope, classroomId);
    const query = pageQuerySchema.parse(input);
    const rows = await this.scoped('attendanceSessions', scope, [equal('classroomId', classroomId), equal('recordedBy', actor.uid)], query.limit + 1, query.after);
    const page = rows.slice(0, query.limit), items: z.infer<typeof attendanceSessionSchema>[] = [];
    for (const row of page) {
      const session = attendanceSessionSchema.parse(row.data);
      const subject = await this.store.get(`subjects/${session.subjectId}`);
      if (subject?.data.institutionId === scope && subject.data.id === session.subjectId && subject.data.classroomId === classroomId && subject.data.status === 'active' && Array.isArray(subject.data.facultyIds) && subject.data.facultyIds.includes(actor.uid)) items.push(session);
    }
    // Never return a previously authored session after its subject assignment is revoked.
    await this.authorize(this.store, actor, ['faculty']); await this.classroom(this.store, actor, scope, classroomId);
    return sessionPageSchema.parse({ items, nextCursor: rows.length > query.limit ? page.at(-1)?.id : null });
  }
  async writeAttendance(actor: Principal, input: AttendanceWrite, context: WriteContext) {
    const parsed = attendanceWriteSchema.parse(input);
    if (parsed.date > new Date().toISOString().slice(0, 10)) throw new ApiError(400, 'FUTURE_ATTENDANCE', 'Official attendance cannot be recorded in the future.');
    const now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['faculty']);
      await this.classroom(tx, actor, scope, parsed.classroomId);
      await this.subject(tx, actor, scope, parsed.classroomId, parsed.subjectId);
      const id = recordKey(scope, parsed.classroomId, parsed.subjectId, parsed.date, parsed.session);
      const operationKey = recordKey(scope, actor.uid, parsed.operationId), fingerprint = recordKey(JSON.stringify(parsed));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const prior = await tx.get(`attendanceSessions/${id}`);
      const previous = prior ? attendanceSessionSchema.parse(prior.data) : null;
      if (previous && (previous.id !== id || previous.institutionId !== scope || previous.recordedBy !== actor.uid)) throw unavailable();
      if (previous ? previous.revision !== parsed.expectedRevision : parsed.expectedRevision !== undefined) throw conflict();
      if (previous && [...previous.records].map(row => row.studentId).sort().join(',') !== parsed.records.map(row => row.studentId).sort().join(',')) throw new ApiError(409, 'ROSTER_CHANGED', 'Corrections must retain the original session roster.');
      const enrollmentRows = await tx.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('classroomId', parsed.classroomId), equal('status', 'active')], limit: 101 });
      if (enrollmentRows.length > 100) throw new ApiError(422, 'CLASSROOM_TOO_LARGE', 'This attendance workflow supports at most 100 active enrollments per classroom.');
      const enrolled = new Set(enrollmentRows.map(row => String(row.data.studentId)));
      if (parsed.records.some(row => !enrolled.has(row.studentId))) throw unavailable();
      if (!previous && (enrolled.size !== parsed.records.length)) throw new ApiError(400, 'INCOMPLETE_ROSTER', 'Record a status for every enrolled student.');
      const profiles = await Promise.all(parsed.records.map(record => tx.get(`users/${record.studentId}`)));
      if (profiles.some(row => !row || row.data.institutionId !== scope || row.data.status !== 'active' || row.data.role !== 'student')) throw unavailable();
      const previousRecords = await Promise.all(parsed.records.map(row => tx.get(`attendanceRecords/${recordKey(id, row.studentId)}`)));
      if (previousRecords.some((row, index) => row && (row.data.institutionId !== scope || row.data.studentId !== parsed.records[index]?.studentId || row.data.subjectId !== parsed.subjectId || row.data.classroomId !== parsed.classroomId))) throw unavailable();
      const recordClasses = new Map<string, boolean | undefined>(parsed.records.map((row, index) => [row.studentId, previousRecords[index]?.data.synthetic === true ? true : previousRecords[index] ? false : undefined]));
      const revision = (previous?.revision ?? -1) + 1;
      const session = attendanceSessionSchema.parse({ id, institutionId: scope, synthetic: await recordSynthetic(tx, this.env, scope, previous), createdAt: previous?.createdAt ?? now, updatedAt: now, classroomId: parsed.classroomId, subjectId: parsed.subjectId, date: parsed.date, session: parsed.session, records: parsed.records, recordedBy: actor.uid, revision });
      const result = { id, revision, replayed: false };
      const invalidate = await this.evidenceInvalidation(tx, scope, parsed.records.map(r => r.studentId), [], now);
      context.signal.throwIfAborted(); invalidate();
      tx.set(`attendanceSessions/${id}`, session);
      if (previous) tx.create(`attendanceRevisions/${recordKey(id, String(previous.revision))}`, { ...previous, reason: parsed.reason, correctedAt: now, correctedBy: actor.uid, requestId: context.requestId });
      for (const row of parsed.records) {
        const recordId = recordKey(id, row.studentId);
        tx.set(`attendanceRecords/${recordId}`, academicAttendanceSchema.parse({ id: recordId, institutionId: scope, synthetic: recordClasses.get(row.studentId) === undefined ? session.synthetic : recordClasses.get(row.studentId) === true, studentId: row.studentId, classroomId: parsed.classroomId, subjectId: parsed.subjectId, date: parsed.date, status: row.status, recordedBy: actor.uid, createdAt: session.createdAt, updatedAt: now, sessionId: id, revision }));
      }
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, previous ? 'attendance.corrected' : 'attendance.recorded', 'attendanceSession', id, context, now, ['records'], { recordCount: parsed.records.length, revision });
      return result;
    });
  }
  async institutionSettings(actor: Principal) {
    const scope = await this.authorize(this.store, actor, ['administrator']), row = await this.store.get(`institutions/${scope}`);
    return institutionSettingsSchema.parse({ id: scope, name: row?.data.name ?? '', status: row?.data.status, revision: row?.data.revision ?? 0, governance: await institutionGovernance(this.store, this.env, scope) });
  }
  async requestDataGovernance(actor: Principal, raw: z.infer<typeof governanceReviewSchema>, context: WriteContext) {
    const command = governanceReviewSchema.parse(raw);
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']), institution = await tx.get(`institutions/${scope}`), row = await tx.get(governancePath(scope));
      const policy = row ? institutionDataPolicySchema.parse(row.data) : null, revision = policy?.revision ?? 0;
      const key = recordKey(scope, actor.uid, command.operationId), path = `institutionGovernanceRequests/${key}`, previous = await tx.get(path), fingerprint = recordKey(JSON.stringify(command));
      if (previous) { if (previous.data.fingerprint !== fingerprint) throw conflict(); return governanceReviewResultSchema.parse({ ...governanceReviewResultSchema.parse(previous.data.result), message: 'This policy operation was already recorded. Refresh current governance status; a later operator approval can supersede a previous protective block.' }); }
      if (command.expectedRevision !== revision) throw conflict();
      const at = new Date().toISOString(), blocked = command.requestedMode === 'protected';
      const result = governanceReviewResultSchema.parse({ state: blocked ? 'blocked' : 'review_requested', revision: blocked && policy ? revision + 1 : revision, message: blocked ? 'External academic AI processing is blocked. Existing records and deterministic tools remain available.' : 'Review request saved. No classification or external AI permission was granted. A server-approved operator must independently review institutional authorization.' });
      context.signal.throwIfAborted();
      if (blocked) {
        tx.set(`institutions/${scope}`, { ...institution?.data, externalAIBlocked: true });
        if (policy) tx.set(governancePath(scope), { ...policy, externalAI: false, revision: result.revision, updatedAt: at });
      }
      tx.create(path, { institutionId: scope, actorId: actor.uid, fingerprint, requestedMode: command.requestedMode, createdAt: at, result });
      this.audit(tx, scope, actor, key, blocked ? 'institution.ai_processing_blocked' : 'institution.ai_policy_review_requested', 'institution', scope, context, at, ['requestedMode']);
      return result;
    });
  }
  async saveInstitution(actor: Principal, raw: z.infer<typeof institutionSettingsWriteSchema>, context: WriteContext) {
    const command = institutionSettingsWriteSchema.parse(raw);
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']), row = await tx.get(`institutions/${scope}`), id = recordKey(scope, actor.uid, command.operationId), previous = await tx.get(`academicOperations/${id}`), fingerprint = recordKey(JSON.stringify(command));
      if (previous) return this.replay(previous, fingerprint);
      const revision = z.number().int().nonnegative().parse(row?.data.revision ?? 0);
      if (command.expectedRevision !== revision) throw conflict();
      const at = new Date().toISOString(), result = { id: scope, revision: revision + 1, replayed: false };
      context.signal.throwIfAborted(); tx.set(`institutions/${scope}`, { ...row?.data, name: command.name, revision: result.revision, updatedAt: at });
      tx.create(`academicOperations/${id}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: at });
      this.audit(tx, scope, actor, id, 'institution.updated', 'institution', scope, context, at, ['name']); return result;
    });
  }
  async institutionOverview(actor: Principal) {
    const scope = await this.authorize(this.store, actor, ['administrator']);
    const count = (collection: string, filters: StoreFilter[] = []) => this.store.count({ collection, filters: [equal('institutionId', scope), ...filters] });
    const [activeStudents, faculty, departments, classrooms, subjects, present, absent, excused, assessments, gradedResults] = await Promise.all([
      count('users', [equal('role', 'student'), equal('status', 'active')]), count('users', [equal('role', 'faculty'), equal('status', 'active')]),
      count('departments', [equal('status', 'active')]), count('classrooms', [equal('status', 'active')]), count('subjects', [equal('status', 'active')]),
      count('attendanceRecords', [equal('status', 'present')]), count('attendanceRecords', [equal('status', 'absent')]), count('attendanceRecords', [equal('status', 'excused')]),
      count('assessments', [equal('status', 'published')]), count('assessmentAttempts', [equal('status', 'graded')]),
    ]);
    return institutionOverviewSchema.parse({ measuredAt: new Date().toISOString(), activeStudents, faculty, departments, classrooms, subjects,
      attendance: { present, absent, excused, conducted: present + absent, percentage: present + absent ? present / (present + absent) * 100 : null },
      assessments, gradedResults, configured: { firebaseMode: this.env.FIREBASE_MODE, aiProvider: this.env.AI_PROVIDER, version: packageMetadata.version },
      limitations: ['Counts are measured sequentially across concurrent aggregate queries, not one atomic institutional snapshot.', 'Connectivity beyond this successful database request has not been probed.', 'AI workflow availability is assessed separately by Copilot under the configured provider and data policies.'] });
  }
  async auditLogs(actor: Principal, input: z.input<typeof auditQuerySchema>) {
    const scope = await this.authorize(this.store, actor, ['administrator']);
    const query = auditQuerySchema.parse(input), filters: StoreFilter[] = [equal('institutionId', scope)];
    if (query.actor) filters.push(equal('actorId', query.actor));
    if (query.action) filters.push(equal('action', query.action));
    if (query.from) filters.push({ field: 'createdAt', op: '>=', value: query.from });
    if (query.to) filters.push({ field: 'createdAt', op: '<=', value: query.to });
    let after: string | undefined, afterValue: string | undefined;
    if (query.after) {
      try {
        const cursor: unknown = JSON.parse(Buffer.from(query.after, 'base64url').toString('utf8'));
        const parsed = z.object({ id: idSchema, at: z.iso.datetime(), scope: z.string() }).parse(cursor);
        if (parsed.scope !== recordKey(scope, JSON.stringify({ actor: query.actor, action: query.action, from: query.from, to: query.to }))) throw unavailable();
        after = parsed.id; afterValue = parsed.at;
      } catch { throw new ApiError(400, 'INVALID_CURSOR', 'Use the cursor returned by this filtered audit view.'); }
    }
    const rows = await this.store.query({ collection: 'auditLogs', filters, limit: query.limit + 1, order: { field: 'createdAt', direction: 'desc' }, after, afterValue });
    const page = rows.slice(0, query.limit);
    const items = await Promise.all(page.map(async row => {
      const actor = typeof row.data.actorId === 'string' && idSchema.safeParse(row.data.actorId).success ? await this.store.get(`users/${row.data.actorId}`) : null;
      const actorName = actor?.data.institutionId === scope && typeof actor.data.displayName === 'string' ? actor.data.displayName : null;
      const entityCollections: Record<string, string> = { institution: 'institutions', department: 'departments', classroom: 'classrooms', subject: 'subjects', assessment: 'assessments', student_intelligence: 'users', student: 'users', user: 'users', departments: 'departments', classrooms: 'classrooms', subjects: 'subjects', assessments: 'assessments' };
      const collection = entityCollections[String(row.data.targetType)], target = collection && idSchema.safeParse(row.data.targetId).success ? await this.store.get(`${collection}/${String(row.data.targetId)}`) : null;
      const label = target?.data.institutionId === scope ? target.data.name ?? target.data.title ?? target.data.displayName : null;
      return { id: row.id, actorId: row.data.actorId, actorName, entityDescription: typeof label === 'string' ? label : null, institutionId: scope, action: row.data.action, targetType: row.data.targetType ?? 'record', targetId: row.data.targetId, createdAt: row.data.createdAt, requestId: row.data.requestId ?? null, result: row.data.result ?? 'succeeded', fields: row.data.fields ?? [] };
    }));
    const last = page.at(-1), nextCursor = rows.length > query.limit && last ? Buffer.from(JSON.stringify({ id: last.id, at: last.data.createdAt, scope: recordKey(scope, JSON.stringify({ actor: query.actor, action: query.action, from: query.from, to: query.to })) })).toString('base64url') : null;
    return auditPageSchema.parse({ items: items.filter(row => `${row.action} ${row.targetId} ${row.actorId} ${row.actorName ?? ''}`.toLowerCase().includes(query.search.toLowerCase())), nextCursor });
  }
  async facultyAssessments(actor: Principal, classroomId: string) {
    const scope = await this.authorize(this.store, actor, ['faculty']);
    await this.classroom(this.store, actor, scope, classroomId);
    const subjects = await this.scoped('subjects', scope, [equal('classroomId', classroomId), equal('status', 'active'), { field: 'facultyIds', op: 'array-contains', value: actor.uid }], 101);
    if (subjects.length > 100) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Narrow the subject scope.');
    const ids = new Set(subjects.map(row => row.id));
    const rows = await this.scoped('assessments', scope, [equal('classroomId', classroomId), equal('createdBy', actor.uid)], 101);
    const assessments = rows.slice(0, 100).map(row => assessmentRecordSchema.parse(row.data)).filter(row => ids.has(row.subjectId));
    const authorized = new Set(assessments.map(row => row.id));
    const results = await this.scoped('assessmentAttempts', scope, [equal('classroomId', classroomId)], 1001);
    return facultyAssessmentsSchema.parse({ assessments, results: results.slice(0, 1000).map(row => resultRecordSchema.parse(row.data)).filter(row => authorized.has(row.assessmentId) && ids.has(row.subjectId)), limited: rows.length > 100 || results.length > 1000 });
  }
  async writeAssessment(actor: Principal, id: string, input: z.infer<typeof assessmentWriteSchema>, context: WriteContext) {
    id = idSchema.parse(id);
    const parsed = assessmentWriteSchema.parse(input), now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['faculty']);
      await this.classroom(tx, actor, scope, parsed.assessment.classroomId);
      await this.subject(tx, actor, scope, parsed.assessment.classroomId, parsed.assessment.subjectId);
      const operationKey = recordKey(scope, actor.uid, parsed.operationId), fingerprint = recordKey(id, JSON.stringify(parsed));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const row = await tx.get(`assessments/${id}`), previous = row ? assessmentRecordSchema.parse(row.data) : null;
      if (previous && (previous.institutionId !== scope || previous.createdBy !== actor.uid || previous.classroomId !== parsed.assessment.classroomId || previous.subjectId !== parsed.assessment.subjectId)) throw unavailable();
      if (previous ? parsed.expectedRevision !== previous.revision : parsed.expectedRevision !== undefined) throw conflict();
      const validTransition = previous ? previous.status === 'draft' && ['draft', 'published'].includes(parsed.assessment.status) || previous.status === 'published' && parsed.assessment.status === 'closed' : parsed.assessment.status === 'draft';
      if (!validTransition) throw new ApiError(409, 'INVALID_ASSESSMENT_TRANSITION', 'Use draft → published → closed. Only draft assessments can be edited.');
      if (previous && previous.status !== 'draft' && (previous.title !== parsed.assessment.title || previous.maxScore !== parsed.assessment.maxScore || previous.dueAt !== parsed.assessment.dueAt)) throw new ApiError(400, 'ASSESSMENT_IMMUTABLE', 'Published assessment details cannot be changed.');
      const revision = (previous?.revision ?? -1) + 1;
      const assessment = assessmentRecordSchema.parse({ ...parsed.assessment, ...{ id, institutionId: scope, createdAt: previous?.createdAt ?? now, updatedAt: now, synthetic: await recordSynthetic(tx, this.env, scope, previous), createdBy: actor.uid, revision } });
      const result = { id, revision, replayed: false };
      const invalidate = await this.evidenceInvalidation(tx, scope, [], [parsed.assessment.classroomId], now);
      context.signal.throwIfAborted(); invalidate(); tx.set(`assessments/${id}`, assessment);
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, previous ? 'assessment.updated' : 'assessment.created', 'assessment', id, context, now, ['title', 'dueAt', 'maxScore', 'status']);
      return result;
    });
  }
  async writeMarks(actor: Principal, input: z.infer<typeof marksWriteSchema>, context: WriteContext) {
    const parsed = marksWriteSchema.parse(input), now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['faculty']);
      const row = await tx.get(`assessments/${parsed.assessmentId}`), assessment = assessmentRecordSchema.safeParse(row?.data);
      if (!assessment.success || assessment.data.institutionId !== scope || assessment.data.createdBy !== actor.uid) throw unavailable();
      const source = assessment.data;
      await this.classroom(tx, actor, scope, source.classroomId); await this.subject(tx, actor, scope, source.classroomId, source.subjectId);
      if (!['published', 'closed'].includes(source.status)) throw new ApiError(409, 'ASSESSMENT_NOT_PUBLISHED', 'Publish the assessment before recording results.');
      const operationKey = recordKey(scope, actor.uid, parsed.operationId), fingerprint = recordKey(JSON.stringify(parsed));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const enrollments = await tx.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('classroomId', source.classroomId), equal('status', 'active')], limit: 101 });
      if (enrollments.length > 100) throw new ApiError(422, 'CLASSROOM_TOO_LARGE', 'Grade at most 100 enrolled students in this workflow.');
      const enrolled = new Set(enrollments.map(value => String(value.data.studentId)));
      const writes: { path: string; data: z.infer<typeof resultRecordSchema>; previous: z.infer<typeof resultRecordSchema> | null }[] = [];
      let newRecordClass: boolean | undefined;
      for (const mark of parsed.records) {
        if (!enrolled.has(mark.studentId)) throw unavailable();
        if (mark.score > source.maxScore) throw new ApiError(400, 'INVALID_MARKS', 'Marks cannot exceed the assessment maximum.');
        const user = await tx.get(`users/${mark.studentId}`);
        if (user?.data.institutionId !== scope || user.data.role !== 'student' || user.data.status !== 'active') throw unavailable();
        const prior = await tx.query({ collection: 'assessmentAttempts', filters: [equal('institutionId', scope), equal('assessmentId', source.id), equal('studentId', mark.studentId)], limit: 2 });
        if (prior.length > 1) throw new ApiError(409, 'DUPLICATE_LEGACY_RESULTS', 'Existing duplicate results require trusted reconciliation before grading.');
        const previous = prior[0] ? resultRecordSchema.parse(prior[0].data) : null;
        if (previous && (previous.classroomId !== source.classroomId || previous.subjectId !== source.subjectId)) throw unavailable();
        if (previous ? mark.expectedRevision !== previous.revision : mark.expectedRevision !== undefined) throw conflict();
        if (previous && !parsed.reason) throw new ApiError(400, 'CORRECTION_REASON_REQUIRED', 'Provide a reason when correcting recorded marks.');
        const id = previous?.id ?? recordKey(scope, source.id, mark.studentId);
        const synthetic = previous?.synthetic ?? (newRecordClass ??= await recordSynthetic(tx, this.env, scope));
        writes.push({ path: `assessmentAttempts/${id}`, previous, data: resultRecordSchema.parse({ id, institutionId: scope, createdAt: previous?.createdAt ?? now, updatedAt: now, synthetic, studentId: mark.studentId, classroomId: source.classroomId, assessmentId: source.id, subjectId: source.subjectId, score: mark.score, maxScore: source.maxScore, feedback: mark.feedback, status: 'graded', gradedBy: actor.uid, revision: (previous?.revision ?? -1) + 1 }) });
      }
      const result = { id: source.id, revision: source.revision, replayed: false };
      context.signal.throwIfAborted();
      const invalidate = await this.evidenceInvalidation(tx, scope, parsed.records.map(r => r.studentId), [], now);
      context.signal.throwIfAborted(); invalidate();
      for (const write of writes) {
        tx.set(write.path, write.data);
        if (write.previous) tx.create(`assessmentResultRevisions/${recordKey(write.previous.id, String(write.previous.revision))}`, { ...write.previous, reason: parsed.reason, correctedBy: actor.uid, correctedAt: now, requestId: context.requestId });
      }
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, 'assessment.results_recorded', 'assessment', source.id, context, now, ['score', 'feedback'], { recordCount: writes.length });
      return result;
    });
  }
  private async configurationWrite(actor: Principal, collection: 'departments' | 'classrooms' | 'subjects', id: string,
    command: { operationId: string; expectedRevision?: number; value: Record<string, unknown> }, context: WriteContext,
    validate: (tx: AcademicTransaction, scope: string, previous: StoredRecord | null) => Promise<void>) {
    id = idSchema.parse(id);
    const now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']);
      const operationKey = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey(collection, id, JSON.stringify(command));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const previous = await tx.get(`${collection}/${id}`);
      if (previous && (previous.data.institutionId !== scope || previous.data.id !== id)) throw unavailable();
      const revision = previous ? Number(previous.data.revision ?? 0) : -1;
      if (previous ? command.expectedRevision !== revision : command.expectedRevision !== undefined) throw conflict();
      await validate(tx, scope, previous);
      let uniquePath: string | null = null;
      if (typeof command.value.code === 'string') {
        if (previous?.data.code && previous.data.code !== command.value.code) throw new ApiError(409, 'CODE_IMMUTABLE', 'A record code cannot be changed after creation.');
        uniquePath = `academicUniqueCodes/${recordKey(scope, collection, command.value.code)}`;
        const existing = await tx.get(uniquePath);
        if (existing && existing.data.targetId !== (previous?.data.definitionId ?? id)) throw new ApiError(409, 'CODE_EXISTS', 'This code already belongs to an institutional record.');
        const legacy = await tx.query({ collection, filters: [equal('institutionId', scope), equal('code', command.value.code)], limit: 2 });
        if (legacy.some(row => row.id !== id && row.id !== (previous?.data.definitionId ?? id) && row.data.definitionId !== (previous?.data.definitionId ?? id))) throw new ApiError(409, 'CODE_EXISTS', 'This code already belongs to an institutional record.');
      }
      const value = { ...command.value, ...(collection === 'subjects' && previous?.data.definitionId ? { definitionId: previous.data.definitionId } : {}), id, institutionId: scope, createdAt: previous?.data.createdAt ?? now, updatedAt: now, synthetic: await recordSynthetic(tx, this.env, scope, previous?.data), revision: revision + 1 };
      const result = { id, revision: revision + 1, replayed: false };
      const changedClassrooms = collection === 'classrooms' ? [id] : collection === 'subjects' && typeof command.value.classroomId === 'string' ? [command.value.classroomId] : [];
      const invalidate = await this.evidenceInvalidation(tx, scope, [], changedClassrooms, now);
      context.signal.throwIfAborted(); invalidate(); tx.set(`${collection}/${id}`, value);
      if (uniquePath) tx.set(uniquePath, { institutionId: scope, targetId: previous?.data.definitionId ?? id, createdAt: now });
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, `${collection}.${previous ? 'updated' : 'created'}`, collection, id, context, now, Object.keys(command.value));
      return result;
    });
  }
  async saveDepartment(actor: Principal, id: string, input: z.infer<typeof departmentWriteSchema>, context: WriteContext) {
    const command = departmentWriteSchema.parse(input);
    return this.configurationWrite(actor, 'departments', id, command, context, async (tx, scope) => {
      if (command.value.status === 'archived') {
        const references = await tx.query({ collection: 'classrooms', filters: [equal('institutionId', scope), equal('departmentId', id), equal('status', 'active')], limit: 1 });
        if (references.length) throw new ApiError(409, 'ACTIVE_REFERENCES', 'Archive or reassign active classrooms first.');
      }
    });
  }
  async saveClassroom(actor: Principal, id: string, input: z.infer<typeof classroomWriteSchema>, context: WriteContext) {
    const command = classroomWriteSchema.parse(input);
    return this.configurationWrite(actor, 'classrooms', id, command, context, async (tx, scope) => {
      const department = await tx.get(`departments/${command.value.departmentId}`);
      if (department?.data.institutionId !== scope || department.data.status !== 'active') throw unavailable();
      for (const facultyId of command.value.facultyIds) {
        const profile = await tx.get(`users/${facultyId}`);
        if (profile?.data.institutionId !== scope || profile.data.role !== 'faculty' || profile.data.status !== 'active') throw unavailable();
      }
      const subjects = await tx.query({ collection: 'subjects', filters: [equal('institutionId', scope), equal('classroomId', id), equal('status', 'active')], limit: 101 });
      if (subjects.some(row => row.data.departmentId && row.data.departmentId !== command.value.departmentId)) throw new ApiError(409, 'ACTIVE_REFERENCES', 'The classroom department must retain its active subject associations.');
      if (subjects.length > 100 || subjects.some(row => Array.isArray(row.data.facultyIds) && row.data.facultyIds.some(value => typeof value !== 'string' || !command.value.facultyIds.includes(value)))) throw new ApiError(409, 'ACTIVE_REFERENCES', 'Retain faculty required by active subject assignments.');
      if (command.value.status === 'archived') {
        const enrollments = await tx.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('classroomId', id), equal('status', 'active')], limit: 1 });
        if (enrollments.length || subjects.length) throw new ApiError(409, 'ACTIVE_REFERENCES', 'Resolve active enrollments and subjects before archival.');
      }
    });
  }
  async saveSubject(actor: Principal, id: string, input: z.infer<typeof subjectWriteSchema>, context: WriteContext) {
    const command = subjectWriteSchema.parse(input);
    return this.configurationWrite(actor, 'subjects', id, command, context, async (tx, scope, previous) => {
      const room = await this.classroom(tx, actor, scope, command.value.classroomId);
      const department = await tx.get(`departments/${command.value.departmentId}`);
      if (department?.data.institutionId !== scope || department.data.id !== command.value.departmentId || department.data.status !== 'active') throw unavailable();
      for (const uid of command.value.facultyIds) {
        const profile = await tx.get(`users/${uid}`);
        if (profile?.data.institutionId !== scope || profile.data.role !== 'faculty' || profile.data.status !== 'active') throw unavailable();
      }
      if (room.departmentId !== command.value.departmentId) throw new ApiError(409, 'SUBJECT_DEPARTMENT_MISMATCH', 'Use the selected classroom department. Repair the classroom association first if it is incorrect.');
      if (command.value.facultyIds.some(uid => !room.facultyIds.includes(uid))) throw new ApiError(409, 'SUBJECT_FACULTY_MISMATCH', 'Assign these faculty members to the classroom before assigning its subject.');
      if (previous && (previous.data.classroomId !== command.value.classroomId || previous.data.departmentId && previous.data.departmentId !== command.value.departmentId)) throw new ApiError(409, 'ASSOCIATION_IMMUTABLE', 'Create a new subject rather than moving historical subject records.');
      // Archival disables future use but retains the offering and all official history.
    });
  }
  private directoryPage(rows: StoredRecord[], limit: number, scan: number, matches: (row: StoredRecord) => boolean) {
    const items: StoredRecord[] = []; let visited = 0;
    for (const row of rows.slice(0, scan)) { visited++; if (matches(row)) items.push(row); if (items.length >= limit) break; }
    return { items, nextCursor: visited < rows.length ? rows[visited - 1]?.id ?? null : null };
  }
  private async relationName(reader: AcademicReader, collection: string, id: unknown, scope: string) {
    if (typeof id !== 'string' || !idSchema.safeParse(id).success) return undefined;
    const row = await reader.get(`${collection}/${id}`);
    return row?.data.institutionId === scope && typeof row.data.name === 'string' ? row.data.name : undefined;
  }
  private async configurationLabels(row: StoredRecord, scope: string) {
    const departmentName = await this.relationName(this.store, 'departments', row.data.departmentId, scope), classroomName = await this.relationName(this.store, 'classrooms', row.data.classroomId, scope);
    const teacherNames: string[] = [];
    for (const uid of Array.isArray(row.data.facultyIds) ? row.data.facultyIds.slice(0,30) : []) {
      if (typeof uid !== 'string' || !idSchema.safeParse(uid).success) continue;
      const profile = userSchema.safeParse((await this.store.get(`users/${uid}`))?.data);
      if (profile.success && profile.data.institutionId === scope && profile.data.role === 'faculty') teacherNames.push(profile.data.displayName);
    }
    return { ...row.data, revision: row.data.revision ?? 0, departmentName, classroomName, teacherNames };
  }
  async configurationDirectory(actor: Principal, collection: 'departments' | 'classrooms' | 'subjects', input: z.infer<typeof administrativeDirectoryQuerySchema>) {
    const scope = await this.authorize(this.store, actor, ['administrator']), query = administrativeDirectoryQuerySchema.parse(input);
    const scan = query.search || query.departmentId || query.classroomId || query.status ? 200 : query.limit, rows = await this.scoped(collection, scope, [], scan + 1, query.after);
    const selected = this.directoryPage(rows, query.limit, scan, row => (!query.status || row.data.status === query.status) && (!query.departmentId || row.data.departmentId === query.departmentId) && (!query.classroomId || row.data.classroomId === query.classroomId) && String(row.data.name).toLowerCase().includes(query.search.toLowerCase()));
    return configurationPageSchema.parse({ items: await Promise.all(selected.items.map(row => this.configurationLabels(row, scope))), nextCursor: selected.nextCursor });
  }
  async configurationRecord(actor: Principal, collection: 'departments' | 'classrooms' | 'subjects', id: string) {
    const scope = await this.authorize(this.store, actor, ['administrator']), row = await this.store.get(`${collection}/${idSchema.parse(id)}`);
    if (!row || row.data.id !== id || row.data.institutionId !== scope) throw unavailable();
    return configurationPageSchema.shape.items.element.parse(await this.configurationLabels(row, scope));
  }
  async users(actor: Principal, input: z.infer<typeof userDirectoryQuerySchema>) {
    const scope = await this.authorize(this.store, actor, ['administrator']), query = userDirectoryQuerySchema.parse(input);
    const filters: StoreFilter[] = [];
    if (query.role) filters.push(equal('role', query.role));
    if (query.status) filters.push(equal('status', query.status));
    const scan = query.search || query.departmentId || query.classroomId ? 200 : query.limit;
    const rows = await this.scoped('users', scope, filters, scan + 1, query.after), memberships = new Map<string, string[]>();
    if (query.classroomId) {
      await this.classroom(this.store, actor, scope, query.classroomId);
      const enrolled = await this.scoped('enrollments', scope, [equal('classroomId', query.classroomId), equal('status', 'active')], 1001);
      if (enrolled.length > 1000) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Narrow this classroom before filtering its directory.');
      for (const row of enrolled) memberships.set(String(row.data.studentId), [query.classroomId]);
    }
    const selected = this.directoryPage(rows, query.limit, scan, row => (!query.departmentId || row.data.departmentId === query.departmentId) && (!query.classroomId || memberships.has(row.id)) && [row.data.displayName, row.data.institutionIdentifier, row.data.email].some(value => typeof value === 'string' && value.toLowerCase().includes(query.search.toLowerCase())));
    const items = await Promise.all(selected.items.map(async row => {
      const profile = userSchema.parse(row.data), departmentName = await this.relationName(this.store, 'departments', profile.departmentId, scope), classroomNames: string[] = [], teachingAssignments: string[] = [];
      const relations = profile.role === 'student' ? await this.scoped('enrollments', scope, [equal('studentId', profile.id), equal('status', 'active')], 101) : profile.role === 'faculty' ? await this.scoped('subjects', scope, [{ field: 'facultyIds', op: 'array-contains', value: profile.id }, equal('status', 'active')], 101) : [];
      for (const relation of relations.slice(0,100)) {
        const room = await this.store.get(`classrooms/${idSchema.parse(relation.data.classroomId)}`);
        if (room?.data.institutionId !== scope) continue;
        const label = `${String(room.data.name)}${room.data.section ? ' · ' + String(room.data.section) : ''}`;
        if (profile.role === 'student') classroomNames.push(label);
        else if (Array.isArray(room.data.facultyIds) && room.data.facultyIds.includes(profile.id)) teachingAssignments.push(`${label} — ${String(relation.data.name)}`);
      }
      return { id: profile.id, displayName: profile.displayName, role: profile.role, status: profile.status, email: profile.email, institutionIdentifier: profile.institutionIdentifier, departmentId: profile.departmentId, departmentName, classroomNames, teachingAssignments, relationshipsLimited: relations.length > 100, onboarding: profile.onboarding, passwordChangeRequired: profile.passwordChangeRequired };
    }));
    return userDirectorySchema.parse({ items, nextCursor: selected.nextCursor });
  }
  async addOffering(actor: Principal, sourceId: string, raw: z.infer<typeof offeringWriteSchema>, context: WriteContext) {
    const command = offeringWriteSchema.parse(raw); sourceId = idSchema.parse(sourceId);
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']), key = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey(sourceId, JSON.stringify(command)), previous = await tx.get(`academicOperations/${key}`);
      if (previous) return this.replay(previous, fingerprint);
      const source = subjectRecordSchema.safeParse((await tx.get(`subjects/${sourceId}`))?.data), room = await this.classroom(tx, actor, scope, command.classroomId);
      if (!source.success || source.data.id !== sourceId || source.data.institutionId !== scope || source.data.status !== 'active') throw unavailable();
      if ((source.data.revision ?? 0) !== command.expectedRevision) throw conflict();
      const definitionId = source.data.definitionId ?? sourceId, definition = subjectRecordSchema.safeParse((await tx.get(`subjects/${definitionId}`))?.data);
      if (!definition.success || definition.data.institutionId !== scope) throw unavailable();
      const id = recordKey(scope, 'offering', definitionId, room.id), existing = await tx.get(`subjects/${id}`);
      if (existing || definition.data.classroomId === room.id) throw new ApiError(409, 'OFFERING_EXISTS', 'This subject already has an offering in the selected classroom. Manage its teaching assignment instead.');
      const at = new Date().toISOString(), invalidate = await this.evidenceInvalidation(tx, scope, [], [room.id], at), result = { id, revision: 0, replayed: false };
      const offering = subjectRecordSchema.parse({ ...definition.data, id, definitionId, status: 'active', classroomId: room.id, departmentId: room.departmentId, facultyIds: [], revision: 0, createdAt: at, updatedAt: at });
      context.signal.throwIfAborted(); invalidate(); tx.create(`subjects/${id}`, offering);
      tx.create(`academicOperations/${key}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: at });
      this.audit(tx, scope, actor, key, 'subject.offering_created', 'subject', id, context, at, ['definitionId','classroomId']); return result;
    });
  }
  async deleteConfiguration(actor: Principal, collection: 'departments' | 'classrooms' | 'subjects' | 'enrollments', id: string, raw: z.infer<typeof adminDeleteSchema>, context: WriteContext) {
    id = idSchema.parse(id); const command = adminDeleteSchema.parse(raw);
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']), key = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey('delete', collection, id, JSON.stringify(command)), previous = await tx.get(`academicOperations/${key}`);
      if (previous) { if (previous.data.fingerprint !== fingerprint) throw conflict(); return adminDeleteResultSchema.parse({ id, state: 'deleted', replayed: true }); }
      const row = await tx.get(`${collection}/${id}`);
      if (!row || row.data.institutionId !== scope || row.data.id !== id) throw unavailable();
      if (Number(row.data.revision ?? 0) !== command.expectedRevision) throw conflict();
      const label = collection === 'enrollments' ? 'DELETE' : row.data.name;
      if (command.confirmation !== label) throw new ApiError(400, 'DELETE_CONFIRMATION', 'The typed confirmation must match the displayed record name.');
      await assertUnused(tx, scope, collection, id, collection === 'enrollments' ? { enrollment: { studentId: idSchema.parse(row.data.studentId), classroomId: idSchema.parse(row.data.classroomId) } } : {});
      let uniquePath: string | null = null;
      if (typeof row.data.code === 'string' && !row.data.definitionId) { const path = `academicUniqueCodes/${recordKey(scope, collection, row.data.code)}`, unique = await tx.get(path); if (unique?.data.institutionId === scope && unique.data.targetId === id) uniquePath = path; }
      const at = new Date().toISOString(), rooms = collection === 'classrooms' ? [id] : typeof row.data.classroomId === 'string' ? [row.data.classroomId] : [], students = collection === 'enrollments' ? [String(row.data.studentId)] : [], invalidate = await this.evidenceInvalidation(tx, scope, students, rooms, at);
      context.signal.throwIfAborted(); invalidate(); tx.delete(`${collection}/${id}`); if (uniquePath) tx.delete(uniquePath);
      tx.create(`academicOperations/${key}`, { institutionId: scope, actorId: actor.uid, fingerprint, state: 'deleted', id, createdAt: at });
      this.audit(tx, scope, actor, key, `${collection}.deleted`, collection, id, context, at, []);
      return adminDeleteResultSchema.parse({ id, state: 'deleted', replayed: false });
    });
  }
  async assignTeaching(actor: Principal, raw: z.infer<typeof teachingAssignmentSchema>, context: WriteContext) {
    const command = teachingAssignmentSchema.parse(raw);
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']), key = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey(JSON.stringify(command)), operation = await tx.get(`academicOperations/${key}`);
      if (operation) return this.replay(operation, fingerprint);
      const room = await this.classroom(tx, actor, scope, command.classroomId), subjectRow = await tx.get(`subjects/${command.subjectId}`), faculty = userSchema.safeParse((await tx.get(`users/${command.facultyId}`))?.data);
      const subject = subjectRecordSchema.safeParse(subjectRow?.data);
      if (!subject.success || subject.data.id !== command.subjectId || subject.data.institutionId !== scope || subject.data.status !== 'active' || subject.data.classroomId !== room.id || subject.data.departmentId !== room.departmentId || !faculty.success || faculty.data.id !== command.facultyId || faculty.data.role !== 'faculty' || faculty.data.status !== 'active' || faculty.data.institutionId !== scope) throw unavailable();
      if ((room.revision ?? 0) !== command.expectedClassroomRevision || (subject.data.revision ?? 0) !== command.expectedSubjectRevision) throw conflict();
      const roomFaculty = command.assigned ? [...new Set([...room.facultyIds, command.facultyId])] : room.facultyIds;
      const subjectFaculty = command.assigned ? [...new Set([...subject.data.facultyIds, command.facultyId])] : subject.data.facultyIds.filter(uid => uid !== command.facultyId);
      if (roomFaculty.length > 30 || subjectFaculty.length > 30) throw new ApiError(409, 'ASSIGNMENT_CAPACITY', 'Faculty assignment capacity reached.');
      const at = new Date().toISOString(), invalidate = await this.evidenceInvalidation(tx, scope, [], [room.id], at), result = { id: subject.data.id, revision: (subject.data.revision ?? 0) + 1, replayed: false };
      context.signal.throwIfAborted(); invalidate();
      tx.set(`classrooms/${room.id}`, { ...room, facultyIds: roomFaculty, revision: (room.revision ?? 0) + 1, updatedAt: at });
      tx.set(`subjects/${subject.data.id}`, { ...subject.data, facultyIds: subjectFaculty, revision: result.revision, updatedAt: at });
      tx.create(`academicOperations/${key}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: at });
      this.audit(tx, scope, actor, key, 'teaching.assignment_updated', 'subject', subject.data.id, context, at, ['facultyIds']); return result;
    });
  }

  async saveEnrollment(actor: Principal, input: z.infer<typeof enrollmentWriteSchema>, context: WriteContext) {
    const command = enrollmentWriteSchema.parse(input), now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['administrator']);
      const targetRoom = await this.classroom(tx, actor, scope, command.classroomId);
      const profile = await tx.get(`users/${command.studentId}`);
      if (profile?.data.institutionId !== scope || profile.data.role !== 'student' || profile.data.status !== 'active' || profile.data.departmentId && profile.data.departmentId !== targetRoom.departmentId) throw unavailable();
      const operationKey = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey(JSON.stringify(command));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const existing = await tx.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('classroomId', command.classroomId), equal('studentId', command.studentId)], limit: 2 });
      if (existing.length > 1) throw new ApiError(409, 'DUPLICATE_ENROLLMENTS', 'Trusted reconciliation is required for duplicate enrollments.');
      const previous = existing[0], revision = previous ? Number(previous.data.revision ?? 0) : -1;
      if (previous ? command.expectedRevision !== revision : command.expectedRevision !== undefined) throw conflict();
      const id = previous?.id ?? recordKey(scope, command.classroomId, command.studentId), result = { id, revision: revision + 1, replayed: false };
      const synthetic = await recordSynthetic(tx, this.env, scope, previous?.data);
      const invalidate = await this.evidenceInvalidation(tx, scope, [command.studentId], [], now);
      context.signal.throwIfAborted(); invalidate();
      tx.set(`enrollments/${id}`, { id, institutionId: scope, classroomId: command.classroomId, studentId: command.studentId, status: command.status, createdAt: previous?.data.createdAt ?? now, updatedAt: now, synthetic, revision: revision + 1 });
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, 'enrollment.updated', 'enrollment', id, context, now, ['classroomId', 'studentId', 'status']);
      return result;
    });
  }
  async enrollments(actor: Principal, classroomId: string, input: PageQuery) {
    const scope = await this.authorize(this.store, actor, ['administrator']);
    await this.classroom(this.store, actor, scope, classroomId);
    const query = pageQuerySchema.parse(input), rows = await this.scoped('enrollments', scope, [equal('classroomId', classroomId)], query.limit + 1, query.after);
    const page = rows.slice(0, query.limit);
    return enrollmentPageSchema.parse({ items: await Promise.all(page.map(async row => { const profile = userSchema.safeParse((await this.store.get(`users/${idSchema.parse(row.data.studentId)}`))?.data); return { ...row.data, studentName: profile.success && profile.data.institutionId === scope ? profile.data.displayName : 'Unavailable student', revision: row.data.revision ?? 0 }; })), nextCursor: rows.length > query.limit ? page.at(-1)?.id : null });
  }
  private async studentInClass(reader: AcademicReader, scope: string, classroomId: string, studentId: string) {
    studentId = idSchema.parse(studentId);
    const user = await reader.get(`users/${studentId}`), profile = userSchema.safeParse(user?.data);
    const enrollment = await reader.query({ collection: 'enrollments', filters: [equal('institutionId', scope), equal('classroomId', classroomId), equal('studentId', studentId), equal('status', 'active')], limit: 1 });
    if (!profile.success || profile.data.id !== studentId || profile.data.institutionId !== scope || profile.data.role !== 'student' || profile.data.status !== 'active' || !enrollment.length) throw unavailable();
    return { id: studentId, displayName: profile.data.displayName };
  }
  async facultyStudent(actor: Principal, classroomId: string, studentId: string) {
    const scope = await this.authorize(this.store, actor, ['faculty']);
    await this.classroom(this.store, actor, scope, classroomId);
    const student = await this.studentInClass(this.store, scope, classroomId, studentId);
    const rows = await this.scoped('subjects', scope, [equal('classroomId', classroomId), equal('status', 'active'), { field: 'facultyIds', op: 'array-contains', value: actor.uid }], 31);
    if (rows.length > 30) throw new ApiError(422, 'SCOPE_TOO_LARGE', 'Select a narrower subject scope.');
    const subjects = rows.map(row => subjectRecordSchema.parse(row.data)), attendanceRecords: z.infer<typeof academicAttendanceSchema>[] = [], results: z.infer<typeof resultRecordSchema>[] = [];
    let limited = false;
    for (const subject of subjects) {
      const budget = 1000 - Math.max(attendanceRecords.length, results.length);
      if (!budget) { limited = true; break; }
      const filters = [equal('classroomId', classroomId), equal('studentId', studentId), equal('subjectId', subject.id)];
      const attendance = await this.scoped('attendanceRecords', scope, filters, budget + 1), attempts = await this.scoped('assessmentAttempts', scope, filters, budget + 1);
      limited ||= attendance.length > budget || attempts.length > budget;
      attendanceRecords.push(...attendance.slice(0, budget).map(row => academicAttendanceSchema.parse(row.data)));
      results.push(...attempts.slice(0, budget).map(row => resultRecordSchema.parse(row.data)));
    }
    const attendance = attendanceMetrics(attendanceRecords);
    const observations = [`${attendance.absent} recorded absences among ${attendance.conducted} conducted sessions within your authorized subjects.`, `${results.filter(row => row.status === 'graded').length} graded results are recorded in this view.`, 'These are factual observations, not validated risk classifications.'];
    return facultyStudentSchema.parse({ student, subjects, attendance, attendanceRecords, results, limited, observations });
  }
  async facultyClassIntelligence(actor: Principal, classroomId: string) {
    const institutionId = await this.authorize(this.store, actor, ['faculty']);
    const roster = await this.roster(actor, classroomId), policy = (await this.intelligence().policy(actor)).policy;
    const students = new Set(roster.students.map(s => s.id));
    const attendance: z.infer<typeof academicAttendanceSchema>[] = [], assessments: z.infer<typeof assessmentRecordSchema>[] = [], results: z.infer<typeof resultRecordSchema>[] = [];
    let limited = roster.limited, scannedAttendance = 0, scannedAssessments = 0, scannedResults = 0;
    for (const subject of roster.subjects) {
      const attendanceBudget = 1000 - scannedAttendance, assessmentBudget = 1000 - scannedAssessments, resultBudget = 1000 - scannedResults;
      if (!attendanceBudget || !assessmentBudget || !resultBudget) { limited = true; break; }
      const filters = [equal('classroomId', classroomId), equal('subjectId', subject.id)];
      const [a, b, c] = await Promise.all([this.scoped('attendanceRecords', institutionId, filters, attendanceBudget + 1), this.scoped('assessments', institutionId, filters, assessmentBudget + 1), this.scoped('assessmentAttempts', institutionId, filters, resultBudget + 1)]);
      limited ||= a.length > attendanceBudget || b.length > assessmentBudget || c.length > resultBudget;
      scannedAttendance += Math.min(a.length, attendanceBudget); scannedAssessments += Math.min(b.length, assessmentBudget); scannedResults += Math.min(c.length, resultBudget);
      attendance.push(...a.slice(0, attendanceBudget).map(r => academicAttendanceSchema.parse(r.data)).filter(r => students.has(r.studentId)));
      assessments.push(...b.slice(0, assessmentBudget).map(r => assessmentRecordSchema.parse(r.data)).filter(r => ['published', 'closed'].includes(r.status)));
      results.push(...c.slice(0, resultBudget).map(r => resultRecordSchema.parse(r.data)).filter(r => students.has(r.studentId)));
    }
    const visibleResults = results.filter(r => assessments.some(a => a.id === r.assessmentId && a.subjectId === r.subjectId));
    if (new Set(visibleResults.map(r => `${r.studentId}:${r.assessmentId}`)).size !== visibleResults.length || visibleResults.some(r => assessments.find(a => a.id === r.assessmentId)?.maxScore !== r.maxScore)) throw new ApiError(409, 'EVIDENCE_CONFLICT', 'Conflicting official results require trusted reconciliation.');
    const at = new Date().toISOString();
    const weighted = (rows: typeof visibleResults) => { const graded = rows.filter(r => r.status === 'graded'), maximum = graded.reduce((n, r) => n + r.maxScore, 0); return maximum ? graded.reduce((n, r) => n + r.score, 0) / maximum * 100 : null; };
    const snapshots = roster.students.map(student => {
      const studentAttendance = attendance.filter(r => r.studentId === student.id), studentResults = visibleResults.filter(r => r.studentId === student.id), completed = new Set(studentResults.map(r => r.assessmentId)).size;
      const source = [...studentAttendance, ...studentResults, ...assessments];
      const snapshot = calculateIntelligence(academicOverviewSchema.parse({ calculatedAt: at, source: 'persisted_records', truncated: limited, attendance: attendanceMetrics(studentAttendance), attendanceRecords: studentAttendance, subjects: roster.subjects, assessments, results: studentResults, goals: [], topicMastery: [], completion: { completed, total: assessments.length, percentage: assessments.length ? completed / assessments.length * 100 : null }, evidenceIds: source.map(r => r.id), freshness: source.map(r => r.updatedAt).sort().at(-1) ?? null, missing: [] }), policy, at);
      return { id: student.id, displayName: student.displayName, attendance: snapshot.attendance.percentage, performance: weighted(studentResults), category: snapshot.category, evidenceComplete: !limited && snapshot.supportIndex !== null, signals: snapshot.signals.map(s => ({ type: s.type, subjectId: s.subjectId })), forecast: forecastRisk(snapshot, policy) };
    });
    const published = assessments.filter(a => a.status === 'published' || a.status === 'closed');
    const pendingGrades = published.reduce((n, a) => n + Math.max(0, roster.students.length - visibleResults.filter(r => r.assessmentId === a.id && r.status === 'graded').length), 0);
    return facultyClassIntelligenceSchema.parse({ measuredAt: at, classroomId, limited, pendingGrades, subjects: roster.subjects.map(subject => ({ id: subject.id, name: subject.name, attendance: attendanceMetrics(attendance.filter(a => a.subjectId === subject.id)).percentage, performance: weighted(visibleResults.filter(r => r.subjectId === subject.id)), graded: visibleResults.filter(r => r.subjectId === subject.id && r.status === 'graded').length })), students: snapshots, limitations: ['Current active roster and explicitly assigned subjects only.', 'Unrecorded expected grades include work not submitted; no zero marks are invented.', 'Support categories are demonstration heuristics, not probabilities.'] });
  }
  async notes(actor: Principal, classroomId: string, input: PageQuery) {
    const scope = await this.authorize(this.store, actor, ['faculty']); await this.classroom(this.store, actor, scope, classroomId);
    const query = pageQuerySchema.parse(input), rows = await this.scoped('academicSupportNotes', scope, [equal('classroomId', classroomId), equal('facultyId', actor.uid)], query.limit + 1, query.after), page = rows.slice(0, query.limit);
    const items: z.infer<typeof supportNoteSchema>[] = [];
    for (const row of page) {
      const note = supportNoteSchema.parse(row.data);
      const subject = await this.store.get(`subjects/${note.subjectId}`);
      if (subject?.data.institutionId === scope && subject.data.classroomId === classroomId && subject.data.status === 'active' && Array.isArray(subject.data.facultyIds) && subject.data.facultyIds.includes(actor.uid)) items.push(note);
    }
    return supportNotesPageSchema.parse({ items, nextCursor: rows.length > query.limit ? page.at(-1)?.id : null });
  }
  async saveSupportNote(actor: Principal, id: string, input: z.infer<typeof supportNoteWriteSchema>, context: WriteContext) {
    id = idSchema.parse(id);
    const command = supportNoteWriteSchema.parse(input), now = new Date().toISOString();
    return this.store.transaction(async tx => {
      const scope = await this.authorize(tx, actor, ['faculty']);
      await this.classroom(tx, actor, scope, command.value.classroomId); await this.subject(tx, actor, scope, command.value.classroomId, command.value.subjectId);
      await this.studentInClass(tx, scope, command.value.classroomId, command.value.studentId);
      const operationKey = recordKey(scope, actor.uid, command.operationId), fingerprint = recordKey(id, JSON.stringify(command));
      const operation = await tx.get(`academicOperations/${operationKey}`);
      if (operation) return this.replay(operation, fingerprint);
      const row = await tx.get(`academicSupportNotes/${id}`), previous = row ? supportNoteSchema.parse(row.data) : null;
      if (previous && (previous.institutionId !== scope || previous.facultyId !== actor.uid || previous.studentId !== command.value.studentId || previous.classroomId !== command.value.classroomId || previous.subjectId !== command.value.subjectId)) throw unavailable();
      if (previous ? command.expectedRevision !== previous.revision : command.expectedRevision !== undefined) throw conflict();
      const revision = (previous?.revision ?? -1) + 1, result = { id, revision, replayed: false };
      const value = supportNoteSchema.parse({ ...command.value, id, institutionId: scope, facultyId: actor.uid, visibility: 'author_private', synthetic: await recordSynthetic(tx, this.env, scope, previous), createdAt: previous?.createdAt ?? now, updatedAt: now, revision });
      context.signal.throwIfAborted(); tx.set(`academicSupportNotes/${id}`, value);
      tx.create(`academicOperations/${operationKey}`, { institutionId: scope, actorId: actor.uid, fingerprint, ...result, createdAt: now });
      this.audit(tx, scope, actor, operationKey, 'support_note.saved', 'academicSupportNote', id, context, now, ['observation', 'recommendedAction', 'followUpDate', 'status']);
      return result;
    });
  }
}
