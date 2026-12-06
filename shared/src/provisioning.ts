import { z } from 'zod';
import { passwordValueSchema } from './account-security.js';
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const identity = {
  operationId: z.uuid(), displayName: z.string().trim().min(2).max(80), email: z.email().max(254).transform(value => value.toLowerCase()),
  identifier: z.string().trim().min(2).max(40).regex(/^[a-zA-Z0-9_-]+$/).transform(value => value.toUpperCase()), departmentId: id,
};
const student = z.strictObject({ ...identity, role: z.literal('student'), classroomId: id });
const faculty = z.strictObject({ ...identity, role: z.literal('faculty'), classroomIds: z.array(id).max(10).refine(v => new Set(v).size === v.length), subjectIds: z.array(id).max(30).refine(v => new Set(v).size === v.length) });
export const accountProvisionSchema = z.discriminatedUnion('role', [student, faculty]);
// Credential-bearing submission is NEVER the persisted immutable request.
export const accountProvisionSubmissionSchema = z.discriminatedUnion('role', [student.extend({ temporaryPassword: passwordValueSchema }), faculty.extend({ temporaryPassword: passwordValueSchema })]);
export type AccountProvision = z.infer<typeof accountProvisionSchema>;
export const accountProvisionResultSchema = z.object({
  operationId: z.uuid(), uid: id, role: z.enum(['student', 'faculty']), displayName: z.string(), email: z.email(), identifier: z.string(),
  state: z.enum(['reserved', 'identity_created', 'profile_staged', 'claims_applied', 'completed', 'needs_repair', 'conflict']),
  attempts: z.number().int().min(1).max(3), mode: z.enum(['emulator', 'production']), error: z.string().nullable(), nextAction: z.string(),
  canResume: z.boolean().default(false),
  createdAt: z.string(), updatedAt: z.string(), request: accountProvisionSchema,
});
export const localOnboardingSchema = z.object({ mode: z.literal('emulator'), url: z.url(), message: z.string() });
export type AccountProvisionResult = z.infer<typeof accountProvisionResultSchema>;
