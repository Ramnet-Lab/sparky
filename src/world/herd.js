/**
 * A small band of mustangs off in the distance. Each gait is posed once on a private copy of the skeleton and written
 * into pictures of points and normals; one instanced mesh reads them back, so the whole band costs one draw.
 */
import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, float, floor, fract, instanceIndex, int, ivec2, length, max, min, mix, fwidth, mx_noise_float, normalGeometry, normalLocal, positionGeometry, sin, cos, smoothstep, step, textureLoad, uniformArray, varying, vec3, vertexIndex } from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import * as land from './height.js';
import { origin, onShift, share } from './space.js';

const RAD = Math.PI / 180, TAU = Math.PI * 2;
const { clamp: hold, lerp } = THREE.MathUtils;
const turnTo = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a, b) => a + Math.random() * (b - a);
// how lowering the head is shared along the neck, the same numbers Sparky uses
const NECK = [['spine006', 0.36], ['neck001', 0.4], ['neck002', 0.2], ['neck003', 0], ['neck004', -0.16], ['head', -0.35]];
// baked poses: name, clip, frames, how far the neck is let down (1 is the grass, below 0 holds the head high)
const POSES = [['walk', 'walk', 24, 0], ['trot', 'trot', 16, 0], ['canter', 'canter', 16, 0], ['gallop', 'gallop', 16, 0],
  ['stand', 'stand', 12, 0.04], ['alert', 'stand', 12, -0.16], ['graze', 'stand', 24, 1.08], ['forage', 'walk', 24, 0.9]];
const MOVING = { walk: 1, trot: 1, canter: 1, gallop: 1, forage: 1 };
const PERIOD = { stand: 7, alert: 5, graze: 4.2 }; // seconds round one pose that goes nowhere

// body, points (legs), mane and tail; white patches, blaze, graying
const COATS = {
  bay: [0x6e3418, 0x130e0c, 0x0e0b0a, 0, 0, 0], sorrel: [0x944519, 0x8a421c, 0x6d2f10, 0, 1, 0],
  flaxen: [0x66290f, 0x5c2812, 0xd2ac6c, 0, 1, 0], buckskin: [0xb0814a, 0x18110d, 0x15100d, 0, 0, 0],
  gray: [0x9c9a96, 0x4a4745, 0xb9b6b0, 0, 0, 1], black: [0x191412, 0x100d0c, 0x0c0a09, 0, 0, 0],
  pinto: [0x50240f, 0x45210f, 0x1c120d, 1, 1, 0], dun: [0x8d6840, 0x221810, 0x1b130e, 0, 0, 0],
};
// coat, size (or a foal's age), mare it stays by (foals only)
const BANDS = {
  low: [['bay', 1], ['pinto', 0.95], ['buckskin', 0.97], ['black', 1.03], ['gray', 0.94], ['sorrel', 'month1', 0]],
  medium: [['bay', 1], ['pinto', 0.95], ['buckskin', 0.97], ['black', 1.04], ['gray', 0.94], ['flaxen', 0.99], ['dun', 0.92], ['sorrel', 'month1', 0]],
  high: [['bay', 1], ['pinto', 0.95], ['buckskin', 0.97], ['black', 1.04], ['gray', 0.94], ['flaxen', 0.99], ['sorrel', 0.93], ['bay', 'month6', 0], ['sorrel', 'month1', 1]],
};
// Foals by age. size: height at the withers next to an adult (1 month about 69%, 6 months about 85%). stride: how long a step
// is next to an adult's, short so little legs beat faster. top: m/s, under every adult (1 month about 70%, 6 months 83%).
// legs, back, wide, neck, muzzle: shape next to a grown horse of the same height (leggy, short and narrow, small head end).
const FOALS = {
  month1: { size: 0.69, stride: 0.62, top: 8.6, legs: 1.09, back: 0.82, wide: 0.82, neck: 0.8, muzzle: 0.7 },
  month6: { size: 0.85, stride: 0.8, top: 10.4, legs: 1.05, back: 0.92, wide: 0.9, neck: 0.9, muzzle: 0.85 },
};
const TOP = 12.8, FLEE = [11.8, 12.4]; // m/s: a feral adult's flat out, and the pace the band runs at
const PUSH = 3; // m/s: the most a correction adds to a horse's own step, about a quick sidestep
const BELLY = 0.92, WITHERS = 1.55; // heights on the grown mesh, for stretching a foal's legs
// each body is a row of circles down its middle, nose to tail: where the first one is, how far apart, how many
const RING = { from: -1.25, step: 0.28, n: 12 };
const CLEAR = 0.05, LEAST = 0.012; // m of daylight aimed for between two bodies, and the least ever accepted
const SLOTS = 8; // vectors of data per horse
const YARD = { x: 0, z: 30, r: 115 }; // world circle round the barn, paddocks and fence lines, which wild horses leave alone

/** Rest points of everything one horse is made of: decimated coat, four low hooves, cards and a solid for the hair. */
function shape(horse, trace, boneIndex) {
  const P = [], N = [], K = [], J = [], W = [], I = [];
  const coat = horse.meshes.coat.geometry, hoof = horse.meshes.hoof.geometry;
  const at = (g, name, i, c) => g.getAttribute(name).getComponent(i, c);
  const add = (p, n, kind, joints, weights) => { P.push(...p); N.push(...n); K.push(...kind); J.push(...joints); W.push(...weights); return P.length / 3 - 1; };
  const copy = (g, i, kind, p, n) => add(p ?? [0, 1, 2].map((c) => at(g, 'position', i, c)), n ?? [0, 1, 2].map((c) => at(g, 'normal', i, c)), kind,
    [0, 1, 2, 3].map((c) => at(g, 'skinIndex', i, c)), [0, 1, 2, 3].map((c) => at(g, 'skinWeight', i, c)));

  const used = new Map();
  for (const v of trace) { if (!used.has(v)) used.set(v, copy(coat, v, [0, 0, 0, 0])); I.push(used.get(v)); }

  // each hoof is two rings and a sole, taken from the outermost points of the real one
  const H = hoof.getAttribute('position'), SIDES = 9;
  for (let leg = 0; leg < 4; leg++) {
    const mine = [];
    for (let i = 0; i < H.count; i++) if ((H.getX(i) > 0) === !!(leg & 1) && (H.getZ(i) > 0) === !!(leg & 2)) mine.push(i);
    if (!mine.length) continue;
    const mid = [0, 0];
    let top = 0;
    for (const i of mine) { mid[0] += H.getX(i) / mine.length; mid[1] += H.getZ(i) / mine.length; top = Math.max(top, H.getY(i)); }
    const rings = [[0, 0.25], [0.7, 1.01]].map(([lo, hi]) => Array.from({ length: SIDES }, (_, s) => {
      let best = -1, pick = mine[0];
      const a = (s / SIDES) * TAU, cx = Math.sin(a), cz = Math.cos(a);
      for (const i of mine) { const y = H.getY(i) / top; if (y < lo || y > hi) continue; const d = (H.getX(i) - mid[0]) * cx + (H.getZ(i) - mid[1]) * cz; if (d > best) { best = d; pick = i; } }
      const y = lo ? top * 1.15 : 0, r = best * (lo ? 0.98 : 1.05); // reaches up into the pastern so no gap shows
      return copy(hoof, pick, [1, 0, 0, 0], [mid[0] + cx * r, y, mid[1] + cz * r], [cx * 0.9, 0.4, cz * 0.9]);
    }));
    const sole = copy(hoof, mine[0], [1, 0, 0, 0], [mid[0], 0, mid[1]], [0, -1, 0]);
    for (let s = 0; s < SIDES; s++) {
      const t = (s + 1) % SIDES;
      I.push(rings[0][s], rings[0][t], rings[1][t], rings[0][s], rings[1][t], rings[1][s], sole, rings[0][t], rings[0][s]);
    }
  }

  const C = coat.getAttribute('position'), all = [];
  for (let i = 0; i < C.count; i++) all.push(C.getX(i), C.getY(i), C.getZ(i));
  /** The farthest the skin reaches along axis `c`, way `s`, near the other two. */
  const reach = (c, s, u, a, v, b, r, or) => { let best = -9; for (let i = 0; i < all.length; i += 3) if (Math.abs(all[i + u] - a) < r && Math.abs(all[i + v] - b) < r) best = Math.max(best, all[i + c] * s); return best > -9 ? best * s : or; };
  const nearest = (p) => { let best = 9e9, j = 0; for (let i = 0; i < C.count; i++) { const d = (all[i * 3] - p[0]) ** 2 + (all[i * 3 + 1] - p[1]) ** 2 + (all[i * 3 + 2] - p[2]) ** 2; if (d < best) { best = d; j = i; } } return j; };
  /** A card from rows of [left, right] points; kind is [region, across, along, side]. */
  const card = (rows, region, id, normal, weigh) => {
    let prev = null;
    rows.forEach((pair, k) => {
      const row = pair.map((p, c) => weigh(p, [region, id + c, k / (rows.length - 1), Math.sign(p[0]) || 1], normal(p)));
      if (prev) {
        // wound to face the way its normal points, or the two-sided light would turn it inside out
        const [a, b, c] = [prev[0], prev[1], row[1]].map((v) => new THREE.Vector3().fromArray(P, v * 3));
        const out = b.sub(a).cross(c.sub(a)).dot(a.fromArray(N, prev[0] * 3)) >= 0;
        const q = out ? [prev[0], prev[1], row[1], row[0]] : [prev[0], row[0], row[1], prev[1]];
        I.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      }
      prev = row;
    });
  };
  const onSkin = (p, kind, n) => copy(coat, nearest(p), kind, p, n);

  // mane: locks hanging from the crest, mostly down one side
  const crest = (z) => reach(1, 1, 0, 0, 2, z, 0.035, 1.5);
  for (let i = 0; i < 26; i++) {
    const side = i < 18 ? 1 : -1, z = i < 18 ? 0.43 + i * 0.039 : 0.5 + (i - 18) * 0.082, long = (side > 0 ? 0.25 : 0.13) * (0.8 + 0.4 * fract1(i * 0.618));
    const rows = [0, 0.28, 0.62, 1].map((t) => [-0.04, 0.045].map((w) => {
      const zz = z + w * (1 - 0.3 * t) - t * long * 0.45, y = crest(z + w) - t * long + (t ? 0 : 0.014);
      return [t ? side * (Math.max(reach(0, side, 1, y, 2, zz, 0.04, side * 0.04) * side, 0.035) + 0.012 + 0.012 * t) : 0, y, zz];
    }));
    card(rows, 2, i * 2, () => [side * 0.8, 0.55, -0.1], onSkin);
  }
  for (let i = 0; i < 12; i++) { // the upright roots that show along the top line
    const rows = [0, 1].map((t) => [0, 0.075].map((w) => { const z = 0.43 + i * 0.058 + w; return [0, crest(z) + t * 0.04 - 0.008, z - t * 0.035]; }));
    card(rows, 2, 60 + i * 2, () => [0.7, 0.7, 0], onSkin);
  }
  // forelock, falling from between the ears down the line of the forehead
  const BROW = [[1.135, 1.755], [1.185, 1.745], [1.235, 1.70], [1.29, 1.648]];
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.017;
    const rows = BROW.map(([z, y], k) => [-0.02, 0.02].map((w) => [x * (1 + k * 0.3) + w * (1 - k * 0.15), y - Math.abs(x) * 0.25 + (i % 2) * 0.004, z + (i % 2) * 0.012 * (k > 1)]));
    card(rows, 2, 90 + i * 2, () => [0, 0.85, 0.5], onSkin);
  }

  // tail: a narrow low solid wrapped round the dock, then many loose locks of their own lengths round that
  const tail = [1, 2, 3, 4, 5].map((n) => boneIndex[`DEF-tail00${n}`]);
  const LINE = [[1.385, -0.60, 0.03], [1.33, -0.71, 0.075], [1.19, -0.80, 0.085], [1.00, -0.85, 0.09], [0.78, -0.86, 0.095], [0.55, -0.86, 0.085], [0.36, -0.85, 0.055], [0.22, -0.84, 0.02]];
  const onTail = (p, kind, n) => {
    const f = hold((1.36 - p[1]) / 0.34, 0, 1) * 4, a = Math.min(3, Math.floor(f)), u = f - a;
    return add(p, n, kind, [tail[a], tail[a + 1], 0, 0], [1 - u, u, 0, 0]);
  };
  const ROUND = 7;
  let before = null;
  LINE.forEach(([y, z, r], k) => {
    const ring = Array.from({ length: ROUND + 1 }, (_, s) => {
      const a = (s / ROUND) * TAU, lump = 1 + 0.25 * (fract1((s % ROUND) * 0.618 + k * 0.31) - 0.5);
      return onTail([Math.sin(a) * r * 0.75 * lump, y, z + Math.cos(a) * r * 0.8 * lump], [3, s * 1.7, k / (LINE.length - 1), 0], [Math.sin(a), 0.25, Math.cos(a)]);
    });
    if (before) for (let s = 0; s < ROUND; s++) I.push(before[s], ring[s], ring[s + 1], before[s], ring[s + 1], before[s + 1]);
    before = ring;
  });
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4, far = 1.0 + 0.7 * fract1(i * 0.618), long = 0.82 + 0.3 * fract1(i * 0.37), wide = 0.34 + 0.2 * fract1(i * 0.77);
    const rows = [0, 1, 3, 4, 6, 7].map((n) => [-wide, wide].map((w) => {
      const [y, z, r] = LINE[n], R = Math.max(r, 0.04) * far;
      return [Math.sin(a + w) * R * 0.85, 1.385 - (1.385 - y) * long, z + Math.cos(a + w) * R];
    }));
    card(rows, 3, 20 + i * 3, () => [Math.sin(a), 0.2, Math.cos(a)], onTail);
  }
  return { P, N, K, J, W, I };
}
const fract1 = (x) => x - Math.floor(x);

