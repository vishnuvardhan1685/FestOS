import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, repositoryRoot, '');
  let webHost = 'localhost';
  try { webHost = new URL(environment.WEB_ORIGIN ?? 'http://localhost:5173').hostname; } catch { /* validated by the API */ }
  const apiHost = environment.API_HOST || '127.0.0.1';
  const apiPort = environment.API_PORT || '4000';

  return {
    plugins: [react()],
    server: {
      host: webHost,
      proxy: { '/api': { target: `http://${apiHost}:${apiPort}` } },
    },
  };
});
