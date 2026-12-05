import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { environment: 'node', include: ['tests/**/*.integration.test.ts', 'tests/workflows.firebase.ts'], testTimeout: 20000, hookTimeout: 30000, fileParallelism: false } });
