// Writes the skin of a dog's neck as rings, from his shoulders up to his jaw, with the bones that carry it: what his collar lies on.
// Run: node tools/neck.mjs cuervo
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
const AROUND = 48, name = process.argv[2];
// each ring: the middle of it (y, z) and the way the neck runs there (y, z)
const RINGS = { cuervo: [[0.56, 0.165, 0.66, 0.75], [0.58, 0.183, 0.69, 0.72], [0.60, 0.200, 0.72, 0.69], [0.62, 0.215, 0.75, 0.66], [0.64, 0.225, 0.80, 0.60], [0.66, 0.240, 0.85, 0.53], [0.68, 0.252, 0.88, 0.48], [0.70, 0.262, 0.893, 0.45], [0.72, 0.270, 0.91, 0.41], [0.74, 0.280, 0.93, 0.36]] }[name];
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }), doc = await io.read(`public/models/${name}.glb`), root = doc.getRoot();
const p = root.listMeshes().flatMap((m) => m.listPrimitives()).find((q) => q.getMaterial().getName() === 'coat'), at = p.getAttribute('POSITION'), P = new Float32Array(at.getCount() * 3), v = [];
for (let k = 0; k < at.getCount(); k++) { at.getElement(k, v); P.set(v, k * 3); }
const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex([...p.getIndices().getArray()]);
const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), ray = new THREE.Raycaster(), joints = root.listSkins()[0].listJoints().map((j) => j.getName()), I = p.getAttribute('JOINTS_0'), W = p.getAttribute('WEIGHTS_0'), out = [];
const order = ['chest', 'neck1', 'neck2', 'neck3', 'head', 'spine2', 'scapulaL', 'scapulaR', 'humerusL', 'humerusR'], bone = (n) => order.includes(n) ? n : /^spine|^pelvis/.test(n) ? 'spine2' : 'head';
for (const [y, z, ay, az] of RINGS) {
  const axis = new THREE.Vector3(0, ay, az).normalize(), u = new THREE.Vector3(1, 0, 0), w = new THREE.Vector3().crossVectors(u, axis), mid = new THREE.Vector3(0, y, z);
  const ring = [];
  for (let i = 0; i < AROUND; i++) { // from under his chin round by his left
    const a = i / AROUND * 2 * Math.PI, dir = w.clone().multiplyScalar(Math.cos(a)).addScaledVector(u, Math.sin(a)); ray.set(mid, dir);
    const h = ray.intersectObject(mesh)[0], on = order.map(() => 0), b = THREE.Triangle.getBarycoord(h.point, ...[h.face.a, h.face.b, h.face.c].map((k) => new THREE.Vector3().fromArray(P, k * 3)), new THREE.Vector3()).toArray();
    [h.face.a, h.face.b, h.face.c].forEach((k, c) => { const ji = I.getElement(k, []), wt = W.getElement(k, []); ji.forEach((j, q) => { on[order.indexOf(bone(joints[j]))] += wt[q] * b[c]; }); });
    const sum = on.reduce((s, x) => s + x, 0); ring.push([...h.point.toArray(), ...on.map((x) => x / sum)]);
  }
  console.log(y, 'round it', ring.reduce((s, r, i) => s + Math.hypot(...[0, 1, 2].map((c) => r[c] - ring[(i + 1) % AROUND][c])), 0).toFixed(3), 'front', ring[0].slice(0, 3).map((x) => x.toFixed(3)).join(' '));
  out.push(...ring.flat());
}
writeFileSync(`public/models/${name}_neck.bin`, Buffer.from(new Float32Array(out).buffer));
