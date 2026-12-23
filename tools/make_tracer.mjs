// The light rays meet a lighter Sparky: the same skin points, fewer triangles. Run after every model build: node tools/make_tracer.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { writeFileSync } from 'node:fs';
await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read('public/models/sparky.glb');
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const at = p.getAttribute('POSITION'), index = p.getIndices(), name = `${mesh.getName()} ${p.getMaterial()?.getName()}`;
  console.log(name, at.getCount(), index?.getCount() / 3);
  if (!/coat/i.test(name)) continue;
  const n = at.getCount(), pos = new Float32Array(n * 3), v = [];
  for (let i = 0; i < n; i++) { at.getElement(i, v); pos.set(v, i * 3); }
  // the skin is split along its texture seams; join those points first so the surface stays closed
  const seen = new Map(), idx = new Uint32Array(index.getCount());
  for (let i = 0; i < idx.length; i++) { const k = index.getScalar(i), key = [0, 1, 2].map((c) => Math.round(pos[k * 3 + c] * 1e4)).join(); if (!seen.has(key)) seen.set(key, k); idx[i] = seen.get(key); }
  const [out, error] = MeshoptSimplifier.simplify(idx, pos, 3, 4600 * 3, 0.02);
  console.log('traced', out.length / 3, 'triangles, error', error * MeshoptSimplifier.getScale(pos, 3), 'm');
  writeFileSync('public/models/trace.bin', Buffer.from(new Uint32Array(out).buffer));
}
