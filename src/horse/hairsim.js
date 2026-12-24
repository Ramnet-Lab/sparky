import * as THREE from 'three/webgpu';

/**
 * Mane, forelock and tail as real strands. Each lock is a chain of equal weights joined by links that cannot stretch.
 * Gravity, air drag and the horse's own motion move it; bending stiffness and friction inside the hair, contact with the
 * neighboring locks and contact with the skin hold it. Forces inside the hair act in opposite pairs, so they add no motion.
 *
 * droop: length (m) at which a single hair bends under its own weight, from the measured stiffness and thickness of horse hair
 *        (about 0.2 mm in the tail, 0.1 mm in the mane). Stiffness per unit of weight follows from it.
 * fall: the speed (m/s) at which a lock would drop through still air. Drag grows with the square of the wind.
 * rub: friction between hairs sliding over each other as a lock bends (1/s).
 */
const KIND = {
  mane: { gap: 0.017, droop: 0.060, fall: 2.0, rub: 120 },
  fore: { gap: 0.012, droop: 0.095, fall: 2.0, rub: 120 },
  tail: { gap: 0.026, droop: 0.092, fall: 2.6, rub: 120 },
};
const STEP = 1 / 240, G = 9.81, REACH = 0.055, GRIP = 45, COHESION = 40;
const BULK = 90; // how firmly crossing locks keep each other apart (1/s2)
const FOLLICLE = { mane: 900, fore: 40, tail: 40 }; // a root holds its angle this much harder than the hair bends
const GRAB = 38; // how firmly the bristles carry the hair they pass through (1/s)
const COMB = 0.062; // how far from the bristles a weight is still caught (m)
const LAY = { mane: 0.6, fore: 0.5, tail: 0.2 }; // how hard combed hair leans the way it was brushed, in gravities. A tail is long and heavy and hangs again
const KEEP = 100, FADE = 70; // seconds combed hair stays put, then how long it takes to let go
const EDDY = 0.45; // how much the wind swirls behind him, as a share of its speed
const LEE = { mane: 0.22, fore: 0.35, tail: 0.8 }; // how much of the breeze reaches hair that lies against him: most of it goes round his neck
const SIDE = 7; // his mane has always lain on one side, and hair thrown over the crest is drawn back there by its own set (m/s2)
const SHELTER = 0.6; // the air next to his neck and rump is half dragged along with him
export const SKIN_WIDTH = 256;
const v = new THREE.Vector3(), w = new THREE.Vector3(), pq = new THREE.Quaternion();
const r0 = new THREE.Vector3(), r1 = new THREE.Vector3();
const m = new THREE.Matrix4(), blend = new THREE.Matrix4(), home = new THREE.Matrix4(), across = new THREE.Vector3(), gustAt = new THREE.Vector3(), turn = new THREE.Quaternion(), world = new THREE.Quaternion();

