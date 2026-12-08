import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firebaseServices } from '../src/config/firebase.js';
import { parseEnv } from '../src/config/env.js';

const sdk = vi.hoisted(() => {
  const app = { options: { projectId: 'synthetic-cloud' } };
  const credential = { getAccessToken: vi.fn(async () => ({ access_token: 'synthetic-not-valid', expires_in: 3600 })) };
  const read = vi.fn(async () => ({})), getUser = vi.fn(async () => { throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' }); });
  return { app, credential, read, getUser, getApps: vi.fn((): (typeof app)[] => []), initializeApp: vi.fn(() => app), cert: vi.fn(() => credential), applicationDefault: vi.fn(() => credential) };
});
vi.mock('firebase-admin/app', () => ({ getApps: sdk.getApps, initializeApp: sdk.initializeApp, cert: sdk.cert, applicationDefault: sdk.applicationDefault }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: sdk.getUser }) }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({ collection: () => ({ doc: () => ({ get: sdk.read }) }) }) }));
const cloud = { NODE_ENV: 'test', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-not-real' };
const secret = JSON.stringify({ type: 'service_account', project_id: 'synthetic-cloud', client_email: 'fixture@synthetic-cloud.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nSYNTHETIC\n-----END PRIVATE KEY-----\n' });

describe('Firebase initialization without ambient Vercel ADC', () => {
  beforeEach(() => {
    vi.clearAllMocks(); sdk.getApps.mockReturnValue([]);
    vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', undefined); vi.stubEnv('FIRESTORE_EMULATOR_HOST', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());
  it('uses server-only credentials without issuing readiness probes during initialization', async () => {
    const services = firebaseServices(parseEnv({ ...cloud, FIREBASE_SERVICE_ACCOUNT_JSON: secret }));
    expect(sdk.cert).toHaveBeenCalledTimes(1); expect(sdk.applicationDefault).not.toHaveBeenCalled();
    expect(sdk.initializeApp).toHaveBeenCalledWith({ projectId: 'synthetic-cloud', credential: sdk.credential });
    expect(sdk.credential.getAccessToken).not.toHaveBeenCalled(); expect(sdk.read).not.toHaveBeenCalled();
    await services.verifyCredentials(); expect(sdk.read).toHaveBeenCalledTimes(1); expect(sdk.getUser).toHaveBeenCalledTimes(1);
  });
  it('preserves ADC when the server-only secret is absent', () => {
    firebaseServices(parseEnv(cloud)); expect(sdk.applicationDefault).toHaveBeenCalledTimes(1); expect(sdk.cert).not.toHaveBeenCalled();
  });
  it('reuses only an app belonging to the exact project', () => {
    sdk.getApps.mockReturnValue([sdk.app]); firebaseServices(parseEnv(cloud)); expect(sdk.initializeApp).not.toHaveBeenCalled();
    sdk.getApps.mockReturnValue([{ options: { projectId: 'foreign-project' } }]);
    expect(() => firebaseServices(parseEnv(cloud))).toThrow('another project');
  });
  it('rejects cross-project credentials before SDK initialization', () => {
    expect(() => firebaseServices(parseEnv({ ...cloud, FIREBASE_SERVICE_ACCOUNT_JSON: secret.replaceAll('synthetic-cloud', 'foreign-project') }))).toThrow('Trusted Firebase Admin credentials');
    expect(sdk.cert).not.toHaveBeenCalled(); expect(sdk.initializeApp).not.toHaveBeenCalled();
  });
  it('refuses ambient emulator configuration in cloud mode', () => {
    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080');
    expect(() => firebaseServices(parseEnv(cloud))).toThrow('process-wide emulator'); expect(sdk.initializeApp).not.toHaveBeenCalled();
  });
});
