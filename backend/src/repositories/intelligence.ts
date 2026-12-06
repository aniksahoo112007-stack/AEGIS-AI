import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildPredictiveBaseline, calculateIntelligence, DEFAULT_SUPPORT_POLICY, INTELLIGENCE_ENGINE_VERSION, intelligenceSnapshotSchema, supportPolicySchema, policyWriteSchema, policyResponseSchema, twinResponseSchema, reconcileSchema, acknowledgeSchema, institutionalIntelligenceSchema, type AcademicOverview, type SupportPolicy } from '@aegis/shared';
import type { Principal } from '../middleware/auth.js';
import type { AcademicReader, AcademicStore } from './academic-store.js';
import type { WriteContext } from './command-center.js';
import { ApiError } from '../utils/errors.js';

export interface IntelligenceScope { classroomId: string; studentId: string }
const hash = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const conflict = () => new ApiError(409, 'INTELLIGENCE_CHANGED', 'Academic evidence or policy changed. Refresh before trying again.');
export class IntelligenceRepository {
  constructor(private store: AcademicStore,
    private authorize: (reader: AcademicReader, actor: Principal, roles: readonly Principal['role'][]) => Promise<string>,
    private evidence: (actor: Principal, scope?: IntelligenceScope) => Promise<AcademicOverview>,
    private guards: (reader: AcademicReader, actor: Principal, scope?: IntelligenceScope) => Promise<{ path: string; fingerprint: string }[]>) {}