/** Poses a private copy of the skeleton through every baked frame and writes where each point and normal goes. */
function bake(horse, trace, kinds) {
  const root = clone(horse.root);
  root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.setScalar(1);
  let skin = null;
  const bones = {};
  root.traverse((o) => { if (o.isBone) bones[o.name] = o; if (o.isSkinnedMesh && o.geometry === horse.meshes.coat.geometry && !skin) skin = o; });
  const { skeleton, bindMatrix } = skin, inverses = skeleton.boneInverses;
  const boneIndex = Object.fromEntries(skeleton.bones.map((b, i) => [b.name, i]));
  const parts = shape(horse, trace, boneIndex), count = parts.P.length / 3;

  // rest turn of each big joint, read from the bind pose so it does not matter how Sparky stands right now
  const local = (i) => { const p = skeleton.bones.indexOf(skeleton.bones[i].parent), m = inverses[i].clone().invert(); if (p >= 0) m.premultiply(inverses[p]); const q = new THREE.Quaternion(); m.decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };
  const halves = Object.values(bones).filter((b) => b.name.startsWith('DEF-mid_')).map((bone) => {
    const [, n, side] = bone.name.match(/mid_(\w+?)([LR])$/), whole = bones[`DEF-${{ arm: 'upper_arm', elbow: 'forearm', knee: 'forefoot', hip: 'thigh', stifle: 'lower_leg', hock: 'hind_foot' }[n]}${side}`];
    return { bone, whole, rest: local(boneIndex[whole.name]) };
  });

  const tracks = {};
  for (const name of new Set(POSES.map((p) => p[1]))) tracks[name] = horse.clips[name].tracks.map((t) => {
    const dot = t.name.lastIndexOf('.'), node = root.getObjectByName(t.name.slice(0, dot));
    return node && { to: node[t.name.slice(dot + 1)], at: t.createInterpolant() };
  }).filter(Boolean);

  const rows = POSES.reduce((s, p) => s + p[2], 0), half = THREE.DataUtils.toHalfFloat;
  const points = new Uint16Array(count * rows * kinds.length * 4), normals = new Uint16Array(count * rows * kinds.length * 4);
  // where the hooves rest, fore and hind, and how much each point belongs to the neck, the head or a leg
  const foot = [0, 0], feet = [0, 0];
  for (let i = 0; i < count; i++) if (parts.K[i * 4] === 1) { const f = parts.P[i * 3 + 2] > 0 ? 0 : 1; foot[f] += parts.P[i * 3 + 2]; feet[f]++; }
  foot[0] /= feet[0]; foot[1] /= feet[1];
  const under = (b, name) => { for (let o = b; o?.isBone; o = o.parent) if (o.name === name) return true; return false; };
  const headBone = skeleton.bones.map((b) => under(b, 'DEF-head')), neckBone = skeleton.bones.map((b) => !under(b, 'DEF-head') && /^DEF-(spine006|neck00)/.test(b.name));
  const share4 = (i, of) => { let w = 0; for (let k = i * 4; k < i * 4 + 4; k++) if (parts.W[k] && of[parts.J[k]]) w += parts.W[k]; return w; };
  const headW = Float32Array.from({ length: count }, (_, i) => share4(i, headBone)), neckW = Float32Array.from({ length: count }, (_, i) => share4(i, neckBone));
  const spot = (name) => new THREE.Vector3().setFromMatrixPosition(bones[name].matrixWorld);
  const v = new THREE.Vector3(), nose = new THREE.Vector3(), B = new THREE.Vector3(), H = new THREE.Vector3(), along = new THREE.Vector3(), neck = new THREE.Vector3();
  /** The circles that cover every point of one kind of horse in one pose: radius of each, and the heights it spans. */
  const empty = () => ({ r: new Float32Array(RING.n), lo: new Float32Array(RING.n).fill(9), hi: new Float32Array(RING.n).fill(-9) });
  const circles = kinds.map(() => ({}));
  const mats = skeleton.bones.map(() => new THREE.Matrix4());
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), pq = new THREE.Quaternion(), q = new THREE.Quaternion(), turn = new THREE.Quaternion();
  const poses = {}, muzzle = boneIndex['DEF-noseL'];
  const measured = { muzzle: 9, lowest: {} };
  let row = 0;
  for (const [name, clip, frames, bow] of POSES) {
    poses[name] = { start: row, frames };
    const duration = horse.clips[clip].duration;
    measured.lowest[name] = 9;
    for (const c of circles) c[name] = empty();
    for (let f = 0; f < frames; f++, row++) {
      const u = f / frames;
      for (const t of tracks[clip]) t.to.fromArray(t.at.evaluate(clip === 'stand' ? 0 : u * duration));
      root.updateMatrixWorld(true);
      // head: nibbling and looking about are small turns on top of the lowered or lifted neck
      let dip = bow, side = 0;
      if (name === 'graze') { dip = bow - 0.05 * Math.max(0, Math.sin(u * TAU * 4)); side = 0.32 * Math.sin(u * TAU); }
      else if (name === 'stand') { dip = bow + 0.05 * Math.sin(u * TAU * 2); side = 0.4 * Math.sin(u * TAU) ** 3; }
      else if (name === 'alert') side = 0.12 * Math.sin(u * TAU);
      else if (name === 'forage') dip = bow + 0.04 * Math.sin(u * TAU * 2);
      NECK.forEach(([n, part], i) => {
        const bone = bones[`DEF-${n}`];
        bone.parent.getWorldQuaternion(pq);
        q.setFromAxisAngle(X, dip * part * 2.05);
        turn.setFromAxisAngle(Y, side * [0, 0.16, 0.18, 0.2, 0.2, 0.26][i]).multiply(q).multiply(pq).premultiply(pq.invert());
        bone.quaternion.premultiply(turn);
        bone.updateMatrixWorld(true);
      });
      for (const { bone, whole, rest } of halves) { bone.quaternion.slerpQuaternions(rest, whole.quaternion, 0.5); bone.position.copy(whole.position); }
      root.updateMatrixWorld(true);
      skeleton.bones.forEach((b, i) => mats[i].multiplyMatrices(b.matrixWorld, inverses[i]).multiply(bindMatrix));
      if (name === 'graze') { const nose = new THREE.Vector3().setFromMatrixPosition(skeleton.bones[muzzle].matrixWorld); measured.muzzle = Math.min(measured.muzzle, nose.y); }
      const { P, N, J, W } = parts;
      B.copy(spot('DEF-spine006')); H.copy(spot('DEF-head')); nose.copy(spot('DEF-noseL')).setX(H.x);
      neck.subVectors(H, B); along.subVectors(nose, H);
      const long = along.length(), span = neck.lengthSq();
      along.divideScalar(long);
      for (let i = 0; i < count; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], a = N[i * 3], b = N[i * 3 + 1], c = N[i * 3 + 2];
        let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0;
        for (let k = i * 4; k < i * 4 + 4; k++) {
          const w = W[k];
          if (!w) continue;
          const e = mats[J[k]].elements;
          px += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); py += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); pz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
          nx += w * (e[0] * a + e[4] * b + e[8] * c); ny += w * (e[1] * a + e[5] * b + e[9] * c); nz += w * (e[2] * a + e[6] * b + e[10] * c);
        }
        const l = Math.hypot(nx, ny, nz) || 1, part = parts.K[i * 4], down = parts.K[i * 4 + 2];
        if (part === 1) measured.lowest[name] = Math.min(measured.lowest[name], py);
        // loose hair is blown about by the shader, so its circle reaches a little farther
        const loose = part > 2.5 ? 0.34 * down * down : part > 1.5 ? 0.09 * down * down : 0;
        kinds.forEach((kind, m) => {
          const F = FOALS[kind];
          v.set(px, py, pz);
          if (F) { // a shorter neck and muzzle, then a short narrow back on long legs, the legs swinging as far as its step is long
            const t = headW[i] + neckW[i] * hold((v.x - B.x) * neck.x / span + (v.y - B.y) * neck.y / span + (v.z - B.z) * neck.z / span, 0, 1);
            const past = (v.x - H.x) * along.x + (v.y - H.y) * along.y + (v.z - H.z) * along.z - long * 0.45;
            if (past > 0) v.addScaledVector(along, -past * (1 - F.muzzle) * headW[i]);
            v.addScaledVector(neck, -(1 - F.neck) * t);
            const leg = part > 1.5 ? 0 : hold((BELLY - y) / 0.28, 0, 1), root = foot[z > 0 ? 0 : 1];
            v.z = lerp(v.z * F.back, root * F.back + (v.z - root) * (F.stride / F.size), leg);
            const tall = BELLY * F.legs;
            v.y = v.y < BELLY ? v.y * F.legs : tall + (v.y - BELLY) * (WITHERS - tall) / (WITHERS - BELLY);
            v.x *= F.wide;
          }
          const o = ((m * rows + row) * count + i) * 4;
          points[o] = half(v.x); points[o + 1] = half(v.y); points[o + 2] = half(v.z);
          normals[o] = half(nx / l); normals[o + 1] = half(ny / l); normals[o + 2] = half(nz / l);
          const ring = circles[m][name], k = hold(Math.round((v.z - RING.from) / RING.step), 0, RING.n - 1);
          ring.r[k] = Math.max(ring.r[k], Math.hypot(v.x, v.z - (RING.from + k * RING.step)) + loose + 0.004);
          ring.lo[k] = Math.min(ring.lo[k], v.y); ring.hi[k] = Math.max(ring.hi[k], v.y);
        });
      }
    }
  }
  const picture = (data) => { const t = new THREE.DataTexture(data, count, rows * kinds.length, THREE.RGBAFormat, THREE.HalfFloatType); t.needsUpdate = true; return t; };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(parts.P, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(parts.N, 3));
  geometry.setAttribute('kind', new THREE.Float32BufferAttribute(parts.K, 4));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(parts.I), 1));
  return { geometry, points: picture(points), normals: picture(normals), poses, rows, circles, measured, triangles: parts.I.length / 3, vertices: count };
}

