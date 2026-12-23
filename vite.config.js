import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 2500,
    rollupOptions: { input: { main: 'index.html' } },
  },
  worker: { format: 'es' },
});
