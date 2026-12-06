import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { institutionSettingsWriteSchema, userSchema } from '@aegis/shared';
import { MemoryAcademicStore } from './academic-store.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
function fixture() {
  const store = new MemoryAcademicStore(), at = '2026-01-01T00:00:00.000Z';
  const profile = userSchema.parse({ id: 'admin', email: 'admin@example.test', displayName: 'Admin', role: 'administrator', institutionId: 'institution', status: 'active', theme: 'light', academicGoal: '', synthetic: true, createdAt: at, updatedAt: at });
  const actor: Principal = { uid: profile.id, role: profile.role, institutionId: profile.institutionId, emailVerified: true, profile };
  store.records.set('users/admin', profile);
  store.records.set('institutions/institution', { id: 'institution', name: 'Original name', status: 'active', ownerId: 'trusted-owner', revision: 0 });
  store.records.set('institutions/foreign', { id: 'foreign', name: 'Unrelated institution', status: 'active', ownerId: 'other-owner' });
  store.records.set('assessmentAttempts/official', { studentId: 'learner', score: 40, maxScore: 50 });
  return { store, actor, service: new CommandCenterRepository(store, parseEnv(localEnv)), context: () => ({ requestId: randomUUID(), signal: new AbortController().signal }) };
}
describe('Phase05.2 institution configuration, isolated memory only', () => {
  it('changes only the current institution name and replays the same revision-safe operation', async () => {
    const f = fixture(), input = institutionSettingsWriteSchema.parse({ operationId: randomUUID(), expectedRevision: 0, name: 'A connected institution' });
    const foreign = structuredClone(f.store.records.get('institutions/foreign')), official = structuredClone(f.store.records.get('assessmentAttempts/official'));
    expect(await f.service.saveInstitution(f.actor, input, f.context())).toMatchObject({ revision: 1, replayed: false });
    expect(await f.service.saveInstitution(f.actor, input, f.context())).toMatchObject({ revision: 1, replayed: true });
    expect(await f.service.institutionSettings(f.actor)).toMatchObject({ name: input.name, revision: 1 });
    expect(f.store.records.get('institutions/institution')?.ownerId).toBe('trusted-owner');
    expect(f.store.records.get('institutions/foreign')).toEqual(foreign); expect(f.store.records.get('assessmentAttempts/official')).toEqual(official);
    await expect(f.service.saveInstitution(f.actor, { ...input, operationId: randomUUID(), name: 'Stale update' }, f.context())).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  });
  it('rejects client ownership/institution overrides and current role revocation', async () => {
    const f = fixture(), input = { operationId: randomUUID(), expectedRevision: 0, name: 'New name' };
    expect(institutionSettingsWriteSchema.safeParse({ ...input, ownerId: 'attacker', institutionId: 'foreign' }).success).toBe(false);
    f.store.records.set('users/admin', { ...f.actor.profile, role: 'student' });
    const before = JSON.stringify([...f.store.records]);
    await expect(f.service.saveInstitution(f.actor, input, f.context())).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify([...f.store.records])).toBe(before);
  });
});
