export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'INTERNAL_ERROR';
}
