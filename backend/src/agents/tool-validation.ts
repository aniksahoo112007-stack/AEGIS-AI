import { z } from 'zod';
import { toolInputValidationSchema } from '@aegis/shared';
import { ApiError } from '../utils/errors.js';

type Report = z.infer<typeof toolInputValidationSchema>;
const fields = new Set(['questions', 'prompt', 'referenceAnswer', 'rubric', 'objective', 'tasks', 'title', 'rationale', 'evidenceIds', 'priority', 'minutes', 'completionCriteria', 'target', 'remaining', 'commitment', 'score', 'maximum']);
function atPath(input: unknown, path: readonly PropertyKey[]): unknown {
  let value = input;
  for (const key of path) {
    if (typeof key === 'number' && Array.isArray(value)) value = value[key];
    else { const object = z.record(z.string(), z.unknown()).safeParse(value); value = object.success && typeof key === 'string' && Object.hasOwn(object.data, key) ? object.data[key] : undefined; }
  }
  return value;
}
export class ToolInputValidationError extends ApiError {
  constructor(code: 'AI_TOOL_INPUT' | 'AGENT_TOOL_INPUT' | 'AI_EXAMINER_OUTPUT', public toolValidation: Report) {
    super(400, code, code === 'AI_EXAMINER_OUTPUT' ? 'The Examiner response did not contain a valid practice draft. No assessment was created.' : 'The requested tool input is invalid.');
  }
}
export function toolInputFailure(code: 'AI_TOOL_INPUT' | 'AGENT_TOOL_INPUT' | 'AI_EXAMINER_OUTPUT', tool: string, input: unknown, error: z.ZodError): ToolInputValidationError {
  const issues = error.issues.slice(0, 12).map(issue => {
    const candidate = issue.code === 'invalid_type' && atPath(input, issue.path) === undefined ? 'missing_required' : issue.code;
    const parsed = toolInputValidationSchema.shape.issues.element.shape.code.safeParse(candidate);
    return { path: issue.path.length ? issue.path.map(key => typeof key === 'number' ? '[]' : typeof key === 'string' && fields.has(key) ? key : '*').join('.').slice(0, 160) : '$', code: parsed.success ? parsed.data : 'invalid_input' as const };
  });
  return new ToolInputValidationError(code, toolInputValidationSchema.parse({ tool, boundary: code === 'AI_EXAMINER_OUTPUT' ? 'examiner_output' : 'tool_input', issues }));
}
