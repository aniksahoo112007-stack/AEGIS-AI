import { createHash } from 'node:crypto';
import { institutionDataPolicySchema, dataGovernanceStatusSchema, userSchema, type DataGovernanceStatus } from '@aegis/shared';
import type { AcademicReader, AcademicStore } from '../repositories/academic-store.js';
import type { Env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';
const listed = (csv: string, value: string) => csv.split(',').map(v => v.trim()).filter(Boolean).includes(value);
/** Bounded independent reads only; no cross-request cache or authorization reuse. */
async function readBatch<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += 8) results.push(...await Promise.all(items.slice(offset, offset + 8).map(read)));
  return results;
}
export const governancePath = (scope: string) => `institutionDataGovernance/${scope}`;
export async function institutionGovernance(reader: AcademicReader, env: Env, scope: string): Promise<DataGovernanceStatus> {
  const [institution, row] = await Promise.all([reader.get(`institutions/${scope}`), reader.get(governancePath(scope))]);
  const parsed = institutionDataPolicySchema.safeParse(row?.data), policy = parsed.success && parsed.data.institutionId === scope ? parsed.data : null;
  const local = !row && env.FIREBASE_MODE === 'emulator' && institution?.data.synthetic !== false;
  const classification = policy?.classification ?? (local ? 'synthetic_demo' : 'institutional');
  const blockers: string[] = [];
  if (institution?.data.status !== 'active') blockers.push('The institution is not active.');
  if (row && !policy) blockers.push('Institutional governance requires trusted reconciliation.');
  if (!policy?.externalAI && !local || institution?.data.externalAIBlocked === true) blockers.push('Protected mode: external AI processing is blocked. A trusted operator must review approval.');
  if (policy && !listed(env.AI_GOVERNANCE_OPERATORS, policy.operator)) blockers.push('The policy operator is not approved by server configuration.');
  if (classification === 'synthetic_demo') {
    if (!listed(env.AI_SYNTHETIC_INSTITUTIONS, scope)) blockers.push('This synthetic institution is not in the server demonstration allowlist.');
    if (env.FIREBASE_MODE === 'production' && institution?.data.synthetic !== true) blockers.push('Cloud demonstration designation does not match the institution classification.');
  } else {
    if (env.AI_DATA_POLICY !== 'institutional_approved') blockers.push('The global AI data policy prohibits external processing of institutional data.');
    if (!listed(env.AI_INSTITUTIONAL_APPROVED_INSTITUTIONS, scope)) blockers.push('This institution lacks operator-level real-data authorization.');
    if (!policy?.institutionalApproval) blockers.push('Documented institutional approval is required.');
    if (institution?.data.synthetic === true) blockers.push('Institution and policy classification disagree.');
  }
  const enabled = institution?.data.externalAIBlocked !== true && (policy?.externalAI || local);
  return dataGovernanceStatusSchema.parse({ classification, mode: enabled ? classification === 'synthetic_demo' ? 'synthetic_demo' : 'institutional_approved' : 'protected', revision: policy?.revision ?? 0, externalAIEligible: blockers.length === 0, globalPolicy: env.AI_DATA_POLICY, blockers, updatedAt: policy?.updatedAt ?? null });
}
/** Classification is not an execution permission; never relabel an existing record. */
export async function recordSynthetic(reader: AcademicReader, env: Env, scope: string, previous?: Record<string, unknown> | null) {
  if (previous) return previous.synthetic === true;
  const status = await institutionGovernance(reader, env, scope);
  if (status.blockers.includes('Institutional governance requires trusted reconciliation.') || status.blockers.includes('Cloud demonstration designation does not match the institution classification.') || status.blockers.includes('Institution and policy classification disagree.')) throw new ApiError(409, 'DATA_GOVERNANCE_INVALID', 'Ask a trusted operator to reconcile institution classification.');
  return status.classification === 'synthetic_demo';
}
export function assertDataClass(scope: string, synthetic: boolean, row: Record<string, unknown> | undefined | null) {
  if (!row || row.institutionId !== scope || typeof row.synthetic !== 'boolean' || row.synthetic !== synthetic) throw new ApiError(403, 'AI_DATA_CLASS_MISMATCH', 'Academic sources are missing, mixed, or outside the approved institutional data classification. No external inference is authorized.');
}
/** Trusted operator/IAM boundary only; no web route may call this grant operation. */
export async function applyOperatorPolicy(store: AcademicStore, env: Env, input: { institutionId: string; externalAI: boolean; expectedRevision: number; operator: string; operatorApproval: string; institutionalApproval: string | null }) {
  if (!listed(env.AI_GOVERNANCE_OPERATORS, input.operator)) throw new ApiError(403, 'GOVERNANCE_OPERATOR_DENIED', 'A server-approved trusted operator is required.');
  return store.transaction(async tx => {
    const institution = await tx.get(`institutions/${input.institutionId}`), previous = await tx.get(governancePath(input.institutionId));
    if (institution?.data.status !== 'active') throw new ApiError(403, 'GOVERNANCE_SCOPE_DENIED', 'The institution is unavailable.');
    const old = previous ? institutionDataPolicySchema.parse(previous.data) : null;
    if ((old?.revision ?? 0) !== input.expectedRevision || old && old.institutionId !== input.institutionId) throw new ApiError(409, 'GOVERNANCE_CONFLICT', 'Read the current institutional policy before applying a new approval.');
    // Synthetic designation is immutable here and can only be created with a NEW isolated institution.
    if (!old && institution.data.synthetic === true) throw new ApiError(409, 'GOVERNANCE_CLASS_CONFLICT', 'Existing synthetic records cannot be adopted by an institutional approval. Use the isolated demonstration creation procedure.');
    const classification = old?.classification ?? 'institutional';
    if (input.externalAI && (classification === 'institutional' && (env.AI_DATA_POLICY !== 'institutional_approved' || !listed(env.AI_INSTITUTIONAL_APPROVED_INSTITUTIONS, input.institutionId) || !input.institutionalApproval) || classification === 'synthetic_demo' && !listed(env.AI_SYNTHETIC_INSTITUTIONS, input.institutionId))) throw new ApiError(403, 'GOVERNANCE_GLOBAL_POLICY', 'Global policy and institution-specific documented approvals are required.');
    const at = new Date().toISOString();
    // expectedRevision is command metadata, never persisted in the strict policy.
    const { expectedRevision: _expectedRevision, ...fields } = input;
    const saved = institutionDataPolicySchema.parse({ ...fields, classification, revision: (old?.revision ?? 0) + 1, updatedAt: at });
    const key = createHash('sha256').update(JSON.stringify([input.institutionId, saved.revision])).digest('hex');
    tx.set(governancePath(input.institutionId), saved); tx.set(`institutions/${input.institutionId}`, { ...institution.data, externalAIBlocked: !input.externalAI });
    tx.create(`institutionGovernanceRevisions/${key}`, saved);
    tx.create(`auditLogs/${key}`, { institutionId: input.institutionId, actorId: input.operator, action: 'institution.ai_policy_updated', targetType: 'institution', targetId: input.institutionId, createdAt: at, result: 'success', fields: ['externalAI', 'revision'] });
    return saved;
  });
}

