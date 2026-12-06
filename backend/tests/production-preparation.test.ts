import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
describe('Phase05.2 production preparation guards, no cloud calls', () => {
  const production = { NODE_ENV: 'production', FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'synthetic-cloud', FIREBASE_CLOUD_APPROVED: 'true', FIREBASE_CREDENTIAL_PROJECT_ID: 'synthetic-cloud', FIREBASE_WEB_API_KEY: 'synthetic-public-key', CORS_ORIGINS: 'https://app.example.test' };
  it('keeps existing emulator configuration isolated and email disabled', () => { expect(parseEnv(localEnv)).toMatchObject({ FIREBASE_MODE: 'emulator', FIREBASE_CLOUD_APPROVED: false, EMAIL_ENABLED: false }); });
  it.each([{ FIREBASE_CLOUD_APPROVED: 'false' }, { FIREBASE_CREDENTIAL_PROJECT_ID: 'wrong-project' }, { FIREBASE_WEB_API_KEY: '' }, { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }, { FIREBASE_PROJECT_ID: 'demo-cloud' }])('refuses unsafe cloud configuration %j', invalid => { expect(() => parseEnv({ ...production, ...invalid })).toThrow(); });
  it('accepts approved structure without claiming live credentials or connection', () => { expect(parseEnv(production).FIREBASE_MODE).toBe('production'); });
  it('does not activate email without explicit approved configuration', () => { expect(() => parseEnv({ ...production, EMAIL_ENABLED: 'true' })).toThrow(); expect(() => parseEnv({ ...localEnv, EMAIL_ENABLED: 'true' })).toThrow(); });
});
