import { dataGovernanceStatusSchema } from './data-governance.js';
import { providerSelectionSchema } from './ai-gateway.js';
import { z } from 'zod';

const id = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
const date = z.iso.date();
const timestamp = z.iso.datetime();
const meta = { id, institutionId: id, createdAt: timestamp, updatedAt: timestamp, synthetic: z.boolean() };
export const pageQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  after: id.optional(), search: z.string().trim().max(80).default(''),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;
export const subjectRecordSchema = z.strictObject({
  ...meta, name: z.string().min(1).max(100), code: z.string().max(30), classroomId: id,
  definitionId: id.optional(), facultyIds: z.array(id).max(30), status: z.enum(['active', 'archived']),
  departmentId: id.optional(), revision: z.number().int().nonnegative().optional(),
});
export const academicAttendanceSchema = z.strictObject({
  ...meta, studentId: id, classroomId: id, subjectId: id, date,
  status: z.enum(['present', 'absent', 'excused']), recordedBy: id,
  sessionId: id.optional(), revision: z.number().int().nonnegative().optional(),
});
export const assessmentRecordSchema = z.strictObject({
  ...meta, classroomId: id, subjectId: id, title: z.string().min(1).max(160),
  dueAt: timestamp, maxScore: z.number().positive().max(10000),
  status: z.enum(['draft', 'published', 'closed', 'archived']),
  createdBy: id.nullable().default(null), revision: z.number().int().nonnegative().default(0),
});
export const resultRecordSchema = z.strictObject({
  ...meta, studentId: id, classroomId: id, assessmentId: id, subjectId: id,
  score: z.number().min(0), maxScore: z.number().positive(),
  status: z.enum(['submitted', 'graded']), gradedBy: id.nullable(), feedback: z.string().max(1000).optional(),
  revision: z.number().int().nonnegative().default(0),
}).refine(value => value.score <= value.maxScore, 'Score exceeds maximum marks');
export const goalInputSchema = z.strictObject({
  title: z.string().trim().min(2).max(160), kind: z.enum(['attendance', 'subject', 'study']),
  subjectId: id.nullable().default(null), target: z.number().positive().max(10000),
  progress: z.number().nonnegative().max(10000).default(0),
  targetDate: date.nullable().default(null), status: z.enum(['active', 'completed', 'archived']).default('active'),
}).refine(value => value.progress <= value.target, 'Progress exceeds target')
  .refine(value => value.kind !== 'attendance' || value.target <= 100, 'Attendance target cannot exceed 100%')
  .refine(value => value.kind !== 'subject' || value.subjectId !== null, 'Select an enrolled subject');
export const goalRecordSchema = z.object({ ...meta, studentId: id, revision: z.number().int().nonnegative(), ...goalInputSchema.shape });
export type GoalInput = z.infer<typeof goalInputSchema>;
export type AttendanceRecord = z.infer<typeof academicAttendanceSchema>;
export type ResultRecord = z.infer<typeof resultRecordSchema>;
export const mutationContextSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative().optional() });
export const goalWriteSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative().optional(), goal: goalInputSchema });
export const attendanceWriteSchema = z.strictObject({
  operationId: z.uuid(), classroomId: id, subjectId: id, date, session: z.string().trim().min(1).max(40).regex(/^[a-zA-Z0-9_-]+$/),
  expectedRevision: z.number().int().nonnegative().optional(), reason: z.string().trim().min(5).max(240).optional(),
  records: z.array(z.strictObject({ studentId: id, status: z.enum(['present', 'absent']) })).min(1).max(100),
}).refine(value => new Set(value.records.map(record => record.studentId)).size === value.records.length, 'Duplicate student in session')
  .refine(value => value.expectedRevision === undefined || !!value.reason, 'Corrections require a reason');
