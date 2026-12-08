import { z } from 'zod';
import type { ServiceAccount } from 'firebase-admin/app';

const serviceAccountSchema = z.object({
  type: z.literal('service_account'), project_id: z.string().min(1), client_email: z.email(),
  private_key: z.string().min(1),
});
/** A raw JSON secret in a server-only environment variable; never a file in source. */
export function parseServiceAccount(value: string, projectId: string): ServiceAccount {
  const decoded: unknown = (() => { try { return JSON.parse(value); } catch { return null; } })();
  const parsed = serviceAccountSchema.safeParse(decoded);
  if (!parsed.success || parsed.data.project_id !== projectId) throw new Error('Firebase server credential configuration is invalid or belongs to another project.');
  const privateKey = parsed.data.private_key.replace(/\\n/g, '\n');
  if (!privateKey.startsWith('-----BEGIN PRIVATE KEY-----\n') || !privateKey.trimEnd().endsWith('\n-----END PRIVATE KEY-----')) throw new Error('Firebase server credential key encoding is invalid.');
  return { projectId: parsed.data.project_id, clientEmail: parsed.data.client_email, privateKey };
}