/** One lit material for the whole band: posed from the pictures, placed and colored from each horse's few numbers. */
function paint({ points, normals }, data) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.78, metalness: 0, side: THREE.DoubleSide });
  const mine = (k) => data.element(instanceIndex.mul(SLOTS).add(k));
  const kind = attribute('kind', 'vec4');
  m.positionNode = Fn(() => {
    const where = mine(0).toVar(), body = mine(1).toVar(), A = mine(2).toVar(), B = mine(3).toVar();
    const fetch = (map, row) => textureLoad(map, ivec2(int(vertexIndex), int(row))).xyz;
    const posed = (map, P) => mix(fetch(map, P.x), fetch(map, P.y), P.z);
    const p = mix(posed(points, A), posed(points, B), A.w).toVar();
    const n = mix(fetch(normals, A.x), fetch(normals, B.x), A.w).toVar();
    // hair swings with the wind, streams when he runs and swishes at flies
    const v = kind.z, hair = step(1.5, kind.x), tail = step(2.5, kind.x), mane = hair.sub(tail);
    const seed = float(instanceIndex).mul(2.4), run = min(body.z, 12), loose = v.mul(v).toVar();
    const flap = sin(share.time.mul(run.mul(0.6).add(1.8)).add(seed).add(v.mul(2.5)));
    const swish = sin(share.time.mul(5.2).add(seed)).mul(body.w);
    p.x.addAssign(tail.mul(loose).mul(flap.mul(share.gust).mul(0.035).add(swish.mul(0.22))));
    p.y.addAssign(tail.mul(loose).mul(run.mul(0.017)));
    p.z.subAssign(tail.mul(loose).mul(run.mul(0.012)));
    p.x.addAssign(mane.mul(loose).mul(kind.w).mul(flap.mul(0.5).add(0.6)).mul(share.gust.mul(0.012).add(run.mul(0.007))));
    p.y.addAssign(mane.mul(loose).mul(run.mul(0.003)));
    p.x.addAssign(tail.mul(loose).mul(sin(share.time.mul(9).add(kind.y.mul(1.7)).add(seed))).mul(run.mul(0.006)));
    p.mulAssign(body.x);
    const cp = cos(body.y), sp = sin(body.y), cy = cos(where.w), sy = sin(where.w);
    const tip = vec3(p.x, p.y.mul(cp).add(p.z.mul(sp)), p.z.mul(cp).sub(p.y.mul(sp))).toVar();
    const nt = vec3(n.x, n.y.mul(cp).add(n.z.mul(sp)), n.z.mul(cp).sub(n.y.mul(sp))).toVar();
    normalLocal.assign(vec3(nt.x.mul(cy).add(nt.z.mul(sy)), nt.y, nt.z.mul(cy).sub(nt.x.mul(sy))).normalize());
    return vec3(tip.x.mul(cy).add(tip.z.mul(sy)), tip.y, tip.z.mul(cy).sub(tip.x.mul(sy))).add(where.xyz);
  })();

  const rest = varying(positionGeometry), facing = varying(normalGeometry), k = varying(kind), seed = varying(float(instanceIndex));
  const body = varying(mine(4)), legs = varying(mine(5)), locks = varying(mine(6)), socks = varying(mine(7)), size = varying(mine(1).x);
  m.colorNode = Fn(() => {
    const p = rest.toVar(), at = p.mul(9).add(seed.mul(7.3));
    const fine = mx_noise_float(p.mul(38)).mul(0.07), broad = mx_noise_float(at.mul(0.45));
    // black or plain legs, fading in above knee and hock
    const c = mix(legs.rgb, body.rgb, smoothstep(0.52, 0.82, p.y.add(broad.mul(0.08)))).toVar();
    c.mulAssign(broad.mul(0.16).add(1).add(fine));
    c.mulAssign(mix(1, 0.8, smoothstep(1.22, 1.45, p.y).mul(float(1).sub(smoothstep(0.5, 0.9, p.z))))); // darker along the back
    // graying: dappled rings over a pale coat
    c.assign(mix(c, c.mul(mx_noise_float(p.mul(14)).mul(0.55).add(0.95)), locks.w.mul(smoothstep(0.5, 0.9, p.y))));
    // pinto patches, with ragged edges
    const patch = mx_noise_float(p.mul(vec3(1.7, 2.3, 1.7)).add(vec3(3.1, seed, 1.7))).add(mx_noise_float(p.mul(11)).mul(0.09));
    const white = vec3(0.66, 0.62, 0.55).mul(fine.add(1));
    c.assign(mix(c, white, body.w.mul(smoothstep(0.04, 0.09, patch))));
    // socks: left or right, fore or hind each have their own height
    const fore = step(0.1, p.z), left = step(0, p.x);
    const high = mix(mix(socks.x, socks.y, left), mix(socks.z, socks.w, left), fore);
    c.assign(mix(c, white, step(p.y.add(broad.mul(0.035)), high)));
    // blaze down the front of the face
    const face = smoothstep(1.1, 1.14, p.z).mul(step(1.3, p.y)).mul(smoothstep(0.05, 0.3, facing.z.add(facing.y)));
    const narrow = broad.mul(0.012).add(0.022).add(smoothstep(1.62, 1.66, p.y).mul(0.012));
    c.assign(mix(c, white, legs.w.mul(face).mul(float(1).sub(smoothstep(narrow, narrow.add(0.008), abs(p.x))))));
    // dark muzzle, eyes and inner ears
    c.assign(mix(c, vec3(0.022, 0.015, 0.013), float(1).sub(smoothstep(0.07, 0.14, length(p.sub(vec3(0, 1.40, 1.46))))).mul(0.85)));
    const eye = length(vec3(abs(p.x).sub(0.094), p.y.sub(1.615), p.z.sub(1.228)));
    c.assign(mix(vec3(0.006), c, smoothstep(0.018, 0.032, eye)));
    // hoof, then mane and tail drawn in strands
    const streak = mx_noise_float(vec3(k.y.mul(9), k.z.mul(1.2), seed)).mul(0.55).add(mx_noise_float(vec3(k.y.mul(31), k.z.mul(2.5), seed)).mul(0.35)).add(1);
    c.assign(mix(c, vec3(0.045, 0.034, 0.027), step(0.5, k.x)));
    c.assign(mix(c, locks.rgb.mul(streak).mul(k.z.mul(0.35).add(0.8)), step(1.5, k.x))); // darker at the root
    return c;
  })();
  // ragged ends and gaps: each strand stops at its own length, thins toward the tip, and a foal's are short
  m.maskNode = Fn(() => {
    const u = k.y.mul(9), strand = fract(sin(floor(u).mul(91.7).add(seed)).mul(437.5));
    const long = mix(float(0.55), float(1.04), strand).mul(mix(1, 0.55, step(size, 0.9)));
    // gaps close up once they are finer than a pixel, so far hair does not crawl
    const thin = smoothstep(0.25, 1, k.z).mul(0.34).mul(float(1).sub(smoothstep(0.25, 0.7, fwidth(u))));
    const solid = step(thin, abs(fract(u.add(sin(k.z.mul(9).add(floor(u))).mul(0.18))).sub(0.5)).oneMinus().sub(0.5));
    return max(step(k.x, 1.5), step(k.z, long).mul(solid)).greaterThan(0.5);
  })();
  return m;
}

