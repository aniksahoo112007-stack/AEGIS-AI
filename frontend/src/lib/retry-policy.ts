import { ApiError } from '../services/api-client.js';
export function shouldRetry(count: number, error: Error): boolean {
  if (count >= 2 || !(error instanceof ApiError) || error.retryAfterMs > 60000) return false;
  return error.status === 0 || error.status === 429 || [502, 503, 504].includes(error.status);
}
export function retryDelay(attempt: number, error: Error): number {
  return Math.max(error instanceof ApiError ? error.retryAfterMs : 0, Math.min(1000 * 2 ** attempt, 8000) + Math.random() * 300);
}
