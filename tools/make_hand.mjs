// The petting hand, from the MIT generic hand of @webxr-input-profiles/assets 1.0.20 (profiles/generic-hand/right.glb):
// put in hand space, cut at the wrist, given a short forearm, smoothed, and marked for nails, creases and color.
// Run: node tools/make_hand.mjs path/to/right.glb
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';

await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const src = await io.read(process.argv[2]);
const prim = src.getRoot().listMeshes()[0].listPrimitives()[0], joints = src.getRoot().listSkins()[0].listJoints();
const names = joints.map((j) => j.getName()), J = names.length, FORE = J; // one more joint: the forearm, turning at the wrist
const joint = (n) => names.indexOf(n);
const V = (a) => new THREE.Vector3(...a);
const { clamp, smoothstep } = THREE.MathUtils;

// ------------------------------------------------------------------ into hand space: origin at the wrist, +z fingers, +y back of the hand, +x thumb side
const wrist = V(joints[joint('wrist')].getTranslation());
const raw = (n) => V(joints[joint(n)].getTranslation()).sub(wrist);
const F = raw('middle-finger-phalanx-proximal').normalize(), R = raw('index-finger-phalanx-proximal').sub(raw('pinky-finger-phalanx-proximal'));
R.addScaledVector(F, -R.dot(F)).normalize();
const D = new THREE.Vector3().crossVectors(F, R);
const turn = (v) => new THREE.Vector3(v.dot(R), v.dot(D), v.dot(F));
const P = prim.getAttribute('POSITION'), JI = prim.getAttribute('JOINTS_0'), JW = prim.getAttribute('WEIGHTS_0'), I = prim.getIndices().getArray();
const seen = new Map(), id = [], verts = [];
for (let v = 0; v < P.getCount(); v++) {
  const p = P.getElement(v, []), key = p.map((c) => c.toFixed(5)).join();
  if (!seen.has(key)) {
    seen.set(key, verts.length);
    const w = new Array(J + 1).fill(0), ji = JI.getElement(v, []), jw = JW.getElement(v, []);
    for (let k = 0; k < 4; k++) w[ji[k]] += jw[k];
    verts.push({ p: turn(V(p).sub(wrist)), w });
  }
  id[v] = seen.get(key);
}
let tris = [];
for (let t = 0; t < I.length; t += 3) tris.push([id[I[t]], id[I[t + 1]], id[I[t + 2]]]);

const scale = 0.19 / Math.max(...verts.map((v) => v.p.z)); // wrist to the end of the middle finger
for (const v of verts) v.p.multiplyScalar(scale);
const rest = joints.map((j) => turn(V(j.getTranslation()).sub(wrist)).multiplyScalar(scale));
rest.push(new THREE.Vector3());
/** Each joint's own axes: toward the tip, and out of the back of that bone. */
const axes = joints.map((j) => {
  const q = new THREE.Quaternion(...j.getRotation());
  return { d: turn(new THREE.Vector3(0, 0, -1).applyQuaternion(q)), u: turn(new THREE.Vector3(0, 1, 0).applyQuaternion(q)) };
});

// ------------------------------------------------------------------ the thumb, held low and across the palm in the source, swung out to lie flat
{
  const base = rest[joint('thumb-metacarpal')], was = rest[joint('thumb-tip')].clone().sub(base).normalize();
  const swing = new THREE.Quaternion().setFromUnitVectors(was, new THREE.Vector3(0.6, -0.1, 0.79).normalize());
  const moved = (p) => p.clone().sub(base).applyQuaternion(swing).add(base);
  const thumb = ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'].map((n) => joint(`thumb-${n}`));
  for (const v of verts) v.p.lerp(moved(v.p), thumb.reduce((s, j) => s + v.w[j], 0));
  for (const j of thumb) { rest[j].copy(moved(rest[j])); axes[j].d.applyQuaternion(swing); axes[j].u.applyQuaternion(swing); }
}

