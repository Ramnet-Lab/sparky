/** The barn and its yard. Everything is built in world meters (barn door at 0,0 facing +z) and merged by material. */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, clamp, float, Fn, fract, min, mix, modelViewMatrix, mx_noise_float, normalMap,
  positionGeometry, sin, smoothstep, texture, uv, varying, vec2, vec3, vec4, faceDirection,
} from 'three/tsl';
import { height, random } from './height.js';
import { origin, onShift, share } from './space.js';
import { Fence } from './fence.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const ramp = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// one fixed sequence, so the barn is the same barn every visit
let seed = 0;
const rnd = (a = 0, b = 1) => a + (b - a) * random(seed++, 913);

// ---------------------------------------------------------------- roof shape
const RIDGE = 8.0, KNEE_X = 4.4, KNEE_Y = 6.55, EAVE_X = 6.9, EAVE_Y = 4.3;
/** Top of the roof framing above world x (gambrel). */
const roofY = (x) => { const a = Math.abs(x); return a < KNEE_X ? RIDGE - (a / KNEE_X) * (RIDGE - KNEE_Y) : KNEE_Y - ((a - KNEE_X) / (EAVE_X - KNEE_X)) * (KNEE_Y - EAVE_Y); };

/** Light from the sky that reaches a point, 0 to 1. Direct sun is left to the shadow map. */
function occlusion(x, y, z) {
  const inside = Math.abs(x) < 6.5 && z < 0 && z > -20 && y < roofY(x);
  if (inside) {
    let a = 0.34 + 0.6 * Math.exp(z / 3.6) * (1 - 0.55 * ramp(1.9, 5, Math.abs(x))) + 0.1 * Math.exp(-(z + 20) / 2.5);
    if (Math.abs(x) > 2 && y < 3.1) a *= 0.7;
    a *= 0.62 + 0.38 * ramp(0, 0.9, y);
    a *= 0.75 + 0.25 * ramp(0, 0.7, 6.5 - Math.abs(x));
    return a;
  }
  let a = 0.62 + 0.38 * ramp(0, 0.8, y);
  const beside = Math.abs(x) < 7.1 && z < 0.6 && z > -20.6;
  if (beside) a *= 1 - 0.45 * ramp(roofY(Math.min(Math.abs(x), 6.6)) - 0.9, roofY(Math.min(Math.abs(x), 6.6)), y);
  return a;
}

// ---------------------------------------------------------------- geometry collector
class Pile {
  constructor() { this.p = []; this.n = []; this.u = []; this.t = []; this.q = []; this.i = []; }
  vert(p, n, u, v, tint, paint, ao) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v);
    this.t.push(tint[0], tint[1], tint[2], ao ?? occlusion(p.x + n.x * 0.12, p.y + n.y * 0.12, p.z + n.z * 0.12));
    this.q.push(paint[0], paint[1], paint[2], paint[3]);
    return this.p.length / 3 - 1;
  }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  get triangles() { return this.i.length / 3; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(this.t, 4));
    g.setAttribute('paint', new THREE.Float32BufferAttribute(this.q, 4));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

const NOPAINT = 0, RED = 1, WHITE = 2;

/**
 * A board. min and max give its box; grain is the long axis (0,1,2).
 * o: tint [r,g,b], paint kind, amount, rot (Euler about its middle), warp(point) to bend it, ends to darken cut ends,
 * inside(normal) true where a face is indoors and was never painted.
 */
function board(pile, x0, y0, z0, x1, y1, z1, grain, o = {}) {
  const lo = [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], hi = [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)];
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], mid = V((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
  const rot = o.rot ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot)) : null;
  const tone = rnd(0.72, 1.18), warmth = rnd(-0.05, 0.05), base = o.tint ?? [1, 0.97, 0.93];
  const tint = [base[0] * tone * (1 + warmth), base[1] * tone, base[2] * tone * (1 - warmth)];
  const amount = (o.amount ?? 1) * rnd(0.82, 1.08), id = rnd(), ou = rnd(), ov = rnd();
  const across = [0, 1, 2].filter((k) => k !== grain).sort((a, b) => size[b] - size[a])[0]; // the board's width
  const segs = Math.max(1, Math.ceil(size[grain] / (o.step ?? 1.5)));
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const [a, b] = [0, 1, 2].filter((k) => k !== axis);
    const along = a === grain ? a : b === grain ? b : a, other = along === a ? b : a;
    const n = V().setComponent(axis, side);
    const nSeg = along === grain ? segs : 1, end = axis === grain;
    const indoor = o.inside?.(n, mid);
    const ids = [];
    for (let s = 0; s <= nSeg; s++) for (let w = 0; w <= 1; w++) {
      const c = [0, 0, 0];
      c[axis] = side < 0 ? lo[axis] : hi[axis];
      c[along] = lo[along] + size[along] * (s / nSeg);
      c[other] = w ? hi[other] : lo[other];
      let p = V(...c);
      if (rot) p.sub(mid).applyQuaternion(rot).add(mid);
      if (o.warp) o.warp(p);
      const nn = rot ? n.clone().applyQuaternion(rot) : n;
      const s2 = other === across ? (w ? 1 : -1) : along === across ? (s / nSeg) * 2 - 1 : 0;
      const k = (end ? 0.55 : 1);
      ids.push(pile.vert(p, nn, c[other] * 1.6 + ou, c[along] * (end ? 1.6 : 0.8) + ov,
        indoor ? [tint[0] * 0.96 * k, tint[1] * 0.86 * k, tint[2] * 0.76 * k] : [tint[0] * k, tint[1] * k, tint[2] * k],
        [indoor || o.paint === undefined ? 0 : amount, o.paint ?? NOPAINT, s2, id]));
    }
    // wind the triangles to face outward
    const e1 = V().setComponent(other, 1), e2 = V().setComponent(along, 1), flip = e1.cross(e2).dot(n) < 0;
    for (let s = 0; s < nSeg; s++) {
      const i0 = ids[s * 2], i1 = ids[s * 2 + 1], i2 = ids[s * 2 + 3], i3 = ids[s * 2 + 2];
      flip ? pile.quad(i0, i3, i2, i1) : pile.quad(i0, i1, i2, i3);
    }
  }
}

/** A square timber or flat brace from point a to point b. */
function beam(pile, a, b, w, d, o = {}) {
  const dir = b.clone().sub(a), len = dir.length(), q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.normalize()), mid = a.clone().add(b).multiplyScalar(0.5);
  const first = pile.p.length / 3;
  board(pile, -w / 2, -len / 2, -d / 2, w / 2, len / 2, d / 2, 1, { ...o, step: 1.6 });
  const v = V();
  for (let i = first; i < pile.p.length / 3; i++) {
    v.fromArray(pile.p, i * 3).applyQuaternion(q).add(mid).toArray(pile.p, i * 3);
    const p = v.clone(); v.fromArray(pile.n, i * 3).applyQuaternion(q).toArray(pile.n, i * 3);
    pile.t[i * 4 + 3] = occlusion(p.x + v.x * 0.12, p.y + v.y * 0.12, p.z + v.z * 0.12);
  }
}