/** The band: where each one is, what it is doing, and the single mesh that draws them all. */
export class Herd {
  constructor({ scene, horse, gaits, index, ground, trees, quality = 'medium' }) {
    const t0 = performance.now();
    this.ground = ground; this.trees = trees; this.gaits = gaits;
    const cast = BANDS[quality] ?? BANDS.medium, kinds = ['adult', ...new Set(cast.map((c) => c[1]).filter((v) => FOALS[v]))];
    const made = bake(horse, index, kinds);
    this.circles = made.circles; this.rows = made.rows; this.own = horse.root;
    this.neck = ['DEF-spine006', 'DEF-head', 'DEF-noseL'].map((n) => horse.bones?.[n]); this.at = this.neck.map(() => new THREE.Vector3());
    Object.assign(this, { poses: made.poses, stats: { ...made.measured, triangles: made.triangles, vertices: made.vertices, horses: cast.length } });
    const data = Array.from({ length: cast.length * SLOTS }, () => new THREE.Vector4());
    this.data = data;
    this.horses = cast.map(([coat, size, mare], i) => {
      const [bodyHex, legHex, maneHex, pinto, blaze, gray] = COATS[coat];
      const rgb = (hex, w, k) => { const c = new THREE.Color(hex); data[i * SLOTS + k].set(c.r, c.g, c.b, w); };
      rgb(bodyHex, pinto, 4); rgb(legHex, blaze && mare === undefined && i % 3 !== 0 ? 1 : pinto, 5); rgb(maneHex, gray, 6);
      data[i * SLOTS + 7].set(...[0, 1, 2, 3].map((n) => (pinto ? 0.5 : fract1((i * 7 + n * 3) * 0.381) < (gray || coat === 'bay' ? 0.1 : 0.28) ? 0.2 + 0.14 * fract1(i * 0.7 + n * 0.3) : 0)));
      const F = FOALS[size], grown = F ? F.size : size;
      return {
        ...this.body0(kinds.indexOf(F ? size : 'adult'), grown), stride: F ? F.stride : size, top: F ? F.top : TOP,
        i, mare: mare === undefined ? null : mare, x: 0, y: -500, z: 0, yaw: 0, pitch: 0, speed: 0, want: 0, course: 0,
        pose: 'stand', was: 'stand', blend: 1, phase: Math.random(), idle: Math.random(), wait: 0, step: 0, turned: 0, turningTo: false, doing: rand(0, 8), grazing: true, swish: 0, swishing: 0, lag: 0,
        slot: { x: 0, z: 0 }, avoid: 0, look: rand(0, 0.3), pace: rand(0.95, 1.05),
        foal: null, way: 0, side: i & 1 ? 1 : -1, stuck: 0, back: 0, calling: 0, prev: {},
      };
    });
    for (const h of this.horses) if (h.mare !== null) this.horses[h.mare].foal = h;
    // Sparky stands in the same kind of circles, a little fuller since his own legs move by physics
    this.ghost = { ...this.body0(0, 1), c: new Float32Array((RING.n + 5) * 3).fill(-99), x: 0, z: 0, yaw: 0, pitch: 0, speed: 0, pose: 'stand', was: 'stand', blend: 1, pad: 0.07, mare: null };
    this.fixes = { most: 0, held: 0, shoved: 0 }; this.away = { x: 0, z: 0 };
    this.geometry = made.geometry;
    this.textures = [made.points, made.normals];
    this.material = paint(made, uniformArray(data, 'vec4'));
    const mesh = this.mesh = new THREE.InstancedMesh(made.geometry, this.material, cast.length);
    mesh.name = 'herd';
    mesh.frustumCulled = false;
    mesh.castShadow = quality !== 'low';
    mesh.receiveShadow = true;
    scene.add(mesh);
    this.state = 'graze'; this.timer = rand(30, 80); this.heading = 0; this.speed = 0; this.gone = 0; this.goal = 0; this.delay = 0;
    this.placed = false; this.warm = 4; this.clock = 0; this.hoofAt = 0; this.since = 0; this.lull = Math.random(); this.due = []; this.coo = rand(2, 8); this.tried = 0; this.first = true;
    this.center = { x: 0, z: 0 };
    this.hits = [];
    this.out = { x: 0, z: 0, far: 0, state: 'graze', speed: 0, yaw: 0 };
    this.onCall = null;
    this.onHooves = null;
    this.sparky = { x: 0, z: 0, yaw: 0 };
    this.chaser = null; // { place, speed } of anything else running at them, which they take as they would him
    onShift((dx, dz) => { for (const h of this.horses) { h.x += dx; h.z += dz; } this.center.x += dx; this.center.z += dz; this.sparky.x += dx; this.sparky.z += dz; this.write(); });
    for (const h of this.horses) this.pose(h, 'stand', 0);
    this.write();
    this.stats.ms = performance.now() - t0;
  }

  body0(kind, size) { return { kind, size, pad: 0, c: new Float32Array(RING.n * 3), reach: 0 }; }

  /** Lays a horse's circles on the ground for where it stands, the way it faces and the pose it is in. */
  lay(h) {
    const A = this.circles[h.kind][h.was], B = this.circles[h.kind][h.pose], t = h.blend, c = h.c;
    const s = Math.sin(h.yaw), k = Math.cos(h.yaw), cp = Math.cos(h.pitch), sp = Math.sin(h.pitch);
    let reach = 0;
    for (let n = 0; n < RING.n; n++) {
      let r = lerp(A.r[n], B.r[n], t);
      if (!r) { c[n * 3 + 2] = -99; continue; }
      const lo = Math.min(A.lo[n], B.lo[n]), hi = Math.max(A.hi[n], B.hi[n]);
      const at = ((RING.from + n * RING.step) * cp - (lo + hi) * 0.5 * sp) * h.size; // a slope tips the body along its length
      r = (r + (hi - lo) * 0.5 * Math.abs(sp)) * h.size + h.pad;
      c[n * 3] = h.x + s * at; c[n * 3 + 1] = h.z + k * at; c[n * 3 + 2] = r;
      reach = Math.max(reach, Math.abs(at) + r);
    }
    h.reach = reach;
  }

