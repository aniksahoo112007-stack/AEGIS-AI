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
  environment = await initializeTestEnvironment({ projectId: 'demo-aegis-ai', firestore: { host: '127.0.0.1', port: 8080, rules: await readFile(new URL('../../firebase/firestore.rules', import.meta.url), 'utf8') } });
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