/** A tube through points: rails, posts, bars, rope, buckets. radius may be a function of 0..1. */
function tube(pile, pts, radius, sides, o = {}) {
  const tint = o.tint ?? [1, 0.97, 0.93], paint = [0, 0, 0, rnd()], ou = rnd(), ov = rnd();
  const rings = [];
  let len = 0;
  const up = V();
  for (let k = 0; k < pts.length; k++) {
    if (k) len += pts[k].distanceTo(pts[k - 1]);
    const t = pts[Math.min(k + 1, pts.length - 1)].clone().sub(pts[Math.max(k - 1, 0)]).normalize();
    up.set(Math.abs(t.y) > 0.92 ? 1 : 0, Math.abs(t.y) > 0.92 ? 0 : 1, 0);
    const a = V().crossVectors(t, up).normalize(), b = V().crossVectors(t, a);
    const r = typeof radius === 'function' ? radius(k / (pts.length - 1)) : radius;
    const ring = [];
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2, rough = 1 + (o.rough ?? 0) * (random((s % sides) + k * 31, Math.floor(ou * 999)) - 0.5);
      const n = a.clone().multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
      const p = pts[k].clone().addScaledVector(n, r * rough);
      ring.push(pile.vert(p, n, (s / sides) * r * 10 + ou, len * (o.vScale ?? 0.8) + ov, tint, paint, o.ao));
    }
    rings.push(ring);
  }
  for (let k = 1; k < rings.length; k++) for (let s = 0; s < sides; s++) pile.quad(rings[k - 1][s], rings[k - 1][s + 1], rings[k][s + 1], rings[k][s]);
  if (o.cap) for (const [k, dir] of [[0, -1], [pts.length - 1, 1]]) {
    const n = pts[Math.min(k + 1, pts.length - 1)].clone().sub(pts[Math.max(k - 1, 0)]).normalize().multiplyScalar(dir);
    const c = pile.vert(pts[k].clone().addScaledVector(n, o.dome ?? 0), n, ou, ov, tint.map((x) => x * 0.7), paint, o.ao);
    const ring = rings[k].map((i) => pile.vert(V().fromArray(pile.p, i * 3), n, ou + (V().fromArray(pile.p, i * 3).x - pts[k].x) * 2, ov + (V().fromArray(pile.p, i * 3).z - pts[k].z) * 2, tint.map((x) => x * 0.7), paint, o.ao));
    for (let s = 0; s < sides; s++) dir > 0 ? pile.i.push(c, ring[s], ring[s + 1]) : pile.i.push(c, ring[s + 1], ring[s]);
  }
}
const line = (a, b, n, crook = 0) => Array.from({ length: n + 1 }, (_, k) => {
  const p = a.clone().lerp(b, k / n);
  if (k && k < n) p.add(V(rnd(-crook, crook), rnd(-crook, crook), rnd(-crook, crook)));
  return p;
});

// ---------------------------------------------------------------- walls
/** A run of upright boards in a wall. axis 'x' is a wall facing z, 'z' a wall facing x. out is the outward sign. */
function boardWall(pile, axis, at, from, to, y0, top, out, o = {}) {
  let u = from;
  while (u < to - 0.02) {
    let w = rnd(0.24, 0.34);
    if (to - (u + w) < 0.14) w = to - u;
    const gap = o.gap ?? 0.006, lift = typeof y0 === 'function' ? y0(u + w / 2) : y0 + (y0 < 0.1 ? rnd(0, 0.07) : 0);
    const proud = rnd(-0.005, 0.005), a = u + gap / 2, b = u + w - gap / 2;
    const d0 = at + proud * out, d1 = at - 0.035 * out + proud * out;
    const inside = (n) => (axis === 'x' ? n.z : n.x) * out < -0.5;
    const warp = (p) => { if (p.y > lift + 0.01) p.y = top(axis === 'x' ? p.x : p.z); };
    const tall = top(u + w / 2) - lift;
    const opt = { paint: o.paint ?? RED, inside, rot: axis === 'x' ? [0, 0, rnd(-0.0025, 0.0025)] : [rnd(-0.0025, 0.0025), 0, 0], tint: o.tint };
    if (axis === 'x') board(pile, a, lift, d0, b, lift + tall, d1, 1, { ...opt, warp });
    else board(pile, d0, lift, a, d1, lift + tall, b, 1, { ...opt, warp });
    // batten over the joint
    if (o.batten !== false && u > from + 0.01) {
      const bw = rnd(0.052, 0.066), f0 = at + 0.004 * out, f1 = at + 0.027 * out, t = top(u) - lift - rnd(0, 0.03), l = lift + rnd(-0.01, 0.05);
      const bwarp = (p) => { if (p.y > l + 0.01) p.y = top(axis === 'x' ? p.x : p.z); };
      const bo = { paint: o.paint ?? RED, amount: 0.95, inside, warp: bwarp, rot: axis === 'x' ? [0, 0, rnd(-0.004, 0.004)] : [rnd(-0.004, 0.004), 0, 0] };
      if (axis === 'x') board(pile, u - bw / 2, l, f0, u + bw / 2, l + t, f1, 1, bo);
      else board(pile, f0, l, u - bw / 2, f1, l + t, u + bw / 2, 1, bo);
    }
    u += w;
  }
}

/** A flat strip of light facing +z. */
function pane(pile, x0, x1, y0, y1, z, tint) {
  pile.quad(...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => pile.vert(V(x, y, z), V(0, 0, 1), 0, 0, tint, [0, 0, 0, 0], 1)));
}

const trim = (pile, x0, y0, z0, x1, y1, z1, grain, o = {}) => board(pile, x0, y0, z0, x1, y1, z1, grain, { paint: WHITE, amount: 0.92, ...o });

