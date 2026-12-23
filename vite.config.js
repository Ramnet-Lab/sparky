import { defineConfig } from 'vite';
import files from './tools/files_plugin.mjs';

export default defineConfig({
  base: './',
  plugins: [files()],
  worker: { format: 'es' },
  build: { target: 'esnext', chunkSizeWarningLimit: 2500, rollupOptions: { input: { main: 'index.html' } } },
});
