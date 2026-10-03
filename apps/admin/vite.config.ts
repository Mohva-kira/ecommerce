import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';

/**
 * The back-office bundle. Nothing here reads `process.env`: the only runtime
 * configuration is `VITE_API_URL`, consumed through `import.meta.env` in
 * `src/api/client.ts`, per architecture.md ("process.env is read only in
 * apps/server/src/config").
 */
export default defineConfig({
  plugins: [TanStackRouterVite({ target: 'react', autoCodeSplitting: false }), react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: 5174, strictPort: false },
  preview: { port: 5174 },
  build: { outDir: 'dist', sourcemap: true, target: 'es2022' },
});
