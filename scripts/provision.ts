import { recordSynthetic } from '../backend/src/services/institution-governance.js';
import { FirestoreAcademicStore } from '../backend/src/repositories/academic-store.js';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { roleSchema, idSchema, userSchema } from '@aegis/shared';
import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';

const { values } = parseArgs({ options: { uid: { type: 'string' }, role: { type: 'string' }, institution: { type: 'string' }, operator: { type: 'string' } } });
const args = z.object({ uid: idSchema, role: roleSchema, institution: idSchema, operator: z.string().min(3).max(100) }).parse(values);
const env = parseEnv(process.env);
const { auth, db } = firebaseServices(env);
// Operator runs this trusted CLI with IAM credentials; there is no web role-assignment endpoint.
const account = await auth.getUser(args.uid);
if (!account.emailVerified || account.disabled) throw new Error('Provisioning requires an active, verified account.');
const institution = await db.collection('institutions').doc(args.institution).get();
if (!institution.exists || institution.data()?.status !== 'active') throw new Error('Create and verify the institution through a trusted data administration process first.');
const ref = db.collection('users').doc(args.uid);
await db.runTransaction(async tx => {
  const snap = await tx.get(ref);
  const source = new FirestoreAcademicStore(db);
  const synthetic = await recordSynthetic(source, env, args.institution, snap.exists ? snap.data() : null);
  const now = new Date().toISOString();
  const previous = snap.exists ? userSchema.parse(snap.data()) : null;
  const profile = userSchema.parse({
    id: args.uid, email: account.email ?? null, displayName: account.displayName?.slice(0, 80) || 'AEGIS member',
    academicGoal: '', theme: 'light', createdAt: now, synthetic, ...previous,
    role: args.role, institutionId: args.institution, status: 'active', updatedAt: now,
  });
  tx.set(ref, profile);
  tx.create(db.collection('auditLogs').doc(), { action: 'access.provisioned', actorId: args.operator, targetId: args.uid, institutionId: args.institution, role: args.role, createdAt: now });
});
// DB/claims mismatch fails closed if this step fails. Rerun the CLI to repair.
await auth.setCustomUserClaims(args.uid, { ...account.customClaims, role: args.role, institutionId: args.institution });
await auth.revokeRefreshTokens(args.uid);
console.log('Access provisioned and sessions revoked. The user must sign in again.');
await db.terminate();
