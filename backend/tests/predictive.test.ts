import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { attendanceForecastInputSchema, forecastAttendance, forecastPerformance, performanceForecastInputSchema, DEFAULT_SUPPORT_POLICY, predictiveBaselineSchema, workflowStartSchema, type UserProfile } from '@aegis/shared';
import { MemoryAcademicStore } from './academic-store.js';
import { CommandCenterRepository } from '../src/repositories/command-center.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv, decodedToken } from './fixtures.js';
import type { Principal } from '../src/middleware/auth.js';
import { UniversalGateway } from '../src/services/ai/gateway.js';
import { createApp } from '../src/app.js';
import { injectHttp } from './inject-http.js';
import { executeAgentTool, type AgentToolContext } from '../src/agents/tools.js';

const attendance = (overrides: Partial<Parameters<typeof forecastAttendance>[0]> = {}) => forecastAttendance({ attended: 60, conducted: 100, remaining: 20, expectedAbsences: 2, target: 65, ...overrides });
const mark = (id: string, score: number, maxScore: number, weight: number | null = null) => ({ id, score, maxScore, weight });

describe('Phase05 exact conditional attendance mathematics', () => {
  it('calculates selected horizon, integer minimum, absence allowance and earliest consecutive target', () => {
    expect(attendance()).toMatchObject({ current: 60, projected: 65, minimumFuturePresent: 18, maxAbsences: 2, requiredConsecutive: 15, feasible: true, selectedMeetsTarget: true });
    expect(attendance().best).toBeCloseTo(80 / 120 * 100);
  });
  it('distinguishes a reached target from maintaining it after future absences', () => {
    expect(attendance({ attended: 80, target: 75, remaining: 0, expectedAbsences: 0 })).toMatchObject({ requiredConsecutive: 0, minimumFuturePresent: 0, maxAbsences: 0, feasible: true });
    expect(attendance({ attended: 80, target: 75, expectedAbsences: 20 })).toMatchObject({ requiredConsecutive: 0, minimumFuturePresent: 10, maxAbsences: 10, selectedMeetsTarget: false });
  });
  it('keeps the additional-class solution when the selected horizon is too short', () => {
    expect(attendance({ attended: 12, conducted: 25, remaining: 20, expectedAbsences: 0, target: 80 })).toMatchObject({ requiredConsecutive: 40, minimumFuturePresent: 24, maxAbsences: null, feasible: false, state: 'infeasible' });
  });
  it('never reaches exact 100% after an existing absence', () => {
    expect(attendance({ attended: 1, conducted: 2, remaining: 1000, expectedAbsences: 0, target: 100 })).toMatchObject({ requiredConsecutive: null, feasible: false, maxAbsences: null });
  });
  it('does not present unsafe floating-point integers as exact class counts', () => {
    expect(attendance({ attended: 0, conducted: 1000000, target: 99.99999999999999 })).toMatchObject({ requiredConsecutive: null, consecutiveLimit: 'outside_exact_integer_range', feasible: false });
  });
  it('has explicit zero-record and unknown-horizon states', () => {
    expect(attendance({ attended: 0, conducted: 0, remaining: 0, expectedAbsences: 0 })).toMatchObject({ current: null, projected: null, requiredConsecutive: 1, state: 'insufficient_data' });
    expect(attendance({ remaining: null, expectedAbsences: 0 })).toMatchObject({ projected: null, feasible: null, requiredConsecutive: 15, state: 'insufficient_data', trajectory: [] });
    expect(attendance({ attended: 0, conducted: 0, remaining: 3, expectedAbsences: 1, target: 100 * 2 / 3 })).toMatchObject({ minimumFuturePresent: 2, maxAbsences: 1, selectedMeetsTarget: true, state: 'insufficient_data' });
  });
  it.each([{ attended: 101 }, { conducted: -1 }, { remaining: 1.5 }, { expectedAbsences: 21 }, { target: 0 }, { target: 101 }, { attended: Number.NaN }, { target: Number.POSITIVE_INFINITY }])('rejects invalid hypothetical numeric inputs %j', invalid => {
    expect(attendanceForecastInputSchema.safeParse({ attended: 60, conducted: 100, remaining: 20, expectedAbsences: 0, target: 65, ...invalid }).success).toBe(false);
  });
  it('agrees with independent integer enumeration on minimum and allowable absences', () => {
    for (let conducted = 0; conducted <= 8; conducted++) for (let present = 0; present <= conducted; present++) for (let remaining = 1; remaining <= 8; remaining++) for (const target of [50, 75, 100]) {
      const result = forecastAttendance({ attended: present, conducted, remaining, target, expectedAbsences: 0 });
      const possible = Array.from({ length: remaining + 1 }, (_, attended) => attended).filter(attended => 100 * (present + attended) >= target * (conducted + remaining));
      expect(result.feasible).toBe(possible.length > 0);
      const first = possible[0]; expect(result.maxAbsences).toBe(first === undefined ? null : remaining - first);
      if (possible.length) expect(result.minimumFuturePresent).toBe(possible[0]);
    }
  });
  it('uses identical endpoint values in chart trajectories and displayed metrics', () => {
    for (const remaining of [0, 1, 20, 121, 1000]) {
      const result = attendance({ remaining, expectedAbsences: Math.min(remaining, 2) });
      expect(result.trajectory.at(-1)).toMatchObject({ classes: remaining, selected: result.projected, best: result.best });
      expect(result.trajectory.length).toBeLessThanOrEqual(121);
      expect(result.trajectory.every(p => Number.isInteger(p.classes))).toBe(true);
    }
  });
  it('validates the target-oriented recovery path at the integer boundary', () => {
    const result = attendance();
    expect(attendance({ expectedAbsences: result.maxAbsences ?? 0 }).selectedMeetsTarget).toBe(true);
    expect(attendance({ expectedAbsences: (result.maxAbsences ?? 0) + 1 }).selectedMeetsTarget).toBe(false);
  });
});