export async function authorizeWorkflowEvidence(reader: AcademicReader, env: Env, actorId: string,
  scope: { institutionId: string; studentId: string; subjectIds: string[] },
  snapshot: { goals: { id: string }[]; topicMastery: { topicId: string }[] }, groups: { sourceIds: string[] }[]) {
  const policy = await institutionGovernance(reader, env, scope.institutionId);
  if (!policy.externalAIEligible) throw new ApiError(403, 'AI_PRIVACY_POLICY', 'Institutional governance or global policy blocks external academic AI processing. Review Institution Settings.');
  const synthetic = policy.classification === 'synthetic_demo', institutionId = scope.institutionId;
  for (const row of await readBatch([...new Set([actorId, scope.studentId])], uid => reader.get(`users/${uid}`))) {
    assertDataClass(institutionId, synthetic, row?.data);
    if (row?.data.status !== 'active' || row.data.passwordChangeRequired || row.data.deletionOperation) throw new ApiError(403, 'AI_SCOPE_DENIED', 'Current account authorization is unavailable.');
  }
  const subjectIds = new Set(scope.subjectIds), classrooms = new Set<string>(), seen = new Set<string>();
  const subjectRows = await readBatch([...subjectIds], async subjectId => ({ subjectId, row: await reader.get(`subjects/${subjectId}`) }));
  for (const { subjectId, row } of subjectRows) {
    assertDataClass(institutionId, synthetic, row?.data);
    if (typeof row?.data.classroomId !== 'string') throw new ApiError(403, 'AI_DATA_CLASS_MISMATCH', 'Subject evidence is incomplete.');
    classrooms.add(row.data.classroomId); seen.add(subjectId);
  }
  for (const row of await readBatch([...classrooms], classroomId => reader.get(`classrooms/${classroomId}`))) assertDataClass(institutionId, synthetic, row?.data);
  const query = async (collection: string, fields: { field: string; op: '=='; value: string }[], limit: number) => {
    const rows = await reader.query({ collection, filters: [{ field: 'institutionId', op: '==', value: institutionId }, ...fields], limit: limit + 1 });
    if (rows.length > limit) throw new ApiError(422, 'AI_EVIDENCE_WINDOW', 'Narrow the evidence scope before external processing.');
    return rows;
  };
  const enrollment = await query('enrollments', [{ field: 'studentId', op: '==', value: scope.studentId }, { field: 'status', op: '==', value: 'active' }], 10);
  for (const classroomId of classrooms) {
    const rows = enrollment.filter(row => row.data.classroomId === classroomId);
    if (!rows.length) throw new ApiError(403, 'AI_SCOPE_DENIED', 'Current enrollment is required.');
    for (const row of rows) assertDataClass(institutionId, synthetic, row.data);
  }
  const goalIds = new Set(snapshot.goals.map(goal => goal.id)), topicIds = new Set(snapshot.topicMastery.map(topic => topic.topicId)), foundTopics = new Set<string>();
  const sources = await Promise.all(['attendanceRecords', 'assessmentAttempts', 'personalGoals', 'studentTopicMastery'].map(async collection => ({
    collection, rows: await query(collection, [{ field: 'studentId', op: '==', value: scope.studentId }], collection === 'personalGoals' || collection === 'studentTopicMastery' ? 100 : 1000),
  })));
  for (const { collection, rows } of sources) {
    for (const row of rows) {
      const selected = collection === 'personalGoals' ? goalIds.has(row.id) : collection === 'studentTopicMastery' ? typeof row.data.topicId === 'string' && topicIds.has(row.data.topicId) : subjectIds.has(String(row.data.subjectId)) && classrooms.has(String(row.data.classroomId));
      if (selected) { assertDataClass(institutionId, synthetic, row.data); seen.add(row.id); if (collection === 'studentTopicMastery' && typeof row.data.topicId === 'string') foundTopics.add(row.data.topicId); }
    }
  }
  if ([...topicIds].some(topicId => !foundTopics.has(topicId))) throw new ApiError(403, 'AI_DATA_CLASS_MISMATCH', 'Topic source classification could not be verified.');
  for (const row of await readBatch([...topicIds], topicId => reader.get(`learningTopics/${topicId}`))) assertDataClass(institutionId, synthetic, row?.data);
  for (const rows of await readBatch([...classrooms], classroomId => query('assessments', [{ field: 'classroomId', op: '==', value: classroomId }], 1000))) {
    for (const row of rows) if (subjectIds.has(String(row.data.subjectId)) && ['published', 'closed'].includes(String(row.data.status))) { assertDataClass(institutionId, synthetic, row.data); seen.add(row.id); }
  }
  if ([...groups.flatMap(group => group.sourceIds), ...goalIds].some(sourceId => !seen.has(sourceId))) throw new ApiError(403, 'AI_DATA_CLASS_MISMATCH', 'Current source classification could not be verified.');
  return policy;
}

