import { z } from 'zod';
// Safe deletion diagnostics only: no student responses, notes, credentials or model output.
export const deletionDependencySchema = z.object({
  category: z.string().min(1).max(80), kind: z.enum(['relationship','history']),
  count: z.number().int().min(1).max(1000), countExact: z.boolean(),
  names: z.array(z.string().max(100)).max(5), action: z.string().max(240),
});
export const deletionDetailsSchema = z.object({ recoveryRequired: z.boolean(), dependencies: z.array(deletionDependencySchema).max(60) });
export type DeletionDetails = z.infer<typeof deletionDetailsSchema>;
