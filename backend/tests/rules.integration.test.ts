import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
let environment: RulesTestEnvironment;
const uid = `test-rules-${randomUUID()}`;
const foreign = `${uid}-foreign`;
beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Use npm run test:integration with Firestore emulator.');
  const host = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  if (!['127.0.0.1', 'localhost'].includes(host[0] ?? '') || !/^\d+$/.test(host[1] ?? '') || !(process.env.FIREBASE_PROJECT_ID ?? 'demo-aegis-ai').startsWith('demo-')) throw new Error('Integration rules tests require a local demo emulator.');
  environment = await initializeTestEnvironment({ projectId: process.env.FIREBASE_PROJECT_ID ?? 'demo-aegis-ai', firestore: { host: host[0], port: Number(host[1]), rules: await readFile(new URL('../../firebase/firestore.rules', import.meta.url), 'utf8') } });
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', uid), { id: uid, institutionId: 'test-institution', role: 'student', status: 'active' });
    await setDoc(doc(db, 'users', foreign), { id: foreign, institutionId: 'other-institution', role: 'student', status: 'active' });
    await setDoc(doc(db, 'digitalTwins', uid), { studentId: uid, institutionId: 'test-institution' });
  });
});
afterAll(async () => {
  if (!environment) return;
  await environment.withSecurityRulesDisabled(async context => { const db = context.firestore(); for (const [collection, id] of [['users', uid], ['users', foreign], ['digitalTwins', uid]]) await deleteDoc(doc(db, collection!, id!)); });
  await environment.cleanup();
});
describe('client database boundary', () => {
  it('denies a stale direct profile session after a trusted password/account action', async () => {
    await environment.withSecurityRulesDisabled(async context => { await updateDoc(doc(context.firestore(), 'users', uid), { sessionAfter: Math.floor(Date.now() / 1000) + 60 }); });
    try { await assertFails(getDoc(doc(environment.authenticatedContext(uid, { role: 'student', institutionId: 'test-institution' }).firestore(), 'users', uid))); }
    finally { await environment.withSecurityRulesDisabled(async context => { await updateDoc(doc(context.firestore(), 'users', uid), { sessionAfter: 0 }); }); }
  });
  it('denies Phase 02 goals, attendance, history and operation ledger writes for every client role', async () => {
    for (const role of ['student', 'faculty', 'administrator']) {
      const db = environment.authenticatedContext(uid, { role, institutionId: 'test-institution' }).firestore();
      for (const collection of ['personalGoals', 'attendanceSessions', 'attendanceRecords', 'attendanceRevisions', 'academicOperations', 'academicUniqueCodes', 'assessmentResultRevisions', 'academicSupportNotes', 'academicIntelligence', 'intelligenceHistory', 'intelligenceOperations', 'academicEvidenceRevisions', 'academicEvidenceScopes', 'supportPolicies', 'supportPolicyRevisions', 'accountProvisioning', 'accountIdentifiers', 'accountPasswordOperations', 'accountSetupLocks', 'accountLifecycleOperations', 'accountDeletionOperations', 'accountLifecycleLocks', 'accountEmailOperations', 'accountEmailLimits']) {
        await assertFails(setDoc(doc(db, collection, uid), { institutionId: 'test-institution', studentId: uid }));
        await assertFails(getDoc(doc(db, collection, uid)));
      }
    }
  });
  it('allows only an active user’s own profile with matching claims', async () => { const db = environment.authenticatedContext(uid, { role: 'student', institutionId: 'test-institution' }).firestore(); await assertSucceeds(getDoc(doc(db, 'users', uid))); await assertFails(getDoc(doc(db, 'users', foreign))); });
  it('denies anonymous and stale-role reads', async () => { await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), 'users', uid))); await assertFails(getDoc(doc(environment.authenticatedContext(uid, { role: 'administrator', institutionId: 'test-institution' }).firestore(), 'users', uid))); });
  it('denies a stored profile whose id does not match its document owner', async () => {
    await environment.withSecurityRulesDisabled(async context => { await updateDoc(doc(context.firestore(), 'users', uid), { id: foreign }); });
    try { await assertFails(getDoc(doc(environment.authenticatedContext(uid, { role: 'student', institutionId: 'test-institution' }).firestore(), 'users', uid))); }
    finally { await environment.withSecurityRulesDisabled(async context => { await updateDoc(doc(context.firestore(), 'users', uid), { id: uid }); }); }
  });
  it('prevents client role changes and academic writes', async () => { const db = environment.authenticatedContext(uid, { role: 'student', institutionId: 'test-institution' }).firestore(); await assertFails(updateDoc(doc(db, 'users', uid), { role: 'administrator' })); await assertFails(setDoc(doc(db, 'assessmentAttempts', uid), { score: 100 })); await assertFails(setDoc(doc(db, 'auditLogs', uid), { action: 'forged' })); });
  it('keeps academic records behind the server even for an administrator', async () => { const db = environment.authenticatedContext(uid, { role: 'administrator', institutionId: 'test-institution' }).firestore(); await assertFails(getDoc(doc(db, 'digitalTwins', uid))); await assertFails(setDoc(doc(db, 'users', 'arbitrary'), { role: 'administrator' })); });
});
