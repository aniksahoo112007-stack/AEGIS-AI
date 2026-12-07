import { z } from 'zod';
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export const institutionDataPolicySchema = z.strictObject({
  institutionId: id, classification: z.enum(['synthetic_demo', 'institutional']), externalAI: z.boolean(), revision: z.number().int().positive(),
  operator: z.string().min(3).max(100), operatorApproval: z.string().min(3).max(160), institutionalApproval: z.string().min(3).max(160).nullable(), updatedAt: z.iso.datetime(),
});
export const dataGovernanceStatusSchema = z.object({
  classification: z.enum(['synthetic_demo', 'institutional']), mode: z.enum(['protected', 'synthetic_demo', 'institutional_approved']), revision: z.number().int().nonnegative(),
  externalAIEligible: z.boolean(), globalPolicy: z.enum(['synthetic_only', 'institutional_approved']), blockers: z.array(z.string().max(300)).max(10), updatedAt: z.iso.datetime().nullable(),
});
export const governanceReviewSchema = z.strictObject({ operationId: z.uuid(), expectedRevision: z.number().int().nonnegative(), requestedMode: z.enum(['synthetic_demo', 'institutional_approved', 'protected']) });
export const governanceReviewResultSchema = z.object({ state: z.enum(['review_requested', 'blocked']), message: z.string(), revision: z.number().int().nonnegative() });
export type DataGovernanceStatus = z.infer<typeof dataGovernanceStatusSchema>;