// ------------------------------------------------------------------ off at the wrist, then a forearm
const CUT = -0.002;
tris = tris.filter((t) => t.reduce((s, i) => s + verts[i].p.z, 0) / 3 > CUT);
const half = new Map();
for (const t of tris) for (let e = 0; e < 3; e++) half.set(`${t[e]}_${t[(e + 1) % 3]}`, [t[e], t[(e + 1) % 3]]);
const next = new Map();
for (const [k, [a, b]] of half) if (!half.has(`${b}_${a}`)) next.set(a, b);
const loop = [next.keys().next().value];
while (next.get(loop.at(-1)) !== loop[0]) loop.push(next.get(loop.at(-1)));
if (loop.length !== next.size) throw new Error(`the wrist is ${next.size} edges, the loop ${loop.length}`);
for (const i of loop) verts[i].p.z = CUT;
const mid = loop.reduce((s, i) => s.add(verts[i].p), new THREE.Vector3()).divideScalar(loop.length);
const wx = (Math.max(...loop.map((i) => verts[i].p.x)) - Math.min(...loop.map((i) => verts[i].p.x))) / 2;
const wy = (Math.max(...loop.map((i) => verts[i].p.y)) - Math.min(...loop.map((i) => verts[i].p.y))) / 2;
const STEPS = [0.008, 0.018, 0.03, 0.043, 0.057, 0.072, 0.088, 0.104, 0.12, 0.136];
let ring = loop;
for (const z of STEPS) {
  const far = z / 0.136, round = smoothstep(z, 0, 0.04);
  const added = loop.map((i) => {
    const q = verts[i].p, dx = q.x - mid.x, dy = q.y - mid.y, a = Math.atan2(dy / wy, dx / wx);
    const grow = 1 + 0.28 * smoothstep(far, 0.1, 1);
    const x = THREE.MathUtils.lerp(dx, Math.cos(a) * wx, round) * grow, y = THREE.MathUtils.lerp(dy, Math.sin(a) * wy, round) * (grow + 0.08 * far);
    const w = new Array(J + 1).fill(0), arm = smoothstep(z, -0.006, 0.04);
    verts[i].w.forEach((v, j) => { w[j] = v * (1 - arm); });
    w[FORE] = arm;
    return verts.push({ p: new THREE.Vector3(mid.x + x, mid.y + y, CUT - z), w }) - 1;
  });
  for (let k = 0; k < loop.length; k++) {
    const a = ring[k], b = ring[(k + 1) % loop.length], c = added[k], d = added[(k + 1) % loop.length];
    tris.push([b, a, c], [b, c, d]); // the hand's edge runs a to b, so ours runs b to a
  }
  ring = added;
}

// ------------------------------------------------------------------ Loop subdivision, weights carried with the points
function subdivide() {
  const edges = new Map(), around = verts.map(() => new Set()), rim = verts.map(() => []);
  const edge = (a, b) => { const k = a < b ? `${a}_${b}` : `${b}_${a}`; let e = edges.get(k); if (!e) edges.set(k, e = { a, b, opposite: [] }); return e; };
  for (const [a, b, c] of tris) for (const [x, y, z] of [[a, b, c], [b, c, a], [c, a, b]]) { edge(x, y).opposite.push(z); around[x].add(y); around[y].add(x); }
  for (const e of edges.values()) if (e.opposite.length === 1) { rim[e.a].push(e.b); rim[e.b].push(e.a); }
  const blend = (terms) => {
    const p = new THREE.Vector3(), w = new Array(J + 1).fill(0);
    for (const [i, k] of terms) { p.addScaledVector(verts[i].p, k); verts[i].w.forEach((v, j) => { w[j] += v * k; }); }
    return { p, w };
  };
  const out = verts.map((_, i) => {
    if (rim[i].length) return blend([[i, 0.75], [rim[i][0], 0.125], [rim[i][1], 0.125]]);
    const n = around[i].size, beta = n === 3 ? 3 / 16 : (0.625 - (0.375 + 0.25 * Math.cos((2 * Math.PI) / n)) ** 2) / n;
    return blend([[i, 1 - n * beta], ...[...around[i]].map((j) => [j, beta])]);
  });
  for (const e of edges.values()) {
    e.id = out.push(e.opposite.length === 1 ? blend([[e.a, 0.5], [e.b, 0.5]]) : blend([[e.a, 0.375], [e.b, 0.375], [e.opposite[0], 0.125], [e.opposite[1], 0.125]])) - 1;
  }
  const faces = [];
  for (const [a, b, c] of tris) {
    const ab = edge(a, b).id, bc = edge(b, c).id, ca = edge(c, a).id;
    faces.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  }
  verts.length = 0; for (const v of out) verts.push(v);
  tris = faces;
}
subdivide(); subdivide();

