import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
// A separate demo project and ports prevent tests from touching demonstration data.
const root = resolve(import.meta.dirname, '..'), directory = join(root, 'artifacts', 'phase04');
await mkdir(directory, { recursive: true });
const config = join(directory, 'firebase-isolated.json');
await writeFile(config, JSON.stringify({ firestore: { rules: join(root, 'firebase', 'firestore.rules'), indexes: join(root, 'firebase', 'firestore.indexes.json') }, emulators: { auth: { host: '127.0.0.1', port: 9199 }, firestore: { host: '127.0.0.1', port: 8180 }, hub: { host: '127.0.0.1', port: 4501 }, logging: { host: '127.0.0.1', port: 4601 }, ui: { enabled: false }, singleProjectMode: true } }, null, 2));
const cliConfig = join(tmpdir(), 'aegis-isolated-firebase-config');
await mkdir(cliConfig, { recursive: true });
console.log('Isolated integration: demo-aegis-phase04-test, Firestore 8180, Auth 9199. Existing demo project is untouched.');
const child = spawn(process.execPath, ['node_modules/firebase-tools/lib/bin/firebase.js', 'emulators:exec', '--project', 'demo-aegis-phase04-test', '--config', config, '--only', 'auth,firestore', 'node node_modules/vitest/vitest.mjs run --root backend --config vitest.workflows.config.ts'], {
  cwd: root, windowsHide: true, stdio: 'inherit', env: { ...process.env, XDG_CONFIG_HOME: cliConfig, CI: 'true', NO_UPDATE_NOTIFIER: 'true', FIREBASE_PROJECT_ID: 'demo-aegis-phase04-test', FIREBASE_MODE: 'emulator', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8180', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199', AI_PROVIDER: 'mock' },
});
const timer = setTimeout(() => {
  console.error('Integration execution exceeded its 180-second local budget. No acceptance result is inferred.');
  if (process.platform === 'win32' && child.pid) {
    const stop = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    stop.on('error', () => child.kill('SIGTERM'));
  }
  else child.kill('SIGTERM');
  setTimeout(() => { child.kill('SIGTERM'); process.exit(1); }, 2000).unref();
}, 180000);
child.on('error', error => { clearTimeout(timer); console.error(`Integration launcher failed: ${error.message}`); process.exitCode = 1; });
child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; });
