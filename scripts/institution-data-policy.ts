import { parseArgs } from 'node:util';
import { z } from 'zod';
import { idSchema } from '@aegis/shared';
import { parseEnv } from '../backend/src/config/env.js';
import { firebaseServices } from '../backend/src/config/firebase.js';
import { FirestoreAcademicStore } from '../backend/src/repositories/academic-store.js';
import { applyOperatorPolicy } from '../backend/src/services/institution-governance.js';
// Trusted operator/IAM action; this is never exposed by an administrator HTTP route.
const { values } = parseArgs({ options: { institution: { type: 'string' }, project: { type: 'string' }, operator: { type: 'string' }, approval: { type: 'string' }, 'institutional-approval': { type: 'string' }, revision: { type: 'string' }, mode: { type: 'string' }, confirm: { type: 'string' } } });
const command = z.strictObject({ institution: idSchema, project: z.string(), operator: z.string().min(3).max(100), approval: z.string().min(3).max(160), 'institutional-approval': z.string().min(3).max(160).optional(), revision: z.coerce.number().int().nonnegative(), mode: z.enum(['approved', 'protected']), confirm: z.literal('APPLY_REVIEWED_INSTITUTION_POLICY') }).parse(values);
const env = parseEnv(process.env);
if (command.project !== env.FIREBASE_PROJECT_ID) throw new Error('Explicit project confirmation does not match configured Firebase.');
const { db, verifyCredentials } = firebaseServices(env);
try {
  await verifyCredentials();
  await applyOperatorPolicy(new FirestoreAcademicStore(db), env, { institutionId: command.institution, externalAI: command.mode === 'approved', expectedRevision: command.revision, operator: command.operator, operatorApproval: command.approval, institutionalApproval: command['institutional-approval'] ?? null });
  console.log('Reviewed institution policy saved and audited. No existing record classification changed. Refresh Institution Settings and AI readiness.');
} finally { await db.terminate(); }