// ---------------------------------------------------------------- the building
function building(wood, iron, roof, glow) {
  const gable = (x) => roofY(x) - 0.06, sideTop = () => roofY(6.5) - 0.02;
  // front, with the big opening and the loft door cut out of it
  for (const [a, b] of [[-6.5, -1.9], [1.9, 6.5]]) boardWall(wood, 'x', 0, a, b, 0.02, gable, 1);
  for (const [a, b] of [[-1.9, -0.82], [0.82, 1.9]]) boardWall(wood, 'x', 0, a, b, 3.6, gable, 1);
  boardWall(wood, 'x', 0, -0.82, 0.82, 3.6, () => 4.42, 1);
  boardWall(wood, 'x', 0, -0.82, 0.82, 6.08, gable, 1);
  // sides
  boardWall(wood, 'z', 6.5, -19.98, -0.02, 0.02, sideTop, 1);
  boardWall(wood, 'z', -6.5, -19.98, -0.02, 0.02, sideTop, -1);
  // back, around a closed back door with wide joints
  for (const [a, b] of [[-6.5, -1.85], [1.85, 6.5]]) boardWall(wood, 'x', -20, a, b, 0.02, gable, -1);
  boardWall(wood, 'x', -20, -1.85, 1.85, 3.55, gable, -1);
  // back door leaves: no battens, so the gaps let the evening in
  let u = -1.85;
  while (u < 1.84) {
    let w = rnd(0.24, 0.32); if (1.85 - (u + w) < 0.14) w = 1.85 - u;
    const gap = rnd(0.006, 0.02);
    board(wood, u + gap, rnd(0.03, 0.09), -20.02, u + w, 3.53, -19.975, 1, { paint: RED, amount: 0.8, inside: (n) => n.z > 0.5 });
    const h = rnd(2.2, 3.4), y = rnd(0.1, 3.5 - h);
    pane(glow, u + 0.001, u + gap - 0.001, y, y + h, -20.01, [1, 1, 1]);
    u += w;
  }
  pane(glow, -1.8, 1.8, 0.015, 0.04, -20, [0.7, 0.7, 0.7]);
  // back door braces, seen from inside
  for (const sx of [-1, 1]) {
    for (const y of [0.35, 1.8, 3.2]) board(wood, sx * 0.04, y, -19.975, sx * 1.8, y + 0.16, -19.93, 0, { tint: [0.95, 0.8, 0.65] });
    beam(wood, V(sx * 0.15, 0.5, -19.945), V(sx * 1.7, 1.8, -19.945), 0.13, 0.03, { tint: [0.95, 0.8, 0.65] });
    beam(wood, V(sx * 0.15, 1.95, -19.945), V(sx * 1.7, 3.2, -19.945), 0.13, 0.03, { tint: [0.95, 0.8, 0.65] });
    for (const y of [0.43, 1.88, 3.28]) board(iron, sx * 1.83, y - 0.03, -19.93, sx * 1.15, y + 0.03, -19.915, 0, { tint: [0.3, 0.27, 0.25] });
  }

  // corner boards, door casing, loft door casing
  for (const sx of [-1, 1]) for (const z of [0, -20]) {
    const s = z ? -1 : 1, top = roofY(6.5) - 0.08;
    trim(wood, sx * 6.37, 0.04, z + s * 0.028, sx * 6.548, top, z + s * 0.055, 1);
    trim(wood, sx * 6.5, 0.04, z + s * 0.03, sx * 6.552, top, z - s * 0.14, 1);
  }
  for (const sx of [-1, 1]) {
    trim(wood, sx * 1.9, 0.0, 0.0, sx * 2.06, 3.64, 0.058, 1);
    board(wood, sx * 1.86, 0.0, -0.16, sx * 2.04, 3.6, -0.005, 1); // jamb post
    trim(wood, sx * 0.8, 4.4, 0.01, sx * 0.93, 6.1, 0.06, 1);
  }
  trim(wood, -2.1, 3.6, 0.0, 2.1, 3.78, 0.06, 0);
  board(wood, -1.9, 3.6, -0.18, 1.9, 3.82, -0.01, 0);
  trim(wood, -0.98, 6.08, 0.01, 0.98, 6.23, 0.075, 0);
  trim(wood, -0.96, 4.28, 0.01, 0.96, 4.42, 0.11, 0);
  // the loft door itself: two plank leaves, a little crooked
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 3; k++) board(wood, sx * (0.012 + k * 0.265), 4.43, -0.01, sx * (0.265 + k * 0.265), 6.07, 0.022, 1, { paint: RED, rot: [0, 0, rnd(-0.004, 0.004)] });
    for (const y of [4.5, 5.86]) trim(wood, sx * 0.04, y, 0.022, sx * 0.76, y + 0.13, 0.05, 0);
    beam(wood, V(sx * 0.72, 4.64, 0.036), V(sx * 0.08, 5.86, 0.036), 0.11, 0.026, { paint: WHITE, amount: 0.9 });
    for (const y of [4.56, 5.93]) board(iron, sx * 0.82, y - 0.022, 0.05, sx * 0.4, y + 0.022, 0.062, 0, { tint: [0.28, 0.25, 0.23] });
  }
  board(iron, -0.07, 5.12, 0.05, -0.03, 5.34, 0.075, 1, { tint: [0.28, 0.25, 0.23] });
  // hoist beam, pulley, rope and hook
  board(wood, -0.09, 6.45, -0.6, 0.09, 6.65, 1.12, 2);
  beam(wood, V(0, 6.02, 0.05), V(0, 6.47, 0.55), 0.09, 0.09);
  const wheel = Array.from({ length: 13 }, (_, k) => V(0, 6.34 + Math.sin(k / 12 * 6.2832) * 0.09, 0.98 + Math.cos(k / 12 * 6.2832) * 0.09));
  tube(iron, wheel, 0.018, 5, { tint: [0.35, 0.3, 0.26] });
  tube(iron, [V(0, 6.46, 0.98), V(0, 6.34, 0.98)], 0.015, 5, { tint: [0.35, 0.3, 0.26] });

  // side shutters with chalky casing
  for (const sx of [-1, 1]) for (let k = 0; k < 5; k++) {
    const z = -2 - k * 4, x = sx * 6.5, o = (d) => x + sx * d;
    for (let j = 0; j < 3; j++) board(wood, o(0.0), 1.55, z - 0.42 + j * 0.28, o(0.045), 2.45, z - 0.15 + j * 0.28, 1, { paint: RED, amount: 0.75 });
    trim(wood, o(0.03), 2.45, z - 0.55, o(0.08), 2.57, z + 0.55, 2);
    trim(wood, o(0.03), 1.43, z - 0.55, o(0.1), 1.55, z + 0.55, 2);
    for (const s of [-1, 1]) trim(wood, o(0.03), 1.55, z + s * 0.43, o(0.075), 2.45, z + s * 0.53, 1);
    beam(wood, V(o(0.055), 1.62, z - 0.36), V(o(0.055), 2.38, z + 0.36), 0.02, 0.1, { paint: WHITE, amount: 0.8 });
  }

  // fascia and rake boards
  const prof = [[0, RIDGE], [KNEE_X, KNEE_Y], [EAVE_X, EAVE_Y]];
  for (const z of [0.5, -20.45]) for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) {
    const a = V(sx * prof[k][0], prof[k][1] - 0.07, z), b = V(sx * prof[k + 1][0], prof[k + 1][1] - 0.07, z);
    beam(wood, a, b, 0.17, 0.04, { paint: WHITE, amount: 0.88 });
  }
  for (const sx of [-1, 1]) board(wood, sx * (EAVE_X - 0.07), EAVE_Y - 0.14, -20.45, sx * (EAVE_X - 0.02), EAVE_Y + 0.02, 0.5, 2, { paint: WHITE, amount: 0.8 });
  // rafters and tails under the overhang, purlins
  for (let k = 0; k <= 16; k++) {
    const z = 0.3 - k * (20.5 / 16);
    for (const sx of [-1, 1]) for (let s = 0; s < 2; s++) {
      beam(wood, V(sx * prof[s][0], prof[s][1] - 0.09, z), V(sx * (prof[s + 1][0] - (s ? 0.1 : 0)), prof[s + 1][1] - 0.09 + (s ? 0.09 : 0), z), 0.11, 0.06, { tint: [0.95, 0.82, 0.68] });
    }
  }
  for (const x of [0.03, 1.5, 2.9, KNEE_X, 5.5, 6.4]) for (const sx of x < 0.1 ? [1] : [-1, 1]) board(wood, sx * x - 0.05, roofY(x) - 0.07, -20.4, sx * x + 0.05, roofY(x) - 0.01, 0.45, 2, { tint: [0.9, 0.78, 0.64] });

  // corrugated sheets, as real waves so the eaves show their scallop
  const PITCH = 0.115;
  for (const sx of [-1, 1]) for (let s = 0; s < 2; s++) {
    const [x0, y0] = prof[s], [x1, y1] = prof[s + 1];
    const run = Math.hypot(x1 - x0, y0 - y1), nx = (y0 - y1) / run, ny = (x1 - x0) / run;
    const courses = 2;
    for (let c = 0; c < courses; c++) {
      let z = 0.55;
      for (let sheet = 0; z > -20.5; sheet++) {
        const wide = PITCH * 8, z1 = Math.max(-20.5, z - wide);
        const lift = 0.03 + (courses - c) * 0.006 + (sheet & 1) * 0.004 + rnd(0, 0.006), slip = rnd(-0.025, 0.025);
        const tone = rnd(0.82, 1.14), rust = rnd() < 0.16 ? rnd(0.55, 1) : rnd(0, 0.3);
        // courses, sheets and the knee all lap over, or the sky shows through in slits
        const t0 = c / courses - (c ? 0.09 : s ? 0.07 : 0) / run, t1 = (c + 1) / courses + (c === courses - 1 ? (s ? slip + rnd(0, 0.02) : 0.07) / run : 0);
        const cols = Math.ceil((z - z1) / PITCH * 4), rows = 1, ids = [];
        const ou = rnd(), ov = rnd();
        for (let r = 0; r <= rows; r++) for (let q = 0; q <= cols; q++) {
          const t = t0 + (t1 - t0) * r / rows, zz = z - (z - z1) * q / cols;
          const ph = (zz / PITCH) * Math.PI * 2, wave = Math.cos(ph) * 0.017, slope = -Math.sin(ph) * 0.017 * Math.PI * 2 / PITCH;
          const h = lift + wave - t * 0.008;
          const p = V(sx * (x0 + (x1 - x0) * t + nx * h), y0 + (y1 - y0) * t + ny * h, zz);
          const n = V(sx * nx, ny, -slope * 0.8).normalize();
          ids.push(roof.vert(p, n, zz * 0.45 + ou, t * run * 0.45 + ov, [tone, tone, tone], [rust, t + c, 0, rnd()], 1));
        }
        for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
          const i = r * (cols + 1) + q, a = ids[i], b = ids[i + 1], d = ids[i + cols + 1], e = ids[i + cols + 2];
          sx > 0 ? roof.quad(a, d, e, b) : roof.quad(a, b, e, d);
        }
        z = z1 > -20.5 ? z1 + 0.025 : z1;
      }
    }
  }
  // ridge cap
  tube(roof, line(V(0, RIDGE + 0.04, 0.58), V(0, RIDGE + 0.04, -20.52), 10), 0.085, 8, { tint: [0.9, 0.9, 0.9], cap: true, ao: 1 });

  // cupola
  const cz = -10, base = RIDGE - 0.15;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) trim(wood, sx * 0.48, base, cz + sz * 0.48, sx * 0.62, base + 1.05, cz + sz * 0.62, 1);
  for (let k = 0; k < 6; k++) {
    const y = base + 0.3 + k * 0.11;
    for (const s of [-1, 1]) {
      board(wood, -0.5, y, cz + s * 0.56, 0.5, y + 0.075, cz + s * 0.585, 0, { paint: WHITE, amount: 0.6, rot: [s * 0.5, 0, 0] });
      board(wood, s * 0.56, y, cz - 0.5, s * 0.585, y + 0.075, cz + 0.5, 2, { paint: WHITE, amount: 0.6, rot: [0, 0, -s * 0.5] });
    }
  }
  board(wood, -0.6, base, cz - 0.6, 0.6, base + 0.28, cz + 0.6, 0, { paint: RED });
  board(wood, -0.5, base + 0.3, cz - 0.5, 0.5, base + 1, cz + 0.5, 1, { tint: [0.06, 0.05, 0.045] });
  const tip = V(0, base + 1.62, cz);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4, b = a + Math.PI / 2;
    const p = V(Math.cos(a) * 1.02, base + 1.03, cz + Math.sin(a) * 1.02), q = V(Math.cos(b) * 1.02, base + 1.03, cz + Math.sin(b) * 1.02);
    const n = V().crossVectors(q.clone().sub(p), tip.clone().sub(p)).normalize(); if (n.y < 0) n.negate();
    const ids = [roof.vert(p, n, 0, 0, [0.9, 0.9, 0.9], [0.3, 0, 0, 0.5], 1), roof.vert(tip, n, 0.5, 0.6, [0.9, 0.9, 0.9], [0.3, 0, 0, 0.5], 1), roof.vert(q, n, 1, 0, [0.9, 0.9, 0.9], [0.3, 0, 0, 0.5], 1)];
    roof.i.push(...ids);
    const [ia, it, iq] = ids, e1 = q.clone().sub(p).cross(tip.clone().sub(p));
    if (e1.y > 0) roof.i.splice(-3, 3, ia, iq, it);
    tube(roof, [p, tip], 0.035, 5, { ao: 1 });
  }
}