  /** Sparky's circles: his trunk and tail as baked, then his neck and head wherever his own bones have them right now. */
  layRider() {
    const g = this.ghost, c = g.c, s = Math.sin(g.yaw), k = Math.cos(g.yaw);
    this.lay(g);
    if (!this.neck.every(Boolean)) return;
    this.neck.forEach((bone, i) => { bone.updateWorldMatrix(true, false); this.at[i].setFromMatrixPosition(bone.matrixWorld); });
    const [B, H, N] = this.at;
    const run = this.circles[0].gallop, stand = this.circles[0].stand;
    let reach = g.reach;
    const put = (n, x, z, r) => { c[n * 3] = x; c[n * 3 + 1] = z; c[n * 3 + 2] = r; reach = Math.max(reach, Math.hypot(x - g.x, z - g.z) + r); };
    for (let n = 0; n < 4 && g.speed > 4; n++) { // a running tail and hind legs stream farther out than standing ones
      const at = RING.from + n * RING.step;
      put(n, g.x + s * at, g.z + k * at, Math.max(run.r[n], stand.r[n]) + g.pad);
    }
    // three more circles up the neck, two down the head to the lips
    [0.34, 0.29, 0.25, 0.23, 0.18].forEach((r, m) => {
      const a = m < 3 ? B : H, b = m < 3 ? H : N, u = m < 3 ? m / 3 : (m - 3) * 1.15;
      put(RING.n + m, lerp(a.x, b.x, u), lerp(a.z, b.z, u), r + g.pad);
    });
    g.reach = reach;
  }

  /** Daylight between two bodies, below 0 if they overlap; `away` is left pointing from a to b where they are closest. */
  gap(a, b) {
    const far = Math.hypot(b.x - a.x, b.z - a.z) - a.reach - b.reach;
    if (far > 0.1) return far;
    const A = a.c, B = b.c;
    let best = 9, nx = b.x - a.x, nz = b.z - a.z;
    for (let i = 0; i < A.length; i += 3) {
      if (A[i + 2] < 0) continue;
      for (let j = 0; j < B.length; j += 3) {
        if (B[j + 2] < 0) continue;
        const dx = B[j] - A[i], dz = B[j + 1] - A[i + 1], sum = A[i + 2] + B[j + 2], lim = best + sum;
        if (lim <= 0 || dx * dx + dz * dz >= lim * lim) continue;
        const d = Math.sqrt(dx * dx + dz * dz);
        best = d - sum; nx = dx; nz = dz;
      }
    }
    // push apart along the line between their middles as well, or two long bodies only grind along each other
    const d = Math.hypot(nx, nz) || 1, mx = b.x - a.x, mz = b.z - a.z, m = Math.hypot(mx, mz) || 1;
    const x = nx / d + (mx / m) * 0.35, z = nz / d + (mz / m) * 0.35, l = Math.hypot(x, z) || 1;
    this.away.x = x / l; this.away.z = z / l;
    return best;
  }

  /** Whether a horse, where it is now, leaves daylight round every other wild horse (and Sparky, if asked). */
  free(h, rider = false, least = LEAST) {
    for (const o of this.horses) if (o !== h && this.gap(h, o) < least) return false;
    return !rider || this.gap(h, this.ghost) >= least;
  }

  /** Moves a horse and its circles together. */
  nudge(h, dx, dz) {
    h.x += dx; h.z += dz;
    for (let i = 0; i < h.c.length; i += 3) { h.c[i] += dx; h.c[i + 1] += dz; }
  }

  /** The middle of the band, or null before it is anywhere. */
  get band() {
    if (!this.placed) return null;
    const o = this.out;
    o.x = this.center.x; o.z = this.center.z; o.state = this.state; o.speed = this.speed; o.yaw = this.heading;
    o.far = Math.hypot(o.x - this.sparky.x, o.z - this.sparky.z);
    return o;
  }

  /** Meters a scene point must move from the middle of a pond to stand `pad` clear of its ragged edge; 0 or less is dry. */
  soak(x, z, pad) {
    const wx = x + origin.x, wz = z + origin.z, p = land.pond?.(wx, wz);
    if (!p) return 0;
    const d = Math.hypot(wx - p.x, wz - p.z), s = land.shore?.(p, wx, wz) ?? d / p.r;
    return (s > 0.01 ? d / s : p.r) + pad - d;
  }

  /** How unwelcome a scene point is: 0 open pasture, 1 or more dense trees, water or the barn yard. */
  rough(x, z) {
    const wx = x + origin.x, wz = z + origin.z;
    return land.woods(wx, wz) + (this.soak(x, z, 2) > 0 || Math.hypot(wx - YARD.x, wz - YARD.z) < YARD.r ? 2 : 0);
  }

  /** Puts the band at this scene place, grazing. */
  settle(x, z) {
    this.center.x = x; this.center.z = z;
    this.heading = rand(-Math.PI, Math.PI);
    const g = this.ghost, done = [];
    this.layRider();
    // mares first, so a foal can be stood beside hers
    for (const h of this.horses) {
      const mare = h.mare === null ? null : this.horses[h.mare];
      h.speed = h.want = 0; h.grazing = Math.random() < 0.75; h.doing = rand(1, 9); h.blend = 1; h.stuck = h.back = 0;
      h.pose = h.was = h.grazing ? 'graze' : 'stand';
      for (let n = 0; n < 400; n++) {
        const grow = n / 40;
        if (mare && n < 200) {
          h.side = n & 1 ? 1 : -1; h.yaw = mare.yaw;
          const out = 1.1 + grow * 0.3;
          h.x = mare.x + Math.cos(mare.yaw) * out * h.side; h.z = mare.z - Math.sin(mare.yaw) * out * h.side;
        } else {
          const a = rand(0, TAU), r = 2 + Math.sqrt(Math.random()) * (13 + grow * 3);
          h.x = x + Math.sin(a) * r; h.z = z + Math.cos(a) * r;
          h.yaw = this.heading + rand(-1.4, 1.4);
        }
        h.y = this.ground(h.x, h.z); h.pitch = this.slope(h);
        this.lay(h);
        if ((n > 300 || this.rough(h.x, h.z) < 0.3) && this.gap(h, g) > 1 && done.every((o) => this.gap(h, o) > (o === mare ? 0.15 : 0.5))) break;
      }
      h.course = h.yaw;
      done.push(h);
    }
    this.placed = true; this.first = false;
    this.enter('graze');
    this.write();
  }

  slope(h) {
    const s = Math.sin(h.yaw) * 0.65 * h.size, c = Math.cos(h.yaw) * 0.65 * h.size, f = this.ground(h.x + s, h.z + c), b = this.ground(h.x - s, h.z - c);
    h.y = (f + b) / 2;
    return Math.atan2(f - b, 1.3 * h.size);
  }

  /** Whether the ground itself hides a spot from a rider at (x, z). */
  hidden(x, z, tx, tz) {
    const a = this.ground(x, z) + 2.4, b = this.ground(tx, tz) + 1.8;
    for (let i = 1; i < 16; i++) { const u = i / 16; if (this.ground(x + (tx - x) * u, z + (tz - z) * u) > a + (b - a) * u + 0.3) return true; }
    return false;
  }

  /** Chooses fresh pasture: first well ahead of the barn, later somewhere he cannot see it appear. A few tries a call. */
  seek(stride) {
    const p = stride.place;
    if (Math.hypot(p.x + origin.x, p.z + origin.z) > 120) this.first = false; // he got far before they were placed
    for (let n = 0; n < 8; n++) {
      let x, z;
      if (this.first) {
        const a = rand(-0.5, 0.5), r = rand(200, 320);
        x = Math.sin(a) * r - origin.x; z = Math.cos(a) * r - origin.z;
      } else {
        const behind = ++this.tried > 60, a = stride.yaw + (behind ? Math.PI + rand(-0.9, 0.9) : rand(-0.8, 0.8)), r = rand(350, 550);
        x = p.x + Math.sin(a) * r; z = p.z + Math.cos(a) * r;
        if (!behind && !this.hidden(p.x, p.z, x, z)) continue;
      }
      let worst = this.rough(x, z);
      for (let k = 0; k < 6; k++) worst = Math.max(worst, this.rough(x + Math.sin(k * 1.047) * 22, z + Math.cos(k * 1.047) * 22));
      if (worst > 0.12) continue;
      this.tried = 0;
      this.settle(x, z);
      return;
    }
  }

  /** Changes what the band is about. */
  enter(state, goal = 0, speed = 0) {
    this.state = state; this.goal = goal; this.cruise = speed; this.gone = 0;
    this.timer = state === 'graze' ? rand(40, 110) : state === 'watch' ? 3.5 : 0;
    for (const h of this.horses) {
      h.lag = state === 'flee' ? rand(0, 0.5) : state === 'watch' ? rand(0.1, 1.4) : rand(0, 2.5); // not all at once
      if (h.mare !== null) h.lag = this.horses[h.mare].lag; // a foal goes when its mother does
      h.slot.x = h.x - this.center.x; h.slot.z = h.z - this.center.z;
      const d = Math.hypot(h.slot.x, h.slot.z);
      if (d > 11) { h.slot.x *= 11 / d; h.slot.z *= 11 / d; }
      if (state === 'graze') { h.course = h.yaw; h.step = 0; h.doing = rand(1, 9); } // no spinning round to an old course
    }
  }

  /** Sparky has called: heads come up and they watch him, and one may call back. */
  answer() {
    this.out.far = Math.hypot(this.center.x - this.sparky.x, this.center.z - this.sparky.z);
    if (!this.placed || this.state === 'flee' || this.out.far > 600 || this.since < 0) return; // below 0 a mare is about to answer his great call
    this.enter('watch');
    this.timer = 6;
    // one of them answers, sometimes two
    const first = this.someone();
    this.due.length = 0;
    this.since = 0; // the answers are the band's call, so no other comes on top of them
    this.soon(rand(0.8, 2.5), 'whinny', first);
    if (Math.random() < 0.4) this.soon(rand(0.8, 2.5), Math.random() < 0.6 ? 'whinny' : 'nicker', this.someone(first));
  }

