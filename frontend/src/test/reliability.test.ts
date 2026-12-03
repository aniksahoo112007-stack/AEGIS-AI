import { describe, expect, it } from 'vitest';
import { createQueryClient, retryDelay, shouldRetry } from '../lib/query';
import { ApiError, parseRetryAfter } from '../services/api';
describe('query reliability', () => {
  it('never retries authorization or validation failures', () => { for (const status of [400, 401, 403, 404]) expect(shouldRetry(0, new ApiError(status, 'FAIL', 'Unavailable'))).toBe(false); });
  it('bounds retries and respects long Retry-After', () => { expect(shouldRetry(1, new ApiError(429, 'RATE_LIMITED', 'Wait', 5000))).toBe(true); expect(shouldRetry(2, new ApiError(429, 'RATE_LIMITED', 'Wait'))).toBe(false); expect(shouldRetry(0, new ApiError(429, 'RATE_LIMITED', 'Wait', 120000))).toBe(false); expect(retryDelay(0, new ApiError(429, 'RATE_LIMITED', 'Wait', 5000))).toBeGreaterThanOrEqual(5000); });
  it('understands HTTP-date Retry-After values', () => { expect(parseRetryAfter('3')).toBe(3000); expect(parseRetryAfter('Thu, 03 Dec 2026 12:00:10 GMT', Date.parse('2026-12-03T12:00:00Z'))).toBe(10000); });
  it('deduplicates concurrent identical queries', async () => {
    const client = createQueryClient(); let calls = 0;
    const queryFn = async () => { calls++; await new Promise(resolve => setTimeout(resolve, 10)); return { value: 1 }; };
    await Promise.all([client.fetchQuery({ queryKey: ['same'], queryFn }), client.fetchQuery({ queryKey: ['same'], queryFn })]);
    expect(calls).toBe(1); client.clear();
  });
  it('retains the last valid data when a refresh fails', async () => {
    const client = createQueryClient(); const key = ['retained']; client.setQueryData(key, { value: 42 });
    await expect(client.fetchQuery({ queryKey: key, staleTime: 0, retry: false, queryFn: async () => { throw new ApiError(503, 'UNAVAILABLE', 'Unavailable'); } })).rejects.toThrow();
    expect(client.getQueryData(key)).toEqual({ value: 42 }); client.clear();
  });
});
