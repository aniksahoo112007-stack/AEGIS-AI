export * from './contracts.js';
export { MockAIProvider, GeminiAIProvider, type GeminiTransport } from './legacy.js';
import type { Env } from '../../config/env.js';
import type { AIProvider } from './contracts.js';
import { MockAIProvider } from './legacy.js';
import { createGateway } from './gateway.js';
const cache = new WeakMap<Env, AIProvider>();
export function createAIProvider(env: Env): AIProvider {
  const previous = cache.get(env); if (previous) return previous;
  const gateway = createGateway(env);
  const provider = env.AI_PROVIDER === 'mock' ? Object.assign(new MockAIProvider(), { describe: () => gateway.describe(), diagnose: gateway.diagnose.bind(gateway) }) : gateway;
  cache.set(env, provider); return provider;
}