  someone(not) {
    const H = this.horses, i = (Math.random() * H.length) | 0;
    return H[i] === not ? H[(i + 1) % H.length] : H[i];
  }

  soon(t, kind, h, level = 1) { this.due.push({ t, kind, h, level }); }

  /** One of them speaks from where it stands; all but the soft ones lift its head and count as the band calling. */
  call(h = this.someone(), kind = 'whinny', level = 1) {
    if (level === 1) { h.calling = kind === 'whinny' ? 2.4 : 1.4; this.since = 0; this.lull = Math.random(); }
    this.onCall?.(h, kind, level);
  }

  /** The mare nearest him: one with a foal at her side, else the nearest grown one. */
  mare() {
    const s = this.sparky;
    let best = null, low = Infinity;
    for (const h of this.horses) {
      if (h.mare !== null) continue;
      const d = Math.hypot(h.x - s.x, h.z - s.z) + (h.foal ? 0 : 1e4);
      if (d < low) { low = d; best = h; }
    }
    return best;
  }

  /** His great call: they look up, and a mare answers `after` seconds. */
  court(after) {
    if (this.state !== 'flee') { this.enter('watch'); this.timer = after + 3; }
    this.due.length = 0;
    this.since = -after; // nobody talks over him, not even a mare to her foal
    this.coo = Math.max(this.coo, after + 2);
    this.soon(after, 'whinny', this.mare());
  }

  mind(dt, stride) {
    const p = stride.place, v = stride.speed, c = this.center;
    let near = 1e9;
    for (const h of this.horses) near = Math.min(near, Math.hypot(h.x - p.x, h.z - p.z));
    const away = Math.atan2(c.x - p.x, c.z - p.z), state = this.state;
    this.timer -= dt;
    const dog = this.chaser;
    let close = 1e9;
    if (dog) for (const h of this.horses) close = Math.min(close, Math.hypot(h.x - dog.place.x, h.z - dog.place.z));
    if (state !== 'flee' && dog && ((close < 42 && dog.speed > 2.3) || (close < 75 && dog.speed > 7.8))) {
      this.heading = Math.atan2(c.x - dog.place.x, c.z - dog.place.z) + rand(-0.3, 0.3);
      this.enter('flee', rand(90, 170), rand(...FLEE));
      this.call();
    } else if (state !== 'flee' && ((near < 42 && v > 2.3) || (near < 75 && v > 7.8))) {
      this.heading = away + rand(-0.3, 0.3);
      this.enter('flee', rand(150, 300), rand(...FLEE));
      this.call();
    } else if (state !== 'flee' && near < 30 && !(state === 'roam' && this.shy)) {
      this.heading = away + rand(-0.4, 0.4);
      this.enter('roam', rand(28, 45), 3.4);
      this.shy = true;
    } else if ((state === 'graze' || state === 'watch' || (state === 'roam' && !this.shy)) && (near < 60 || (near < 110 && v > 2.3))) {
      if (state !== 'watch') this.enter('watch');
      this.timer = 3.5;
    } else if (state === 'watch' && this.timer <= 0) this.enter('graze');
    else if (state === 'graze' && this.timer <= 0) { // now and then the whole band decides to go somewhere
      const joy = Math.random() < 0.35;
      this.heading = rand(-Math.PI, Math.PI);
      if (near > 420) this.heading = away + Math.PI + rand(-0.8, 0.8);
      this.shy = false;
      this.enter('roam', joy ? rand(110, 220) : rand(30, 80), joy ? rand(9, 11) : rand(1.1, 1.6));
    } else if (state === 'flee' && this.gone > this.goal) { this.shy = false; this.enter('roam', rand(25, 45), 3.6); }
    else if (state === 'roam' && this.gone > this.goal) { this.shy = false; this.enter('graze'); }

    for (let i = this.due.length - 1; i >= 0; i--) {
      const d = this.due[i];
      if ((d.t -= dt) <= 0) { this.due.splice(i, 1); this.call(d.h, d.kind, d.level); }
    }
    // within 120 m one speaks every 25 to 70 s: sooner the closer he is, and sooner when they are watching him or making off
    const far = Math.hypot(c.x - p.x, c.z - p.z), uneasy = this.state === 'watch' || this.state === 'flee' || (this.state === 'roam' && Math.cos(this.heading - away) > 0.3);
    this.since += dt;
    if (far < 350 && this.since >= (far < 120 ? hold(25 + far / 4 + this.lull * 22 - (uneasy ? 9 : 0), 25, 70) : 30 + this.lull * 60)) this.call(this.someone(), far < 60 && Math.random() < 0.4 ? 'nicker' : 'whinny');
    // a mare and her foal murmur to each other close by him
    if ((this.coo -= dt) <= 0) {
      this.coo = 1;
      for (const f of this.horses) {
        if (f.mare === null || Math.hypot(f.x - p.x, f.z - p.z) > 35) continue;
        const m = this.horses[f.mare], young = Math.random() < 0.5;
        if (Math.hypot(m.x - p.x, m.z - p.z) > 35) continue;
        this.coo = rand(8, 20);
        this.call(young ? f : m, 'nicker', 0.6);
        this.soon(rand(0.9, 1.8), 'nicker', young ? m : f, 0.6);
        break;
      }
    }
  }

  /** Looks a little way ahead for trees or water and picks the clearer side. */
  scout(h) {
    const reach = 7 + h.speed * 1.6, want = h.course;
    const at = (turn) => this.rough(h.x + Math.sin(want + turn) * reach, h.z + Math.cos(want + turn) * reach);
    let best = 0, low = at(0);
    if (low > 0.2) for (const turn of [0.6, -0.6, 1.25, -1.25, 2.2, -2.2]) { const r = at(turn) + Math.abs(turn) * 0.04; if (r < low) { low = r; best = turn; } }
    h.avoid = best;
  }

