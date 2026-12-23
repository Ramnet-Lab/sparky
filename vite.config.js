import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'esnext', chunkSizeWarningLimit: 2500, rollupOptions: { input: { main: 'index.html' } } },
});