const normals = () => {
  const n = verts.map(() => new THREE.Vector3()), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const [i, j, k] of tris) {
    a.subVectors(verts[j].p, verts[i].p); b.subVectors(verts[k].p, verts[i].p); a.cross(b);
    n[i].add(a); n[j].add(a); n[k].add(a);
  }
  return n.map((v) => v.normalize());
};
let N = normals();

// ------------------------------------------------------------------ fingers: nails, creases, color
const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const chains = FINGERS.map((f) => (f === 'thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip']).map((s) => joint(`${f}-${s}`)));
const owner = verts.map((v) => { // the finger a point belongs to, and how much
  let best = -1, most = 0;
  chains.forEach((c, f) => {
    const w = c.reduce((s, j) => s + v.w[j], 0) + (f ? v.w[joint(`${FINGERS[f]}-metacarpal`)] * 0.001 : 0);
    if (w > most) { most = w; best = f; }
  });
  return { f: best, w: most };
});
const sub = new THREE.Vector3(), lat = new THREE.Vector3();
// how far each fingertip's flesh reaches past its distal joint
const ends = chains.map((c, f) => Math.max(...verts.map((v, i) => (owner[i].f === f ? sub.subVectors(v.p, rest[c[2]]).dot(axes[c[2]].d) : -1))));
const A = [], B = [];
const lift = verts.map((v, i) => {
  const { f, w } = owner[i];
  let a = 4, b = 4, facing = 0, crease = 0.04, strength = 0, red = 0, palm = 0, up = 0;
  const z = v.p.z;
  const fade = 1 - smoothstep(-z, 0.062, 0.134);
  if (f >= 0 && w > 0.4) {
    const c = chains[f], tipJoint = c[2], { d, u } = axes[tipJoint];
    sub.subVectors(v.p, rest[tipJoint]);
    const along = sub.dot(d), long = ends[f];
    lat.crossVectors(d, u);
    a = (along - long * 0.66) / (long * 0.31); b = sub.dot(lat) / (f === 0 ? 0.0075 : 0.0058); facing = N[i].dot(u);
    if (facing > 0.25 && along > 0) up = 0.0006 * smoothstep(1.15 - Math.hypot(a, b), 0, 0.35) * smoothstep(facing, 0.25, 0.6);
    // the nearest joint along this finger
    let near = 1e9;
    for (const [k, j] of c.slice(0, 3).entries()) {
      const s = sub.subVectors(v.p, rest[j]).dot(axes[j].d), off = sub.length();
      if (off < near) { near = off; crease = s; strength = k === 0 ? (f === 0 ? 0.5 : 0.35) : k === 1 ? 1 : 0.7; }
      const knuckle = Math.exp(-((s / 0.0075) ** 2)) * smoothstep(N[i].dot(axes[j].u), 0.2, 0.85);
      if (off < 0.024) red = Math.max(red, knuckle * (k === 2 ? 0.6 : 0.95));
    }
    red = Math.max(red, smoothstep(along, long * 0.35, long * 0.95) * (facing > 0.55 ? 0.35 : 1));
  }
  if (z > -0.01 && z < 0.1) palm = smoothstep(-N[i].y, 0.1, 0.8);
  red = Math.max(red, palm * Math.exp(-(((z - 0.025) / 0.022) ** 2)) * 0.6);
  A.push([a, b, facing, fade]); B.push([crease / 0.04, strength, red, palm]);
  return up;
});
verts.forEach((v, i) => v.p.addScaledVector(N[i], lift[i]));
N = normals();

