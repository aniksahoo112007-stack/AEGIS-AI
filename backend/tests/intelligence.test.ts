import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { academicOverviewSchema, calculateIntelligence, DEFAULT_SUPPORT_POLICY, supportPolicySchema, recoverAttendance, attendanceWriteSchema, goalWriteSchema, signalSchema, type AcademicOverview } from '@aegis/shared';
import { CommandCenterRepository, recordKey } from '../src/repositories/command-center.js';
import { MemoryAcademicStore } from './academic-store.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';

const at = '2026-12-04T12:00:00.000Z';
const base = { institutionId: 'institution-a', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: at, synthetic: true };
function evidence(scores: number[] = [], statuses: ('present' | 'absent' | 'excused')[] = []): AcademicOverview {
  return academicOverviewSchema.parse({ calculatedAt: at, source: 'persisted_records', truncated: false,
    attendance: { present: 0, absent: 0, excused: 0, conducted: 0, percentage: null },
    subjects: [{ ...base, id: 'python', name: 'Python', code: 'PY', classroomId: 'room', facultyIds: ['faculty'], status: 'active' }],
    assessments: scores.map((_score, i) => ({ ...base, id: `assessment-${i}`, classroomId: 'room', subjectId: 'python', title: `Assessment ${i + 1}`, dueAt: `2026-11-${String(i + 1).padStart(2, '0')}T12:00:00.000Z`, maxScore: 100, status: 'published' })),
    results: scores.map((score, i) => ({ ...base, id: `result-${i}`, studentId: 'student', classroomId: 'room', subjectId: 'python', assessmentId: `assessment-${i}`, score, maxScore: 100, status: 'graded', gradedBy: 'faculty' })),
    attendanceRecords: statuses.map((status, i) => ({ ...base, id: `attendance-${i}`, studentId: 'student', classroomId: 'room', subjectId: 'python', date: `2026-11-${String(i + 1).padStart(2, '0')}`, status, recordedBy: 'faculty' })),
    goals: [], completion: { completed: scores.length, total: scores.length, percentage: scores.length ? 100 : null }, evidenceIds: scores.map((_s, i) => `result-${i}`), freshness: at, missing: [],
  });
}
const calculate = (data: AcademicOverview) => calculateIntelligence(data, DEFAULT_SUPPORT_POLICY, at);
describe('Phase 03 deterministic academic evidence', () => {
  it.each([[81, 'routine_monitoring'], [80, 'watch'], [55, 'elevated_support'], [30, 'priority_review']])('uses exact configured category boundaries at score %s', (score, category) => {
    const policy = supportPolicySchema.parse({ ...DEFAULT_SUPPORT_POLICY, lowPerformance: 100, weights: { attendance: 0, performance: 1, completion: 0 } });
    const data = evidence([Number(score), Number(score), Number(score)], ['present', 'present', 'present', 'present', 'present']);
    expect(calculateIntelligence(data, policy, at).category).toBe(category);
  });
  it('does not invent a latest result when academic event timestamps are tied', () => {
    const data = evidence([92, 90, 88, 85, 24]); data.assessments.forEach(a => { a.dueAt = '2026-11-10T12:00:00.000Z'; });
    expect(calculate(data).signals.some(s => s.type === 'single_low_result')).toBe(false);
  });
  it('preserves the manually verified weighted 355/400 → 379/500 regression', () => {
    expect(calculate(evidence([92, 90, 88, 85])).subjects[0]?.performance).toBe(88.75);
    const twin = calculate(evidence([92, 90, 88, 85, 24]));
    expect(twin.subjects[0]?.performance).toBe(75.8);
    expect(twin.signals.find(s => s.type === 'single_low_result')?.explanation).toContain('88.75%');
    expect(twin.signals.some(s => s.type === 'performance_decline')).toBe(false);
  });
  it('preserves exact attendance denominator and recovery mathematics', () => {
    const statuses = [...Array.from({ length: 19 }, () => 'present' as const), ...Array.from({ length: 3 }, () => 'absent' as const)];
    expect(calculate(evidence([], statuses)).attendance.percentage).toBeCloseTo(86.363636);
    expect(calculate(evidence([], [...statuses, 'absent'])).attendance.percentage).toBeCloseTo(82.608695);
    expect(recoverAttendance({ attended: 19, conducted: 22, target: 90, remaining: null, commitment: 100 }).requiredConsecutive).toBe(8);
    expect(recoverAttendance({ attended: 19, conducted: 22, target: 95, remaining: 20, commitment: 100 })).toMatchObject({ impossible: true, requiredConsecutive: 38 });
    expect(recoverAttendance({ attended: 19, conducted: 22, target: 95, remaining: 20, commitment: 100 }).maximum).toBeCloseTo(92.857);
  });
  it('keeps missing evidence distinct from zero', () => {
    expect(calculate(evidence())).toMatchObject({ supportIndex: null, category: 'insufficient_evidence' });
    expect(calculate(evidence()).subjects[0]?.performance).toBeNull();
    expect(calculate(evidence([0])).subjects[0]?.performance).toBe(0);
  });
  it('excludes excused sessions', () => {
    expect(calculate(evidence([], ['present', 'excused', 'absent'])).attendance).toMatchObject({ conducted: 2, percentage: 50, excused: 1 });
  });
  it('does not score self-reported goals', () => {
    const data = evidence([40, 40, 40], ['present', 'present', 'present', 'present', 'present']);
    const before = calculate(data);
    data.goals.push({ ...base, id: 'goal', studentId: 'student', revision: 0, title: 'Personal practice', kind: 'study', subjectId: null, target: 100, progress: 0, targetDate: null, status: 'active' });
    expect(calculate(data).supportIndex).toBe(before.supportIndex);
  });
  it('uses actual chronology rather than ID ordering', () => {
    const data = evidence([92, 90, 88, 85, 24]);
    data.results.reverse(); data.assessments.reverse();
    expect(calculate(data).subjects[0]?.assessmentHistory.at(-1)?.score).toBe(24);
  });
  it('requires complete comparable windows for sustained decline', () => {
    expect(calculate(evidence([95, 94, 93, 92, 20, 22, 24])).signals.some(s => s.type === 'performance_decline')).toBe(true);
    expect(calculate(evidence([20, 22, 24, 25, 95, 94, 93])).signals.some(s => s.type === 'performance_decline')).toBe(false);
  });
  it('reports missed deadlines without inventing zero marks', () => {
    const data = evidence([90]); data.results = [];
    const twin = calculate(data);
    expect(twin.subjects[0]).toMatchObject({ missed: 1, performance: null, graded: 0 });
    expect(twin.signals[0]?.type).toBe('missed_deadline');
  });
  it('treats an ungraded submitted attempt as submitted, not missed', () => {
    const data = evidence([0]); if (data.results[0]) data.results[0].status = 'submitted';
    expect(calculate(data).subjects[0]).toMatchObject({ missed: 0, graded: 0, performance: null, completed: 1 });
  });
  it('fails closed for truncated support scoring', () => {
    const data = evidence([0, 0, 0], ['absent', 'absent', 'absent', 'absent', 'absent']); data.truncated = true;
    expect(calculate(data).supportIndex).toBeNull();
  });
  it('validates weights and category boundaries', () => {
    expect(supportPolicySchema.safeParse({ ...DEFAULT_SUPPORT_POLICY, weights: { attendance: 1, performance: 1, completion: 1 } }).success).toBe(false);
    expect(supportPolicySchema.safeParse({ ...DEFAULT_SUPPORT_POLICY, boundaries: { watch: 50, elevated: 20, priority: 70 } }).success).toBe(false);
    expect(DEFAULT_SUPPORT_POLICY.attendanceRequirement).toBeNull();
  });
});

