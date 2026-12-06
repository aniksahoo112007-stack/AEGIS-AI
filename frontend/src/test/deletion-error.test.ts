import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient } from '../services/api-client';
describe('deletion dependency error transport, mocked fetch only', () => {
  it('preserves safe dependency diagnostics and ordinary HTTP error classification', async () => {
    const user = { uid: 'admin', getIdToken: async () => 'synthetic-token' };
    const deletion = { recoveryRequired: false, dependencies: [{ category: 'Classroom enrollments', kind: 'relationship', count: 1, countExact: true, names: ['Section 1'], action: 'Remove the unused enrollment first.' }] };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ success: false, error: { code: 'DELETE_DEPENDENCIES', message: 'Resolve the listed dependencies.', deletion }, requestId: 'synthetic' }), { status: 409, headers: { 'content-type': 'application/json' } }));
    const api = createApiClient({ baseUrl: 'http://127.0.0.1:5000', production: false, getUser: () => user, signOut: vi.fn(), fetch: fetcher });
    await expect(api('/admin/users/unused/delete', z.unknown(), { patch: {} })).rejects.toMatchObject({ status: 409, code: 'DELETE_DEPENDENCIES', deletion });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