  async policy(actor: Principal) {
    const institutionId = await this.authorize(this.store, actor, ['student', 'faculty', 'administrator']);
    const row = await this.store.get(`supportPolicies/${institutionId}`);
    return policyResponseSchema.parse({ policy: row ? supportPolicySchema.parse(row.data.policy) : DEFAULT_SUPPORT_POLICY, configured: !!row, updatedAt: row?.data.updatedAt ?? null });
  }
  async institution(actor: Principal) {
    const institutionId = await this.authorize(this.store, actor, ['administrator']), settings = await this.policy(actor), { policy } = settings;
    const rows = await this.store.query({ collection: 'academicIntelligence', filters: [{ field: 'institutionId', op: '==', value: institutionId }, { field: 'scopeKey', op: '==', value: 'student' }], limit: 101 });
    const eligible: z.infer<typeof intelligenceSnapshotSchema>[] = [];
    for (const row of rows.slice(0, 100)) {
      const studentId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).parse(row.data.studentId);
      const profile = await this.store.get(`users/${studentId}`);
      const enrollment = await this.store.query({ collection: 'enrollments', filters: [{ field: 'institutionId', op: '==', value: institutionId }, { field: 'studentId', op: '==', value: studentId }, { field: 'status', op: '==', value: 'active' }], limit: 1 });
      if (profile?.data.institutionId !== institutionId || profile.data.role !== 'student' || profile.data.status !== 'active' || !enrollment.length) continue;
      const snapshot = intelligenceSnapshotSchema.parse(row.data.snapshot);
      if (snapshot.policyVersion === policy.version && snapshot.engineVersion === INTELLIGENCE_ENGINE_VERSION) eligible.push(snapshot);
    }
    return institutionalIntelligenceSchema.parse({ measuredAt: new Date().toISOString(), savedSnapshots: Math.min(rows.length, 100), eligibleSnapshots: eligible.length, minimumGroupSize: policy.minimumGroupSize, currentPolicyVersion: policy.version, latestSavedAt: rows.map(r => String(r.data.updatedAt)).sort((a, b) => a.localeCompare(b)).at(-1) ?? null, limited: rows.length > 100,
      forecastPolicy: { name: policy.name, configured: settings.configured, attendanceRequirement: policy.attendanceRequirement, attendanceWarning: policy.attendanceWarning, lowPerformance: policy.lowPerformance },
      forecastCoverage: { attendanceEvidence: this.suppressed(eligible.filter(s => s.attendance.conducted >= policy.minimumAttendance).length, policy.minimumGroupSize), assessmentEvidence: this.suppressed(eligible.filter(s => s.subjects.some(subject => subject.graded >= policy.minimumGrades)).length, policy.minimumGroupSize), incompleteWindows: this.suppressed(eligible.filter(s => s.incomplete).length, policy.minimumGroupSize), missingTimestamps: this.suppressed(eligible.filter(s => s.sourceFreshness === null).length, policy.minimumGroupSize), reconciliation: 'not_performed' },
      categories: intelligenceSnapshotSchema.shape.category.options.map(category => {
        const count = eligible.filter(snapshot => snapshot.category === category).length;
        return { category, count: count >= policy.minimumGroupSize ? count : null };
      }), limitations: ['Distribution describes saved student snapshots, not a live institutional risk prediction.', 'Source freshness has not been reconciled for every student; changed source records may make saved snapshots stale.', 'Counts below the configured minimum group size are suppressed.', 'Only active students with active enrollment and the current policy/engine version are eligible.'] });
  }
  private suppressed(count: number, minimum: number) { return count >= minimum ? count : null; }
  async savePolicy(actor: Principal, input: z.infer<typeof policyWriteSchema>, context: WriteContext) {
    const command = policyWriteSchema.parse(input), at = new Date().toISOString();
    return this.store.transaction(async tx => {
      const institutionId = await this.authorize(tx, actor, ['administrator']);
      const key = hash(institutionId, actor.uid, command.operationId), operation = await tx.get(`intelligenceOperations/${key}`);
      if (operation) {
        if (operation.data.fingerprint !== hash(command)) throw conflict();
        return policyResponseSchema.parse(operation.data.response);
      }
      const previous = await tx.get(`supportPolicies/${institutionId}`), version = previous ? supportPolicySchema.parse(previous.data.policy).version : 0;
      if (command.expectedVersion !== version || command.policy.version !== version + 1) throw conflict();
      context.signal.throwIfAborted();
      const response = policyResponseSchema.parse({ policy: command.policy, configured: true, updatedAt: at });
      tx.set(`supportPolicies/${institutionId}`, { institutionId, policy: command.policy, updatedAt: at, updatedBy: actor.uid });
      tx.create(`supportPolicyRevisions/${hash(institutionId, String(command.policy.version))}`, { institutionId, ...response, actorId: actor.uid, createdAt: at });
      tx.create(`intelligenceOperations/${key}`, { institutionId, fingerprint: hash(command), response, createdAt: at });
      tx.create(`auditLogs/${key}`, { id: key, institutionId, actorId: actor.uid, action: 'support_policy.updated', targetType: 'support_policy', targetId: institutionId, fields: Object.keys(command.policy), result: 'success', requestId: context.requestId, createdAt: at });
      return response;
    });
  }
  private async current(actor: Principal, scope?: IntelligenceScope) {
    const institutionId = await this.authorize(this.store, actor, scope ? ['faculty'] : ['student']);
    const guards = await this.guards(this.store, actor, scope);
    const policy = await this.policy(actor), data = await this.evidence(actor, scope);
    const now = new Date().toISOString(), studentId = scope?.studentId ?? actor.uid;
    const scopeKey = scope ? `faculty:${actor.uid}:${scope.classroomId}` : 'student';
    const scopeSignature = hash(data.subjects.map(s => ({ id: s.id, classroomId: s.classroomId })).sort((a, b) => a.id.localeCompare(b.id)));
    const id = hash(institutionId, studentId, scopeKey);
    const fingerprint = hash(INTELLIGENCE_ENGINE_VERSION, { ...data, calculatedAt: '' }, policy.policy,
      data.assessments.map(a => ({ id: a.id, overdue: Date.parse(a.dueAt) < Date.parse(now) })));
    return { institutionId, studentId, scopeKey, scopeSignature, id, fingerprint, guards, data, policy: policy.policy, snapshot: calculateIntelligence(data, policy.policy, now) };
  }
  async twin(actor: Principal, scope?: IntelligenceScope) {
    const current = await this.current(actor, scope), row = await this.store.get(`academicIntelligence/${current.id}`);
    const saved = row && row.data.institutionId === current.institutionId && row.data.studentId === current.studentId && row.data.fingerprint === current.fingerprint;
    // A saved snapshot is never exposed after a scope or source change. Current facts are always recomputed.
    const snapshot = saved ? intelligenceSnapshotSchema.parse(row.data.snapshot) : current.snapshot;
    const historyRows = await this.store.query({ collection: 'intelligenceHistory', filters: [{ field: 'institutionId', op: '==', value: current.institutionId }, { field: 'twinId', op: '==', value: current.id }, { field: 'scopeSignature', op: '==', value: current.scopeSignature }], order: { field: 'createdAt', direction: 'desc' }, limit: 51 });
    const history = historyRows.map(h => ({ id: h.id, at: z.string().parse(h.data.createdAt), description: z.string().parse(h.data.description), fingerprint: z.string().parse(h.data.fingerprint), changes: h.data.changes ?? [], resolvedSignals: h.data.resolvedSignals ?? [] })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50);
    return twinResponseSchema.parse({ snapshot, policy: current.policy, fingerprint: current.fingerprint, persisted: !!saved, stale: !!row && !saved, savedAt: row?.data.updatedAt ?? null, history });
  }
  async predictive(actor: Principal, scope?: IntelligenceScope) {
    // Current reuses the same role, active membership, subject and evidence guards
    // as the Twin. No scenario, provider call, history read or write is necessary.
    const current = await this.current(actor, scope);
    const policy = await this.policy(actor);
    if (JSON.stringify(policy.policy) !== JSON.stringify(current.policy)) throw conflict();
    if (JSON.stringify(await this.guards(this.store, actor, scope)) !== JSON.stringify(current.guards)) throw conflict();
    return buildPredictiveBaseline(current.data, current.snapshot, current.policy, current.fingerprint, policy.configured);
  }
  async reconcile(actor: Principal, input: z.infer<typeof reconcileSchema>, context: WriteContext, scope?: IntelligenceScope) {
    const command = reconcileSchema.parse(input), current = await this.current(actor, scope), now = new Date().toISOString();
    // Bounded second read catches concurrent evidence edits. Every subsequent GET independently verifies the source fingerprint.
    const confirm = await this.current(actor, scope);
    if (confirm.fingerprint !== current.fingerprint) throw conflict();
    await this.store.transaction(async tx => {
      await this.authorize(tx, actor, scope ? ['faculty'] : ['student']);
      const guards = await this.guards(tx, actor, scope);
      if (JSON.stringify(guards) !== JSON.stringify(current.guards)) throw conflict();
      const operationId = hash(current.institutionId, actor.uid, command.operationId), operation = await tx.get(`intelligenceOperations/${operationId}`);
      if (operation) {
        if (operation.data.twinId !== current.id) throw conflict();
        return;
      }
      const previous = await tx.get(`academicIntelligence/${current.id}`), storedPolicy = await tx.get(`supportPolicies/${current.institutionId}`);
      const policy: SupportPolicy = storedPolicy ? supportPolicySchema.parse(storedPolicy.data.policy) : DEFAULT_SUPPORT_POLICY;
      if (hash(policy) !== hash(current.policy)) throw conflict();
      const prior = previous?.data.scopeSignature === current.scopeSignature ? intelligenceSnapshotSchema.parse(previous.data.snapshot) : null;
      const signals = current.snapshot.signals.map(signal => {
        const old = prior?.signals.find(s => s.key === signal.key && s.status === 'acknowledged' && s.policyVersion === signal.policyVersion && JSON.stringify(s.evidenceIds) === JSON.stringify(signal.evidenceIds) && s.observed === signal.observed && s.threshold === signal.threshold);
        return old ? { ...signal, status: old.status, acknowledgedAt: old.acknowledgedAt, acknowledgedBy: old.acknowledgedBy } : signal;
      });
      const resolved = (prior?.signals ?? []).filter(s => !signals.some(signal => signal.key === s.key)).map(s => ({ ...s, evaluatedAt: now, status: current.data.truncated || s.policyVersion !== policy.version || !current.data.subjects.some(subject => subject.id === s.subjectId) || s.evidenceIds.some(id => !current.data.evidenceIds.includes(id)) ? 'superseded' as const : 'resolved' as const }));
      const snapshot = intelligenceSnapshotSchema.parse({ ...current.snapshot, signals });
      if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 800000) throw new ApiError(422, 'SNAPSHOT_TOO_LARGE', 'This evidence snapshot requires a narrower scope before it can be saved. Official records remain available.');
      context.signal.throwIfAborted();
      tx.set(`academicIntelligence/${current.id}`, { id: current.id, institutionId: current.institutionId, studentId: current.studentId, scopeKey: current.scopeKey, scopeSignature: current.scopeSignature, fingerprint: current.fingerprint, sourceRevisions: current.guards, snapshot, updatedAt: now });
      if (previous?.data.fingerprint !== current.fingerprint) {
        const historyId = hash(current.id, command.operationId);
        const summary = prior ? `Evidence refreshed: attendance ${prior.attendance.percentage?.toFixed(1) ?? 'unknown'}% → ${snapshot.attendance.percentage?.toFixed(1) ?? 'unknown'}%; ${signals.length} current observations, ${resolved.length} resolved or superseded.` : `Initial evidence snapshot: ${signals.length} support observations.`;
        const changes = [{ metric: 'Recorded attendance', before: prior?.attendance.percentage ?? null, after: snapshot.attendance.percentage }, ...snapshot.subjects.map(subject => ({ metric: `${subject.name} weighted marks`, before: prior?.subjects.find(s => s.id === subject.id)?.performance ?? null, after: subject.performance }))].filter(change => !prior || change.before !== change.after);
        tx.create(`intelligenceHistory/${historyId}`, { id: historyId, institutionId: current.institutionId, twinId: current.id, scopeSignature: current.scopeSignature, studentId: current.studentId, createdAt: now, description: summary, changes, fingerprint: current.fingerprint, previousFingerprint: prior ? previous?.data.fingerprint ?? null : null, resolvedSignals: resolved, engineVersion: INTELLIGENCE_ENGINE_VERSION, policyVersion: policy.version });
      }
      tx.create(`intelligenceOperations/${operationId}`, { institutionId: current.institutionId, twinId: current.id, createdAt: now });
      tx.create(`auditLogs/${operationId}`, { id: operationId, institutionId: current.institutionId, actorId: actor.uid, action: 'intelligence.reconciled', targetType: 'student_intelligence', targetId: current.studentId, createdAt: now, requestId: context.requestId, result: 'success', fields: ['evidence', 'signals'] });
    });
    return this.twin(actor, scope);
  }
  async acknowledge(actor: Principal, scope: IntelligenceScope, input: z.infer<typeof acknowledgeSchema>, context: WriteContext) {
    const command = acknowledgeSchema.parse(input), current = await this.current(actor, scope), at = new Date().toISOString();
    if (command.fingerprint !== current.fingerprint) throw conflict();
    await this.store.transaction(async tx => {
      await this.authorize(tx, actor, ['faculty']);
      const guards = await this.guards(tx, actor, scope);
      if (JSON.stringify(guards) !== JSON.stringify(current.guards)) throw conflict();
      const key = hash(current.institutionId, actor.uid, command.operationId), operation = await tx.get(`intelligenceOperations/${key}`);
      if (operation) {
        if (operation.data.fingerprint !== hash(scope, command)) throw conflict();
        return;
      }
      const row = await tx.get(`academicIntelligence/${current.id}`);
      const storedPolicy = await tx.get(`supportPolicies/${current.institutionId}`);
      if (hash(storedPolicy ? supportPolicySchema.parse(storedPolicy.data.policy) : DEFAULT_SUPPORT_POLICY) !== hash(current.policy)) throw conflict();
      if (!row || row.data.fingerprint !== command.fingerprint) throw conflict();
      const snapshot = intelligenceSnapshotSchema.parse(row.data.snapshot);
      if (!snapshot.signals.some(s => s.key === command.signalKey && ['active', 'acknowledged'].includes(s.status))) throw conflict();
      snapshot.signals = snapshot.signals.map(s => s.key === command.signalKey ? { ...s, status: 'acknowledged', acknowledgedAt: at, acknowledgedBy: actor.uid } : s);
      context.signal.throwIfAborted();
      tx.set(`academicIntelligence/${current.id}`, { ...row.data, snapshot, updatedAt: at });
      tx.create(`intelligenceOperations/${key}`, { institutionId: current.institutionId, fingerprint: hash(scope, command), createdAt: at });
      tx.create(`auditLogs/${key}`, { id: key, institutionId: current.institutionId, actorId: actor.uid, action: 'support_signal.acknowledged', targetType: 'student_intelligence', targetId: current.studentId, createdAt: at, requestId: context.requestId, result: 'success', fields: ['status'] });
      tx.create(`intelligenceHistory/${key}`, { id: key, institutionId: current.institutionId, twinId: current.id, scopeSignature: current.scopeSignature, studentId: current.studentId, createdAt: at, description: `Faculty acknowledged support observation: ${command.signalKey}.`, fingerprint: current.fingerprint, engineVersion: INTELLIGENCE_ENGINE_VERSION, policyVersion: current.policy.version });
    });
    return this.twin(actor, scope);
  }
}
