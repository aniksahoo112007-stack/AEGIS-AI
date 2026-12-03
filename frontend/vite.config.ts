import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  if (command === 'build' && mode !== 'demo' && env.VITE_FIREBASE_MODE === 'emulator') throw new Error('Emulator configuration is prohibited in production builds. Use .env.development locally or build --mode demo explicitly.');
  return {
    plugins: [react(), tailwindcss()], server: { port: 5173, strictPort: true },
    build: { sourcemap: false, },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], css: false, clearMocks: true },
  };
});