  /** One horse decides where to and how fast, then goes. */
  go(h, dt) {
    const c = this.center, mare = h.mare === null ? null : this.horses[h.mare];
    let want = 0, course = h.course, turning = 2.2;
    h.lag -= dt;
    if (this.state === 'flee' || this.state === 'roam') {
      if (h.lag <= 0) {
        h.grazing = false;
        // hold a place in the bunch: steer toward it and hurry if left behind
        const s = Math.sin(this.heading), k = Math.cos(this.heading);
        const ex = c.x + h.slot.x - h.x, ez = c.z + h.slot.z - h.z, ahead = ex * s + ez * k;
        const ease = this.state === 'roam' && this.gone > this.goal * 0.6 ? lerp(1, 0.45, (this.gone / this.goal - 0.6) / 0.4) : 1;
        want = hold(this.cruise * ease * h.pace + hold(ahead * 0.18, -1.2, 1.6), 0.8, this.state === 'flee' ? TOP : 11);
        course = this.heading + Math.atan2(ex * k - ez * s, 14 + Math.max(ahead, 0)); // one out in front eases off, never doubles back
        turning = hold(7 / Math.max(h.speed, 1), 0.7, 2.4);
      } else want = h.speed; // carry on until the news reaches this one, never brake to a stop first
    } else if (this.state === 'watch') {
      if (h.lag <= 0) {
        h.grazing = false;
        const to = Math.atan2(this.sparky.x - h.x, this.sparky.z - h.z), off = turnTo(to - h.yaw);
        if (Math.abs(off) > 0.45) h.turningTo = true;
        else if (Math.abs(off) < 0.1) h.turningTo = false;
        course = h.turningTo ? to : h.yaw;
        want = h.turningTo ? 0.35 : 0;
        turning = 1.3;
      }
    } else { // grazing: mostly still, a few steps now and then, head up to look
      if ((h.doing -= dt) <= 0) {
        const r = Math.random();
        h.step = 0;
        if (!h.grazing) { h.grazing = true; h.doing = rand(6, 18); }
        else if (r < 0.5) {
          h.step = rand(1.2, 3.5); h.doing = h.step + rand(3, 9);
          const back = Math.hypot(c.x - h.x, c.z - h.z) > 13;
          h.course = back ? Math.atan2(c.x - h.x, c.z - h.z) + rand(-0.4, 0.4) : h.yaw + rand(-0.9, 0.9);
        } else if (r < 0.72) { h.grazing = false; h.doing = rand(3, 8); }
        else h.doing = rand(4, 10);
      }
      course = h.course;
      if (h.step > 0) { h.step -= dt; want = 0.55; }
      turning = 0.9;
    }
    if (this.state === 'flee' || this.state === 'roam') {
      const s = Math.sin(this.heading), k = Math.cos(this.heading);
      if (h.foal) { // a mare goes no faster than her foal can, and waits if it falls behind
        const f = h.foal, late = (h.x - f.x) * s + (h.z - f.z) * k, sep = Math.hypot(h.x - f.x, h.z - f.z);
        want = Math.min(want, f.top * 0.93, sep > 7 || (late > 0 && sep > 3) ? Math.max(0.8, f.speed - (sep - 3) * 0.8) : 99);
      } else if (!mare) for (const o of this.horses) if (o.foal && h.lag <= 0) { // others may draw ahead, not away
        const lead = (h.x - o.x) * s + (h.z - o.z) * k;
        want = Math.min(want, Math.max(1, o.speed + (16 - lead) * 0.4));
      }
    }
    if (mare && this.state !== 'watch') { // a foal runs at its mother's flank, on the side it is already on
      const sy = Math.sin(mare.yaw), cy = Math.cos(mare.yaw), over = (h.x - mare.x) * cy - (h.z - mare.z) * sy;
      if (Math.abs(over) > 0.8) h.side = Math.sign(over);
      const out = this.abreast(mare, h) + 0.25, tx = mare.x + cy * h.side * out - sy * 0.1, tz = mare.z - sy * h.side * out - cy * 0.1;
      const d = Math.hypot(tx - h.x, tz - h.z), on = (tx - h.x) * sy + (tz - h.z) * cy;
      if (d > 0.7 || mare.speed > 0.3) {
        h.grazing = false;
        // close by, run alongside and drift toward the spot; far off, make straight for it
        course = d > 4 || mare.speed < 0.3 ? Math.atan2(tx - h.x, tz - h.z) : mare.yaw + hold(Math.atan2((tx - h.x) * cy - (tz - h.z) * sy, 4), -0.6, 0.6);
        // left behind it hurries; run on ahead it eases back toward her
        want = mare.speed > 0.3 ? mare.speed + hold((d > 4 && on > -d * 0.5 ? d : on) * 0.7, -3, 3) : Math.min(1.6, d * 0.6);
        turning = 3;
      }
    }
    [want, course, turning] = this.heed(h, want, course, turning);
    if (h.back > 0) { h.back -= dt; want = -0.6; course = h.yaw + h.side * 0.5; turning = 0.8; } // boxed in: step back out
    want = Math.min(want, h.top);
    h.course = course;
    if ((h.look -= dt) <= 0) { h.look = 0.3; if (want > 0.2) this.scout(h); else h.avoid = 0; }
    if (want > 0.2) course += h.avoid;

    h.speed = Math.min(h.top, h.speed + hold(want - h.speed, -6 * dt, (this.state === 'flee' || want > h.speed + 3 ? 5 : 2.2) * dt));
    const turn = hold(turnTo(course - h.yaw), -turning * dt, turning * dt);
    h.yaw = turnTo(h.yaw + turn);
    h.turned = Math.abs(turn) / dt;
    h.x += Math.sin(h.yaw) * h.speed * dt;
    h.z += Math.cos(h.yaw) * h.speed * dt;

    // trunks push them aside
    const reach = (Math.abs(h.speed) + 2) * dt; // no push is longer than a horse could step
    if (this.trees) for (const ahead of [0, 1.15 * h.size]) { // body and head both
      const fx = Math.sin(h.yaw) * ahead, fz = Math.cos(h.yaw) * ahead, wide = (ahead ? 0.3 : 0.8) * h.size;
      const hits = this.trees.blockers(h.x + fx, h.z + fz, wide, this.hits);
      for (let i = 0; i < hits.length; i++) {
        const t = hits[i], dx = h.x + fx - t.x, dz = h.z + fz - t.z, d = Math.hypot(dx, dz) || 1, push = Math.min(t.r + wide - d, reach);
        if (push > 0) { h.x += (dx / d) * push; h.z += (dz / d) * push; }
      }
    }
    // back out of the water and ease out of the yard, a step at a time
    const wet = Math.min(this.soak(h.x, h.z, 1.2), reach * 2);
    if (wet > 0) { const w = land.pond(h.x + origin.x, h.z + origin.z), dx = h.x + origin.x - w.x, dz = h.z + origin.z - w.z, d = Math.hypot(dx, dz) || 1; h.x += (dx / d) * wet; h.z += (dz / d) * wet; }
    const dx = h.x + origin.x - YARD.x, dz = h.z + origin.z - YARD.z, d = Math.hypot(dx, dz) || 1, push = Math.min(YARD.r - d, (h.speed + 0.5) * dt);
    if (push > 0) { h.x += (dx / d) * push; h.z += (dz / d) * push; }
  }

  /** Room two bodies need side by side. */
  abreast(a, b) {
    const wide = (h) => { const P = this.circles[h.kind][h.speed > 4 ? 'gallop' : 'walk']; let r = 0; for (let n = 3; n < 8; n++) r = Math.max(r, P.r[n]); return r * h.size; };
    return wide(a) + wide(b);
  }

  /** Looks ahead: where will everyone be at the closest moment? Ease off behind, steer wide, get out of a runner's way. */
  heed(h, want, course, turning) {
    const g = this.ghost, H = this.horses, dog = share.dog.value;
    const pace = Math.max(h.speed, want, 0), vx = Math.sin(course) * pace, vz = Math.cos(course) * pace, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    let steer = 0, limit = 99, hurry = 0, flee = 0, fled = 0;
    for (let n = 0; n <= H.length + 1; n++) {
      const rider = n === H.length, pup = n > H.length, o = rider ? g : pup ? null : H[n];
      if (o === h || (pup && dog.y < -50)) continue;
      const rx = (pup ? dog.x : o.x) - h.x, rz = (pup ? dog.z : o.z) - h.z, far = Math.hypot(rx, rz);
      if (far > (rider ? 30 : 14)) continue;
      const ox = pup ? 0 : Math.sin(o.yaw) * o.speed, oz = pup ? 0 : Math.cos(o.yaw) * o.speed, ux = ox - vx, uz = oz - vz;
      const t = hold(-(rx * ux + rz * uz) / (ux * ux + uz * uz || 1), 0, rider ? 3 : 2), cx = rx + ux * t, cz = rz + uz * t;
      const size = h.size + (pup ? 0.4 : o.size), kin = o && (o === h.foal || h.mare === o.i);
      const side = kin ? this.abreast(h, o) + 0.1 : (rider ? 1.5 : 0.95) * size, long = (kin ? 1.3 : 2.1) * size;
      // as this horse sees it: how far on and how far over, now and at the closest
      const on = rx * fx + rz * fz, over = rx * fz - rz * fx, con = cx * fx + cz * fz, cover = cx * fz - cz * fx;
      const near = Math.hypot(con / long, cover / side), now = Math.hypot(on / long, over / side);
      if (rider && g.speed > 1.5 && Math.hypot(cx, cz) < 2.6 * size && rx * ux + rz * uz < 0) { // he is coming through
        const dam = h.mare === null ? null : H[h.mare]; // off to the side of his line it is already on; a foal goes her way
        const way = dam && Math.hypot(dam.x - h.x, dam.z - h.z) < 6 && dam.way ? dam.way : cx * Math.cos(g.yaw) - cz * Math.sin(g.yaw) > 0 ? -1 : 1;
        h.way = way;
        flee += g.yaw + way * 0.9; fled++;
        hurry = Math.max(hurry, Math.min(h.top, g.speed * 0.9 + 2));
        continue;
      }
      const close = Math.min(near, now);
      if (close >= 1 || (h.foal === o && o)) continue;
      const urge = 1 - close;
      // the one behind gives way: it matches speed and keeps a length back
      if (on > 0 && Math.abs(over) < side * 0.8 && !kin) limit = Math.min(limit, Math.max(0, (pup ? 0 : ox * fx + oz * fz) + (on - long * 0.8) * 0.9));
      if (on > -long * 0.5) steer += (cover > 0 ? -1 : 1) * urge * (kin ? 0.5 : 1.2);
      // standing too close: step off
      if (pace < 0.3 && now < 0.8 && !kin) { flee += Math.atan2(-rx, -rz); fled++; hurry = Math.max(hurry, 0.6); }
    }
    if (hurry) return [Math.max(want, hurry), fled > 1 ? course + turnTo(flee / fled - course) : flee, hurry > 2 ? 3 : 1.2];
    return [Math.min(want, limit), course + hold(steer, -1.1, 1.1), steer ? Math.max(turning, 1.6) : turning];
  }

