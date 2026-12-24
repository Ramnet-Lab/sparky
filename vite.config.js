import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import files from './tools/files_plugin.mjs';

/** Rapier's package imports its wasm as a module. Point that at the plain bindings; src/physics/rapier.js feeds them the wasm itself. */
const rapierWasm = () => ({
  name: 'rapier-wasm', enforce: 'pre',
  resolveId(id, from) { if (id === './rapier_wasm3d' && from?.includes('rapier3d-simd')) return this.resolve('./rapier_wasm3d_bg.js', from, { skipSelf: true }); },
});

/** The version and the moment of this build, for the corner of the loading screen. */
const stamp = () => ({ name: 'stamp', transformIndexHtml: (html) => html.replace('%VERSION%', JSON.parse(readFileSync('package.json', 'utf8')).version).replace('%BUILT%', new Date().toISOString()) });

export default defineConfig({
  base: './',
  plugins: [files(), rapierWasm(), stamp()],
  optimizeDeps: { exclude: ['@dimforge/rapier3d-simd'] },
  server: { watch: { ignored: ['**/tmp/**', '**/reference/**', '**/sparky/models/**'] } }, // scratch: thousands of files nobody edits by hand
  worker: { format: 'es' },
  build: { target: 'esnext', chunkSizeWarningLimit: 2500, rollupOptions: { input: { main: 'index.html' } } },
});
