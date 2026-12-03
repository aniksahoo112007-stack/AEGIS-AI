/* Optional fallback validation against explicitly supplied, already-installed tools.
 * Does not install packages, change source, or replace the required full quality gate.
 * AEGIS_TOOLCHAIN_NODE_MODULES: existing directory containing esbuild and API dependencies.
 * AEGIS_TYPESCRIPT_MODULE: existing TypeScript compiler module file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const modules = process.env.AEGIS_TOOLCHAIN_NODE_MODULES;
const tsPath = process.env.AEGIS_TYPESCRIPT_MODULE;
if (!modules || !tsPath) throw new Error('Supply explicit existing toolchain and TypeScript paths. See docs/IMPLEMENTATION_REPORT.md.');
const tools = createRequire(path.join(modules, '..', 'package.json'));
const { default: ts } = await import(pathToFileURL(tsPath).href);
const esbuild = tools('esbuild');
const output = path.join(root, 'artifacts', 'offline'); fs.mkdirSync(output, { recursive: true });
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (['node_modules', 'dist', '.git', 'artifacts'].includes(entry.name)) return [];
    const full = path.join(dir, entry.name); return entry.isDirectory() ? walk(full) : [full];
  });
}
const files = walk(root);
const sourceFiles = files.filter(file => /\.(ts|tsx|js|cjs|mjs)$/.test(file));
const program = ts.createProgram(sourceFiles.filter(f => /\.tsx?$/.test(f)), { noEmit: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, skipLibCheck: true });
const diagnostics = program.getSyntacticDiagnostics();
if (diagnostics.length) { console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCurrentDirectory: () => root, getCanonicalFileName: x => x, getNewLine: () => '\n' })); process.exit(1); }
for (const file of sourceFiles.filter(f => /\.(js|cjs|mjs)$/.test(f))) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0 || result.error) throw new Error(`JavaScript syntax check failed: ${path.relative(root, file)}\n${result.stderr ?? ''}`);
}
for (const file of files.filter(f => f.endsWith('.json'))) JSON.parse(fs.readFileSync(file, 'utf8'));
console.log(`Syntax checked ${sourceFiles.length} JS/TS files with TypeScript ${ts.version} and Node; JSON configuration parsed.`);
// These isolated targets need only cached Zod and platform types. The full app's
// Firebase, React, Vite, Vitest and TanStack dependencies remain required separately.
const zodTypes = path.join(path.dirname(tools.resolve('zod/package.json')), 'index.d.cts');
const typeResults = [];
for (const target of [
  { name: 'shared schemas', config: 'shared/tsconfig.json' },
  { name: 'frontend API transport and retry policy', config: 'frontend/tsconfig.json', files: ['frontend/src/services/api-client.ts', 'frontend/src/lib/retry-policy.ts'] },
]) {
  const configPath = path.join(root, target.config);
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) throw new Error(`Cannot read ${target.config}`);
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath));
  const options = { ...config.options, noEmit: true, types: [], paths: { ...config.options.paths, zod: [zodTypes] } };
  const selected = target.files ? target.files.map(file => path.join(root, file)) : config.fileNames;
  const checked = ts.createProgram(selected, options);
  const errors = [...config.errors, ...ts.getPreEmitDiagnostics(checked)];
  typeResults.push({ target: target.name, status: errors.length ? 'FAIL' : 'PASS', diagnostics: errors.length, strict: options.strict });
  if (errors.length) { console.error(ts.formatDiagnosticsWithColorAndContext(errors, { getCurrentDirectory: () => root, getCanonicalFileName: x => x, getNewLine: () => '\n' })); process.exitCode = 1; }
}
fs.writeFileSync(path.join(output, 'typecheck-results.json'), JSON.stringify(typeResults, null, 2));
console.log(JSON.stringify(typeResults));
if (process.exitCode) process.exit(process.exitCode);
(async () => {
  await esbuild.build({ absWorkingDir: root, entryPoints: { smoke: 'backend/tests/offline-smoke.ts', recovery: 'backend/tests/recovery-smoke.ts' }, outdir: output, outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node24', sourcemap: false,
    plugins: [{ name: 'explicit-offline-dependencies', setup(build) {
      build.onResolve({ filter: /^[^./]|^@/ }, args => {
        if (args.path === '@aegis/shared') return { path: path.join(root, 'shared/src/index.ts') };
        if (args.path.startsWith('node:')) return { path: args.path, external: true };
        return { path: tools.resolve(args.path), external: true };
      });
    } }],
  });
  const result = spawnSync(process.execPath, ['--test', path.join(output, 'smoke.cjs'), path.join(output, 'recovery.cjs')], { encoding: 'utf8', timeout: 30000, env: { ...process.env, NODE_ENV: 'test' } });
  const log = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  fs.writeFileSync(path.join(output, 'smoke-results.txt'), log); console.log(log);
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
