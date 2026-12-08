import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const configuration = z.object({ env: z.object({ NODE_OPTIONS: z.literal('--experimental-require-module') }) });
// Child processes use real Node loaders, not Vitest's transformed module loader.
// No Firebase app, ADC, token verifier, network client or environment file is opened.
const locate = String.raw`
  const assert = require('node:assert/strict');
  const { createRequire } = require('node:module');
  const { join, dirname, parse } = require('node:path');
  const { readFileSync, existsSync } = require('node:fs');
  const { pathToFileURL } = require('node:url');
  const backend = createRequire(join(process.cwd(), 'backend', 'package.json'));
  const adminPath = backend.resolve('firebase-admin/auth');
  const admin = createRequire(adminPath);
  const jwksPath = admin.resolve('jwks-rsa');
  const jwks = createRequire(jwksPath);
  const josePath = jwks.resolve('jose');
  const packageVersion = (entry, name) => {
    for (let directory = dirname(entry); ; directory = dirname(directory)) {
      const manifest = join(directory, 'package.json');
      if (existsSync(manifest)) {
        const data = JSON.parse(readFileSync(manifest, 'utf8'));
        if (data.name === name) return data.version;
      }
      if (directory === parse(directory).root) throw new Error('Package metadata unavailable');
    }
  };
`;

const smoke = locate + String.raw`
  (async () => {
    assert.equal(process.versions.node.split('.')[0], '24');
    const jose = jwks('jose');
    const esm = await import(pathToFileURL(josePath).href);
    for (const name of ['importJWK', 'exportSPKI', 'decodeJwt', 'decodeProtectedHeader']) {
      assert.equal(typeof jose[name], 'function'); assert.equal(esm[name], jose[name]);
    }
    assert.equal(typeof backend('firebase-admin/auth').getAuth, 'function');
    assert.equal(typeof backend('firebase-admin/app').initializeApp, 'function');
    assert.equal(typeof backend('firebase-admin/firestore').getFirestore, 'function');
    assert.equal(typeof admin('jwks-rsa'), 'function');
    const { generateKeyPairSync, sign, verify } = require('node:crypto');
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic-key', alg: 'RS256', use: 'sig' };
    const { retrieveSigningKeys } = jwks('./utils');
    const keys = await retrieveSigningKeys([jwk]);
    assert.equal(keys.length, 1);
    const pem = keys[0].getPublicKey();
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'synthetic-key' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ sub: 'synthetic-module-fixture' })).toString('base64url');
    const input = header + '.' + claims;
    const signature = sign('sha256', Buffer.from(input), privateKey);
    assert.equal(verify('sha256', Buffer.from(input), pem, signature), true);
    assert.equal(verify('sha256', Buffer.from(input + '-modified'), pem, signature), false);
    const token = input + '.' + signature.toString('base64url');
    assert.equal(jose.decodeJwt(token).sub, 'synthetic-module-fixture');
    assert.equal(jose.decodeProtectedHeader(token).kid, 'synthetic-key');
    process.stdout.write(JSON.stringify({ loaded: true, cjsEsmInterop: true, signingKeyConversion: true,
      versions: { firebaseAdmin: packageVersion(adminPath, 'firebase-admin'), jwksRsa: packageVersion(jwksPath, 'jwks-rsa'), jose: packageVersion(josePath, 'jose') } }));
  })().catch(error => {
    const allowed = ['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ERR_ASSERTION'];
    const code = allowed.includes(error?.code) ? error.code : 'MODULE_COMPATIBILITY_FAILED';
    process.stderr.write(JSON.stringify({ code })); process.exitCode = 1;
  });
`;

describe('Phase07.4.2 Firebase CommonJS / ESM startup compatibility (offline)', () => {
  it('loads the actual Firebase/JWKS/JOSE chain with the configured Vercel Node24 setting', async () => {
    const raw: unknown = JSON.parse(await readFile(new URL('../../vercel.json', import.meta.url), 'utf8'));
    const config = configuration.parse(raw);
    // Inherit the operator environment unchanged; do not disable telemetry or alter secrets.
    const result = await execute(process.execPath, [config.env.NODE_OPTIONS, '--input-type=commonjs', '--eval', smoke], { cwd: root, timeout: 15000, maxBuffer: 65536, encoding: 'utf8' });
    const payload: unknown = JSON.parse(result.stdout);
    expect(z.object({ loaded: z.literal(true), cjsEsmInterop: z.literal(true), signingKeyConversion: z.literal(true), versions: z.object({ firebaseAdmin: z.string().regex(/^14\./), jwksRsa: z.string().regex(/^4\./), jose: z.string().regex(/^6\./) }) }).parse(payload)).toMatchObject({ loaded: true, signingKeyConversion: true });
  }, 20000);

  it('reproduces the disabled-require(ESM) failure so normal local Node defaults cannot hide it', async () => {
    const control = locate + String.raw`
      try { backend('firebase-admin/auth'); process.stdout.write(JSON.stringify({ code: null })); }
      catch (error) { process.stdout.write(JSON.stringify({ code: error.code === 'ERR_REQUIRE_ESM' ? error.code : 'UNEXPECTED_LOAD_ERROR' })); }
    `;
    const result = await execute(process.execPath, ['--no-experimental-require-module', '--input-type=commonjs', '--eval', control], { cwd: root, timeout: 15000, maxBuffer: 65536, encoding: 'utf8' });
    const payload: unknown = JSON.parse(result.stdout);
    expect(z.object({ code: z.string() }).parse(payload).code).toBe('ERR_REQUIRE_ESM');
  }, 20000);
});
