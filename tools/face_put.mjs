// Puts a reshaped head back into a packed model: node tools/face_put.mjs FROM.glb NEWPREFIX TO.glb [eye bone x,y,z of the left eye, and how much larger the ball is]
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer/encoder'; import { MeshoptDecoder } from 'meshoptimizer/decoder'; import { existsSync, readFileSync } from 'node:fs';
const [from, pre, to, eye, big = '1'] = process.argv.slice(2);
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot(), raw = (f) => { const b = readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
  const k = p.getMaterial().getName(), P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL');
  if (!existsSync(`${pre}_${k}.pos`)) continue;
  const v = raw(`${pre}_${k}.pos`); if (v.length !== P.getCount() * 3) throw new Error(`${k}: ${v.length / 3} points for ${P.getCount()}`);
  P.setArray(v.map((x) => Math.round(x * 65536) / 65536));
  if (!existsSync(`${pre}_${k}.nor`)) continue;
  const n = raw(`${pre}_${k}.nor`), F = p.getAttribute('_FLOW');
  for (let i = 0; i < N.getCount(); i++) { const a = [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]]; N.setElement(i, a); if (F) { const f = F.getElement(i, []), d = f[0] * a[0] + f[1] * a[1] + f[2] * a[2], q = f.map((x, c) => x - d * a[c]), l = Math.hypot(...q); if (l > 0.05) F.setElement(i, q.map((x) => x / l)); } }
}
if (eye) { // the bones his eyes and lids turn on go along; no bone of his is turned at rest, so a shift is all it takes
  const [x, y, z] = eye.split(',').map(Number), skin = root.listSkins()[0], back = skin.getInverseBindMatrices();
  skin.listJoints().forEach((j, i) => {
    const s = /^(eye|lidU|lidD)([LR])$/.exec(j.getName()); if (!s) return;
    const at = j.getWorldTranslation(), d = [(s[2] === 'L' ? x : -x) - at[0], y - at[1], z - at[2]], t = j.getTranslation(), M = back.getElement(i, []);
    j.setTranslation(t.map((v, c) => v + d[c])); for (let c = 0; c < 3; c++) M[12 + c] -= d[c]; back.setElement(i, M);
  });
  const rig = root.listNodes().find((n) => n.getExtras().eyes), e = rig.getExtras(); rig.setExtras({ ...e, eyeR: e.eyeR * +big });
}
root.listExtensionsUsed().find((e) => e.extensionName === 'EXT_meshopt_compression').setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(to, doc); console.log('wrote', to);
