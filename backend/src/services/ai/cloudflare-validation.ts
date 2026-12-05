import { taskOutputSchema } from './task-contracts.js';
import { z } from 'zod';
import { agentOutputSchema, providerValidationSchema } from '@aegis/shared';
import type { AIInput } from './contracts.js';

type Report = z.infer<typeof providerValidationSchema>;
const fields = new Set(['summary', 'evidenceIds', 'uncertainty', 'recommendations', 'requiresHumanApproval', 'findings', 'tasks', 'questions', 'practiceFeedback', 'kind', 'text', 'title', 'rationale', 'priority', 'minutes', 'completionCriteria', 'prompt', 'referenceAnswer', 'rubric', 'score', 'feedback']);
const safePath = (path: readonly PropertyKey[]) => path.length ? path.map(key => typeof key === 'number' ? '[]' : typeof key === 'string' && fields.has(key) ? key : '*').join('.').slice(0, 160) : '$';
const atPath = (raw: unknown, path: readonly PropertyKey[]): unknown => {
  let value = raw;
  for (const key of path) {
    if (typeof key === 'number' && Array.isArray(value)) value = value[key];
    else { const object = z.record(z.string(), z.unknown()).safeParse(value); value = object.success && typeof key === 'string' && Object.hasOwn(object.data, key) ? object.data[key] : undefined; }
  }
  return value;
};

// Called only after an authoritative Groq or Cloudflare validation failure. Never retain Zod messages, values,
// unknown property names, provider text, identifiers or credential fragments.
export function providerOutputValidation(raw: unknown, input: AIInput): Report {
  const object = z.record(z.string(), z.unknown()).safeParse(raw);
  const value = object.success ? Object.fromEntries(Object.entries(object.data).filter(([key, item]) => item !== null || !['findings', 'tasks', 'questions', 'practiceFeedback'].includes(key))) : raw;
  const parsed = taskOutputSchema(input.purpose).safeParse(value);
  if (!parsed.success) return providerValidationSchema.parse({ stage: 'contract', issues: parsed.error.issues.slice(0, 12).map(issue => {
    const code = issue.code === 'invalid_type' && atPath(value, issue.path) === undefined ? 'missing_required' : issue.code;
    const allowed = providerValidationSchema.shape.issues.element.shape.code.safeParse(code);
    return { path: safePath(issue.path), code: allowed.success ? allowed.data : 'invalid_response' };
  }) });
  const output = agentOutputSchema.parse(parsed.data);
  if (!output.summary.trim()) return { stage: 'contract', issues: [{ path: 'summary', code: 'empty_summary' }] };
  const ids = new Set(input.evidence.map(item => item.id)), issues: Report['issues'] = [];
  if (output.evidenceIds.some(id => !ids.has(id))) issues.push({ path: 'evidenceIds', code: 'unknown_evidence' });
  if (ids.size && !output.evidenceIds.length) issues.push({ path: 'evidenceIds', code: 'missing_evidence' });
  for (const finding of output.findings ?? []) {
    if (finding.evidenceIds.some(id => !ids.has(id))) issues.push({ path: 'findings.[].evidenceIds', code: 'unknown_evidence' });
    if (finding.kind !== 'unknown' && !finding.evidenceIds.length) issues.push({ path: 'findings.[].evidenceIds', code: 'missing_evidence' });
  }
  for (const task of output.tasks ?? []) if (task.evidenceIds.some(id => !ids.has(id))) issues.push({ path: 'tasks.[].evidenceIds', code: 'unknown_evidence' });
  if (issues.length) return { stage: 'citations', issues: issues.slice(0, 12) };
  // The authoritative validator's final safety/secret guard failed. Do not
  // reproduce the offending substring to explain that failure.
  return { stage: 'safety', issues: [{ path: '$', code: 'unsafe_output' }] };
}

// Compatibility export for existing Cloudflare consumers and regressions.
export const cloudflareValidation = providerOutputValidation;