export type AttendanceWrite = z.infer<typeof attendanceWriteSchema>;
export const attendanceSessionSchema = z.strictObject({
  ...meta, classroomId: id, subjectId: id, date, session: z.string(), recordedBy: id,
  revision: z.number().int().nonnegative(), records: attendanceWriteSchema.shape.records,
});
export const attendanceStatsSchema = z.object({
  present: z.number().int().nonnegative(), absent: z.number().int().nonnegative(), excused: z.number().int().nonnegative(),
  conducted: z.number().int().nonnegative(), percentage: z.number().min(0).max(100).nullable(),
});
export function attendanceMetrics(records: readonly Pick<AttendanceRecord, 'status'>[]) {
  const present = records.filter(record => record.status === 'present').length;
  const absent = records.filter(record => record.status === 'absent').length;
  const excused = records.length - present - absent;
  const conducted = present + absent;
  return { present, absent, excused, conducted, percentage: conducted ? present / conducted * 100 : null };
}
export const recoveryInputSchema = z.strictObject({
  attended: z.number().int().nonnegative().max(1000000), conducted: z.number().int().nonnegative().max(1000000),
  target: z.number().positive().max(100), remaining: z.number().int().nonnegative().max(1000000).nullable(),
  commitment: z.number().min(0).max(100),
}).refine(value => value.attended <= value.conducted, 'Attended classes cannot exceed conducted classes');
export function recoverAttendance(input: z.input<typeof recoveryInputSchema>) {
  const { attended, conducted, target, remaining, commitment } = recoveryInputSchema.parse(input);
  const deficit = target * conducted - 100 * attended;
  const requiredConsecutive = conducted === 0 ? 1 : deficit <= 0 ? 0 : target === 100 ? null : Math.ceil(deficit / (100 - target));
  const projectedPresent = remaining === null ? null : Math.floor(remaining * commitment / 100);
  const projected = projectedPresent === null || remaining === null || conducted + remaining === 0 ? null : (attended + projectedPresent) / (conducted + remaining) * 100;
  const maximum = remaining === null || conducted + remaining === 0 ? null : (attended + remaining) / (conducted + remaining) * 100;
  return { requiredConsecutive, projected, maximum, impossible: requiredConsecutive === null || (remaining !== null && requiredConsecutive > remaining) || (maximum !== null && maximum + 1e-9 < target), scheduleKnown: remaining !== null };
}
export const academicOverviewSchema = z.object({
  calculatedAt: timestamp, source: z.literal('persisted_records'), truncated: z.boolean(),
  attendance: attendanceStatsSchema, attendanceRecords: z.array(academicAttendanceSchema).max(1000),
  subjects: z.array(subjectRecordSchema).max(100), assessments: z.array(assessmentRecordSchema).max(1000),
  results: z.array(resultRecordSchema).max(1000), goals: z.array(goalRecordSchema).max(101),
  faculty: z.array(z.object({ id, displayName: z.string() })).max(100).default([]),
  topicMastery: z.array(z.object({ topicId: id, title: z.string(), subjectId: id, percentage: z.number().min(0).max(100).nullable(), evidenceIds: z.array(id).max(50), status: z.string() })).max(100).default([]),
  completion: z.object({ completed: z.number().int().nonnegative(), total: z.number().int().nonnegative(), percentage: z.number().nullable() }),
  evidenceIds: z.array(id).max(3000), freshness: timestamp.nullable(), missing: z.array(z.string()),
});
export type AcademicOverview = z.infer<typeof academicOverviewSchema>;
export const classroomDirectorySchema = z.object({
  items: z.array(z.object({ id, name: z.string(), departmentId: id, facultyIds: z.array(id), status: z.string() })),
  nextCursor: id.nullable(),
});
export const rosterSchema = z.object({
  classroomId: id, subjects: z.array(subjectRecordSchema),
  students: z.array(z.object({ id, displayName: z.string() })), limited: z.boolean(),
});
export const sessionPageSchema = z.object({ items: z.array(attendanceSessionSchema), nextCursor: id.nullable() });
export const auditEventSchema = z.object({
  id, actorId: z.string().min(1).max(128), institutionId: id, action: z.string(), targetType: z.string(), targetId: id,
  createdAt: timestamp, requestId: z.string().nullable(), result: z.string(), fields: z.array(z.string()),
  actorName: z.string().nullable().default(null), entityDescription: z.string().nullable().default(null),
});
export const auditQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20), after: z.string().max(512).optional(), search: z.string().trim().max(80).default(''),
  actor: z.string().trim().min(1).max(128).optional(), action: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_.-]+$/).optional(), from: timestamp.optional(), to: timestamp.optional(),
}).refine(value => !value.from || !value.to || value.from <= value.to, 'Start must precede end');
export const auditPageSchema = z.object({ items: z.array(auditEventSchema), nextCursor: z.string().max(512).nullable() });
export const institutionOverviewSchema = z.object({
  measuredAt: timestamp, activeStudents: z.number().int().nonnegative(), faculty: z.number().int().nonnegative(),
  departments: z.number().int().nonnegative(), classrooms: z.number().int().nonnegative(), subjects: z.number().int().nonnegative(),
  attendance: attendanceStatsSchema, assessments: z.number().int().nonnegative(), gradedResults: z.number().int().nonnegative(),
  configured: z.object({ firebaseMode: z.enum(['emulator', 'production']), aiProvider: providerSelectionSchema, version: z.string() }),
  limitations: z.array(z.string()),
});
export const writeResultSchema = z.object({ id, revision: z.number().int().nonnegative(), replayed: z.boolean() });
export const assessmentWriteSchema = z.strictObject({
  operationId: z.uuid(), expectedRevision: z.number().int().nonnegative().optional(),
  assessment: z.strictObject({ classroomId: id, subjectId: id, title: z.string().trim().min(2).max(160), dueAt: timestamp, maxScore: z.number().positive().max(10000), status: z.enum(['draft', 'published', 'closed']) }),
});
export const marksWriteSchema = z.strictObject({
  operationId: z.uuid(), assessmentId: id, reason: z.string().trim().min(5).max(240).optional(),
  records: z.array(z.strictObject({ studentId: id, score: z.number().nonnegative(), feedback: z.string().trim().max(1000), expectedRevision: z.number().int().nonnegative().optional() })).min(1).max(100),
}).refine(value => new Set(value.records.map(record => record.studentId)).size === value.records.length, 'Duplicate student result');
export const facultyAssessmentsSchema = z.object({ assessments: z.array(assessmentRecordSchema), results: z.array(resultRecordSchema), limited: z.boolean() });
const configurationState = z.enum(['active', 'archived']);
const codeSchema = z.string().trim().min(2).max(30).regex(/^[a-zA-Z0-9_-]+$/).transform(value => value.toUpperCase());
export const departmentInputSchema = z.strictObject({ name: z.string().trim().min(2).max(100), code: codeSchema, status: configurationState });
export const institutionSettingsSchema = z.object({ id, name: z.string(), status: z.literal('active'), revision: z.number().int().nonnegative(), governance: dataGovernanceStatusSchema.optional() });
export const institutionSettingsWriteSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative(), name: z.string().trim().min(2).max(100) });
export const classroomInputSchema = z.strictObject({ name: z.string().trim().min(2).max(100), departmentId: id, academicYear: z.string().trim().min(2).max(20), semester: z.string().trim().max(30).optional(), section: z.string().trim().min(1).max(30), facultyIds: z.array(id).max(30), status: configurationState });
export const subjectInputSchema = z.strictObject({ name: z.string().trim().min(2).max(100), code: codeSchema, classroomId: id, departmentId: id, facultyIds: z.array(id).max(30), status: configurationState });
export const departmentWriteSchema = z.strictObject({ ...mutationContextSchema.shape, value: departmentInputSchema });
export const classroomWriteSchema = z.strictObject({ ...mutationContextSchema.shape, value: classroomInputSchema });
export const subjectWriteSchema = z.strictObject({ ...mutationContextSchema.shape, value: subjectInputSchema });
export const enrollmentWriteSchema = z.strictObject({ ...mutationContextSchema.shape, classroomId: id, studentId: id, status: z.enum(['active', 'completed', 'withdrawn']) });
export const configurationPageSchema = z.object({ items: z.array(z.object({ ...meta, name: z.string(), status: configurationState, revision: z.number().int().nonnegative().default(0), departmentName: z.string().optional(), classroomName: z.string().optional(), teacherNames: z.array(z.string()).optional(), definitionId: id.optional(), code: z.string().optional(), departmentId: id.optional(), classroomId: id.optional(), facultyIds: z.array(id).optional(), academicYear: z.string().optional(), semester: z.string().optional(), section: z.string().optional() })), nextCursor: id.nullable() });
export const userDirectoryQuerySchema = pageQuerySchema.extend({ role: z.enum(['student', 'faculty', 'administrator']).optional(), status: z.enum(['active', 'suspended']).optional(), departmentId: id.optional(), classroomId: id.optional() });
export const userDirectorySchema = z.object({ items: z.array(z.object({ id, displayName: z.string(), role: z.enum(['student', 'faculty', 'administrator']), status: z.enum(['active', 'suspended']), email: z.email().nullable().optional(), institutionIdentifier: z.string().optional(), departmentId: id.optional(), departmentName: z.string().optional(), classroomNames: z.array(z.string()).optional(), teachingAssignments: z.array(z.string()).optional(), relationshipsLimited: z.boolean().optional(), onboarding: z.enum(['setup_required', 'ready']).optional(), passwordChangeRequired: z.boolean().optional() })), nextCursor: id.nullable() });
export const enrollmentPageSchema = z.object({ items: z.array(z.object({ id, studentId: id, studentName: z.string().optional(), classroomId: id, status: z.enum(['active', 'completed', 'withdrawn']), revision: z.number().int().nonnegative().default(0) })), nextCursor: id.nullable() });
export const supportNoteInputSchema = z.strictObject({ classroomId: id, subjectId: id, studentId: id, observation: z.string().trim().min(5).max(1000), recommendedAction: z.string().trim().min(3).max(1000), followUpDate: date.nullable(), status: z.enum(['open', 'follow_up', 'resolved']) });
export const supportNoteWriteSchema = z.strictObject({ ...mutationContextSchema.shape, value: supportNoteInputSchema });
export const supportNoteSchema = z.object({ ...meta, ...supportNoteInputSchema.shape, facultyId: id, visibility: z.literal('author_private'), revision: z.number().int().nonnegative() });
export const supportNotesPageSchema = z.object({ items: z.array(supportNoteSchema), nextCursor: id.nullable() });
export const facultyStudentSchema = z.object({ student: z.object({ id, displayName: z.string() }), subjects: z.array(subjectRecordSchema), attendance: attendanceStatsSchema, attendanceRecords: z.array(academicAttendanceSchema), results: z.array(resultRecordSchema), limited: z.boolean(), observations: z.array(z.string()) });

export const administrativeDirectoryQuerySchema = pageQuerySchema.extend({ departmentId: id.optional(), classroomId: id.optional(), status: configurationState.optional() });
export const teachingAssignmentSchema = z.strictObject({ operationId: z.uuid(), classroomId: id, subjectId: id, facultyId: id, assigned: z.boolean(), expectedClassroomRevision: z.number().int().nonnegative(), expectedSubjectRevision: z.number().int().nonnegative() });

export const offeringWriteSchema = z.strictObject({ operationId: z.uuid(), classroomId: id, expectedRevision: z.number().int().nonnegative() });
export const adminDeleteSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative(), confirmation: z.string().min(1).max(254) });
export const adminDeleteResultSchema = z.object({ id, state: z.literal('deleted'), replayed: z.boolean() });
