import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { localEnv } from './fixtures.js';
describe('environment isolation', () => {
  it('accepts isolated local configuration', () => { expect(parseEnv(localEnv).AI_PROVIDER).toBe('mock'); });
  it('rejects production with emulators', () => { expect(() => parseEnv({ ...localEnv, NODE_ENV: 'production' })).toThrow(); });
  it('rejects a live project in emulator mode', () => { expect(() => parseEnv({ ...localEnv, FIREBASE_PROJECT_ID: 'live-aegis' })).toThrow(); });
  it('rejects a non-loopback emulator', () => { expect(() => parseEnv({ ...localEnv, FIRESTORE_EMULATOR_HOST: 'evil.example:8080' })).toThrow(); });
  it('requires explicit Gemini key and model', () => { expect(() => parseEnv({ ...localEnv, AI_PROVIDER: 'gemini' })).toThrow(); });
  it('rejects wildcard and insecure production CORS', () => { expect(() => parseEnv({ ...localEnv, CORS_ORIGINS: '*' })).toThrow(); });
  it('requires no emulator environment in real mode', () => { expect(() => parseEnv({ ...localEnv, FIREBASE_MODE: 'production', FIREBASE_PROJECT_ID: 'live-aegis' })).toThrow(); });
});
