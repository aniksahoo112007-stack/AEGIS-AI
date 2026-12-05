import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
// Reuse service processes, never restart them. Firestore/Auth namespace requests
// by project ID, so this dedicated project cannot overwrite demo-aegis-ai data.
async function accessible(port) {
  return new Promise(resolve => { const socket = createConnection({ host: '127.0.0.1', port }); const done = result => { socket.destroy(); resolve(result); }; socket.setTimeout(1000, () => done(false)); socket.once('connect', () => done(true)); socket.once('error', () => done(false)); });
}
if (!(await accessible(8080)) || !(await accessible(9099))) {
  console.error('BLOCKED: existing emulator services are unavailable. No service was started, stopped, reset or reseeded.'); process.exitCode = 1;
} else {
  console.log('Testing isolated project demo-aegis-phase041-test on running emulator services. Normal demo project remains untouched.');
  const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--root', 'backend', '--config', 'vitest.workflows.config.ts'], { cwd: resolve(import.meta.dirname, '..'), windowsHide: true, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test', AI_PROVIDER: 'mock', FIREBASE_MODE: 'emulator', FIREBASE_PROJECT_ID: 'demo-aegis-phase041-test', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' } });
  const timer = setTimeout(() => { console.error('Integration test budget exceeded; only the owned test runner is stopped. Existing emulators remain running.'); child.kill('SIGTERM'); }, 120000);
  child.on('error', error => { clearTimeout(timer); console.error(`Test runner unavailable: ${error.message}`); process.exitCode = 1; });
  child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; });
}
