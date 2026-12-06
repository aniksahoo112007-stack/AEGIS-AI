import { z } from 'zod';
export const passwordValueSchema = z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/).regex(/[^a-zA-Z0-9\s]/);
export const passwordChangeSchema = z.strictObject({ operationId: z.uuid(), currentPassword: z.string().min(1).max(4096), newPassword: passwordValueSchema }).refine(v => v.currentPassword !== v.newPassword, 'Choose a new personal password.');
export const accountSetupStatusSchema = z.object({ required: z.boolean(), operationId: z.uuid().nullable(), state: z.enum(['idle','prepared','dispatched','awaiting_confirmation','completed']), message: z.string(), reauthenticate: z.boolean() });
export const accountCredentialReplacementSchema = z.strictObject({ operationId: z.uuid(), temporaryPassword: passwordValueSchema });
export const accountStatusWriteSchema = z.strictObject({ operationId: z.uuid(), status: z.enum(['active','suspended']) });
export const accountManagementResultSchema = z.object({ state: z.literal('completed'), uid: z.string(), status: z.enum(['active','suspended']), replayed: z.boolean(), message: z.string() });
export const accountPasswordPolicySchema = z.object({ minimumLength: z.number().int().min(12).max(128), maximumLength: z.literal(128), uppercase: z.literal(true), lowercase: z.literal(true), number: z.literal(true), symbol: z.literal(true) });
export function generateTemporaryPassword(minimumLength = 28) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const length = Math.max(28, z.number().int().min(12).max(128).parse(minimumLength));
  return 'aA7!' + [...crypto.getRandomValues(new Uint8Array(length - 4))].map(byte => alphabet[byte & 63]).join('');
}
