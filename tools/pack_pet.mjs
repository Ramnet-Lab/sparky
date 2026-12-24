// Packs what tools/pet.py wrote for one animal: public/models/<name>.glb and <name>.bin (lighter triangle lists over the same points).
// Run: node tools/pack_pet.mjs <name> && python3 tools/pack_pet_textures.py <name>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
const name = process.argv[2];
if (!name) throw new Error('usage: node tools/pack_pet.mjs <name>');
const budget = JSON.parse(readFileSync(`tmp/pets/${name}/budget.json`));
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(`tmp/pets/${name}/raw.glb`);
// places stay whole floats in meters, because the coat's shaders read them
await doc.transform(weld(), prune({ keepAttributes: true, keepExtras: true }), reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(NORMAL|TEXCOORD|WEIGHTS|JOINTS)(_\d+)?$/, quantizeTexcoord: 14 }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(`public/models/${name}.glb`, doc);

const back = await io.read(`public/models/${name}.glb`);
let light, traced;
for (const mesh of back.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const at = p.getAttribute('POSITION'), index = p.getIndices(), kind = p.getMaterial()?.getName();
  console.log(kind, at.getCount(), 'points', index.getCount() / 3, 'triangles', p.listSemantics().join(' '));
  if (kind !== 'coat') continue;
  const n = at.getCount(), pos = new Float32Array(n * 3), v = [];
  for (let i = 0; i < n; i++) { at.getElement(i, v); pos.set(v, i * 3); }
  const idx = new Uint32Array(index.getCount());
  for (let i = 0; i < idx.length; i++) idx[i] = index.getScalar(i);
  const nor = new Float32Array(n * 3); for (let i = 0; i < n; i++) { p.getAttribute('NORMAL').getElement(i, v); nor.set(v, i * 3); }
  [light] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, nor, 3, [0.4, 0.4, 0.4], null, budget.near * 3, 0.02);
  const seen = new Map(), one = new Uint32Array(idx.length); // joined over the picture's seams, so the surface stays closed
  for (let i = 0; i < idx.length; i++) { const k = idx[i], key = [0, 1, 2].map((c) => Math.round(pos[k * 3 + c] * 2e4)).join(); if (!seen.has(key)) seen.set(key, k); one[i] = seen.get(key); }
  let err; [traced, err] = MeshoptSimplifier.simplify(one, pos, 3, budget.skin * 3, 0.006, ['Prune']);
  console.log('light', light.length / 3, 'traced', traced.length / 3, 'off by', err * MeshoptSimplifier.getScale(pos, 3), 'm');
}
writeFileSync(`public/models/${name}.bin`, Buffer.from(new Uint32Array([light.length, ...light, ...traced]).buffer));
for (const f of ['glb', 'bin']) console.log(f, (statSync(`public/models/${name}.${f}`).size / 1e6).toFixed(2), 'MB');
const rig = back.getRoot().listNodes().find((n) => n.getExtras().eyes); console.log('extras on', rig?.getName(), rig?.getExtras());
