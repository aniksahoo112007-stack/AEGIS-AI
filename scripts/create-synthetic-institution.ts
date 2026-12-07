import { parseArgs } from 'node:util';
import { z } from 'zod';
import { idSchema } from '@aegis/shared';
import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';
import { FirestoreAcademicStore } from '../backend/src/repositories/academic-store.js';
import { createSyntheticInstitution } from '../backend/src/services/institution-governance.js';
// OPERATOR ONLY. Merely adding this script performs no cloud action.
const { values } = parseArgs({ options: { uid: { type: 'string' }, institution: { type: 'string' }, name: { type: 'string' }, project: { type: 'string' }, operator: { type: 'string' }, approval: { type: 'string' }, confirm: { type: 'string' } } });
const command = z.strictObject({ uid: idSchema, institution: idSchema, name: z.string().trim().min(2).max(100), project: z.string(), operator: z.string().min(3).max(100), approval: z.string().min(3).max(160), confirm: z.literal('CREATE_ISOLATED_FICTIONAL_INSTITUTION') }).parse(values);
const env = parseEnv(process.env);
if (command.project !== env.FIREBASE_PROJECT_ID) throw new Error('Explicit project confirmation does not match configured Firebase.');
const { auth, db, verifyCredentials } = firebaseServices(env);
try {
  await verifyCredentials();
  const identity = await auth.getUser(command.uid);
  if (!identity.emailVerified || identity.disabled || !identity.email || !identity.providerData.some(provider => provider.providerId === 'password') || identity.customClaims?.role && identity.customClaims.role !== 'administrator' || identity.customClaims?.institutionId && identity.customClaims.institutionId !== command.institution) throw new Error('Use a NEW enabled, genuinely verified email/password test identity with no other institution.');
  await createSyntheticInstitution(new FirestoreAcademicStore(db), env, { institutionId: command.institution, name: command.name, ownerId: command.uid, ownerEmail: identity.email, operator: command.operator, operatorApproval: command.approval });
  await auth.setCustomUserClaims(command.uid, { ...identity.customClaims, role: 'administrator', institutionId: command.institution });
  await auth.revokeRefreshTokens(command.uid);
  console.log('Isolated fictional institution saved. Sign in freshly; no academic evidence, passwords or emails were generated. Exact interrupted command may be resumed.');
} finally { await db.terminate(); }