  /**
   * The hard rule: no two wild horses overlap, and none overlaps Sparky. Push apart a step at a time; a horse that still
   * cannot be cleared keeps last frame's place, turn and pose, which were clear.
   */
  solve(dt, stride) {
    const H = this.horses, g = this.ghost, N = this.away;
    this.layRider();
    for (const h of H) { // a push may add a little to its own step, and the two together never beat a flat-out stride
      this.lay(h); h.wx = h.x; h.wz = h.z; h.held = false;
      h.most = Math.min(TOP * dt, Math.hypot(h.x - h.prev.x, h.z - h.prev.z) + PUSH * dt);
    }
    const shove = (h, dx, dz) => {
      const x = h.x + dx - h.prev.x, z = h.z + dz - h.prev.z, k = Math.min(1, h.most / (Math.hypot(x, z) || 1));
      this.nudge(h, h.prev.x + x * k - h.x, h.prev.z + z * k - h.z);
    };
    const dog = share.dog.value;
    if (dog.y > -50) for (const h of H) { // the dog gets a little room too
      const dx = h.x - dog.x, dz = h.z - dog.z, d = Math.hypot(dx, dz), room = 0.9 * h.size + 0.3;
      if (d < room && d > 0.01) shove(h, (dx / d) * Math.min(room - d, 2 * dt), (dz / d) * Math.min(room - d, 2 * dt));
    }
    for (let pass = 0; pass < 10; pass++) {
      let moved = false;
      for (let i = 0; i < H.length; i++) {
        const a = H[i];
        for (let j = i + 1; j < H.length; j++) {
          const b = H[j], d = this.gap(a, b);
          if (d >= CLEAR) continue;
          const push = (CLEAR - d) * 0.55;
          shove(a, -N.x * push, -N.z * push); shove(b, N.x * push, N.z * push); moved = true;
        }
        const d = this.gap(g, a);
        if (d < CLEAR) { shove(a, N.x * (CLEAR - d), N.z * (CLEAR - d)); moved = true; }
      }
      if (!moved) break;
    }
    const stay = (h) => { const p = h.prev; h.x = p.x; h.z = p.z; h.yaw = p.yaw; h.pitch = p.pitch; h.pose = p.pose; h.was = p.was; h.blend = p.blend; h.held = true; this.lay(h); };
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) {
        const a = H[i], b = H[j];
        if ((a.held && b.held) || this.gap(a, b) >= LEAST) continue;
        if (!a.held) stay(a);
        if (!b.held) stay(b);
        again = true;
      }
    }
    // Sparky goes where he is ridden: a horse he touches steps aside if it has room, and if not he is stopped against it
    for (let pass = 0; pass < 6; pass++) {
      let touching = false;
      for (const h of H) {
        if (this.gap(g, h) >= LEAST) continue;
        touching = true;
        const d = this.gap(g, h), x = h.x, z = h.z;
        shove(h, N.x * (CLEAR - d), N.z * (CLEAR - d));
        if (this.free(h, true)) continue;
        this.nudge(h, x - h.x, z - h.z);
        const left = this.gap(g, h), sx = -N.x * (CLEAR - left), sz = -N.z * (CLEAR - left);
        stride.shift?.(sx, sz);
        if (this.own) { this.own.position.x += sx; this.own.position.z += sz; this.own.updateMatrixWorld(true); }
        for (let i = 0; i < g.c.length; i += 3) { g.c[i] += sx; g.c[i + 1] += sz; }
        g.x += sx; g.z += sz; this.sparky.x += sx; this.sparky.z += sz;
        this.fixes.shoved++;
      }
      if (!touching) break;
    }
    for (const h of H) {
      const p = h.prev, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
      const fixed = Math.hypot(h.x - h.wx, h.z - h.wz), went = (h.x - p.x) * fx + (h.z - p.z) * fz, step = Math.hypot(h.x - p.x, h.z - p.z);
      this.fixes.most = Math.max(this.fixes.most, fixed);
      if (h.held) { this.fixes.held++; h.speed *= 0.85; } else if (fixed > 0.002 && h.speed > 0) h.speed = Math.min(h.speed, Math.max(0, went / dt) + 2 * dt);
      h.stuck = h.held ? h.stuck + dt : Math.max(0, h.stuck - dt * 0.5);
      if (h.stuck > 0.4) { h.stuck = 0; h.back = rand(0.6, 1.4); h.side = -h.side; }
      // the legs move by the ground really covered, so a slowed or pushed horse does not skate
      h.went = went < -0.001 ? -step : step;
      h.y = this.ground(h.x, h.z);
    }
  }

  /** Picks the pose for what the horse is doing and moves its rhythm along by the ground it covers. */
  pose(h, name, dt) {
    if (name !== h.pose && h.blend >= 1) { h.was = h.pose; h.pose = name; h.blend = 0; }
    h.blend = Math.min(1, h.blend + dt / (MOVING[h.pose] && MOVING[h.was] ? 0.3 : h.speed > 0.5 ? 0.2 : 0.7)); // quick once under way, so hooves do not slide
  }

  /** Moves the rhythm on: beats a second are the speed over the length of this horse's step in this gait. */
  beat(h, dt) {
    const moving = MOVING[h.pose] ? h.pose : MOVING[h.was] ? h.was : null;
    if (moving) {
      const g = this.gaits[moving === 'forage' ? 'walk' : moving], cycle = g.speed * g.T * h.stride;
      const turn = Math.min(0.6, (h.held ? 0 : h.turned) * 0.8) * dt; // turning on the spot still takes steps
      h.phase = fract1(h.phase + (Math.abs(h.went) > turn ? h.went : turn) / cycle);
    }
    h.idle = fract1(h.idle + dt / (PERIOD[h.pose] ?? 6));
  }

  choose(h) {
    // short legs change gait at lower speeds
    const v = Math.abs(h.speed), was = h.pose, k = Math.sqrt(h.stride);
    if (v > 0.12 || (h.turned > 0.25 && !h.grazing)) {
      if (v > k * (was === 'gallop' ? 7.6 : 8.4)) return 'gallop';
      if (v > k * (was === 'canter' || was === 'gallop' ? 4.3 : 4.9)) return 'canter';
      if (v > k * (was === 'trot' || was === 'canter' ? 1.9 : 2.2)) return 'trot';
      return h.grazing && this.state === 'graze' ? 'forage' : 'walk';
    }
    if (h.calling > 0 || (this.state === 'watch' && h.lag <= 0)) return 'alert';
    return h.grazing ? 'graze' : 'stand';
  }

  /** Copies where everyone is and how they are posed into the few numbers the shader reads. */
  write() {
    const D = this.data;
    for (const h of this.horses) {
      const o = h.i * SLOTS;
      D[o].set(h.x, h.y, h.z, h.yaw);
      D[o + 1].set(h.size, h.pitch, h.speed, h.swish);
      for (let k = 0; k < 2; k++) {
        const name = k ? h.pose : h.was, P = this.poses[name], f = (MOVING[name] ? h.phase : h.idle) * P.frames, i = Math.floor(f) % P.frames;
        const at = h.kind * this.rows + P.start;
        D[o + 2 + k].set(at + i, at + ((i + 1) % P.frames), f - Math.floor(f), h.blend);
      }
    }
  }

  /** Where Sparky is and how much of the ground he takes up. */
  rider(dt, stride) {
    const g = this.ghost, p = stride.place, v = Math.abs(stride.speed);
    g.x = p.x; g.z = p.z; g.yaw = stride.yaw; g.speed = v;
    const name = v > 7.6 ? 'gallop' : v > 4.3 ? 'canter' : v > 1.9 ? 'trot' : v > 0.12 ? 'walk' : stride.graze > 0.1 ? 'graze' : 'stand';
    this.pose(g, name, dt);
  }

  /** One frame. `stride` is Sparky's: place, yaw and speed. */
  update(dt, stride) {
    const p = stride.place, s = this.sparky;
    s.x = p.x; s.z = p.z; s.yaw = stride.yaw;
    Object.assign(this.ghost, { x: p.x, z: p.z, yaw: stride.yaw });
    if (this.warm) this.warm--; // drawn once, buried, so the shader is built while loading
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.clock += dt;
    const c = this.center;
    if (!this.placed) {
      this.mesh.visible = this.warm > 0;
      if (Math.hypot(p.x + origin.x, p.z + origin.z) > 22 && this.clock > this.hoofAt) { this.hoofAt = this.clock + 0.25; this.seek(stride); }
      return;
    }
    const far = Math.hypot(c.x - p.x, c.z - p.z);
    this.mesh.visible = far < 900;
    if (far > 900) { // left far behind: find them new pasture, out of sight
      if (this.clock > this.hoofAt) { this.hoofAt = this.clock + 0.25; this.seek(stride); }
      return;
    }
    this.mind(dt, stride);
    const H = this.horses;
    this.rider(dt, stride);
    for (const h of H) { const p = h.prev; p.x = h.x; p.z = h.z; p.yaw = h.yaw; p.pitch = h.pitch; p.pose = h.pose; p.was = h.was; p.blend = h.blend; }
    for (let i = 0; i < H.length; i++) {
      const h = H[i];
      this.go(h, dt);
      h.calling -= dt;
      this.pose(h, this.choose(h), dt);
      h.pitch += (this.slope(h) - h.pitch) * Math.min(1, 8 * dt);
    }
    this.solve(dt, stride);
    let x = 0, z = 0, v = 0, n = 0, sx = 0, sz = 0;
    for (let i = 0; i < H.length; i++) {
      const h = H[i];
      this.beat(h, dt);
      // a swish of the tail now and then
      if ((h.swishing -= dt) < -h.wait) { h.swishing = rand(0.6, 1.8); h.wait = rand(2, 12); }
      h.swish += ((h.swishing > 0 && h.speed < 1 ? 1 : 0) - h.swish) * Math.min(1, 4 * dt);
      sx += Math.sin(h.yaw); sz += Math.cos(h.yaw); v += h.speed;
      if (h.mare === null) { x += h.x; z += h.z; n++; }
    }
    x /= n; z /= n;
    this.speed = v / H.length;
    if (this.state === 'flee' || this.state === 'roam') {
      this.gone += Math.hypot(x - c.x, z - c.z);
      // the leading way bends with what the runners are dodging
      this.heading = turnTo(this.heading + turnTo(Math.atan2(sx, sz) - this.heading) * Math.min(1, 0.6 * dt));
      const by = this.chaser?.place ?? p; // away from whoever is after them
      if (this.state === 'flee' && (this.chaser || far < 90)) this.heading = turnTo(this.heading + turnTo(Math.atan2(c.x - by.x, c.z - by.z) - this.heading) * Math.min(1, 0.8 * dt));
    } else this.heading = Math.atan2(sx, sz);
    c.x = x; c.z = z;
    if (this.speed > 3 && this.clock > this.hoofAt) { this.hoofAt = this.clock + 1 / 6; this.onHooves?.(far, this.speed, c); }
    this.write();
  }
}
