// Every part of a packed model as raw lists: node tools/dump_parts.mjs IN.glb OUTPREFIX
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import { MeshoptDecoder } from 'meshoptimizer/decoder'; import { writeFileSync } from 'node:fs';
await MeshoptDecoder.ready; const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const k = p.getMaterial().getName();
  for (const [s, f] of [['POSITION', 'pos'], ['NORMAL', 'nor'], ['TEXCOORD_0', 'uv']]) { const a = p.getAttribute(s); if (!a) continue; const n = a.getElementSize(), o = new Float32Array(a.getCount() * n), v = []; for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); o.set(v.slice(0, n), i * n); } writeFileSync(`${process.argv[3]}_${k}.${f}`, Buffer.from(o.buffer)); }
  writeFileSync(`${process.argv[3]}_${k}.tri`, Buffer.from(new Uint32Array(p.getIndices().getArray()).buffer)); }