// ---------------------------------------------------------------- inside
const BARS = [0.2, 0.18, 0.165];

/** Half wall of flat rails with iron bars above, running along z (at x) or along x (at z). */
function stallWall(wood, iron, along, at, from, to, high) {
  const set = (u0, y0, w0, u1, y1, w1, g, o) => along === 'z' ? board(wood, at + w0, y0, u0, at + w1, y1, u1, g === 'u' ? 2 : 1, o) : board(wood, u0, y0, at + w0, u1, y1, at + w1, g === 'u' ? 0 : 1, o);
  const P = (u, y) => along === 'z' ? V(at, y, u) : V(u, y, at);
  for (let y = 0.06; y < high - 0.05;) {
    const h = Math.min(rnd(0.19, 0.26), high - y);
    set(from, y, -0.028 + rnd(-0.004, 0.004), to, y + h - 0.012, 0.028, 'u', { tint: [0.86, 0.77, 0.66] });
    y += h;
  }
  set(from, high, -0.06, to, high + 0.09, 0.06, 'u', { tint: [0.78, 0.68, 0.58] });
  const top = high + 0.95;
  for (let u = from + 0.09; u < to - 0.05; u += 0.135) tube(iron, [P(u, high + 0.08), P(u, top)], 0.011, 5, { tint: BARS });
  set(from, top, -0.045, to, top + 0.09, 0.045, 'u', { tint: [0.78, 0.68, 0.58] });
}

function inside(wood, iron, straw) {
  const dark = { tint: [0.82, 0.75, 0.67] };
  for (const sx of [-1, 1]) {
    for (let k = 0; k <= 5; k++) {
      const z = k === 0 ? -0.14 : k === 5 ? -19.86 : -4 * k;
      board(wood, sx * 1.9, 0, z - 0.1, sx * 2.1, 3.1, z + 0.1, 1, dark);
      board(wood, sx * 1.93, 3.1, z - 0.075, sx * 2.07, roofY(2) - 0.14, z + 0.075, 1, dark);
      board(wood, sx * 2, 2.9, z - 0.07, sx * 6.46, 3.08, z + 0.07, 0, dark); // joist girder under the loft
      beam(wood, V(sx * 1.95, 3.45, z), V(sx * 1.15, 4.18, z), 0.09, 0.09, dark); // knee brace
    }
    // loft edge and floor boards
    board(wood, sx * 1.9, 3.06, -19.95, sx * 2.08, 3.24, -0.05, 2, dark);
    for (let z = -0.04; z > -19.9;) {
      const w = rnd(0.22, 0.32);
      board(wood, sx * 2.02, 3.2 + rnd(-0.004, 0.004), Math.max(-19.96, z - w + 0.012), sx * 6.46, 3.235, z, 0, dark);
      z -= w;
    }
    for (let z = -1; z > -20; z -= 1) board(wood, sx * 2, 3.08, z - 0.04, sx * 6.46, 3.2, z + 0.04, 0, dark);
    board(wood, sx * 2.0, 2.36, -19.9, sx * 2.06, 2.5, -0.1, 2, dark);
    // stalls; the front left bay is left open for feed
    for (let k = 0; k < 5; k++) {
      const z0 = -4 * k - 0.1, z1 = -4 * k - 3.9;
      if (k) stallWall(wood, iron, 'x', -4 * k, sx < 0 ? -6.46 : 2.1, sx < 0 ? -2.1 : 6.46, 1.45);
      if (k === 0 && sx < 0) continue;
      const mid = -4 * k - 2;
      if (k === 0) { ownStall(wood, iron, dark); continue; }
      stallWall(wood, iron, 'z', sx * 2, z1, mid - 0.64, 1.35);
      stallWall(wood, iron, 'z', sx * 2, mid + 0.64, z0, 1.35);
      for (const s of [-1, 1]) board(wood, sx * 1.95, 0, mid + s * 0.62, sx * 2.06, 2.3, mid + s * 0.72, 1, dark);
      // half door with a brace and strap hinges
      for (let j = 0; j < 5; j++) board(wood, sx * 1.96, 0.1, mid - 0.6 + j * 0.24, sx * 2.0, 1.38 + rnd(-0.01, 0.01), mid - 0.368 + j * 0.24, 1, { paint: RED, amount: 0.55 });
      for (const y of [0.2, 1.18]) board(wood, sx * 1.925, y, mid - 0.58, sx * 1.96, y + 0.14, mid + 0.58, 2, { paint: WHITE, amount: 0.65 });
      beam(wood, V(sx * 1.94, 0.34, mid - 0.5), V(sx * 1.94, 1.18, mid + 0.5), 0.03, 0.12, { paint: WHITE, amount: 0.65 });
      for (const y of [0.27, 1.25]) board(iron, sx * 1.912, y - 0.022, mid - 0.6, sx * 1.93, y + 0.022, mid - 0.12, 2, { tint: BARS });
      board(iron, sx * 1.905, 1.02, mid + 0.42, sx * 1.93, 1.07, mid + 0.66, 2, { tint: BARS });
    }
  }
  // tie beams, king posts and struts over the aisle
  for (let k = 0; k <= 5; k++) {
    const z = k === 0 ? -0.14 : k === 5 ? -19.86 : -4 * k;
    board(wood, -4.6, 4.2, z - 0.08, 4.6, 4.42, z + 0.08, 0, dark);
    board(wood, -0.07, 4.42, z - 0.07, 0.07, RIDGE - 0.15, z + 0.07, 1, dark);
    for (const sx of [-1, 1]) beam(wood, V(sx * 0.1, 4.55, z), V(sx * 2.7, roofY(2.7) - 0.16, z), 0.1, 0.1, dark);
  }
  // a short deck behind the loft door
  for (let x = -1.9; x < 1.88; x += 0.27) board(wood, x, 4.1 + 0.33, -1.6, x + 0.255, 4.47, -0.06, 2, dark);

  // coiled rope on a peg
  const coil = (cx, cy, cz, sx) => {
    tube(wood, [V(cx - sx * 0.02, cy + 0.2, cz), V(cx + sx * 0.14, cy + 0.23, cz)], 0.022, 6, { cap: true });
    const pts = [];
    for (let k = 0; k <= 150; k++) {
      const a = (k / 30) * Math.PI * 2 + Math.PI / 2, r = 0.2 + 0.014 * Math.sin(k * 0.37);
      pts.push(V(cx + sx * (0.07 + 0.012 * Math.sin(k * 0.9) + k * 0.0002), cy + Math.sin(a) * r * 1.15 - 0.03 * (1 - Math.sin(a)), cz + Math.cos(a) * r * 0.82));
    }
    tube(straw, pts, 0.011, 5, { tint: [0.95, 0.68, 0.38], vScale: 3 });
  };
  coil(-1.86, 1.7, -8, 1);
  coil(1.86, 1.7, -0.14, -1);

  bucket(iron, 6.2, 0, -0.5, [0.75, 0.78, 0.8]); // water, in the corner of his stall
  bucket(iron, -1.66, 0, -4.35, [0.62, 0.64, 0.66]);
  bucket(iron, 1.7, 0, -8.4, [0.55, 0.3, 0.2]);
}