describe('Phase05 points and explicitly weighted assessment mathematics', () => {
  it('preserves the existing 355/400 plus 24/100 regression and supports multiple assumptions', () => {
    const recorded = [mark('past', 355, 400)];
    expect(forecastPerformance({ mode: 'points', recorded, future: [mark('future', 24, 100)], target: 80 })).toMatchObject({ current: 88.75, projected: 75.8 });
    const result = forecastPerformance({ mode: 'points', recorded, future: [mark('future1', 24, 100), mark('future2', 50, 50)], target: 80 });
    expect(result.projected).toBe(78); expect(result.requiredFuturePercent).toBeCloseTo(85 / 150 * 100);
  });
  it('uses actual weights, not equal weighting or raw points', () => {
    const result = forecastPerformance({ mode: 'weighted', recorded: [mark('a', 90, 100, 20), mark('b', 20, 50, 30)], future: [mark('c', 50, 100, 50)], target: 70 });
    expect(result).toMatchObject({ current: 60, best: 80, requiredFuturePercent: 80, feasible: true });
    expect(result.projected).toBeCloseTo(55, 10);
    expect(forecastPerformance({ mode: 'weighted', recorded: [mark('a', 90, 100, 20), mark('b', 20, 50, 30)], future: [mark('c', 50, 100, 50)], target: 90 })).toMatchObject({ requiredFuturePercent: 120, feasible: false, state: 'infeasible' });
  });
  it('does not invent absent policy, weights or zero marks', () => {
    expect(forecastPerformance({ mode: 'weighted', recorded: [mark('a', 80, 100)], future: [mark('b', 80, 100, 50)], target: 70 })).toMatchObject({ current: null, projected: null, state: 'insufficient_data' });
    expect(forecastPerformance({ mode: 'unknown', recorded: [mark('a', 80, 100)], future: [], target: 70 }).state).toBe('insufficient_data');
    expect(forecastPerformance({ mode: 'points', recorded: [], future: [], target: 70 })).toMatchObject({ current: null, projected: null, state: 'insufficient_data' });
    expect(forecastPerformance({ mode: 'points', recorded: [mark('a', 80, 100)], future: [], target: 70 })).toMatchObject({ current: 80, projected: 80, requiredFuturePercent: null });
    expect(forecastPerformance({ mode: 'weighted', recorded: [mark('a', 60, 100, 100)], future: [mark('b', 100, 100, 0)], target: 70 })).toMatchObject({ current: 60, projected: 60, best: 60, requiredFuturePercent: null, feasible: false });
    expect(forecastPerformance({ mode: 'weighted', recorded: [mark('a', 60, 100, 0)], future: [], target: 70 }).state).toBe('insufficient_data');
  });
  it('rejects mismatched maxima, duplicate references and discarding known weights', () => {
    for (const input of [
      { mode: 'points', recorded: [mark('a', 101, 100)], future: [], target: 80 },
      { mode: 'points', recorded: [mark('a', 80, 100)], future: [mark('a', 40, 50)], target: 80 },
      { mode: 'points', recorded: [mark('a', 80, 100, 25)], future: [], target: 80 },
    ]) expect(performanceForecastInputSchema.safeParse(input).success).toBe(false);
  });
});

