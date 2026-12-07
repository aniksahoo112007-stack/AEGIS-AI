import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodedToken } from './fixtures.js';
import { userSchema, type Classroom, type UserProfile } from '@aegis/shared';
import { parseEnv } from '../src/config/env.js';
import { firebaseServices } from '../src/config/firebase.js';
import { FirestoreUserRepository } from '../src/repositories/users.js';
import { FirestoreAcademicRepository } from '../src/repositories/academics.js';
import type { Principal } from '../src/middleware/auth.js';
import { createApp } from '../src/app.js';
import request from 'supertest';
const env = parseEnv({ ...process.env, NODE_ENV: 'test', FIREBASE_MODE: 'emulator', FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-aegis-ai' });
if (!env.FIRESTORE_EMULATOR_HOST || !env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Integration tests require both emulators.');
const { db, auth } = firebaseServices(env);
const prefix = `test-${randomUUID()}`;
const institutionA = `${prefix}-a`, institutionB = `${prefix}-b`;
const student = `${prefix}-student`, faculty = `${prefix}-faculty`;
const written: string[] = [];
const now = new Date().toISOString();
const base = { createdAt: now, updatedAt: now, synthetic: true };
const profiles = new FirestoreUserRepository(db, true);
const academics = new FirestoreAcademicRepository(db, env);
const studentProfile: UserProfile = { ...base, id: student, email: 'integration@aegis.test', displayName: 'Integration Student', role: 'student', institutionId: institutionA, status: 'active', academicGoal: '', theme: 'dark' };
const actor = (profile: UserProfile): Principal => ({ uid: profile.id, role: profile.role, institutionId: profile.institutionId, emailVerified: true, profile });
async function put(path: string, data: object) { written.push(path); await db.doc(path).set(data); }
beforeAll(async () => {
  await put(`institutions/${institutionA}`, { ...base, id: institutionA, name: 'Integration A', status: 'active' });
  await put(`institutions/${institutionB}`, { ...base, id: institutionB, name: 'Integration B', status: 'active' });
  await put(`users/${student}`, studentProfile);
  const rooms: Classroom[] = [
    { ...base, id: `${prefix}-assigned`, institutionId: institutionA, departmentId: 'test-cse', name: 'Assigned', facultyIds: [faculty], status: 'active' },
    { ...base, id: `${prefix}-unassigned`, institutionId: institutionA, departmentId: 'test-cse', name: 'Unassigned', facultyIds: [], status: 'active' },
    { ...base, id: `${prefix}-foreign`, institutionId: institutionB, departmentId: 'test-cse', name: 'Foreign', facultyIds: [faculty], status: 'active' },
  ];
  for (const room of rooms) await put(`classrooms/${room.id}`, room);
  await put(`enrollments/${prefix}-enrollment`, { ...base, id: `${prefix}-enrollment`, institutionId: institutionA, classroomId: `${prefix}-assigned`, studentId: student, status: 'active' });
});
afterAll(async () => {
  // Only this suite's uniquely prefixed fixtures are deleted; seeded demo records are untouched.
  const audit = await db.collection('auditLogs').where('actorId', '==', student).get();
  const batch = db.batch(); written.forEach(path => batch.delete(db.doc(path))); audit.docs.forEach(doc => batch.delete(doc.ref));
  await batch.commit();
  try { await auth.deleteUser(`${prefix}-auth`); } catch { /* Account might not have been created after a failed setup. */ }
  await db.terminate();
});
describe('Firestore repository authorization', () => {
  it('rejects an unmanaged Firebase identity without creating a profile or trusting elevated token claims', async () => {
    const uid = `${prefix}-new`;
    await expect(profiles.ensure(decodedToken(uid, { email: 'new@aegis.test', role: 'administrator', institutionId: institutionA }))).rejects.toMatchObject({ code: 'ACCOUNT_NOT_PROVISIONED' });
    expect((await db.doc(`users/${uid}`).get()).exists).toBe(false);
  });
  it('rejects a cross-institution digital twin even under the current uid', async () => {
    await put(`digitalTwins/${student}`, {
      ...base, id: student, studentId: student, institutionId: institutionB,
      verified: { attendancePercent: null, subjects: [], assessmentsCompleted: 0, assessmentsTotal: 0, topicMastery: [], trends: [], activeRecoveryPlanIds: [] },
      interpretation: { status: 'not_evaluated', indicators: [], generatedByRunId: null }, completeness: { attendance: false, assessments: false, topics: false, missing: [] }, lastSyncedAt: now,
    });
    await expect(academics.dashboard(actor(studentProfile))).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
  });
  it('restricts faculty classrooms by institution and explicit assignment', async () => {
    const result = await academics.dashboard(actor({ ...studentProfile, id: faculty, role: 'faculty' }));
    expect(result.classrooms.map(room => room.id)).toEqual([`${prefix}-assigned`]); expect(result.studentCount).toBe(1);
  });
  it('restricts administrator classroom access to their own institution', async () => {
    const result = await academics.dashboard(actor({ ...studentProfile, role: 'administrator' }));
    expect(result.classrooms.map(room => room.id).sort()).toEqual([`${prefix}-assigned`, `${prefix}-unassigned`].sort());
  });
  it('writes profile changes and immutable audit metadata in one transaction', async () => {
    const profile = await profiles.updateOwn(student, { displayName: 'Updated Student' });
    expect(userSchema.parse(profile).role).toBe('student');
    const audit = await db.collection('auditLogs').where('actorId', '==', student).get();
    expect(audit.size).toBe(1); expect(audit.docs[0]?.data().action).toBe('profile.updated');
  });
  it('accepts a genuine Auth emulator ID token through the REST middleware', async () => {
    const uid = `${prefix}-auth`;
    await auth.createUser({ uid, email: `${uid}@aegis.test`, password: 'IntegrationPassword!2026', emailVerified: true });
    await auth.setCustomUserClaims(uid, { role: 'student', institutionId: institutionA });
    await put(`users/${uid}`, { ...studentProfile, id: uid, email: `${uid}@aegis.test` });
    const response = await fetch(`http://${env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-public-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${uid}@aegis.test`, password: 'IntegrationPassword!2026', returnSecureToken: true }) });
    expect(response.ok).toBe(true);
    const credentials = await response.json() as { idToken: string };
    const app = createApp({ env, verifyToken: token => auth.verifyIdToken(token, true), users: profiles, academics });
    const result = await request(app).get('/api/v1/auth/me').auth(credentials.idToken, { type: 'bearer' });
    expect(result.status).toBe(200); expect(result.body.data.profile.role).toBe('student'); expect(result.body.data.profile.institutionId).toBe(institutionA);
  });
});
