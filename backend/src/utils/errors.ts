import type { DeletionDetails } from '@aegis/shared';
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public deletion?: DeletionDetails, options?: ErrorOptions) { super(message, options); }
}
export function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'INTERNAL_ERROR';
}
