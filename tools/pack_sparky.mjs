// Shrinks public/models/sparky.glb as build_sparky.py writes it: points rounded to 0.015 mm, directions and weights to 16 bits, then packed.
// Points and triangles stay in the order they came in, because the hair and models/trace.bin count on it.
// Run once after build_sparky.py: node tools/pack_sparky.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { statSync } from 'node:fs';
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const file = 'public/models/sparky.glb', was = statSync(file).size;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(file), root = doc.getRoot();
if (root.listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) { console.log('already packed'); process.exit(); }
const whole = (a, n) => { // rounds to a grid
  const v = a.getArray().slice(); for (let i = 0; i < v.length; i++) v[i] = Math.round(v[i] * n) / n; a.setArray(v); };
const done = new Set(); // some are shared
const short = (a, Kind, top) => { if (done.has(a)) return; done.add(a); const v = a.getArray(), o = new Kind(v.length); for (let i = 0; i < v.length; i++) o[i] = Math.round(Math.max(-1, Math.min(1, v[i])) * top); a.setArray(o).setNormalized(true); };
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  const kind = p.getMaterial().getName();
  whole(p.getAttribute('POSITION'), 65536);
  if (p.getAttribute('_HAIR')) whole(p.getAttribute('_HAIR'), 16384);
  short(p.getAttribute('NORMAL'), Int16Array, 32767);
  short(p.getAttribute('WEIGHTS_0'), Uint16Array, 65535);
  whole(p.getAttribute('TEXCOORD_0'), 16384);
  const flow = p.getAttribute('_FLOW');
  if (flow && kind !== 'coat') { p.setAttribute('_FLOW', null); flow.dispose(); } else if (flow) short(flow, Int16Array, 32767);
}
for (const a of root.listAnimations()) for (const c of a.listChannels()) { // no bone of his ever grows: those tracks say nothing
  if (c.getTargetPath() !== 'scale') continue;
  const x = c.getSampler(), v = x.getOutput().getArray(), rest = c.getTargetNode().getScale();
  if (v.every((n, i) => Math.abs(n - rest[i % 3]) < 1e-4)) { c.dispose(); x.dispose(); } else console.log('grows', c.getTargetNode().getName());
}
for (const a of root.listAnimations()) for (const x of a.listSamplers()) if (x.getOutput().getElementSize() === 4) short(x.getOutput(), Int16Array, 32767); // turns
await doc.transform(dedup({ propertyTypes: ['Accessor'] }), prune({ keepAttributes: true, keepExtras: true, keepLeaves: true, keepIndices: true })); // the clips share their times
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(file, doc);
console.log((was / 1e6).toFixed(2), 'to', (statSync(file).size / 1e6).toFixed(2), 'MB');