/** Creates only an absent, isolated demo institution; an exact interrupted operation may resume. */
export async function createSyntheticInstitution(store: AcademicStore, env: Env, input: { institutionId: string; name: string; ownerId: string; ownerEmail: string; operator: string; operatorApproval: string }) {
  if (!listed(env.AI_GOVERNANCE_OPERATORS, input.operator) || !listed(env.AI_SYNTHETIC_INSTITUTIONS, input.institutionId)) throw new ApiError(403, 'GOVERNANCE_OPERATOR_DENIED', 'An approved operator and exact synthetic institution allowlist entry are required.');
  const at = new Date().toISOString(), policy = institutionDataPolicySchema.parse({ institutionId: input.institutionId, classification: 'synthetic_demo', externalAI: true, revision: 1, operator: input.operator, operatorApproval: input.operatorApproval, institutionalApproval: null, updatedAt: at });
  const owner = userSchema.parse({ id: input.ownerId, email: input.ownerEmail, displayName: 'Demonstration administrator', role: 'administrator', institutionId: input.institutionId, status: 'active', synthetic: true, academicGoal: '', theme: 'light', createdAt: at, updatedAt: at, onboarding: 'ready' });
  const key = createHash('sha256').update(JSON.stringify(['isolated-demo', env.FIREBASE_PROJECT_ID, input.institutionId, input.ownerId])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return store.transaction(async tx => {
    const institution = await tx.get(`institutions/${input.institutionId}`), profile = await tx.get(`users/${input.ownerId}`), governance = await tx.get(governancePath(input.institutionId)), operation = await tx.get(`auditLogs/${key}`);
    if (institution || profile || governance || operation) {
      const savedPolicy = institutionDataPolicySchema.safeParse(governance?.data);
      if (savedPolicy.success && savedPolicy.data.institutionId === input.institutionId && savedPolicy.data.classification === 'synthetic_demo' && institution?.data.status === 'active' && profile?.data.status === 'active' && profile.data.role === 'administrator' && profile.data.id === input.ownerId && profile.data.email === input.ownerEmail && profile.data.passwordChangeRequired !== true && !profile.data.deletionOperation && operation?.data.action === 'institution.synthetic_demo_created' && operation.data.fingerprint === fingerprint && institution?.data.ownerId === input.ownerId && institution.data.synthetic === true && profile?.data.institutionId === input.institutionId && profile.data.synthetic === true && governance?.data.operatorApproval === input.operatorApproval) return { replayed: true };
      throw new ApiError(409, 'DEMO_INSTITUTION_EXISTS', 'Existing institutions, accounts and records cannot be adopted or reclassified as a demonstration. Use new isolated identities.');
    }
    for (const collection of ['users', 'departments', 'classrooms', 'subjects', 'enrollments', 'attendanceRecords', 'attendanceSessions', 'assessments', 'assessmentAttempts', 'personalGoals', 'learningTopics', 'studentTopicMastery', 'academicSupportNotes', 'academicIntelligence', 'agentWorkflowRuns', 'agentPracticeDrafts', 'agentPracticeAttempts', 'supportPolicies']) {
      const existing = await tx.query({ collection, filters: [{ field: 'institutionId', op: '==', value: input.institutionId }], limit: 1 });
      if (existing.length) throw new ApiError(409, 'DEMO_INSTITUTION_EXISTS', 'Existing institutional records cannot be adopted by a new demonstration. Choose an unused institution identifier.');
    }
    if (input.name.trim().length < 2 || input.name.length > 100) throw new ApiError(400, 'DEMO_NAME_INVALID', 'Use a descriptive institution name of2-100 characters.');
    tx.create(`institutions/${input.institutionId}`, { id: input.institutionId, name: input.name, ownerId: input.ownerId, status: 'active', synthetic: true, revision: 0, createdAt: at, updatedAt: at });
    tx.create(`users/${input.ownerId}`, owner); tx.create(governancePath(input.institutionId), policy);
    tx.create(`auditLogs/${key}`, { institutionId: input.institutionId, actorId: input.operator, action: 'institution.synthetic_demo_created', targetType: 'institution', targetId: input.institutionId, result: 'success', fingerprint, fields: ['classification', 'ownerId'], createdAt: at });
    return { replayed: false };
  });
}
