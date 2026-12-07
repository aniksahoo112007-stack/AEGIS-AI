import { recordSynthetic } from '../backend/src/services/institution-governance.js';
import { FirestoreAcademicStore } from '../backend/src/repositories/academic-store.js';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { idSchema, userSchema } from '@aegis/shared';
import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';

// Trusted operator CLI only. No credential arguments, web role grants or demo data.
const { values } = parseArgs({ options: { uid: { type: 'string' }, institution: { type: 'string' }, name: { type: 'string' }, project: { type: 'string' }, operator: { type: 'string' }, confirm: { type: 'string' } } });
const command = z.strictObject({ uid: idSchema, institution: idSchema, name: z.string().trim().min(2).max(100), project: z.string(), operator: z.string().trim().min(3).max(100), confirm: z.literal('BOOTSTRAP') }).parse(values);
const env = parseEnv(process.env);
if (command.project !== env.FIREBASE_PROJECT_ID) throw new Error('Explicit project confirmation does not match the configured project.');
const { auth, db, verifyCredentials } = firebaseServices(env); await verifyCredentials();
try {
  const account = await auth.getUser(command.uid);
  if (!account.emailVerified || account.disabled || !account.email) throw new Error('Use an explicitly authorized, enabled, genuinely email-verified identity.');
  if (account.customClaims?.role && !['student', 'administrator'].includes(String(account.customClaims.role))) throw new Error('Existing identity role requires trusted reconciliation.');
  if (account.customClaims?.institutionId && account.customClaims.institutionId !== command.institution) throw new Error('Identity already belongs to another institution.');
  const institution = db.doc(`institutions/${command.institution}`), profile = db.doc(`users/${command.uid}`), key = createHash('sha256').update(`bootstrap:${command.project}:${command.institution}:${command.uid}`).digest('hex'), audit = db.doc(`auditLogs/${key}`);
  await db.runTransaction(async tx => {
    const [i, p, a] = await Promise.all([tx.get(institution), tx.get(profile), tx.get(audit)]);
    if (i.exists && (i.data()?.id !== command.institution || i.data()?.ownerId !== command.uid || i.data()?.status !== 'active')) throw new Error('Institution ownership conflicts; existing institution preserved.');
    const previous = p.exists ? userSchema.parse(p.data()) : null;
    if (previous && previous.id !== command.uid || previous?.passwordChangeRequired || previous?.status === 'suspended' || previous?.institutionId && previous.institutionId !== command.institution || previous && !['student','administrator'].includes(previous.role)) throw new Error('Existing profile requires trusted reconciliation.');
    const now = new Date().toISOString(), synthetic = await recordSynthetic(new FirestoreAcademicStore(db), env, command.institution);
    if (!i.exists) tx.create(institution, { id: command.institution, name: command.name, ownerId: command.uid, status: 'active', synthetic, createdAt: now, updatedAt: now });
    tx.set(profile, userSchema.parse({ id: command.uid, email: account.email, displayName: account.displayName ?? 'Institution administrator', academicGoal: '', theme: 'light', synthetic, createdAt: now, ...previous, role: 'administrator', institutionId: command.institution, status: 'active', updatedAt: now }));
    if (!a.exists) tx.create(audit, { institutionId: command.institution, actorId: command.operator, action: 'institution.bootstrapped', targetType: 'institution', targetId: command.institution, result: 'success', createdAt: now, fields: ['ownerId'] });
  });
  await auth.setCustomUserClaims(command.uid, { ...account.customClaims, role: 'administrator', institutionId: command.institution });
  await auth.revokeRefreshTokens(command.uid);
  console.log('Institution ownership and administrator access saved. Sign in again. No academic or demo records were created.');
} finally { await db.terminate(); }
