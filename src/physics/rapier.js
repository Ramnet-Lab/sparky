/**
 * Fetches Rapier only when something needs it: the bindings as their own chunk, the wasm as its own file, compiled as it arrives.
 * Needs the small resolver in vite.config.js, which points the package's own wasm import at the plain bindings.
 */

/** A module of one SIMD instruction: true only where the browser can run it. */
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
let loading = null;

/** Resolves to the Rapier API, or null where wasm or SIMD is missing or the files do not arrive. */
export function rapier() {
  return (loading ??= load().catch((e) => { console.warn('physics off:', e.message); loading = null; return null; }));
}

async function load() {
  if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD)) return null;
  const [bind, { default: url }, api] = await Promise.all([
    import('@dimforge/rapier3d-simd/rapier_wasm3d_bg.js'),
    import('@dimforge/rapier3d-simd/rapier_wasm3d_bg.wasm?url'),
    import('@dimforge/rapier3d-simd/exports.js'),
  ]);
  const imports = { './rapier_wasm3d_bg.js': bind };
  let made;
  try { made = await WebAssembly.instantiateStreaming(fetch(url), imports); }
  catch { made = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), imports); } // a server that names the file wrongly
  bind.__wbg_set_wasm(made.instance.exports);
  return api;
}