function fixture() {
  const store = new MemoryAcademicStore();
  function actor(role: Principal['role'], uid: string): Principal {
    const profile = { ...base, id: uid, email: null, displayName: uid, role, status: 'active' as const, academicGoal: '', theme: 'dark' as const };
    store.records.set(`users/${uid}`, profile);
    return { uid, role, institutionId: base.institutionId, emailVerified: true, profile };
  }
  const student = actor('student', 'student'), faculty = actor('faculty', 'faculty'), admin = actor('administrator', 'admin');
  store.records.set('institutions/institution-a', { status: 'active' });
  store.records.set('classrooms/room', { ...base, id: 'room', departmentId: 'department', name: 'Classroom', facultyIds: ['faculty'], status: 'active' });
  const data = evidence([92, 90, 88, 85, 24], ['present', 'present', 'present', 'present', 'present']);
  data.subjects.forEach(r => store.records.set(`subjects/${r.id}`, r));
  data.assessments.forEach(r => store.records.set(`assessments/${r.id}`, r));
  data.results.forEach(r => store.records.set(`assessmentAttempts/${r.id}`, r));
  data.attendanceRecords.forEach(r => store.records.set(`attendanceRecords/${r.id}`, r));
  store.records.set('enrollments/enrollment', { ...base, id: 'enrollment', studentId: 'student', classroomId: 'room', status: 'active' });
  const commandCenter = new CommandCenterRepository(store, parseEnv(localEnv)), repository = commandCenter.intelligence();
  const context = () => ({ requestId: randomUUID(), signal: new AbortController().signal });
  return { store, student, faculty, admin, repository, commandCenter, context };
}
describe('Phase 03 authorization, persistence and policy', () => {
  it('durably acknowledges an observation, retains it on replay and resolves it after changed evidence', async () => {
    const f = fixture(), scope = { classroomId: 'room', studentId: 'student' };
    const twin = await f.repository.reconcile(f.faculty, { operationId: randomUUID() }, f.context(), scope);
    const signal = twin.snapshot.signals.find(s => s.type === 'single_low_result');
    expect(signal).toBeDefined();
    const command = { operationId: randomUUID(), signalKey: signal!.key, fingerprint: twin.fingerprint };
    const acknowledged = await f.repository.acknowledge(f.faculty, scope, command, f.context());
    expect(acknowledged.snapshot.signals.find(s => s.key === signal!.key)?.status).toBe('acknowledged');
    const before = f.store.records.size;
    await f.repository.acknowledge(f.faculty, scope, command, f.context()); expect(f.store.records.size).toBe(before);
    f.store.records.set('assessmentAttempts/result-4', { ...f.store.records.get('assessmentAttempts/result-4'), score: 100 });
    const reconciled = await f.repository.reconcile(f.faculty, { operationId: randomUUID() }, f.context(), scope);
    expect(reconciled.snapshot.signals.some(s => s.key === signal!.key)).toBe(false);
    const histories = [...f.store.records.entries()].filter(([key]) => key.startsWith('intelligenceHistory/')).map(([, value]) => value);
    expect(histories.some(h => Array.isArray(h.resolvedSignals) && h.resolvedSignals.some(s => { const parsed = signalSchema.safeParse(s); return parsed.success && parsed.data.status === 'resolved' && parsed.data.type === 'single_low_result'; }))).toBe(true);
  });
  it('invalidates only affected student evidence revisions and keeps replay idempotent', async () => {
    const f = fixture(), command = attendanceWriteSchema.parse({ operationId: randomUUID(), classroomId: 'room', subjectId: 'python', date: '2026-11-20', session: 'new', records: [{ studentId: 'student', status: 'present' }] });
    await f.commandCenter.writeAttendance(f.faculty, command, f.context());
    const revisions = [...f.store.records.entries()].filter(([path]) => path.startsWith('academicEvidenceRevisions/'));
    expect(revisions).toHaveLength(1); expect(revisions[0]?.[1].revision).toBe(1);
    await f.commandCenter.writeAttendance(f.faculty, command, f.context());
    expect(f.store.records.get(revisions[0]![0])?.revision).toBe(1);
  });
  it('does not roll back official goal writes when intelligence storage is unavailable', async () => {
    const f = fixture();
    await f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context());
    const path = [...f.store.records.keys()].find(k => k.startsWith('academicIntelligence/'))!;
    f.store.records.get(path)!.snapshot = 'invalid';
    await expect(f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context())).rejects.toBeDefined();
    await f.commandCenter.writeGoal(f.student, 'personal-goal', goalWriteSchema.parse({ operationId: randomUUID(), goal: { title: 'Voluntary study', kind: 'study', target: 4 } }), f.context());
    expect(f.store.records.get('personalGoals/personal-goal')?.title).toBe('Voluntary study');
  });
  it('rejects a source revision changed between calculation and the snapshot transaction', async () => {
    const f = fixture(), original = f.store.transaction.bind(f.store);
    f.store.transaction = work => {
      // Simulate the atomic revision committed by a concurrent official attendance write.
      f.store.records.set(`academicEvidenceRevisions/${recordKey('institution-a', 'student')}`, { institutionId: 'institution-a', revision: 1, updatedAt: at });
      return original(work);
    };
    await expect(f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context())).rejects.toMatchObject({ status: 409 });
    expect([...f.store.records.keys()].some(k => k.startsWith('academicIntelligence/'))).toBe(false);
  });
  it('returns current classroom summaries without private notes or voluntary goals', async () => {
    const f = fixture(); f.store.records.set('academicSupportNotes/private', { observation: 'Private faculty text' });
    const summary = await f.commandCenter.facultyClassIntelligence(f.faculty, 'room');
    expect(summary.students[0]).toMatchObject({ displayName: 'student', performance: 75.8 });
    expect(summary.students[0]?.signals.some(s => s.type === 'single_low_result')).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('Private faculty text');
    await expect(f.commandCenter.facultyClassIntelligence(f.student, 'room')).rejects.toMatchObject({ status: 403 });
  });
  it('suppresses small institutional support groups', async () => {
    const f = fixture(); await f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context());
    const institution = await f.repository.institution(f.admin);
    expect(institution.eligibleSnapshots).toBe(1);
    expect(institution.categories.every(c => c.count === null)).toBe(true);
    await expect(f.repository.institution(f.faculty)).rejects.toMatchObject({ status: 403 });
  });
  it('paginates audit records by actual newest timestamp, with actor/action/date filters', async () => {
    const f = fixture();
    for (const [id, createdAt, action] of [['z-old', '2026-11-01T00:00:00.000Z', 'attendance.recorded'], ['a-new', '2026-12-01T00:00:00.000Z', 'marks.recorded'], ['b-new', '2026-12-01T00:00:00.000Z', 'marks.recorded']]) {
      f.store.records.set(`auditLogs/${id}`, { institutionId: 'institution-a', actorId: 'faculty', targetId: 'python', targetType: 'subject', createdAt, action });
    }
    const first = await f.commandCenter.auditLogs(f.admin, { limit: 1 });
    expect(first.items[0]?.id).toBe('b-new'); expect(first.items[0]?.actorName).toBe('faculty'); expect(first.items[0]?.entityDescription).toBe('Python');
    const second = await f.commandCenter.auditLogs(f.admin, { limit: 1, after: first.nextCursor! }); expect(second.items[0]?.id).toBe('a-new');
    const filtered = await f.commandCenter.auditLogs(f.admin, { action: 'attendance.recorded', actor: 'faculty', to: '2026-11-15T00:00:00.000Z' }); expect(filtered.items[0]?.id).toBe('z-old');
    await expect(f.commandCenter.auditLogs(f.admin, { action: 'other', after: first.nextCursor! })).rejects.toMatchObject({ status: 400 });
  });
  it('keeps GET read-only and persists only an explicit reconciliation', async () => {
    const f = fixture(), size = f.store.records.size;
    expect((await f.repository.twin(f.student)).persisted).toBe(false);
    expect(f.store.records.size).toBe(size);
    const operationId = randomUUID();
    expect((await f.repository.reconcile(f.student, { operationId }, f.context())).persisted).toBe(true);
    const count = f.store.records.size;
    await f.repository.reconcile(f.student, { operationId }, f.context());
    expect(f.store.records.size).toBe(count);
  });
  it('marks changed source evidence stale and shows current arithmetic', async () => {
    const f = fixture(); await f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context());
    const row = f.store.records.get('assessmentAttempts/result-4');
    f.store.records.set('assessmentAttempts/result-4', { ...row, score: 100 });
    const twin = await f.repository.twin(f.student);
    expect(twin.stale).toBe(true); expect(twin.persisted).toBe(false);
    expect(twin.snapshot.subjects[0]?.performance).toBe(91);
  });
  it('rejects elevated claim mismatch and cross-role evidence access', async () => {
    const f = fixture();
    await expect(f.repository.twin(f.admin)).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.twin({ ...f.student, institutionId: 'foreign' })).rejects.toMatchObject({ status: 403 });
    await expect(f.repository.savePolicy(f.student, { operationId: randomUUID(), expectedVersion: 0, policy: { ...DEFAULT_SUPPORT_POLICY, version: 1 } }, f.context())).rejects.toMatchObject({ status: 403 });
  });
  it('validates current classroom and subject assignments for faculty', async () => {
    const f = fixture(); const scope = { classroomId: 'room', studentId: 'student' };
    await f.repository.reconcile(f.faculty, { operationId: randomUUID() }, f.context(), scope);
    expect((await f.repository.twin(f.faculty, scope)).snapshot.subjects.length).toBe(1);
    const subject = f.store.records.get('subjects/python'); f.store.records.set('subjects/python', { ...subject, facultyIds: [] });
    expect((await f.repository.twin(f.faculty, scope)).snapshot.subjects.length).toBe(0);
    expect((await f.repository.twin(f.faculty, scope)).history).toEqual([]);
    f.store.records.set('classrooms/room', { ...f.store.records.get('classrooms/room'), facultyIds: [] });
    await expect(f.repository.twin(f.faculty, scope)).rejects.toMatchObject({ status: 403 });
  });
  it('stores immutable policy revisions and invalidates the saved source fingerprint', async () => {
    const f = fixture(); await f.repository.reconcile(f.student, { operationId: randomUUID() }, f.context());
    const command = { operationId: randomUUID(), expectedVersion: 0, policy: { ...DEFAULT_SUPPORT_POLICY, version: 1, attendanceWarning: 85 } };
    await f.repository.savePolicy(f.admin, command, f.context());
    await f.repository.savePolicy(f.admin, command, f.context());
    expect((await f.repository.twin(f.student)).stale).toBe(true);
    await expect(f.repository.savePolicy(f.admin, { ...command, operationId: randomUUID() }, f.context())).rejects.toMatchObject({ status: 409 });
    expect([...f.store.records.keys()].filter(key => key.startsWith('supportPolicyRevisions/'))).toHaveLength(1);
  });
});

