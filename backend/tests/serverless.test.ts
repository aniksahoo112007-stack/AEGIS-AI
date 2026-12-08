import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServerlessHandler } from '../src/serverless.js';
import { measureStage, retainWorkflow, withExecutionContext, type StageMeasurement } from '../src/utils/execution-context.js';
import { injectHttp } from './inject-http.js';
import { parseServiceAccount } from '../src/config/service-account.js';
import { parseEnv } from '../src/config/env.js';
import { localEnv, decodedToken } from './fixtures.js';
import { createApp } from '../src/app.js';
import { userSchema } from '@aegis/shared';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('Vercel request lifetime and isolated initialization', () => {
  it('shares cold initialization and retains work after the response without blocking the response', async () => {
    const initialized = deferred<void>(), background = deferred<void>(), retained: Promise<unknown>[] = [];
    const application = express();
    application.get('/start', (_req, res) => { retainWorkflow(background.promise); res.json({ accepted: true }); });
    const initialize = vi.fn(async () => { await initialized.promise; return application; });
    const handler = createServerlessHandler(initialize, work => { retained.push(work); });
    const adapter = express(); adapter.use((req, res) => { void handler(req, res); });
    const first = injectHttp(adapter, '/start'), second = injectHttp(adapter, '/start');
    expect(initialize).toHaveBeenCalledTimes(1); initialized.resolve();
    expect((await first).status).toBe(200); expect((await second).status).toBe(200);
    expect(retained).toEqual([background.promise, background.promise]);
    background.resolve(); await Promise.all(retained);
  });
  it('retries failed initialization later and never exposes its private error', async () => {
    const application = express(); application.get('/health', (_req, res) => res.json({ ok: true }));
    const initialize = vi.fn(async () => application).mockRejectedValueOnce(new Error('PRIVATE_KEY_DO_NOT_LOG'));
    const handler = createServerlessHandler(initialize, () => undefined), adapter = express();
    adapter.use((req, res) => { void handler(req, res); });
    const failed = await injectHttp(adapter, '/health');
    expect(failed.status).toBe(503); expect(await failed.text()).not.toContain('PRIVATE_KEY_DO_NOT_LOG');
    expect((await injectHttp(adapter, '/health')).status).toBe(200); expect(initialize).toHaveBeenCalledTimes(2);
  });
  it('does not leak retention hooks or timings between concurrent Fluid requests', async () => {
    const a = deferred<void>(), b = deferred<void>(), aWork = Promise.resolve(), bWork = Promise.resolve();
    const one = vi.fn(), two = vi.fn(), measurements: StageMeasurement[] = [];
    const first = withExecutionContext({ requestId: 'server-a', retain: one, report: item => measurements.push(item) }, async () => {
      await a.promise; retainWorkflow(aWork); await measureStage('validation', async () => 'private content');
    });
    const second = withExecutionContext({ requestId: 'server-b', retain: two, report: item => measurements.push(item) }, async () => {
      await b.promise; retainWorkflow(bWork); await expect(measureStage('governance_authorization', async () => { throw new Error('private input'); })).rejects.toThrow('private input');
    });
    b.resolve(); a.resolve(); await Promise.all([first, second]);
    expect(one).toHaveBeenCalledExactlyOnceWith(aWork); expect(two).toHaveBeenCalledExactlyOnceWith(bWork);
    expect(measurements).toEqual(expect.arrayContaining([
      { requestId: 'server-a', stage: 'validation', outcome: 'ok', durationMs: expect.any(Number) },
      { requestId: 'server-b', stage: 'governance_authorization', outcome: 'error', durationMs: expect.any(Number) },
    ]));
    expect(JSON.stringify(measurements)).not.toContain('private');
    const unrelated = Promise.resolve(); retainWorkflow(unrelated);
    expect(one).toHaveBeenCalledTimes(1); expect(two).toHaveBeenCalledTimes(1);
  });
  it('keeps fresh authentication and profile authorization on every request', async () => {
    const at = new Date().toISOString();
    const profile = userSchema.parse({ id: 'student', institutionId: 'institution-a', role: 'student', displayName: 'Fixture', status: 'active', synthetic: true, academicGoal: '', theme: 'light', email: null, createdAt: at, updatedAt: at });
    const verify = vi.fn(async () => decodedToken('student', { role: 'student', institutionId: 'institution-a', email_verified: true }));
    const users = { ensure: vi.fn(async () => profile), updateOwn: vi.fn(async () => profile) };
    const academics = { dashboard: vi.fn(async () => { throw new Error('Should not read academic data'); }) };
    const initialize = vi.fn(async () => createApp({ env: parseEnv(localEnv), verifyToken: verify, users, academics }));
    const handler = createServerlessHandler(initialize, () => undefined), adapter = express();
    adapter.use((req, res) => { void handler(req, res); });
    expect((await injectHttp(adapter, '/api/v1/profile')).status).toBe(401);
    expect((await injectHttp(adapter, '/api/v1/profile', { headers: { Authorization: 'Bearer fixture' } })).status).toBe(200);
    profile.status = 'suspended';
    expect((await injectHttp(adapter, '/api/v1/profile', { headers: { Authorization: 'Bearer fixture' } })).status).toBe(403);
    expect(initialize).toHaveBeenCalledTimes(1); expect(verify).toHaveBeenCalledTimes(2); expect(users.ensure).toHaveBeenCalledTimes(2);
    expect(academics.dashboard).not.toHaveBeenCalled();
  });
});

describe('server-only Firebase credential parsing', () => {
  const project = 'synthetic-cloud';
  // Synthetic format fixture only; not a valid signing key and never sent to Firebase.
  const key = '-----BEGIN PRIVATE KEY-----\nSYNTHETIC_NOT_A_SIGNING_KEY\n-----END PRIVATE KEY-----\n';
  const account = { type: 'service_account', project_id: project, client_email: 'fixture@synthetic-cloud.iam.gserviceaccount.com', private_key: key };
  it('accepts raw JSON and escaped newlines with exact project matching', () => {
    expect(parseServiceAccount(JSON.stringify(account), project)).toEqual({ projectId: project, clientEmail: account.client_email, privateKey: key });
    expect(parseServiceAccount(JSON.stringify({ ...account, private_key: key.replace(/\n/g, '\\n') }), project).privateKey).toBe(key);
  });
  it.each(['not json', '{}', JSON.stringify({ ...account, project_id: 'another-project' }), JSON.stringify({ ...account, private_key: 'private-invalid-value' })])('rejects malformed or foreign configuration without raw secret content', value => {
    expect(() => parseServiceAccount(value, project)).toThrow(/Firebase server credential/);
    try { parseServiceAccount(value, project); } catch (error) { expect(String(error)).not.toContain(value); expect(String(error)).not.toContain('private-invalid-value'); }
  });
  it('keeps ADC optional and forbids server secrets in emulator mode', () => {
    expect(parseEnv(localEnv).FIREBASE_SERVICE_ACCOUNT_JSON).toBeUndefined();
    expect(() => parseEnv({ ...localEnv, FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(account) })).toThrow('forbidden in emulator');
  });
});