/** The first stall on the right is his: a wide doorway, and its door swung back flat against the next stall. */
function ownStall(wood, iron, dark) {
  const a = -2.95, b = -1.05;
  stallWall(wood, iron, 'z', 2, -3.9, a, 1.35);
  stallWall(wood, iron, 'z', 2, b, -0.1, 1.35);
  for (const z of [a, b]) board(wood, 1.95, 0, z - 0.06, 2.06, 2.42, z + 0.06, 1, dark);
  const from = -4.82, to = -2.98, n = 8, w = (to - from) / n;
  for (let j = 0; j < n; j++) board(wood, 1.84, 0.1, from + j * w, 1.875, 1.38 + rnd(-0.01, 0.01), from + (j + 1) * w - 0.008, 1, { paint: RED, amount: 0.55 });
  for (const y of [0.2, 1.18]) board(wood, 1.805, y, from + 0.02, 1.84, y + 0.14, to - 0.02, 2, { paint: WHITE, amount: 0.65 });
  beam(wood, V(1.82, 0.34, from + 0.1), V(1.82, 1.18, to - 0.1), 0.03, 0.12, { paint: WHITE, amount: 0.65 });
  for (const y of [0.27, 1.25]) board(iron, 1.79, y - 0.022, to - 0.5, 1.806, y + 0.022, to + 0.03, 2, { tint: BARS });
}

function bucket(iron, x, y, z, tint) {
  const at = (h, r) => Array.from({ length: 15 }, (_, k) => V(x + Math.cos(k / 14 * 6.2832) * r, y + h, z + Math.sin(k / 14 * 6.2832) * r));
  tube(iron, [V(x, y + 0.01, z), V(x, y + 0.3, z)], (t) => 0.125 + t * 0.035, 14, { tint });
  tube(iron, [V(x, y + 0.3, z), V(x, y + 0.05, z)], (t) => 0.152 - t * 0.03, 14, { tint: tint.map((v) => v * 0.45) });
  tube(iron, [V(x, y + 0.012, z), V(x, y + 0.02, z)], 0.12, 14, { tint: tint.map((v) => v * 0.4), cap: true });
  for (const [h, r] of [[0.3, 0.162], [0.19, 0.148], [0.04, 0.133]]) tube(iron, at(h, r), 0.008, 4, { tint });
  tube(iron, Array.from({ length: 11 }, (_, k) => V(x + Math.cos(k / 10 * Math.PI) * 0.16, y + 0.3 - Math.sin(k / 10 * Math.PI) * 0.05, z + Math.sin(k / 10 * Math.PI) * 0.17)), 0.005, 4, { tint: BARS });
}