function fixture() {
  const store = new MemoryAcademicStore(), at = '2026-11-01T00:00:00.000Z', meta = { institutionId: 'institution-a', createdAt: at, updatedAt: at, synthetic: true };
  function actor(uid: string, role: Principal['role']): Principal {
    const profile: UserProfile = { ...meta, id: uid, displayName: uid, email: null, role, status: 'active', academicGoal: '', theme: 'dark' };
    store.records.set(`users/${uid}`, profile); return { uid, role, institutionId: meta.institutionId, emailVerified: true, profile };
  }
  const student = actor('student', 'student'), other = actor('other', 'student'), faculty = actor('faculty', 'faculty'), admin = actor('admin', 'administrator');
  store.records.set('institutions/institution-a', { ...meta, id: 'institution-a', status: 'active' });
  store.records.set('classrooms/room', { ...meta, id: 'room', name: 'Room', departmentId: 'department', facultyIds: ['faculty'], status: 'active' });
  store.records.set('subjects/python', { ...meta, id: 'python', name: 'Python', code: 'PY', classroomId: 'room', facultyIds: ['faculty'], status: 'active' });
  store.records.set('subjects/hidden', { ...meta, id: 'hidden', name: 'Other assigned subject', code: 'H', classroomId: 'room', facultyIds: ['another-faculty'], status: 'active' });
  for (const uid of ['student', 'other']) store.records.set(`enrollments/${uid}`, { ...meta, id: uid, classroomId: 'room', studentId: uid, status: 'active' });
  for (let i = 0; i < 5; i++) store.records.set(`attendanceRecords/a${i}`, { ...meta, id: `a${i}`, classroomId: 'room', subjectId: 'python', studentId: 'student', date: `2026-11-0${i + 1}`, status: i < 3 ? 'present' : 'absent', recordedBy: 'faculty' });
  for (let i = 0; i < 3; i++) {
    store.records.set(`assessments/m${i}`, { ...meta, id: `m${i}`, classroomId: 'room', subjectId: 'python', title: `Recorded ${i}`, dueAt: `2026-11-0${i + 1}T00:00:00.000Z`, maxScore: 100, status: 'published' });
    store.records.set(`assessmentAttempts/r${i}`, { ...meta, id: `r${i}`, classroomId: 'room', subjectId: 'python', studentId: 'student', assessmentId: `m${i}`, score: 75, maxScore: 100, status: 'graded', gradedBy: 'faculty' });
  }
  const center = new CommandCenterRepository(store, parseEnv(localEnv));
  return { store, center, student, other, faculty, admin };
}
describe('Phase05 predictive baselines and authorization without provider availability', () => {
  it('agrees with the frozen existing hypothetical assessment tool on the same recorded evidence', async () => {
    const f = fixture(), twin = await f.center.intelligence().twin(f.student), baseline = await f.center.intelligence().predictive(f.student);
    const subject = baseline.subjects.find(s => s.id === 'python'); if (!subject) throw new Error('Missing fixture subject');
    const request = workflowStartSchema.parse({ operationId: randomUUID(), workflow: 'performance_scenario', subjectId: 'python', performance: { score: 24, maximum: 100 } });
    const context: AgentToolContext = { actor: f.student, request, snapshot: twin.snapshot, groups: [], signal: new AbortController().signal, reauthorize: async () => undefined };
    const existing = await executeAgentTool('calculatePerformanceScenario', { score: 24, maximum: 100 }, context);
    const forecast = forecastPerformance({ mode: 'points', recorded: subject.recorded, future: [mark('hypothetical', 24, 100)], target: 80 });
    expect(existing).toMatchObject({ current: forecast.current, projected: forecast.projected });
  });
  it('reuses current evidence with zero AI/fetch calls and no official or practice writes', async () => {
    const f = fixture(), before = JSON.stringify([...f.store.records]), generate = vi.spyOn(UniversalGateway.prototype, 'generate').mockRejectedValue(new Error('All AI unavailable')), fetcher = vi.fn(async () => { throw new Error('No network allowed'); }); vi.stubGlobal('fetch', fetcher);
    try {
      const baseline = await f.center.intelligence().predictive(f.student), subject = baseline.subjects.find(s => s.id === 'python');
      expect(predictiveBaselineSchema.safeParse(baseline).success).toBe(true);
      expect(subject).toMatchObject({ present: 3, conducted: 5, scheduledRemaining: null, gradingBasis: 'recorded_points_only' });
      expect(subject?.recorded.map(r => r.maxScore)).toEqual([100, 100, 100]);
      for (let absences = 0; absences <= 20; absences++) forecastAttendance({ attended: 3, conducted: 5, remaining: 20, expectedAbsences: absences, target: 75 });
      expect(generate).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled(); expect(JSON.stringify([...f.store.records])).toBe(before);
    } finally { generate.mockRestore(); vi.unstubAllGlobals(); }
  });
  it('has independent self baselines, detects evidence changes and does not persist comparisons', async () => {
    const f = fixture(), before = await f.center.intelligence().predictive(f.student), other = await f.center.intelligence().predictive(f.other);
    expect(other.overall.conducted).toBe(0); expect(other.subjects.every(s => !s.recorded.length)).toBe(true);
    const row = f.store.records.get('attendanceRecords/a4'); if (!row) throw new Error('Fixture missing'); f.store.records.set('attendanceRecords/a4', { ...row, status: 'present' });
    const after = await f.center.intelligence().predictive(f.student);
    expect(after.fingerprint).not.toBe(before.fingerprint); expect(after.overall.present).toBe(before.overall.present + 1);
    expect([...f.store.records.keys()].some(key => key.startsWith('predictiveScenarios/'))).toBe(false);
  });
  it('enforces faculty classroom, subject, current assignment and institution scope', async () => {
    const f = fixture(), baseline = await f.center.intelligence().predictive(f.faculty, { classroomId: 'room', studentId: 'student' });
    expect(baseline.subjects.map(s => s.id)).toEqual(['python']);
    await expect(f.center.intelligence().predictive(f.student, { classroomId: 'room', studentId: 'other' })).rejects.toMatchObject({ status: 403 });
    await expect(f.center.intelligence().predictive(f.faculty, { classroomId: 'foreign-room', studentId: 'student' })).rejects.toMatchObject({ status: 403 });
    const profile = f.store.records.get('users/other'); f.store.records.set('users/other', { ...profile, institutionId: 'foreign-institution' });
    await expect(f.center.intelligence().predictive(f.faculty, { classroomId: 'room', studentId: 'other' })).rejects.toMatchObject({ status: 403 });
    const room = f.store.records.get('classrooms/room'); f.store.records.set('classrooms/room', { ...room, facultyIds: [] });
    await expect(f.center.intelligence().predictive(f.faculty, { classroomId: 'room', studentId: 'student' })).rejects.toMatchObject({ status: 403 });
  });
  it('uses configured threshold boundaries and exposes source-linked reasons without personal inference', async () => {
    const f = fixture(), intelligence = f.center.intelligence();
    const policy = { ...DEFAULT_SUPPORT_POLICY, attendanceWarning: 60, name: 'Configured boundary', version: 1 };
    f.store.records.set('supportPolicies/institution-a', { institutionId: 'institution-a', policy, updatedAt: '2026-12-01T00:00:00.000Z' });
    let baseline = await intelligence.predictive(f.student);
    expect(baseline.subjects.find(s => s.id === 'python')?.risk.classification).toBe('no_observation');
    f.store.records.set('supportPolicies/institution-a', { institutionId: 'institution-a', policy: { ...policy, attendanceWarning: 60.01, attendanceRequirement: 75, lowPerformance: 80 }, updatedAt: '2026-12-01T00:00:00.000Z' });
    baseline = await intelligence.predictive(f.student);
    expect(baseline.subjects.find(s => s.id === 'python')?.risk).toMatchObject({ classification: 'multiple_factors', requiredConsecutive: 3, target: 75 });
    expect(baseline.subjects.find(s => s.id === 'python')?.risk.factors.some(factor => factor.threshold === 60.01 && factor.observed === 60 && factor.evidenceIds.includes('a0'))).toBe(true);
    expect(baseline.subjects.find(s => s.id === 'hidden')?.risk.classification).toBe('insufficient_data');
  });
  it('extends only current assigned faculty summaries and preserves aggregate privacy', async () => {
    const f = fixture(), before = JSON.stringify([...f.store.records]);
    const summary = await f.center.facultyClassIntelligence(f.faculty, 'room');
    expect(summary.students.find(s => s.id === 'student')?.forecast?.map(s => s.subjectId)).toEqual(['python']);
    expect(JSON.stringify([...f.store.records])).toBe(before);
    await f.center.intelligence().reconcile(f.student, { operationId: randomUUID() }, { requestId: 'fixture', signal: new AbortController().signal });
    f.store.records.set('agentPracticeSecrets/private', { referenceAnswer: 'PRIVATE-SENTINEL' }); f.store.records.set('academicSupportNotes/private', { observation: 'PRIVATE-SENTINEL' });
    const aggregate = await f.center.intelligence().institution(f.admin);
    expect(aggregate.forecastCoverage).toMatchObject({ attendanceEvidence: null, assessmentEvidence: null, reconciliation: 'not_performed' });
    expect(JSON.stringify(aggregate)).not.toContain('PRIVATE-SENTINEL');
    await expect(f.center.intelligence().institution(f.student)).rejects.toMatchObject({ status: 403 });
  });
  it('does not classify multiple observations in one academic domain as concurrent independent factors', async () => {
    const f = fixture(); f.store.records.set('supportPolicies/institution-a', { institutionId: 'institution-a', updatedAt: '2026-12-01T00:00:00.000Z', policy: { ...DEFAULT_SUPPORT_POLICY, attendanceWarning: 50, lowPerformance: 80 } });
    const baseline = await f.center.intelligence().predictive(f.student), risk = baseline.subjects.find(s => s.id === 'python')?.risk;
    expect(risk?.classification).toBe('attention'); expect(risk?.factors.every(f => f.domain === 'performance')).toBe(true);
  });
  it('rejects client identity injection and role violations at the authenticated HTTP boundary', async () => {
    const f = fixture(), app = createApp({ env: parseEnv(localEnv), commandCenter: f.center, verifyToken: async () => decodedToken('student', { role: 'student', institutionId: 'institution-a', email_verified: true }), users: { ensure: async () => f.student.profile, updateOwn: async () => f.student.profile }, academics: { dashboard: async () => { throw new Error('Unused'); } } });
    expect((await injectHttp(app, '/api/v1/student/predictive')).status).toBe(401);
    const get = (path: string) => injectHttp(app, `/api/v1${path}`, { headers: { Authorization: 'Bearer fixture' } });
    expect((await get('/student/predictive')).status).toBe(200);
    expect((await get('/student/predictive?studentId=other')).status).toBe(400);
    expect((await get('/student/predictive?institutionId=foreign')).status).toBe(400);
    expect((await get('/faculty/classrooms/room/students/other/predictive')).status).toBe(403);
  });
});
