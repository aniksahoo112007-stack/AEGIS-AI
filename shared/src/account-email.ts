import { z } from 'zod';
export const accountEmailKindSchema = z.enum(['welcome','verification','password_reset','security_notice']);
export const accountEmailRequestSchema = z.strictObject({ operationId: z.uuid(), kind: accountEmailKindSchema });
export const accountEmailResultSchema = z.object({ state: z.enum(['accepted','unknown','not_sent','local_action']), delivery: z.enum(['unconfirmed','not_sent','local_simulation']), message: z.string(), retryAfterMs: z.number().nonnegative().default(0), localUrl: z.url().optional() });
export const accountEmailCapabilitySchema = z.object({ enabled: z.boolean(), mode: z.enum(['emulator','production']), message: z.string() });