/** A square bale: rounded, lumpy, tied twice, with loose ends sticking out. */
function bale(straw, x, y, z, turn, fuzz, fine = 1) {
  const L = 0.5, H = 0.19, W = 0.24, R = 0.045;
  const c = Math.cos(turn), s = Math.sin(turn), place = (p) => V(x + p.x * c + p.z * s, y + H + p.y, z - p.x * s + p.z * c);
  const gold = rnd(0.82, 1.18), green = rnd(-0.1, 0.12), tint = [(1.34 - green) * gold, 1.22 * gold, 0.78 * gold];
  const faces = [[0, 1, 2], [0, -1, 2], [1, 1, 0], [1, -1, 0], [2, 1, 0], [2, -1, 0]], half = [L, H, W];
  for (const [axis, side, u] of faces) {
    const w = 3 - axis - u, ids = [], nu = u === 0 ? 4 + 5 * fine : 2 + 3 * fine, nw = 3 + fine, ou = rnd(), ov = rnd();
    for (let j = 0; j <= nw; j++) for (let i = 0; i <= nu; i++) {
      const q = [0, 0, 0];
      q[axis] = side * half[axis]; q[u] = (i / nu * 2 - 1) * half[u]; q[w] = (j / nw * 2 - 1) * half[w];
      const core = q.map((v, k) => Math.max(-(half[k] - R), Math.min(half[k] - R, v)));
      const n = V(q[0] - core[0], q[1] - core[1], q[2] - core[2]).normalize();
      const p = V(core[0], core[1], core[2]).addScaledVector(n, R);
      const cinch = Math.abs(Math.abs(p.x) - 0.22) < 0.04 && axis !== 0 ? -0.016 : 0;
      const lump = (random(Math.round(p.x * 13) + Math.round(p.y * 17) * 57, Math.round(p.z * 15) + Math.floor(x * 50)) - 0.5) * 0.036;
      p.addScaledVector(n, lump + cinch);
      const wp = place(p), wn = V(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
      const shade = (0.45 + 0.55 * ramp(-H, H * 0.6, p.y)) * (axis === 0 ? 0.8 : 1);
      ids.push(straw.vert(wp, wn, q[w] * 1.3 + ou, q[u] * 1.3 + ov, tint, [0, 0, 0, 0], occlusion(wp.x, wp.y + 0.1, wp.z) * shade));
    }
    for (let j = 0; j < nw; j++) for (let i = 0; i < nu; i++) {
      const k = j * (nu + 1) + i, A = V().setComponent(u, 1), B = V().setComponent(w, 1);
      const a = ids[k], b = ids[k + 1], d = ids[k + nu + 1], e = ids[k + nu + 2];
      A.cross(B).getComponent(axis) * side > 0 ? straw.quad(a, b, e, d) : straw.quad(a, d, e, b);
    }
  }
  for (const tx of [-0.22, 0.22]) tube(straw, [V(tx, H - 0.008, -W + 0.04), V(tx, H - 0.005, W - 0.04), V(tx, H - 0.05, W - 0.006), V(tx, -H + 0.05, W - 0.006), V(tx, -H + 0.01, W - 0.05)].map(place), 0.006, 4, { tint: [0.7, 0.42, 0.2] });
  for (let k = 0; k < fuzz; k++) {
    const p = V(rnd(-L, L), rnd(-H, H), rnd(-W, W)), axis = Math.floor(rnd(0, 3));
    p.setComponent(axis, (rnd() < 0.5 ? -1 : 1) * half[axis] * 0.95);
    const d = V(rnd(-1, 1), rnd(-0.6, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(0.03, 0.1));
    blade(straw, place(p), place(p.clone().add(d)), 0.0028, [tint[0] * 1.3, tint[1] * 1.3, tint[2] * 1.3]);
  }
}

function blade(straw, a, b, w, tint) {
  const side = V(b.z - a.z, 0, a.x - b.x).normalize().multiplyScalar(w), n = V(0, 1, 0), ao = occlusion(a.x, a.y + 0.15, a.z);
  const u = rnd(), v = rnd();
  straw.i.push(
    straw.vert(a.clone().add(side), n, u, v, tint, [0, 0, 0, 0], ao),
    straw.vert(a.clone().sub(side), n, u + 0.04, v, tint, [0, 0, 0, 0], ao),
    straw.vert(b, n, u + 0.02, v + 0.3, tint, [0, 0, 0, 0], ao),
  );
}

function litter(straw, count, pick) {
  for (let k = 0; k < count; k++) {
    const [x, y, z] = pick(), a = rnd(0, 6.28), len = rnd(0.05, 0.19), g = rnd(0.8, 1.6);
    blade(straw, V(x, y + rnd(0.004, 0.018), z), V(x + Math.cos(a) * len, y + rnd(0.004, 0.035), z + Math.sin(a) * len), rnd(0.0035, 0.006), [1.9 * g, 1.6 * g, 0.9 * g]);
  }
}

// ---------------------------------------------------------------- yard
function yard(wood, iron, straw, water, blockers, quality, fences, rails) {
  // paddocks either side, leaving the way out wide open
  fences.run(rails, [[-6.6, -14], [-22, -14], [-22, 15], [-10.5, 15], [-10.5, -3], [-6.6, -3]]);
  fences.run(rails, [[6.6, -14], [22, -14], [22, 15], [10.5, 15], [10.5, -3], [6.6, -3]]);
  // fences running off into the pasture
  fences.run(rails, [[22, 15], [24, 52], [44, 84], [82, 104]], 2.8);
  fences.run(rails, [[-22, 15], [-30, 34], [-58, 50], [-86, 56]], 2.8);

  // water trough: galvanized stock tank
  const tx = -8.4, tz = 4.2, ring = (h, grow) => Array.from({ length: 37 }, (_, k) => {
    const a = k / 36 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return V(tx + Math.sign(c) * Math.abs(c) ** 0.7 * (0.55 + grow), h, tz + Math.sign(s) * Math.abs(s) ** 0.45 * (1.15 + grow));
  });
  const wall = (y0, y1, grow, tint, out) => {
    const a = ring(y0, grow), b = ring(y1, grow), ids = [];
    for (let k = 0; k < a.length; k++) {
      const n = V(a[k].x - tx, 0, (a[k].z - tz) * 0.35).normalize().multiplyScalar(out);
      ids.push([iron.vert(a[k], n, k / 9, 0, tint, [0, 0, 0, 0], 0.7), iron.vert(b[k], n, k / 9, (y1 - y0) * 0.8, tint, [0, 0, 0, 0], 1)]);
    }
    for (let k = 1; k < ids.length; k++) out > 0 ? iron.quad(ids[k - 1][0], ids[k - 1][1], ids[k][1], ids[k][0]) : iron.quad(ids[k - 1][0], ids[k][0], ids[k][1], ids[k - 1][1]);
  };
  wall(0.02, 0.62, 0, [1.25, 1.3, 1.32], 1);
  wall(0.3, 0.62, -0.025, [0.55, 0.55, 0.52], -1);
  for (const [h, g] of [[0.625, -0.008], [0.44, 0.006], [0.24, 0.006], [0.05, 0.006]]) tube(iron, ring(h, g), 0.018, 5, { tint: [1.2, 1.24, 1.28] });
  const surface = ring(0.52, -0.03), mid = water.vert(V(tx, 0.52, tz), V(0, 1, 0), 0.5, 0.5, [1, 1, 1], [0, 0, 0, 0], 1);
  const ws = surface.map((p) => water.vert(p, V(0, 1, 0), p.x, p.z, [1, 1, 1], [0, 0, 0, 0], 1));
  for (let k = 1; k < ws.length; k++) water.i.push(mid, ws[k], ws[k - 1]);
  blockers.push({ x: tx, z: tz, hx: 0.6, hz: 1.2 });

  // stacked bales by the front corner
  const fz = quality === 'low' ? 40 : 110;
  for (let row = 0; row < 3; row++) for (let k = 0; k < 3 - row; k++) for (const d of [0, 1]) {
    if (row === 2 && d) continue;
    bale(straw, -9.8 + k * 1.03 + row * 0.5 + rnd(-0.04, 0.04), row * 0.37, 0.25 + d * 0.52 - row * 0.02, rnd(-0.07, 0.07), fz);
  }
  bale(straw, -7.8, 0, 1.55, 1.25, fz);
  blockers.push({ x: -8.75, z: 0.55, hx: 1.6, hz: 0.65 }, { x: -7.8, z: 1.55, hx: 0.38, hz: 0.55 });

  // hitching rail
  const hx = 8.1;
  for (const z of [2.2, 4.4, 6.6]) fences.post(wood, hx, z, 1.12, 0.11);
  tube(wood, line(V(hx, 1.09, 1.9), V(hx, 1.11, 6.9), 8, 0.012), 0.075, 9, { rough: 0.2, cap: true, tint: [1, 0.9, 0.78] });
  blockers.push({ x: hx, z: 4.4, hx: 0.15, hz: 2.55 });
  for (const z of [3.1, 3.3]) tube(straw, Array.from({ length: 24 }, (_, k) => V(hx + Math.cos(k / 23 * 7) * 0.092, 1.1 + Math.sin(k / 23 * 7) * 0.092, z + k * 0.004)), 0.01, 4, { tint: [0.95, 0.68, 0.38], vScale: 3 });
  tube(straw, line(V(hx - 0.085, 1.06, 3.2), V(hx - 0.13, 0.45, 3.26), 6, 0.015), 0.01, 4, { tint: [0.95, 0.68, 0.38], vScale: 3 });
  bucket(iron, hx - 0.45, 0, 7.0, [0.7, 0.74, 0.78]);
  blockers.push({ x: hx - 0.45, z: 7.0, hx: 0.18, hz: 0.18 });
  // a barrel by the right front corner
  const barrel = (x, z) => {
    tube(wood, [0, 0.12, 0.45, 0.78, 0.9].map((h) => V(x, h, z)), (t) => 0.27 + Math.sin(t * Math.PI) * 0.06, 18, { tint: [0.95, 0.72, 0.5] });
    tube(wood, [V(x, 0.86, z), V(x, 0.87, z)], 0.27, 18, { cap: true, tint: [0.8, 0.62, 0.45] });
    for (const [h, r] of [[0.09, 0.29], [0.28, 0.322], [0.63, 0.322], [0.82, 0.29]]) tube(iron, [V(x, h - 0.025, z), V(x, h + 0.025, z)], r, 18, { tint: [0.4, 0.3, 0.24] });
    blockers.push({ x, z, hx: 0.34, hz: 0.34 });
  };
  barrel(7.45, 0.55);
}

function hardware(iron) {
  const tint = [0.24, 0.21, 0.19];
  board(iron, -4.15, 3.83, 0.075, 4.15, 3.9, 0.13, 0, { tint });
  for (let x = -4; x <= 4.01; x += 1) board(iron, x - 0.025, 3.77, 0.02, x + 0.025, 3.93, 0.085, 1, { tint });
  for (const x of [-4.16, 4.16]) board(iron, x - 0.03, 3.8, 0.06, x + 0.03, 3.95, 0.17, 1, { tint });
}

/** One sliding door, built closed. sx says which side of the opening it covers. */
function door(sx) {
  const wood = new Pile(), iron = new Pile(), x0 = sx < 0 ? -1.985 : 0.008, x1 = sx < 0 ? -0.008 : 1.985, W = x1 - x0;
  const n = 7, w = W / n, z0 = 0.085, z1 = 0.125;
  for (let k = 0; k < n; k++) board(wood, x0 + k * w + 0.004, 0.06 + rnd(0, 0.025), z0 + rnd(-0.003, 0.003), x0 + (k + 1) * w - 0.004, 3.66 + rnd(-0.008, 0.008), z1 + rnd(-0.003, 0.003), 1, { paint: RED, inside: (m) => m.z < -0.5, rot: [0, 0, rnd(-0.002, 0.002)] });
  const f = z1 + 0.032, white = { paint: WHITE, amount: 0.95 };
  const rails = [[0.14, 0.33], [1.74, 1.92], [3.4, 3.58]];
  for (const [a, b] of rails) board(wood, x0 + 0.03, a, z1, x1 - 0.03, b, f, 0, white);
  for (const [a, b] of [[x0 + 0.03, x0 + 0.19], [x1 - 0.19, x1 - 0.03]]) for (const [c, d] of [[0.33, 1.74], [1.92, 3.4]]) board(wood, a, c, z1, b, d, f - 0.002, 1, white);
  for (const [lo, hi] of [[0.33, 1.74], [1.92, 3.4]]) {
    beam(wood, V(x0 + 0.21, lo + 0.04, z1 + 0.013), V(x1 - 0.21, hi - 0.04, z1 + 0.013), 0.14, 0.024, white);
    beam(wood, V(x0 + 0.21, hi - 0.04, z1 + 0.017), V(x1 - 0.21, lo + 0.04, z1 + 0.017), 0.14, 0.024, white);
  }
  // inside face braces, seen when he stands in the aisle
  for (const [a, b] of rails) board(wood, x0 + 0.03, a, z0 - 0.028, x1 - 0.03, b, z0, 0, { tint: [0.95, 0.8, 0.64] });
  const tint = [0.24, 0.21, 0.19];
  for (const x of [x0 + 0.3, x1 - 0.3]) {
    board(iron, x - 0.035, 3.42, f, x + 0.035, 3.98, f + 0.012, 1, { tint });
    tube(iron, [V(x, 3.95, 0.09), V(x, 3.95, 0.135)], 0.075, 14, { tint, cap: true });
    tube(iron, [V(x, 3.95, 0.08), V(x, 3.95, f + 0.02)], 0.016, 6, { tint, cap: true });
  }
  const hx = sx < 0 ? x1 - 0.11 : x0 + 0.11;
  tube(iron, [V(hx, 1.58, f), V(hx, 1.6, f + 0.07), V(hx, 1.9, f + 0.07), V(hx, 1.92, f)], 0.014, 7, { tint });
  for (const y of [0.235, 1.83, 3.49]) for (let x = x0 + 0.11; x < x1; x += 0.4) tube(iron, [V(x, y, f), V(x, y, f + 0.008)], 0.014, 6, { tint, cap: true, dome: 0.006 });
  return { wood, iron };
}

function lantern(iron, glow, x, y, z) {
  const tint = [0.22, 0.2, 0.18];
  tube(iron, [V(x, 4.2, z), V(x, y + 0.34, z)], 0.006, 4, { tint });
  tube(iron, Array.from({ length: 11 }, (_, k) => V(x + Math.cos(k / 10 * Math.PI) * 0.11, y + 0.2 + Math.sin(k / 10 * Math.PI) * 0.14, z)), 0.007, 5, { tint });
  tube(iron, [V(x, y - 0.17, z), V(x, y - 0.1, z)], (t) => 0.12 - t * 0.02, 12, { tint, cap: true });
  tube(iron, [V(x, y + 0.13, z), V(x, y + 0.19, z), V(x, y + 0.23, z)], (t) => 0.11 * (1 - t) + 0.025, 12, { tint, cap: true });
  tube(glow, [V(x, y - 0.1, z), V(x, y - 0.03, z), V(x, y + 0.07, z), V(x, y + 0.13, z)], (t) => 0.05 + Math.sin(t * 3) * 0.022, 10, { tint: [0.4, 0.2, 0.06] });
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + 0.4, cx = x + Math.cos(a) * 0.092, cz = z + Math.sin(a) * 0.092;
    tube(iron, [V(cx, y - 0.11, cz), V(cx, y + 0.14, cz)], 0.006, 4, { tint });
  }
}

// ---------------------------------------------------------------- materials
function materials(maps, quality) {
  const tint = attribute('tint', 'vec4'), paint = attribute('paint', 'vec4'), p = positionGeometry;

  const wood = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  wood.colorNode = Fn(() => {
    const t = texture(maps.wood, uv()).rgb;
    const lum = t.dot(vec3(0.3, 0.55, 0.15));
    const big = mx_noise_float(p.mul(vec3(1.3, 0.55, 1.3))), fine = mx_noise_float(p.mul(vec3(11, 2.6, 11)));
    // bare wood silvered by weather, a little bleached
    const bare = t.mul(vec3(1.5, 1.36, 1.2)).mul(tint.rgb);
    // paint gives up first at the edges, near the ground, and on the raised grain
    const wear = big.mul(0.46).add(fine.mul(0.3))
      .add(smoothstep(0.72, 1.0, abs(paint.z)).mul(0.2))
      .add(smoothstep(1.2, 0.02, p.y).mul(0.42))
      .add(smoothstep(0.2, 0.06, lum).mul(0.2))
      .add(paint.w.mul(0.14));
    const keep = smoothstep(0.62, 0.32, wear.add(float(1).sub(paint.x).mul(0.55))).mul(smoothstep(0.0, 0.2, paint.x));
    const grain = clamp(lum.mul(2.6).add(0.48), 0.45, 1.35);
    const red = mix(vec3(0.245, 0.046, 0.026), vec3(0.30, 0.108, 0.064), smoothstep(-0.3, 0.7, big.add(paint.w.sub(0.5))));
    const white = vec3(0.62, 0.56, 0.44);
    const coat = mix(red, white, smoothstep(1.5, 1.6, paint.y)).mul(grain).mul(paint.w.mul(0.28).add(0.86));
    const c = mix(bare, coat, keep);
    // splash of red dirt along the foot
    return mix(c, vec3(0.16, 0.095, 0.05), smoothstep(0.55, 0.0, p.y.add(fine.mul(0.2))).mul(0.5));
  })();
  const nr = texture(maps.woodNR, uv());
  if (quality !== 'low') wood.normalNode = normalMap(vec3(nr.r, nr.g, 1), vec2(0.9, 0.9));
  wood.roughnessNode = clamp(nr.b.add(0.12), 0.6, 1);
  wood.aoNode = tint.a;

  const roof = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const metal = texture(maps.metal, uv());
  const streak = mx_noise_float(vec3(p.z.mul(7), p.y.mul(0.7), p.x.mul(0.7)));
  const rusty = smoothstep(0.35, 0.95, paint.x.add(streak.mul(0.45)).add(smoothstep(0.86, 1.0, fract(paint.y)).mul(0.3)));
  const zinc = vec3(0.40, 0.42, 0.43).mul(metal.g.mul(1.7).add(0.35)).mul(streak.mul(0.1).add(1));
  const top = mix(mix(zinc, metal.rgb.mul(1.25), 0.22), metal.rgb.mul(vec3(1.05, 0.56, 0.36)), rusty);
  const under = smoothstep(0.5, -0.5, faceDirection);
  roof.colorNode = mix(top, vec3(0.085, 0.08, 0.075).mul(metal.g.add(0.7)), under).mul(tint.rgb);
  roof.roughnessNode = mix(mix(float(0.42), float(0.85), rusty), float(1), under);
  roof.metalnessNode = mix(mix(float(0.55), float(0.1), rusty), float(0.1), under);
  roof.aoNode = mix(float(0.16), tint.a, smoothstep(-0.5, 0.5, faceDirection));

  const iron = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const im = texture(maps.metal, uv().mul(1.7));
  iron.colorNode = im.rgb.mul(0.55).add(im.g.mul(0.45)).mul(tint.rgb);
  iron.roughnessNode = float(0.55);
  iron.metalnessNode = float(0.45);
  iron.aoNode = tint.a;

  const straw = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
  const st = texture(maps.straw, uv());
  // the photo is flat thatch; push its light and dark strands apart
  straw.colorNode = st.rgb.pow(vec3(1.5)).mul(3.3).mul(tint.rgb).mul(mx_noise_float(p.mul(9)).mul(0.22).add(1));
  if (quality !== 'low') straw.normalNode = normalMap(texture(maps.strawN, uv()).rgb, vec2(1.2, 1.2));
  straw.aoNode = tint.a;

  const floor = new THREE.MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0 });
  const xz = p.xz;
  const soil = texture(maps.dirt, xz.div(2.1)).rgb.mul(vec3(0.46, 0.44, 0.40)).mul(mx_noise_float(xz.mul(1.7)).mul(0.2).add(1));
  const hay = texture(maps.straw, xz.mul(0.9)).rgb.mul(vec3(1.9, 1.45, 0.72));
  const hay2 = texture(maps.straw, vec2(xz.y, xz.x.negate()).mul(1.13)).rgb.mul(vec3(1.9, 1.45, 0.72));
  const cover = smoothstep(-0.25, 0.45, mx_noise_float(xz.mul(0.9)).add(mx_noise_float(xz.mul(3.7)).mul(0.45)).add(smoothstep(1.3, 2.6, abs(p.x)).mul(0.6)).sub(0.12));
  floor.colorNode = mix(soil, mix(hay, hay2, smoothstep(-0.2, 0.2, mx_noise_float(xz.mul(2.3)))), cover.mul(0.85));
  floor.aoNode = tint.a;

  const glow = new THREE.MeshBasicNodeMaterial();
  glow.colorNode = tint.rgb.mul(vec3(3.6, 2.6, 1.45));

  const water = new THREE.MeshStandardNodeMaterial({ roughness: 0.12, metalness: 0.0 });
  const rip = vec2(mx_noise_float(vec3(p.xz.mul(6), share.time.mul(0.5))), mx_noise_float(vec3(p.xz.mul(6).add(9.1), share.time.mul(0.5))));
  water.colorNode = vec3(0.012, 0.02, 0.016);
  water.normalNode = normalMap(vec3(rip.mul(0.06).add(0.5), 1));
  // a little of the sky lies on it even with no environment map
  water.emissiveNode = vec3(0.014, 0.022, 0.028).add(vec3(rip.x.mul(0.006)));

  return { wood, roof, iron, straw, floor, glow, water };
}

