import { lookup } from 'node:dns/promises';
const origin = 'https://generativelanguage.googleapis.com';
try { await lookup('generativelanguage.googleapis.com'); console.log('DNS: resolved'); } catch { console.log('DNS: lookup failed'); }
console.log(JSON.stringify({ proxyConfigured: !!(process.env.HTTPS_PROXY || process.env.HTTP_PROXY), nodeEnvProxyEnabled: process.env.NODE_USE_ENV_PROXY === '1' }));
const authenticated = process.argv.includes('--authenticated-model-list');
if (authenticated && !process.env.GEMINI_API_KEY) { console.error('Server GEMINI_API_KEY is not configured. No authenticated request was sent.'); process.exitCode = 1; }
else {
  try {
    const response = await fetch(`${origin}/v1beta/models?pageSize=1`, { headers: authenticated ? { 'x-goog-api-key': process.env.GEMINI_API_KEY } : {}, redirect: 'error', signal: AbortSignal.timeout(8000) });
    console.log(JSON.stringify({ mode: authenticated ? 'explicit authenticated model-list diagnostic' : 'unsigned HTTPS connectivity', status: response.status, inferenceVerified: false })); await response.body?.cancel();
  } catch (error) { console.log(JSON.stringify({ mode: authenticated ? 'authenticated metadata' : 'unsigned HTTPS', result: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network failure', inferenceVerified: false })); process.exitCode = 1; }
}