const BOX = 0.05; // m
export class HairSim {
  constructor(root, skin) {
    this.root = root;
    this.skin = skin;
    this.wind = new THREE.Vector3(); // weather, m/s
    this.carry = new THREE.Vector3(); // how fast the horse himself is moving, m/s
    this.moved = new THREE.Vector3(); // his velocity over the last frame
    this.origin = new THREE.Vector3();
    this.chains = [];
    this.brush = { left: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), axis: new THREE.Vector3(), half: 0.07 };
    this.found = { chain: null, i: 0, far: 0 };
    this.combed = 0; // locks still holding a set
    const found = new Map();
    root.traverse((o) => {
      const id = o.isBone && /^(mane|fore|tail)(\d\d)(\d)$/.exec(o.name);
      if (!id) return;
      const key = id[1] + id[2];
      if (!found.has(key)) found.set(key, { kind: id[1], bones: [] });
      found.get(key).bones[+id[3]] = o;
    });
    for (const c of found.values()) {
      const n = c.bones.length, points = () => Array.from({ length: n + 1 }, () => new THREE.Vector3());
      c.rest = c.bones.map((b) => b.quaternion.clone());
      c.len = c.bones.map((b, i) => (i < n - 1 ? c.bones[i + 1].position.length() : c.bones[i].position.length()));
      c.p = points(); // where each weight is
      c.v = points(); // how fast it moves
      c.x = points(); // where it was a moment ago
      c.a = points(); // where root and groomed shape were at the last frame
      c.b = points(); // where they are at this frame
      c.start = new THREE.Vector3(); // the root and the way it grows, right now
      c.grow = new THREE.Vector3();
      c.touch = Array.from({ length: n + 1 }, () => ({ ids: new Int32Array(24), count: 0, normal: new THREE.Vector3(), slide: new THREE.Vector3(), level: 0, on: false }));
      c.blend = new THREE.Matrix4(); // the root's own skin, for keeping a set in his space
      c.lay = new THREE.Vector3(); // the way the lock was combed, up to length 1
      c.push = new THREE.Vector3(); // and how that pulls on it right now
      c.hold = 0; // how freshly, 0..1
      c.glow = 0;
      c.age = 0;
      this.chains.push(c);
    }
    this.sample();
    this.plantRoots();
    this.reset = true;
  }

  /** Ties every chain to the skin point it grows from, with that point's own weights. */
  plantRoots() {
    const g = this.skin.geometry, p = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    this.root.updateMatrixWorld(true);
    home.copy(this.skin.matrixWorld).invert();
    for (const c of this.chains) {
      c.bind = c.bones.map((b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(home));
      c.bind.push(new THREE.Vector3(0, c.len.at(-1), 0).applyMatrix4(c.bones.at(-1).matrixWorld).applyMatrix4(home));
      let best = 9, id = 0;
      for (let i = 0; i < p.count; i++) {
        const d = v.fromBufferAttribute(p, i).distanceToSquared(c.bind[0]);
        if (d < best) { best = d; id = i; }
      }
      c.on = [0, 1, 2, 3].map((k) => [si.getComponent(id, k), sw.getComponent(id, k)]).filter((o) => o[1] > 0);
      c.mean = c.len.reduce((a, b) => a + b, 0) / c.len.length;
      c.bend = (G * KIND[c.kind].droop ** 3) / c.mean ** 4; // restoring pull per meter of bend
    }
    // locks lying side by side, each pair once
    let nodes = 0;
    for (const c of this.chains) { c.first = nodes; nodes += c.p.length; }
    if (nodes > SKIN_WIDTH) throw new Error('too many hair weights for the skin texture');
    this.pairs = [];
    this.chains.forEach((c, i) => {
      const near = this.chains.map((o, j) => [o, j, o.kind === c.kind && j !== i ? o.bind[1].distanceTo(c.bind[1]) + 0.5 * o.bind.at(-1).distanceTo(c.bind.at(-1)) : 9]).sort((a, b) => a[2] - b[2]).slice(0, 4);
      for (const [o, j, d] of near) if (d < 0.25 && !this.pairs.some((q) => q.i === Math.min(i, j) && q.j === Math.max(i, j))) this.pairs.push({ i: Math.min(i, j), j: Math.max(i, j), a: c, b: o, rest: c.bind.map((x, k) => x.distanceTo(o.bind[Math.min(k, o.bind.length - 1)])) });
    });
  }

  /** Picks evenly spaced skin points on the neck, head top, shoulders, rump and hind legs. */
  sample() {
    const g = this.skin.geometry, p = g.getAttribute('position'), n = g.getAttribute('normal');
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    const cells = new Map(), names = this.skin.skeleton.bones.map((b) => b.name);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (!((z > 0.25 && y > 0.9) || (z < -0.1 && y > 0.12))) continue;
      const top = names[si.getX(i)];
      if (/ear|tail/i.test(top)) continue;
      const s = 0.026, k = ((Math.round(x / s) + 512) * 1024 + Math.round(y / s) + 512) * 1024 + Math.round(z / s) + 512;
      if (!cells.has(k)) cells.set(k, i);
    }
    const ids = [...cells.values()], c = ids.length;
    this.count = c;
    this.sp = new Float32Array(c * 3); this.sn = new Float32Array(c * 3);
    this.wp = new Float32Array(c * 3); this.wn = new Float32Array(c * 3); this.wo = new Float32Array(c * 3);
    this.bi = new Uint16Array(c * 4); this.bw = new Float32Array(c * 4);
    ids.forEach((i, k) => {
      this.sp.set([p.getX(i), p.getY(i), p.getZ(i)], k * 3);
      this.sn.set([n.getX(i), n.getY(i), n.getZ(i)], k * 3);
      this.bi.set([si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], k * 4);
      this.bw.set([sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], k * 4);
    });
    this.mats = this.skin.skeleton.bones.map(() => new Float32Array(16));
    this.sort();
    this.near = Array.from({ length: c }, (_, i) => { // the patch around every skin point
      const list = [], x = this.sp[i * 3], y = this.sp[i * 3 + 1], z = this.sp[i * 3 + 2];
      this.around(x, y, z, 2, (j) => {
        const e = (this.sp[j * 3] - x) ** 2 + (this.sp[j * 3 + 1] - y) ** 2 + (this.sp[j * 3 + 2] - z) ** 2;
        if (e < 0.065 ** 2 && this.sn[j * 3] * this.sn[i * 3] + this.sn[j * 3 + 1] * this.sn[i * 3 + 1] + this.sn[j * 3 + 2] * this.sn[i * 3 + 2] > -0.2) list.push([e, j]);
      });
      return Int32Array.from(list.sort((p, q) => p[0] - q[0]).slice(0, 20).map((o) => o[1]));
    });
    // the posed skin points, readable from the hair shaders: one row of positions, one of normals, folded to fit; then the skin under each weight, the same way
    this.rows = Math.ceil(c / SKIN_WIDTH);
    this.texture = new THREE.DataTexture(new Float32Array(SKIN_WIDTH * (this.rows * 2 + 2) * 4), SKIN_WIDTH, this.rows * 2 + 2, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.needsUpdate = true;
  }

  /** Files the resting skin points by 5 cm boxes: `from` says where each box starts in `filed`. */
  sort() {
    const { sp, count } = this, lo = [9, 9, 9], hi = [-9, -9, -9];
    for (let i = 0; i < count * 3; i++) { const v = Math.floor(sp[i] / BOX), a = i % 3; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    this.lo = lo; this.size = hi.map((h, a) => h - lo[a] + 1);
    const [, ny, nz] = this.size, from = this.from = new Int32Array(this.size[0] * ny * nz + 1), box = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      box[i] = ((Math.floor(sp[i * 3] / BOX) - lo[0]) * ny + Math.floor(sp[i * 3 + 1] / BOX) - lo[1]) * nz + Math.floor(sp[i * 3 + 2] / BOX) - lo[2];
      from[box[i] + 1]++;
    }
    for (let i = 1; i < from.length; i++) from[i] += from[i - 1];
    const next = from.slice(), filed = this.filed = new Int32Array(count);
    for (let i = 0; i < count; i++) filed[next[box[i]]++] = i;
  }

  /** Every resting skin point in the boxes up to `r` away. */
  around(x, y, z, r, each) {
    const { lo, size: [nx, ny, nz], from, filed } = this, a = Math.floor(x / BOX) - lo[0], b = Math.floor(y / BOX) - lo[1], c = Math.floor(z / BOX) - lo[2];
    const c0 = Math.max(0, c - r), c1 = Math.min(nz - 1, c + r);
    if (c0 > c1) return;
    for (let i = Math.max(0, a - r); i <= Math.min(nx - 1, a + r); i++) for (let j = Math.max(0, b - r); j <= Math.min(ny - 1, b + r); j++) {
      const row = (i * ny + j) * nz;
      for (let q = from[row + c0], e = from[row + c1 + 1]; q < e; q++) each(filed[q]);
    }
  }

  /** Closest resting skin point within reach, or -1. */
  restNearest(x, y, z) {
    const { lo, size: [nx, ny, nz], from, filed, sp } = this, a = Math.floor(x / BOX) - lo[0], b = Math.floor(y / BOX) - lo[1], c = Math.floor(z / BOX) - lo[2];
    let best = 0.12 ** 2, id = -1;
    for (let r = 1; r <= 2; r++) { // the boxes next to it first; farther ones only when they could hold a closer point
      const c0 = Math.max(0, c - r), c1 = Math.min(nz - 1, c + r);
      if (c0 <= c1) for (let i = Math.max(0, a - r); i <= Math.min(nx - 1, a + r); i++) for (let j = Math.max(0, b - r); j <= Math.min(ny - 1, b + r); j++) {
        const row = (i * ny + j) * nz;
        for (let q = from[row + c0], e = from[row + c1 + 1]; q < e; q++) {
          const s = filed[q], d = (sp[s * 3] - x) ** 2 + (sp[s * 3 + 1] - y) ** 2 + (sp[s * 3 + 2] - z) ** 2;
          if (d < best) { best = d; id = s; }
        }
      }
      if (best <= BOX * BOX) break;
    }
    return id;
  }

  /** Lays resting hair on the skin and remembers which skin point each vertex lies against. */
  attach(geometry, layer, bones) {
    const P = geometry.getAttribute('position'), id = new Float32Array(P.count * 2), { sp, sn } = this;
    const SI = geometry.getAttribute('skinIndex'), owner = bones.map((b) => this.chains.find((c) => c.bones.includes(b)));
    let lx = NaN, ly = NaN, lz = NaN, s = -1;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (x !== lx || y !== ly || z !== lz) { s = this.restNearest(x, y, z); lx = x; ly = y; lz = z; } // (the two edges of a strand start from one place)
      const j = s * 3, c = owner[SI.getX(i)];
      id[i * 2] = s;
      id[i * 2 + 1] = -1;
      if (c) { // and the weight of its lock that lies closest
        let best = 9;
        for (let k = 1; k < c.bind.length; k++) { const o = c.bind[k], d = (o.x - x) ** 2 + (o.y - y) ** 2 + (o.z - z) ** 2; if (d < best) { best = d; id[i * 2 + 1] = c.first + k; } }
      }
      if (s < 0) continue;
      const d = (x - sp[j]) * sn[j] + (y - sp[j + 1]) * sn[j + 1] + (z - sp[j + 2]) * sn[j + 2], up = layer(i) - d;
      if (up > 0) P.setXYZ(i, x + sn[j] * up, y + sn[j + 1] * up, z + sn[j + 2] * up);
    }
    geometry.setAttribute('_skin', new THREE.BufferAttribute(id, 2));
  }

  /** Poses the skin points: in his own space for the shaders, and turned to the world but measured from his root for the hair. */
  poseSkin() {
    const { bones, boneInverses } = this.skin.skeleton, { sp, sn, wp, wn, wo, bi, bw, mats, origin } = this, S = this.skin.matrixWorld.elements;
    const T = this.texture.image.data, half = SKIN_WIDTH * this.rows * 4;
    home.copy(this.skin.matrixWorld).invert();
    for (let b = 0; b < bones.length; b++) mats[b].set(m.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]).premultiply(home).elements);
    wo.set(wp);
    for (let i = 0; i < this.count; i++) {
      const j = i * 3, o = i * 4, x = sp[j], y = sp[j + 1], z = sp[j + 2], nx = sn[j], ny = sn[j + 1], nz = sn[j + 2];
      let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
      for (let k = 0; k < 4; k++) {
        const t = bw[o + k];
        if (!t) continue;
        const M = mats[bi[o + k]];
        a += t * (M[0] * x + M[4] * y + M[8] * z + M[12]); b += t * (M[1] * x + M[5] * y + M[9] * z + M[13]); c += t * (M[2] * x + M[6] * y + M[10] * z + M[14]);
        d += t * (M[0] * nx + M[4] * ny + M[8] * nz); e += t * (M[1] * nx + M[5] * ny + M[9] * nz); f += t * (M[2] * nx + M[6] * ny + M[10] * nz);
      }
      const l = Math.hypot(d, e, f) || 1;
      d /= l; e /= l; f /= l;
      T[o] = a; T[o + 1] = b; T[o + 2] = c;
      T[half + o] = d; T[half + o + 1] = e; T[half + o + 2] = f;
      wp[j] = S[0] * a + S[4] * b + S[8] * c + S[12] - origin.x; wp[j + 1] = S[1] * a + S[5] * b + S[9] * c + S[13] - origin.y; wp[j + 2] = S[2] * a + S[6] * b + S[10] * c + S[14] - origin.z;
      wn[j] = S[0] * d + S[4] * e + S[8] * f; wn[j + 1] = S[1] * d + S[5] * e + S[9] * f; wn[j + 2] = S[2] * d + S[6] * e + S[10] * f;
    }
    this.texture.needsUpdate = true;
  }

  nearest(p) {
    const { wp } = this;
    let best = 1e9, id = 0;
    for (let i = 0, j = 0; i < this.count; i++, j += 3) {
      const x = wp[j] - p.x, y = wp[j + 1] - p.y, z = wp[j + 2] - p.z, d = x * x + y * y + z * z;
      if (d < best) { best = d; id = i; }
    }
    return id;
  }

  /** Height of a point above the skin plane of sample `id`. */
  depth(p, id) {
    const j = id * 3, { wp, wn } = this;
    return (p.x - wp[j]) * wn[j] + (p.y - wp[j + 1]) * wn[j + 1] + (p.z - wp[j + 2]) * wn[j + 2];
  }

  /** The skin points a weight could meet during this frame, found by walking from the ones it met before. */
  gather(p, touch, full) {
    const { wp } = this, far = (i) => (wp[i * 3] - p.x) ** 2 + (wp[i * 3 + 1] - p.y) ** 2 + (wp[i * 3 + 2] - p.z) ** 2;
    if (full || touch.first === undefined) touch.first = this.nearest(p);
    let best = far(touch.first);
    for (let moved = true; moved;) {
      moved = false;
      for (const i of this.near[touch.first]) { const d = far(i); if (d < best - 1e-12) { best = d; touch.first = i; moved = true; } }
    }
    touch.count = 0;
    if (best > 0.25 ** 2) return;
    for (const i of this.near[touch.first]) touch.ids[touch.count++] = i;
  }

  /** A smooth skin surface near the weight, blended from the points around it so it never jumps from one to the next. */
  surface(p, touch, s, seconds) {
    const { wp, wn, wo } = this, back = 1 - s;
    touch.on = false;
    if (!touch.count) return;
    let near = 1e9;
    for (let k = 0; k < touch.count; k++) {
      const j = touch.ids[k] * 3, d = (wp[j] - p.x) ** 2 + (wp[j + 1] - p.y) ** 2 + (wp[j + 2] - p.z) ** 2;
      if (d < near) near = d;
    }
    if (near > 0.085 ** 2) return; // flying clear of him
    let sum = 0, nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0, sx = 0, sy = 0, sz = 0;
    for (let k = 0; k < touch.count; k++) {
      const j = touch.ids[k] * 3, mx = wp[j] - wo[j], my = wp[j + 1] - wo[j + 1], mz = wp[j + 2] - wo[j + 2];
      const x = wp[j] - mx * back, y = wp[j + 1] - my * back, z = wp[j + 2] - mz * back;
      const t = Math.exp(-((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 - near) / (REACH * REACH * 0.35));
      sum += t;
      nx += t * wn[j]; ny += t * wn[j + 1]; nz += t * wn[j + 2];
      cx += t * x; cy += t * y; cz += t * z;
      sx += t * mx; sy += t * my; sz += t * mz;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    touch.normal.set(nx / l, ny / l, nz / l);
    touch.level = (touch.normal.x * cx + touch.normal.y * cy + touch.normal.z * cz) / sum;
    touch.slide.set(sx, sy, sz).divideScalar(sum * seconds);
    touch.on = true;
  }

  /** Call after the gait has posed the skeleton. */
  update(dt) {
    if (!(dt > 0)) return;
    const span = Math.min(dt, 0.05);
    r0.copy(this.origin);
    this.origin.setFromMatrixPosition(this.root.matrixWorld);
    const jump = r0.subVectors(this.origin, r0).divideScalar(dt); // his velocity over this frame
    this.poseSkin();
    const S = this.skin.matrixWorld;
    for (const c of this.chains) {
      blend.elements.fill(0);
      for (const [b, k] of c.on) for (let i = 0; i < 16; i++) blend.elements[i] += k * this.mats[b][i];
      blend.premultiply(S);
      c.blend.copy(blend);
      for (let i = 0; i < c.p.length; i++) {
        c.a[i].copy(c.b[i]);
        c.b[i].copy(c.bind[i]).applyMatrix4(blend).sub(this.origin);
      }
      if (this.reset) for (let i = 0; i < c.p.length; i++) { c.a[i].copy(c.b[i]); c.p[i].copy(c.b[i]); c.v[i].set(0, 0, 0); c.touch[i].first = undefined; }
    }
    if (this.reset) { this.wo.set(this.wp); this.moved.copy(jump.lengthSq() < 900 ? jump : this.carry); this.turnIn = 0; }
    this.reset = false;
    // positions are measured from him, so when his own velocity changes the hair keeps its own
    const kick = w.subVectors(this.moved, jump).clone();
    this.moved.copy(jump);
    this.turnIn = (this.turnIn + 1) % this.chains.length;
    if (this.combed) this.lay(span);
    this.chains.forEach((c, k) => {
      for (let i = 1; i < c.p.length; i++) { c.v[i].add(kick); this.gather(c.p[i], c.touch[i], k === this.turnIn); }
    });
    // whole steps that end exactly on this frame, with roots and skin moving evenly between frames
    const steps = Math.max(2, Math.round(span / STEP)), h = span / steps;
    this.time = (this.time ?? 0) + span;
    across.set(1, 0, 0).transformDirection(this.skin.matrixWorld);
    for (let s = 1; s <= steps; s++) {
      for (const c of this.chains) this.fall(c, h, s / steps, span, s % 2 === 1);
      for (let it = 0; it < 4; it++) { this.crowd(h); for (const c of this.chains) this.hold(c, h); }
      for (const c of this.chains) this.rub(c, h);
      this.cling(h);
    }
    if (this.brush.left > 0) { this.brush.left -= span; this.learn(span); }
    for (const c of this.chains) this.pose(c);
    // the skin each weight is over right now, so the hairs around it stay on top of it
    const T = this.texture.image.data, base = SKIN_WIDTH * this.rows * 8;
    home.copy(this.skin.matrixWorld).invert();
    for (const c of this.chains) for (let i = 1; i < c.p.length; i++) {
      const t = c.touch[i], o = base + (c.first + i) * 4;
      if (t.on) this.surface(c.p[i], t, 1, span);
      T[o + 3] = t.on ? 1 : 0;
      T[o + SKIN_WIDTH * 4 + 3] = c.glow;
      v.copy(t.normal).transformDirection(home).toArray(T, o + SKIN_WIDTH * 4); // which way is out, for the light on the hair too
      if (!t.on) continue;
      v.copy(c.p[i]).addScaledVector(t.normal, t.level - c.p[i].dot(t.normal)).add(this.origin).applyMatrix4(home).toArray(T, o);
    }
  }

  /** The brush is at `p` (scene) moving at `v` relative to him, its long axis `axis` reaching `half` each way. Holds for a few frames. */
  comb(p, v, axis, half) {
    const b = this.brush, speed = v.length();
    if (!(speed >= 0) || !(p.x + p.y + p.z === p.x + p.y + p.z)) return;
    b.left = 0.07;
    b.p.copy(p); b.v.copy(v); b.axis.copy(axis); b.half = half;
    if (speed > 1.2) b.v.multiplyScalar(1.2 / speed);
  }

  /** The weight nearest a scene point within `reach`, or null. */
  at(p, reach) {
    const o = this.origin, f = this.found;
    let best = reach * reach;
    f.chain = null;
    for (const c of this.chains) for (let i = 1; i < c.p.length; i++) {
      const q = c.p[i], x = q.x + o.x - p.x, y = q.y + o.y - p.y, z = q.z + o.z - p.z, d = x * x + y * y + z * z;
      if (d < best) { best = d; f.chain = c; f.i = i; }
    }
    return f.chain && f;
  }

  /** The front-most weight the line of sight passes within `reach` of, or null. `far` is the distance along it. */
  under(origin, dir, reach) {
    const o = this.origin, f = this.found;
    f.chain = null; f.far = Infinity;
    for (const c of this.chains) for (let i = 1; i < c.p.length; i++) {
      const q = c.p[i], x = q.x + o.x - origin.x, y = q.y + o.y - origin.y, z = q.z + o.z - origin.z, t = x * dir.x + y * dir.y + z * dir.z;
      if (t > 0 && t < f.far && x * x + y * y + z * z - t * t < reach * reach) { f.far = t; f.chain = c; f.i = i; }
    }
    return f.chain && f;
  }

  /** How caught a weight at p is in the bristles, 0..1. */
  grip(p) {
    const b = this.brush, o = this.origin, x = p.x + o.x - b.p.x, y = p.y + o.y - b.p.y, z = p.z + o.z - b.p.z;
    const a = Math.max(-b.half, Math.min(b.half, x * b.axis.x + y * b.axis.y + z * b.axis.z));
    const d = ((x - b.axis.x * a) ** 2 + (y - b.axis.y * a) ** 2 + (z - b.axis.z * a) ** 2) / (COMB * COMB);
    return d < 1 ? 1 - d * d : 0;
  }

  /** A combed lock remembers which way it went. Kept in his space, so it turns and walks with him. */
  learn(dt) {
    const b = this.brush;
    if (b.v.lengthSq() < 0.0064) return;
    for (const c of this.chains) {
      let g = 0;
      for (let i = 1; i < c.p.length; i++) g = Math.max(g, this.grip(c.p[i]));
      if (!g) continue;
      v.copy(b.v).transformDirection(home.copy(c.blend).invert());
      if (c.kind === 'tail' && v.z > 0) v.z = 0; // it is not pushed in between his legs
      if (!c.hold) { this.combed++; c.lay.set(0, 0, 0); }
      c.lay.lerp(v, 1 - Math.exp(-11 * g * dt));
      c.hold = Math.min(1, c.hold + g * dt * 9);
      c.age = 0;
    }
  }

  /** How each combed lock pulls this frame, and the slow letting go. */
  lay(dt) {
    const calm = 1 / (1 + 1.5 * this.carry.length()); // at speed the wind has its way
    this.combed = 0;
    for (const c of this.chains) {
      c.push.set(0, 0, 0);
      c.glow = 0;
      if (!c.hold) continue;
      c.age += dt;
      const left = Math.min(1, (KEEP + FADE - c.age) / FADE);
      if (!(left > 0)) { c.hold = 0; continue; }
      this.combed++;
      c.glow = c.hold * left;
      const size = c.lay.length();
      if (size > 1e-4) c.push.copy(c.lay).transformDirection(c.blend).multiplyScalar(G * (LAY[c.kind] ?? 1) * size * c.glow * calm), c.push.y = Math.min(c.push.y, 0); // it leans that way; its weight still hangs
    }
  }

  /** Takes a share of every set away, 0..1. */
  settle(amount) {
    const keep = 1 - Math.min(1, Math.max(0, amount));
    for (const c of this.chains) { c.hold *= keep; if (c.hold < 0.02) c.hold = 0; }
  }

  /** Gravity and air move every weight freely. */
  fall(c, h, s, span, look) {
    const k = KIND[c.kind], n = c.p.length - 1;
    c.x[0].copy(c.p[0]);
    c.start.lerpVectors(c.a[0], c.b[0], s);
    c.grow.lerpVectors(c.a[1], c.b[1], s).sub(c.start).normalize();
    c.p[0].copy(c.start);
    c.v[0].subVectors(c.p[0], c.x[0]).divideScalar(h);
    for (let i = 1; i <= n; i++) {
      const u = c.v[i], p = c.p[i];
      c.x[i].copy(p);
      u.y -= G * h;
      // air does not arrive evenly: eddies ride down the tail with the wind, so its parts are pushed at different times
      const lee = c.touch[i].on ? LEE[c.kind] : 1;
      gustAt.copy(this.carry).multiplyScalar(SHELTER - 1).addScaledVector(this.wind, lee);
      if (c.kind !== 'tail') { // and a light stir, never the same in two locks
        const speed = gustAt.length(), stir = 0.4 * speed * Math.min(1, i / 3), t = this.time * (0.9 + 0.5 * speed), a = i * 0.7 + c.first * 1.7;
        gustAt.x += stir * Math.sin(t * 1.3 - a); gustAt.z += stir * Math.sin(t * 0.9 - a * 1.4 + 2);
      }
      if (c.kind === 'tail') {
        const air = gustAt, speed = air.length(), swirl = EDDY * speed * Math.min(1, i / 4), t = this.time * (1.1 + 0.55 * speed), a = i * 0.8 + c.bind[0].x * 9 + c.bind.at(-1).x * 14 + c.bind.at(-1).z * 11;
        gustAt.x += swirl * (Math.sin(t * 1.7 - a) + 0.6 * Math.sin(t * 2.9 - a * 1.6 + 1.3)) * 0.7;
        gustAt.z += swirl * Math.sin(t * 1.3 - a * 1.2 + 2.1) * 0.6;
        gustAt.y += swirl * Math.sin(t * 2.1 - a * 0.9 + 4.0) * 0.4;
      }
      v.subVectors(u, gustAt);
      r1.subVectors(c.p[Math.min(i + 1, n)], c.p[i - 1]).normalize();
      const along = v.dot(r1), drag = (G / k.fall ** 2) * v.length() * h; // air slips along a hair and pushes across it
      v.addScaledVector(r1, -along).multiplyScalar(1 / (1 + drag)).addScaledVector(r1, along / (1 + 0.25 * drag));
      u.addVectors(v, gustAt);
      const held = this.brush.left > 0 ? this.grip(p) : 0;
      if (held) u.lerp(this.brush.v, 1 - Math.exp(-GRAB * held * h));
      u.addScaledVector(c.push, h * Math.min(1, i / 2));
      if (c.kind === 'mane') { // over the crest
        const off = (p.x - c.p[0].x) * across.x + (p.y - c.p[0].y) * across.y + (p.z - c.p[0].z) * across.z;
        if (off < 0.05) u.addScaledVector(across, SIDE * h * Math.min(1, (0.05 - off) / 0.06) * (1 - 0.8 * c.glow));
      }
      p.addScaledVector(u, h);
      if (look) this.surface(p, c.touch[i], s, span);
    }
  }

  /** Links keep their length, hair resists bending, and nothing passes through the skin. */
  hold(c, h) {
    const k = KIND[c.kind], n = c.p.length - 1, P = c.p, give = 1 / (c.bend * h * h);
    // the root leaves the skin at its own angle
    v.copy(P[0]).addScaledVector(c.grow, c.len[0]).sub(P[1]);
    P[1].addScaledVector(v, 1 / (1 + give / FOLLICLE[c.kind]));
    for (let i = 1; i < n; i++) {
      const fixed = i === 1 ? 0 : 1; // the root itself is part of the skin
      v.copy(P[i - 1]).addScaledVector(P[i], -2).add(P[i + 1]).multiplyScalar(-1 / (fixed + 5 + 4 * give));
      if (fixed) P[i - 1].add(v);
      P[i].addScaledVector(v, -2);
      P[i + 1].add(v);
    }
    for (let i = 1; i <= n; i++) {
      const a = P[i - 1], b = P[i], t = c.touch[i];
      v.subVectors(b, a);
      const l = v.length() || 1, e = (l - c.len[i - 1]) / l;
      if (i === 1) b.addScaledVector(v, -e); else { a.addScaledVector(v, e * 0.5); b.addScaledVector(v, -e * 0.5); }
      if (t.on) {
        const d = b.dot(t.normal) - t.level, gap = k.gap * Math.min(1, i / 2);
        if (d < gap) b.addScaledVector(t.normal, gap - d);
      }
    }
  }

  /** Locks pressed together push apart, equally on both. */
  crowd(h) {
    const push = 1 / (2 + 1 / (BULK * h * h));
    for (const { a, b, rest } of this.pairs) for (let i = 1; i < a.p.length; i++) {
      const p = a.p[i], o = b.p[i];
      v.subVectors(o, p);
      const l = v.length(), e = 0.8 * rest[i] - l;
      if (e <= 0 || l < 1e-5) continue;
      v.multiplyScalar((push * e) / l);
      p.sub(v); o.add(v);
    }
  }

  /** New speeds from the new places, then friction: inside the bending lock, and against the coat it lies on. */
  rub(c, h) {
    const k = KIND[c.kind], n = c.p.length - 1, V = c.v, f = (1 - Math.exp(-k.rub * h)) / 6;
    for (let i = 1; i <= n; i++) V[i].subVectors(c.p[i], c.x[i]).divideScalar(h);
    for (let i = 1; i < n; i++) {
      v.copy(V[i - 1]).addScaledVector(V[i], -2).add(V[i + 1]).multiplyScalar(f);
      if (i > 1) V[i - 1].sub(v);
      V[i].addScaledVector(v, 2);
      V[i + 1].sub(v);
    }
    for (let i = 1; i <= n; i++) {
      const t = c.touch[i];
      if (!t.on || c.p[i].dot(t.normal) - t.level > k.gap * Math.min(1, i / 2) + 0.002) continue;
      v.subVectors(t.slide, V[i]);
      const out = v.dot(t.normal);
      v.addScaledVector(t.normal, -out);
      V[i].addScaledVector(v, 1 - Math.exp(-GRIP * h)).addScaledVector(t.normal, out); // no bounce: it stays with the skin
    }
  }

  /** Neighboring locks are tangled into each other and share their motion, one giving what the other takes. */
  cling(h) {
    const f = (1 - Math.exp(-COHESION * h)) / 4;
    for (const { a, b } of this.pairs) for (let i = 1; i < a.v.length; i++) {
      v.subVectors(b.v[i], a.v[i]).multiplyScalar(f);
      a.v[i].add(v); b.v[i].sub(v);
    }
  }

  pose(c) {
    const holder = c.bones[0].parent;
    c.bones[0].position.copy(c.p[0]).add(this.origin).applyMatrix4(m.copy(holder.matrixWorld).invert()); // the root sits on the skin itself
    holder.getWorldQuaternion(pq);
    c.bones.forEach((b, i) => {
      world.copy(pq).multiply(c.rest[i]);
      v.set(0, 1, 0).applyQuaternion(world);
      w.subVectors(c.p[i + 1], c.p[i]).normalize();
      world.premultiply(turn.setFromUnitVectors(v, w));
      b.quaternion.copy(pq).invert().multiply(world);
      pq.copy(world);
    });
    c.bones[0].updateMatrixWorld(true);
  }

  /** Deepest any guide sits below the skin, in millimeters (negative is inside). */
  worst() {
    let d = 1;
    for (const c of this.chains) for (let i = 1; i < c.p.length; i++) d = Math.min(d, this.depth(c.p[i], this.nearest(c.p[i])));
    return d * 1000;
  }
}