/** Dust drifting in the light at the front door, moved entirely on the GPU. */
function dust(count) {
  const at = [], corner = [], idx = [];
  for (let k = 0; k < count; k++) {
    const x = rnd(-1.8, 1.8), y = rnd(0.15, 3.0), z = rnd(-3.0, 0.8), id = rnd();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { at.push(x, y, z); corner.push(a, b, id); }
    idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 3));
  g.setIndex(idx);
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const c = attribute('corner', 'vec3'), t = share.time, id = c.z;
  const drift = vec3(sin(t.mul(0.13).add(id.mul(40))).mul(0.3), sin(t.mul(0.09).add(id.mul(71))).mul(0.25), sin(t.mul(0.11).add(id.mul(23))).mul(0.3));
  const view = modelViewMatrix.mul(vec4(positionGeometry.add(drift), 1));
  m.vertexNode = cameraProjectionMatrix.mul(view.add(vec4(c.xy.mul(id.mul(0.003).add(0.0025)), 0, 0)));
  const soft = smoothstep(1.0, 0.2, varying(c.xy).length());
  const twinkle = sin(t.mul(id.add(0.4)).add(id.mul(90))).mul(0.5).add(0.5);
  m.colorNode = vec3(1.0, 0.72, 0.4).mul(0.55);
  m.opacityNode = soft.mul(twinkle.mul(0.6).add(0.1)).mul(varying(min(float(1), view.z.negate().mul(0.3))));
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

