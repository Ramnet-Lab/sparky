// Packs what build_cuervo.py wrote: public/models/cuervo.glb, cuervo.bin (lighter triangle lists over the same points) and his two pictures.
// Run: node tools/pack_cuervo.mjs && python3 tools/pack_cuervo_textures.py
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { writeFileSync, statSync } from 'node:fs';
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read('tmp/dog/cuervo_raw.glb');
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) if (['collar', 'metal', 'green', 'yellow', 'dark'].includes(p.getMaterial()?.getName())) { mesh.removePrimitive(p); p.dispose(); } // his collar is made in the game (src/dog/collar.js)
// places stay whole floats in meters, because the coat's shaders read them
await doc.transform(weld(), prune({ keepAttributes: true, keepExtras: true }), reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(NORMAL|TEXCOORD|WEIGHTS|JOINTS)(_\d+)?$/, quantizeTexcoord: 14 }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write('public/models/cuervo.glb', doc);

const back = await io.read('public/models/cuervo.glb');
let light, traced;
for (const mesh of back.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const at = p.getAttribute('POSITION'), index = p.getIndices(), name = p.getMaterial()?.getName();
  console.log(name, at.getCount(), 'points', index.getCount() / 3, 'triangles', p.listSemantics().join(' '));
  if (name !== 'coat') continue;
  const n = at.getCount(), pos = new Float32Array(n * 3), v = [];
  for (let i = 0; i < n; i++) { at.getElement(i, v); pos.set(v, i * 3); }
  const idx = new Uint32Array(index.getCount());
  for (let i = 0; i < idx.length; i++) idx[i] = index.getScalar(i);
  const nor = new Float32Array(n * 3); for (let i = 0; i < n; i++) { p.getAttribute('NORMAL').getElement(i, v); nor.set(v, i * 3); }
  [light] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, nor, 3, [0.4, 0.4, 0.4], null, 17000 * 3, 0.02);
  const seen = new Map(), one = new Uint32Array(idx.length); // joined over the picture's seams, so the surface stays closed
  for (let i = 0; i < idx.length; i++) { const k = idx[i], key = [0, 1, 2].map((c) => Math.round(pos[k * 3 + c] * 2e4)).join(); if (!seen.has(key)) seen.set(key, k); one[i] = seen.get(key); }
  let err; for (const e of [0.006]) { [traced, err] = MeshoptSimplifier.simplify(one, pos, 3, 4200 * 3, e, ['Prune']); console.log(e, traced.length / 3); }
  console.log('light', light.length / 3, 'traced', traced.length / 3, 'off by', err * MeshoptSimplifier.getScale(pos, 3), 'm');
}
writeFileSync('public/models/cuervo.bin', Buffer.from(new Uint32Array([light.length, ...light, ...traced]).buffer));
for (const f of ['glb', 'bin']) console.log(f, (statSync(`public/models/cuervo.${f}`).size / 1e6).toFixed(2), 'MB');
const rig = back.getRoot().listNodes().find((n) => n.getExtras().eyes); console.log('extras on', rig?.getName(), rig?.getExtras());