// ------------------------------------------------------------------ what the game needs to know about its shape
/** Flesh under (palm side of) a point of a joint's bone. */
function under(p, { d, u }, f) {
  let r = 0.004;
  lat.crossVectors(d, u);
  verts.forEach((v, i) => {
    if (f >= 0 && owner[i].f !== f) return;
    sub.subVectors(v.p, p);
    const depth = -sub.dot(u);
    if (Math.abs(sub.dot(d)) < 0.0045 && Math.abs(sub.dot(lat)) < 0.0055 && depth > r && depth < 0.022) r = depth;
  });
  return r;
}
const pads = rest.map(() => 0), tipAt = rest.map((p) => p.clone());
chains.forEach((c, f) => {
  for (const j of c.slice(1)) pads[j] = under(rest[j], axes[j === c[3] ? c[2] : j], f);
});
const palm = [];
for (const z of [0.005, 0.03, 0.055, 0.08]) for (const x of [-0.028, -0.008, 0.012, 0.032]) {
  let best = null;
  verts.forEach((v, i) => { if (N[i].y < -0.3 && Math.hypot(v.p.x - x, v.p.z - z) < 0.006 && (!best || v.p.y < best.y)) best = v.p; });
  if (best) palm.push([best.x, best.y, best.z]);
}

// ------------------------------------------------------------------ written small
const doc = new Document(), buffer = doc.createBuffer();
const acc = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
const n = verts.length, pos = new Float32Array(n * 3), nor = new Int8Array(n * 3), ji = new Uint8Array(n * 4), jw = new Uint8Array(n * 4), aa = new Int16Array(n * 4), bb = new Int16Array(n * 4);
verts.forEach((v, i) => {
  v.p.toArray(pos, i * 3);
  for (let c = 0; c < 3; c++) nor[i * 3 + c] = Math.round(N[i].getComponent(c) * 127);
  const top = v.w.map((w, j) => [w, j]).sort((a, b) => b[0] - a[0]).slice(0, 4), sum = top.reduce((s, [w]) => s + w, 0);
  let left = 255;
  for (let k = 3; k >= 0; k--) {
    const [w, j] = top[k], q = k ? Math.round((w / sum) * 255) : left;
    ji[i * 4 + k] = q ? j : 0; jw[i * 4 + k] = q; left -= q;
  }
  for (let c = 0; c < 4; c++) {
    aa[i * 4 + c] = Math.round(clamp(A[i][c] / (c < 2 ? 4 : 1), -1, 1) * 1023) * 32;
    bb[i * 4 + c] = Math.round(clamp(B[i][c], -1, 1) * 1023) * 32;
  }
});
const out = doc.createPrimitive()
  .setAttribute('POSITION', acc('VEC3', pos)).setAttribute('NORMAL', acc('VEC3', nor, true))
  .setAttribute('JOINTS_0', acc('VEC4', ji)).setAttribute('WEIGHTS_0', acc('VEC4', jw, true))
  .setAttribute('_MARKA', acc('VEC4', aa, true)).setAttribute('_MARKB', acc('VEC4', bb, true))
  .setIndices(acc('SCALAR', new Uint16Array(tris.flat())));
const round = (p) => p.map((c) => +c.toFixed(5));
const node = doc.createNode('hand').setMesh(doc.createMesh('hand').addPrimitive(out)).setExtras({
  joints: rest.map((p) => round(p.toArray())), names: [...names, 'forearm'], pads: pads.map((r) => +r.toFixed(5)),
  back: [...axes.map((a) => round(a.u.toArray())), [0, 1, 0]], palm: palm.map(round),
});
doc.createScene().addChild(node);
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 8 }));
await io.write('public/models/hand.glb', doc);
console.log(n, 'vertices', tris.length, 'triangles', palm.length, 'palm points; pads mm', JSON.stringify(chains.map((c) => c.slice(1).map((j) => +(pads[j] * 1000).toFixed(1)))));