async function textures(quality) {
  const loader = new THREE.TextureLoader(), base = `${import.meta.env.BASE_URL}world/barn/`;
  const load = async (name, color) => {
    const t = await loader.loadAsync(`${base}${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = quality === 'low' ? 2 : quality === 'medium' ? 4 : 8;
    return t;
  };
  const [wood, woodNR, metal, straw, strawN, dirt] = await Promise.all([load('wood', true), load('wood_nr'), load('metal', true), load('straw', true), load('straw_n'), load('dirt', true)]);
  return { wood, woodNR, metal, straw, strawN, dirt };
}

/** Lets the page breathe between build steps, so loading never freezes it for long. */
const breathe = () => new Promise((r) => setTimeout(r));

export async function makeBarn({ quality = 'medium' } = {}) {
  seed = 0;
  const maps = await textures(quality);
  const mats = materials(maps, quality);
  const piles = Object.fromEntries(['wood', 'roof', 'iron', 'straw', 'floor', 'glow', 'water'].map((k) => [k, new Pile()]));
  const { wood, roof, iron, straw, floor, glow, water } = piles;
  const blockers = [];
  const lot = quality === 'low' ? 0.4 : quality === 'medium' ? 0.75 : 1;

  building(wood, iron, roof, glow); await breathe();
  inside(wood, iron, straw); await breathe();
  const fences = new Fence(blockers, { tube, line, rnd }), rails = new Pile(); // the fences are their own wood, so they can come apart
  yard(wood, iron, straw, water, blockers, quality, fences, rails); await breathe();
  hardware(iron);

  // hay in the feed bay and up in the loft
  for (let row = 0; row < 3; row++) for (let k = 0; k < 3 - (row > 1); k++) for (let d = 0; d < 2; d++) {
    if (row === 2 && d === 0) continue;
    bale(straw, -5.9 + d * 0.55 + rnd(-0.03, 0.03), row * 0.37, -0.75 - k * 1.05 - row * 0.25, Math.PI / 2 + rnd(-0.08, 0.08), 45 * lot);
  }
  bale(straw, -3.3, 0, -0.75, 0.2, 90 * lot);
  bale(straw, -3.5, 0, -2.9, 1.3, 90 * lot);
  for (const sx of [-1, 1]) for (let k = 0; k < 14; k++) bale(straw, sx * rnd(3.2, 5.6), 3.23 + (k % 3 === 2 ? 0.37 : 0), -1 - Math.floor(k / 3) * 1.15 - (sx > 0 ? 7 : 0) - rnd(0, 0.1), Math.PI / 2 * (k % 2) + rnd(-0.15, 0.15), 6, 0);
  bale(straw, -0.5, 4.47, -0.7, 0.15, 30); bale(straw, 0.55, 4.47, -0.85, -0.3, 30);
  await breathe();

  // floor, and loose straw on it and spilling out of the door
  const NX = 26, NZ = 40, ids = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const p = V(-6.48 + 12.96 * i / NX, 0.012, -19.98 + 19.98 * j / NZ);
    ids.push(floor.vert(p, V(0, 1, 0), p.x, p.z, [1, 1, 1], [0, 0, 0, 0], occlusion(p.x, 0.5, Math.min(p.z, -0.01))));
  }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const k = j * (NX + 1) + i; floor.quad(ids[k], ids[k + NX + 1], ids[k + NX + 2], ids[k + 1]); }
  litter(straw, 2600 * lot, () => [rnd(-1.95, 1.95), 0.012, -(rnd(0, 1) ** 1.4) * 19]);
  litter(straw, 2400 * lot, () => [rnd(2.15, 6.4), 0.012 + rnd(0, 0.03), -rnd(0.15, 3.85)]); // fresh straw in his own stall
  litter(straw, 700 * lot, () => [(rnd() < 0.5 ? -1 : 1) * rnd(1.5, 1.95), 0.014, -rnd(0, 19)]);
  litter(straw, 900 * lot, () => [-rnd(2.2, 5.2), 0.012, -rnd(0.1, 3.8)]);
  litter(straw, 450 * lot, () => [rnd(-2.2, 2.2) * rnd(0.4, 1), 0.004, rnd(0, 1) ** 2 * 2.4]);
  litter(straw, 500 * lot, () => [-9 + rnd(-1.6, 1.6), 0.004, 0.9 + rnd(-0.9, 1.3)]);

  const lampAt = V(1.15, 2.95, -4);
  lantern(iron, glow, lampAt.x, lampAt.y, lampAt.z);
  lantern(iron, glow, -1.2, 2.95, -12);

  const group = new THREE.Group();
  group.name = 'barn';
  const mesh = (pile, material, cast = true, parent = group) => {
    const m = new THREE.Mesh(pile.build(), material);
    m.castShadow = cast; m.receiveShadow = material !== mats.glow;
    parent.add(m);
    return m;
  };
  mesh(wood, mats.wood); await breathe();
  group.add(...fences.build(rails, mats.wood));
  mesh(roof, mats.roof); mesh(iron, mats.iron); mesh(straw, mats.straw);
  mesh(floor, mats.floor, false); mesh(glow, mats.glow, false); mesh(water, mats.water, false);

  const leaves = [-1, 1].map((sx) => {
    const { wood: w, iron: i } = door(sx), leaf = new THREE.Group();
    mesh(w, mats.wood, true, leaf); mesh(i, mats.iron, true, leaf);
    group.add(leaf);
    return leaf;
  });
  group.add(dust(Math.round(420 * lot)));

  const lamp = new THREE.PointLight(0xffb470, 16, 15, 2);
  lamp.position.copy(lampAt);
  group.add(lamp);

  // solid things, world meters
  const box = (x0, x1, z0, z1) => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2 });
  blockers.push(
    box(-6.55, -1.86, -0.16, 0.07), box(1.86, 6.55, -0.16, 0.07), // front
    box(-6.55, 6.55, -20.05, -19.93), // back
    box(-6.56, -6.44, -20, 0), box(6.44, 6.56, -20, 0), // sides
    box(1.9, 6.5, -20, -3.94), box(-6.5, -1.9, -20, -4), // stalls
    box(1.78, 1.9, -4.85, -2.95), box(1.9, 2.1, -3.94, -2.95), box(1.9, 2.1, -1.05, -0.1), box(5.95, 6.45, -0.75, -0.25), // his own, with its door open, and the bucket in it
    box(-6.5, -2.9, -3.6, -0.1), // feed bay
    box(-3.85, -2.75, -1.1, -0.4), box(-3.85, -3.15, -3.45, -2.35),
    box(-1.84, -1.48, -4.53, -4.17), box(1.52, 1.88, -8.58, -8.22),
  );
  const shut = [box(-2, 0, 0.06, 0.18), box(0, 2, 0.06, 0.18)];
  blockers.push(...shut);

  const set = (open) => {
    const o = ramp(0, 1, open);
    for (let k = 0; k < 2; k++) {
      const x = (k ? 1 : -1) * 1.93 * o;
      leaves[k].position.x = x;
      shut[k].x = (k ? 1 : -1) + x;
    }
  };
  set(0);

  group.position.set(-origin.x, 0, -origin.z);
  onShift((dx, dz) => { group.position.x += dx; group.position.z += dz; });

  /** Is a point of the scene inside the roof, the loft over the stalls, the wall over the doors, or up among the beams of the aisle? */
  const solid = (sx, y, sz) => {
    const x = Math.abs(sx + origin.x), z = sz + origin.z;
    if (x > 7.1 || z > 0.75 || z < -20.7) return false;
    const roof = roofY(Math.min(x, EAVE_X));
    if (y > roof + 0.4) return false;
    if (z > 0.25 || z < -20.2 || x > 6.7) return y > roof - 0.35; // the eaves
    if (z > -0.35 || z < -19.8) return y > 3.4; // the wall over the doors
    return x > 1.75 ? y > 2.72 : y > 3.95 - Math.max(0, x - 1);
  };

  return { group, doors: { set }, blockers, lamp, fence: fences, solid };
}
