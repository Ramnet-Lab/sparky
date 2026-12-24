/** The grass: real blades in three rings of recycled tiles around him, bent by wind, body and hooves. */
import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, diffuseColor, dot, exp, float, floor, fract, int, ivec2,
  length, max, mix, mod, modelWorldMatrix, normalize, positionGeometry, positionViewDirection, pow, screenSize,
  select, sin, smoothstep, textureLoad, uniform, uniformArray, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { bare, height, noise, woods } from './height.js';
import { gustAt, onShift, origin, pasture, ripple, share } from './space.js';

/** Each hoof: scene x, y, z and how hard it is pressing, 0 to 1. The horse writes hooves.array[i]. */
export const hooves = uniformArray([new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()], 'vec4');

// radius of each ring and blades per ring, before frustum culling
const QUALITY = {
  low: { R: [15, 40, 80], blades: [59000, 22000, 9000], flowers: 5 },
  medium: { R: [20, 55, 140], blades: [140000, 56000, 24000], flowers: 7 },
  high: { R: [22, 60, 150], blades: [290000, 115000, 45000], flowers: 9 },
};
const FRACTIONS = [1, 0.8, 0.64, 0.5, 0.38, 0.28, 0.19, 0.12, 0.06];

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (i, n) => ((i % n) + n) % n;

/** Share of a ring's blades standing at distance d. The shader has the same formula so rings hand over exactly. */
const weight = (r, d) => (r.in ? ss(r.in[0], r.in[1], d) : 1) * (1 - ss(r.out[0], r.out[1], d)) * (1 - 0.4 * ss(r.thin[0], r.thin[1], d));

// ---------------------------------------------------------------- ground window
/** A square of ground around him kept in a float texture that wraps, so only lines entering view are computed. */
class Window {
  constructor(size, texel, fill, lag) {
    this.n = size; this.t = texel; this.fill = fill; this.lag = lag;
    this.data = new Float32Array(size * size * 4);
    this.texture = new THREE.DataTexture(this.data, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.i = 0; this.j = 0; this.fresh = true; this.busy = false; this.dirty = false;
  }

  cell(i, j) { this.fill(this.data, (wrap(j, this.n) * this.n + wrap(i, this.n)) * 4, i * this.t, j * this.t); }

  update(x, z, budget) {
    const n = this.n, wi = Math.floor(x / this.t) - n / 2, wj = Math.floor(z / this.t) - n / 2;
    if (this.fresh || Math.abs(wi - this.i) > n / 4 || Math.abs(wj - this.j) > n / 4) { // start or teleport
      this.i = wi; this.j = wj; this.fresh = false; this.busy = false;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.cell(wi + i, wj + j);
      this.texture.needsUpdate = true;
      return;
    }
    if (!this.busy && Math.max(Math.abs(wi - this.i), Math.abs(wj - this.j)) < this.lag) return;
    this.busy = true;
    while (budget-- > 0 && (wi !== this.i || wj !== this.j)) {
      if (Math.abs(wi - this.i) >= Math.abs(wj - this.j)) {
        const c = wi > this.i ? this.i + n : this.i - 1;
        for (let j = 0; j < n; j++) this.cell(c, this.j + j);
        this.i += Math.sign(wi - this.i);
      } else {
        const c = wj > this.j ? this.j + n : this.j - 1;
        for (let i = 0; i < n; i++) this.cell(this.i + i, c);
        this.j += Math.sign(wj - this.j);
      }
      this.dirty = true;
    }
    // upload once per batch, not once per line
    if (wi === this.i && wj === this.j) { this.busy = false; if (this.dirty) { this.texture.needsUpdate = true; this.dirty = false; } }
  }

  shift(dx, dz) { this.i += Math.round(dx / this.t); this.j += Math.round(dz / this.t); }
}

/** Height, bare soil, tree cover, and wildflower drift (kind * 2 + thickness). */
const ground = (d, o, sx, sz) => {
  const x = sx + origin.x, z = sz + origin.z, b = bare(x, z);
  d[o] = height(x, z); d[o + 1] = b; d[o + 2] = woods(x, z);
  const drift = ss(0.12, 0.42, noise(x / 19 + 7.7, z / 19 - 3.3) + 0.3 * noise(x / 5, z / 5)) * (1 - b);
  const k = noise(x / 55 - 31.2, z / 55 + 12.6);
  d[o + 3] = (k > 0.14 ? 2 : k < -0.14 ? 1 : 0) * 2 + drift;
};

/** Hand-filtered read, for WebGL2 without float filtering. p: scene xz node. */
const sample = (w, p) => {
  const q = p.div(w.t), c = floor(q), f = q.sub(c);
  const at = (dx, dz) => textureLoad(w.texture, ivec2(mod(c.add(vec2(dx, dz)), w.n)));
  return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
};

// ---------------------------------------------------------------- trampled trail
const PN = 128, PT = 0.25, RECOVER = 28; // texels, meters, seconds

class Presses {
  constructor() {
    this.data = new Float32Array(PN * PN * 4); // push x, push z, depth, time pressed
    this.texture = new THREE.DataTexture(this.data, PN, PN, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.i = 0; this.j = 0; this.dirty = false; this.wait = 0;
  }

  move(x, z) {
    const wi = Math.floor(x / PT) - PN / 2, wj = Math.floor(z / PT) - PN / 2, d = this.data;
    if (Math.abs(wi - this.i) >= PN || Math.abs(wj - this.j) >= PN) { d.fill(0); this.i = wi; this.j = wj; this.dirty = true; return; }
    while (this.i !== wi) { const c = wrap(wi > this.i ? this.i + PN : this.i - 1, PN); for (let j = 0; j < PN; j++) d.fill(0, (j * PN + c) * 4, (j * PN + c) * 4 + 4); this.i += Math.sign(wi - this.i); this.dirty = true; }
    while (this.j !== wj) { const c = wrap(wj > this.j ? this.j + PN : this.j - 1, PN); d.fill(0, c * PN * 4, (c + 1) * PN * 4); this.j += Math.sign(wj - this.j); this.dirty = true; }
  }

  stamp(x, z, radius, depth, mx, mz, now) {
    const d = this.data, r = Math.ceil(radius / PT), ci = Math.round(x / PT), cj = Math.round(z / PT);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < this.i || j < this.j || i >= this.i + PN || j >= this.j + PN) continue; // beyond what the picture covers
      const ex = i * PT - x, ez = j * PT - z, l = Math.hypot(ex, ez), a = depth * (1 - ss(radius * 0.45, radius, l));
      if (a <= 0.02) continue;
      const o = (wrap(j, PN) * PN + wrap(i, PN)) * 4;
      if (a < d[o + 2] * Math.exp((d[o + 3] - now) / RECOVER)) continue;
      // blades lie the way he went, fanned a little out from the middle
      let px = mx + (ex / (l + 0.1)) * 0.6, pz = mz + (ez / (l + 0.1)) * 0.6;
      const n = Math.hypot(px, pz) || 1;
      d[o] = px / n; d[o + 1] = pz / n; d[o + 2] = a; d[o + 3] = now;
      this.dirty = true;
    }
  }

  flush() { if (--this.wait <= 0 && this.dirty) { this.texture.needsUpdate = true; this.dirty = false; this.wait = 2; } }
  shift(dx, dz) { this.i += Math.round(dx / PT); this.j += Math.round(dz / PT); }
}

// ---------------------------------------------------------------- grazed grass
const CN = 256, CT = 0.04, REGROW = 8, SPROUT = 3; // cells, meters; every 8 s it gains 3 parts in 255, so a bite is whole again in about ten minutes
const BITE = 0.34; // meters a whole blade is taken to be, so a cell at 0.12 leaves 3 to 5 cm

/** How tall the grass is left in a square of ground round him, 255 whole. It wraps, so cells that come in from outside start whole. */
class Crops {
  constructor() {
    this.data = new Uint8Array(CN * CN).fill(255);
    this.texture = new THREE.DataTexture(this.data, CN, CN, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.i = 0; this.j = 0; this.dirty = false; this.cut = 0; this.since = 0; // cut: how many cells are short
    this.middle = uniform(new THREE.Vector2()); // of what the picture covers, scene meters
  }

  whole(o) { if (this.data[o] < 255) { this.data[o] = 255; this.cut--; this.dirty = true; } }

  move(x, z) {
    const wi = Math.floor(x / CT) - CN / 2, wj = Math.floor(z / CT) - CN / 2;
    if (!this.cut) { this.i = wi; this.j = wj; } // nothing bitten, nothing to clear
    else if (Math.abs(wi - this.i) >= CN || Math.abs(wj - this.j) >= CN) { this.data.fill(255); this.cut = 0; this.i = wi; this.j = wj; this.dirty = true; }
    while (this.i !== wi) { const c = wrap(wi > this.i ? this.i + CN : this.i - 1, CN); for (let j = 0; j < CN; j++) this.whole(j * CN + c); this.i += Math.sign(wi - this.i); }
    while (this.j !== wj) { const c = wrap(wj > this.j ? this.j + CN : this.j - 1, CN); for (let i = 0; i < CN; i++) this.whole(c * CN + i); this.j += Math.sign(wj - this.j); }
    this.middle.value.set((this.i + CN / 2) * CT, (this.j + CN / 2) * CT);
  }

  /** Calls `each` with the data index of every covered cell within `radius`. */
  round(x, z, radius, each) {
    const r = Math.ceil(radius / CT), ci = Math.round(x / CT), cj = Math.round(z / CT);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < this.i || j < this.j || i >= this.i + CN || j >= this.j + CN || Math.hypot(i * CT - x, j * CT - z) > radius) continue;
      each(wrap(j, CN) * CN + wrap(i, CN));
    }
  }

  bite(x, z, radius, to) {
    const v = Math.round(to * 255);
    this.round(x, z, radius, (o) => { if (this.data[o] <= v) return; if (this.data[o] === 255) this.cut++; this.data[o] = v; this.dirty = true; });
  }

  /** Mean height left there, 0 to 1. */
  left(x, z, radius) {
    let sum = 0, n = 0;
    this.round(x, z, radius, (o) => { sum += this.data[o]; n++; });
    return n ? sum / n / 255 : 1;
  }

  update(dt) {
    if (this.cut && (this.since += dt) >= REGROW) {
      this.since = 0;
      const d = this.data;
      for (let o = 0; o < d.length; o++) if (d[o] < 255) { d[o] = Math.min(255, d[o] + SPROUT); if (d[o] === 255) this.cut--; }
      this.dirty = true;
    }
    if (this.dirty) { this.texture.needsUpdate = true; this.dirty = false; }
  }

  shift(dx, dz) { this.i += Math.round(dx / CT); this.j += Math.round(dz / CT); } // a whole number of times round, so the cells stay where they are
}

/** How tall the grass at a root is left, 0.12 to 1. */
const cropped = (crops, root) => {
  const inside = max(abs(root.x.sub(crops.middle.x)), abs(root.y.sub(crops.middle.y))).lessThan((CN / 2 - 1) * CT); // beyond, the picture repeats
  return select(inside, textureLoad(crops.texture, ivec2(mod(floor(root.div(CT).add(0.5)), CN))).r, float(1));
};

// ---------------------------------------------------------------- lighting
export const vColor = varyingProperty('vec3', 'gColor');
export const vNormal = varyingProperty('vec3', 'gNormal');
export const vAlong = varyingProperty('vec3', 'gAlong');
export const vShade = varyingProperty('vec3', 'gShade'); // openness to sky, thinness for light through, sheen

/** Wrapped diffuse, light through the blade when the sun is behind it, and a soft sheen along it. */
class GrassLighting extends THREE.PhongLightingModel {
  constructor() { super(false); }

  indirect(builder) {
    super.indirect(builder);
    builder.context.reflectedLight.indirectDiffuse.mulAssign(vShade.x.mul(1.1).add(0.55)); // blades pass light among themselves
  }

  direct({ lightDirection: L, lightColor, reflectedLight }) {
    const N = normalize(vNormal), V = positionViewDirection, T = normalize(vAlong);
    const nl = dot(N, L), lit = lightColor.mul(vShade.x).mul(1 / Math.PI);
    reflectedLight.directDiffuse.addAssign(lit.mul(diffuseColor.rgb).mul(clamp(nl.add(0.55).div(1.55), 0, 1)));
    // toward the sun the field glows yellow-green
    const toward = clamp(dot(V.negate(), L), 0, 1);
    const through = pow(toward, 5).mul(2.6).add(pow(toward, 2).mul(0.7)).add(clamp(nl.negate(), 0, 1).mul(0.45));
    reflectedLight.directDiffuse.addAssign(lit.mul(diffuseColor.rgb).mul(vec3(1.25, 1.12, 0.5)).mul(through.mul(vShade.y)));
    const H = normalize(L.add(V)), th = dot(T, H);
    const gloss = pow(clamp(float(1).sub(th.mul(th)), 0, 1).sqrt(), 48).mul(clamp(nl.add(0.4), 0, 1));
    reflectedLight.directSpecular.addAssign(lightColor.mul(gloss.mul(vShade.z)));
  }
}

class GrassMaterial extends THREE.MeshLambertNodeMaterial {
  setupLightingModel() { return new GrassLighting(); }
}

export const material = (position) => {
  const m = new GrassMaterial({ side: THREE.DoubleSide });
  m.positionNode = position;
  m.oneRay = true;
  m.normalNode = normalize(vNormal);
  m.colorNode = vColor;
  return m;
};

// ---------------------------------------------------------------- shared vertex work
const rnd = (p) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));
export const toView = (v) => cameraViewMatrix.mul(vec4(v, 0)).xyz;

/** Where this instance's root stands in the scene. Tiles are mirrored and turned by where they are, to hide repeats. */
const rootOf = (xz, T) => {
  const tile = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz.toVar();
  const cell = mod(floor(tile.xz.add(share.origin).div(T).add(0.5)), 1024).toVar();
  const h = rnd(cell).toVar();
  let p = vec2(select(h.greaterThan(0.5), float(T).sub(xz.x), xz.x), select(fract(h.mul(7)).greaterThan(0.5), float(T).sub(xz.y), xz.y)).toVar();
  p = select(fract(h.mul(13)).greaterThan(0.5), p.yx, p).toVar();
  return { tile, root: tile.xz.add(p).toVar(), h };
};

/** Bend (radians, as a ground vector) and flattening that his body, hooves and trail put on a blade. */
const pushes = (root, y, presses) => {
  const push = vec2(0).toVar(), flat = float(0).toVar();
  // body: a capsule along the way he faces
  const rel = root.sub(share.horse.xz).toVar();
  const along = clamp(dot(rel, share.ahead), -0.75, 0.85);
  const off = rel.sub(share.ahead.mul(along)).toVar(), d = length(off).add(1e-4).toVar();
  const body = smoothstep(0.85, 0.2, d).mul(smoothstep(1.6, 0.6, abs(y.sub(share.horse.y))));
  push.addAssign(off.div(d).mul(body.mul(1.15)));
  // Cuervo is low and narrow; where he sits or lies, and where someone kneels to rub him, it is pressed down
  const rel2 = root.sub(share.dog.xz).toVar(), off2 = rel2.sub(share.dogAhead.mul(clamp(dot(rel2, share.dogAhead), -0.36, 0.40))).toVar(), d2 = length(off2).add(1e-4).toVar();
  const close2 = smoothstep(1.2, 0.5, abs(y.sub(share.dog.y)));
  push.addAssign(off2.div(d2).mul(smoothstep(share.dogDown.mul(0.5).add(0.42), share.dogDown.mul(0.2).add(0.12), d2).mul(close2).mul(1.1)));
  flat.assign(max(flat, smoothstep(1.15, 0.45, d2).mul(share.dogDown).mul(close2).mul(0.92)));
  for (let i = 0; i < 4; i++) {
    const hoof = hooves.element(int(i)).toVar();
    const e = root.sub(hoof.xz).toVar(), l = length(e).add(1e-4).toVar();
    const a = smoothstep(0.34, 0.06, l).mul(hoof.w).mul(smoothstep(0.5, 0.15, abs(hoof.y.sub(y)))).toVar();
    push.addAssign(e.div(l).mul(a.mul(1.2)));
    flat.assign(max(flat, a));
  }
  const q = root.div(PT).add(0.0).toVar(), c = floor(q).toVar(), f = q.sub(c).toVar();
  const at = (dx, dz) => {
    const t = textureLoad(presses.texture, ivec2(mod(c.add(vec2(dx, dz)), PN))).toVar();
    const a = t.z.mul(exp(t.w.sub(share.time).div(RECOVER)));
    return vec3(t.xy.mul(a), a);
  };
  const trail = mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y).toVar();
  const near = smoothstep(15.5, 13, length(rel)); // the trail texture only reaches this far
  push.addAssign(trail.xy.mul(near.mul(1.3)));
  flat.assign(max(flat, trail.z.mul(near)));
  return { push, flat };
};

/** One ring's blade material. */
function bladeMaterial(ring, k, win, presses, crops, lips, focus) {
  return material(Fn(() => {
    const a = attribute('a', 'vec4'), b = attribute('b', 'vec4'), P = positionGeometry;
    const { tile, root, h: th } = rootOf(a.xy, ring.T);
    const r1 = fract(b.y.add(th)).toVar(), r2 = fract(r1.mul(17.13)).toVar(), r3 = fract(r1.mul(91.7)).toVar();
    const g = sample(win, root).toVar();
    const y = g.x, world = root.add(share.origin).toVar();

    const d = length(root.sub(focus)).toVar();
    const thin = float(1).sub(smoothstep(ring.thin[0], ring.thin[1], d).mul(0.4)).toVar();
    let w = float(1).sub(smoothstep(ring.out[0], ring.out[1], d)).mul(thin);
    if (ring.in) w = w.mul(smoothstep(ring.in[0], ring.in[1], d));
    // blades grow in and out one at a time; none pop
    const grown = clamp(w.mul(1.14).sub(a.z).div(0.14), 0, 1).mul(float(1).sub(smoothstep(0.25, 0.75, g.y.add(r3.sub(0.5).mul(0.3))))).toVar();

    const patch = ripple(world.div(5.3)).toVar();
    const tussock = ripple(world.div(1.35).add(19)).toVar();
    // a third of the near blades are a low leafy mat that hides the soil
    const under = k === 0 ? fract(r1.mul(53.7)).lessThan(0.45).toVar() : float(1).lessThan(0);
    const seed = r2.greaterThan(k === 2 ? 2 : 0.93).and(under.not()).toVar();
    const tall = float(0.34).mul(b.x).mul(r1.mul(0.55).add(0.7)).mul(patch.mul(0.45).add(1)).mul(tussock.mul(0.4).add(1))
      .mul(float(1).sub(g.z.mul(0.45))).mul(float(1).sub(g.y.mul(0.7))).mul(select(seed, 1.45, 1)).mul(select(under, 0.62, 1)).mul(k === 2 ? 0.92 : 1).toVar();
    if (k === 2) tall.mulAssign(float(1).sub(smoothstep(ring.out[0], ring.out[1], d).mul(0.75)));
    tall.mulAssign(grown.sqrt());

    // dry gold and fresh green follow the pasture's own pattern, clump by clump
    const land = pasture(world).toVar();
    const gold = clamp(land.r.sub(0.105).div(0.195), 0, 1).toVar();
    const dry = smoothstep(-0.12, 0.12, gold.mul(0.85).add(0.12).add(patch.mul(0.25)).sub(fract(b.w.add(th.mul(3))).mul(0.8).add(r3.mul(0.2)))).toVar();

    // shape: an arc of fixed length leaning out of its clump, pushed by wind and by him
    const gust = gustAt(world).toVar();
    const turn = th.mul(6.2831853);
    const leanAt = a.w.add(turn).add(r3.sub(0.5).mul(1.6));
    const lean = vec2(cos(leanAt), sin(leanAt)).mul(r2.mul(r2).mul(0.95).add(0.22).mul(select(seed, 0.45, 1)).add(select(under, 1.0, 0))).toVar();
    const flutter = sin(share.time.mul(r1.mul(5).add(6)).add(r3.mul(40)).add(dot(world, share.wind).mul(2.1))).mul(0.11).mul(share.gust);
    const side2 = vec2(share.wind.y.negate(), share.wind.x);
    const air = share.wind.mul(gust.mul(gust).mul(0.75).add(gust.mul(0.1)).add(flutter)).add(side2.mul(flutter.mul(0.8))).mul(float(1.1).sub(b.x.sub(0.9).mul(0.4)));
    const near = k < 2 ? pushes(root, y, presses) : { push: vec2(0), flat: float(0) };
    const bend = lean.add(air).add(near.push).toVar();
    if (k === 0) { // just before he bites, his lips draw the blades together
      const to = lips.xy.sub(root).toVar(), l = length(to).add(1e-4).toVar();
      bend.assign(mix(bend, to.div(l).mul(smoothstep(0.01, 0.1, l).mul(1.1)), smoothstep(0.17, 0.08, l).mul(lips.z)));
    }
    const curve = clamp(length(bend), 0.06, 2.3).toVar();
    const dir = bend.div(length(bend).add(1e-5)).toVar();
    const base = near.flat.mul(1.15).toVar(); // trodden blades fold at the root

    let t = P.y.toVar(), wide = abs(P.x).toVar();
    const kept = float(1).toVar(), short = float(0).toVar(); // the share of its length a grazed blade keeps, and whether it is one
    if (k < 2) {
      const left = cropped(crops, root).toVar();
      kept.assign(clamp(left.mul(r3.mul(0.5).add(0.75)).mul(BITE).div(tall.add(1e-4)).add(smoothstep(0.65, 1, left)), 0, 1));
      short.assign(float(1).sub(kept));
    }
    if (k === 0) { // seed heads remap the same vertices into a stalk with a spindle on top
      const lv = P.y;
      const st = select(lv.greaterThan(0.99), float(1), select(lv.greaterThan(0.6), float(0.86), select(lv.greaterThan(0.2), float(0.72), float(0))));
      const sw = select(lv.greaterThan(0.99), float(0), select(lv.greaterThan(0.6), float(1.3), float(0.2)));
      const headed = seed.and(kept.greaterThan(0.9)); // a bitten stalk has lost its head
      t = select(headed, st, t).toVar();
      wide = select(headed, sw, wide).toVar();
    }
    t.assign(t.min(kept)); // cut square across: what was above lies flat along the cut, as wide as ever
    const end = base.add(curve.mul(t)).toVar();
    const up = sin(end).sub(sin(base)).div(curve), out = cos(base).sub(cos(end)).div(curve);
    const center = vec3(root.x.add(dir.x.mul(out).mul(tall)), y.add(up.mul(tall)).sub(0.015), root.y.add(dir.y.mul(out).mul(tall))).toVar();

    const yaw = b.z.add(turn);
    const S = vec3(cos(yaw), 0, sin(yaw)).toVar();
    const T = vec3(dir.x.mul(sin(end)), cos(end), dir.y.mul(sin(end))).toVar();
    if (k === 2) { // a tuft: three blades splayed from one root
      const spin = P.z.mul(2.1).add(yaw);
      center.addAssign(vec3(cos(spin), 0, sin(spin)).mul(t.mul(tall).mul(0.55).add(0.05)).mul(grown));
      center.y.subAssign(P.z.mul(0.12).mul(t).mul(tall));
    }

    // never thinner than a pixel, or distant blades crawl
    const toEye = cameraPosition.sub(center).toVar(), dist = length(toEye).toVar();
    const pixel = dist.mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    const width = max(float(ring.width).mul(r3.mul(0.7).add(0.65)).div(thin.sqrt()).mul(select(under, 1.8, 1)), pixel.mul(1.15)).mul(smoothstep(0, 0.08, grown)).mul(smoothstep(0.45, 1.3, dist)); // (a blade right at the eye would hide the view)
    // turn the blade a little toward the eye so it never goes to a hairline
    const V = toEye.div(dist).toVar();
    const facing = normalize(vec3(V.z, 0, V.x.negate()).add(vec3(1e-5, 0, 0)));
    const across = normalize(mix(S, facing.mul(select(dot(facing, S).lessThan(0), -1, 1)), 0.45)).toVar();
    const pos = center.add(across.mul(P.x.sign().mul(wide).mul(width).mul(0.5))).toVar();
    pos.y.assign(max(pos.y, y.add(t.mul(0.012))));

    // rounded normal: the two edges face apart
    let N = normalize(T.cross(across)).toVar();
    N = N.mul(select(dot(N, V).lessThan(0), -1, 1)).toVar();
    N = normalize(N.add(across.mul(P.x.mul(0.55))).add(vec3(0, 0.35, 0))).toVar();
    const flatten = smoothstep(ring.in ? 25 : 14, 110, d).toVar(); // far off it shades like the land itself
    vNormal.assign(toView(normalize(mix(N, vec3(0, 1, 0), flatten))));
    vAlong.assign(toView(T));

    const green = mix(vec3(0.062, 0.135, 0.016), vec3(0.150, 0.205, 0.038), r2).mul(select(under, 0.9, 1));
    const straw = mix(vec3(0.360, 0.235, 0.060), vec3(0.560, 0.450, 0.195), r3.mul(r3));
    let col = mix(green, straw, select(under, dry.mul(0.55), dry)).mul(tussock.mul(0.22).add(1)).toVar();
    col = mix(col, vec3(0.05, 0.11, 0.018), g.z.mul(0.55)).toVar();
    col = mix(col, land.mul(1.3), smoothstep(0.55, 1, t).mul(0.35)).toVar();
    const up1 = t.add(P.y.mul(short).mul(0.6)).toVar(); // a stub is lit and colored up to its cut end, not as the foot of a long blade
    col = mix(col, vec3(0.30, 0.34, 0.10), short.mul(smoothstep(0, 0.6, P.y)).mul(0.55)).toVar(); // fresh cut ends are pale
    col = col.mul(mix(0.66, 1.05, smoothstep(0, 0.55, up1))).toVar();
    col = select(seed.and(t.greaterThan(0.7)), mix(vec3(0.33, 0.20, 0.09), vec3(0.55, 0.42, 0.22), r1), col).toVar();
    col = col.mul(near.flat.mul(0.35).add(1)).toVar(); // laid stems catch the light, so the trail reads
    // gusts show as pale waves, and still show out where blades have merged into the land
    const wave = smoothstep(0.45, 1.15, gust).mul(share.gust.min(1)).mul(t).mul(0.5).add(0.9);
    const sink = k === 2 ? smoothstep(ring.out[0], ring.out[1], d) : float(0);
    vColor.assign(mix(mix(col, land, flatten.mul(0.85)).mul(wave), land, sink));

    const open = mix(float(0.3), float(1), smoothstep(0, 0.8, t.mul(tall.div(0.36).min(1.1)).add(short.mul(P.y).mul(0.6))));
    const calm = float(1).sub(flatten);
    vShade.assign(vec3(mix(open, 0.9, flatten), smoothstep(0.05, 0.7, t).mul(calm.mul(0.75).add(0.25)), smoothstep(0.35, 1, t).mul(calm).mul(0.05)));
    return pos.sub(tile);
  })());
}

/** Wildflowers: a stem and a head of small petals, in drifts. */
function flowerMaterial(T, reach, win, presses, crops, focus) {
  return material(Fn(() => {
    const a = attribute('a', 'vec4'), P = positionGeometry, q = attribute('quad', 'float');
    const { tile, root, h: th } = rootOf(a.xy, T);
    const r1 = fract(a.w.add(th)).toVar(), r2 = fract(r1.mul(27.7)).toVar();
    const g = sample(win, root).toVar();
    const cell = textureLoad(win.texture, ivec2(mod(floor(root.div(win.t).add(0.5)), win.n))).w.toVar();
    const kind = floor(cell.div(2)).toVar(), drift = cell.sub(kind.mul(2));
    const d = length(root.sub(focus));
    const on = select(a.z.lessThan(drift.mul(float(1).sub(smoothstep(reach * 0.6, reach, d)))), float(1), float(0)).mul(float(1).sub(smoothstep(0.2, 0.5, g.y))).toVar();
    const world = root.add(share.origin);
    const blue = kind.equal(2).toVar();
    const tall = select(blue, float(0.36), float(0.4)).mul(r1.mul(0.5).add(0.75)).mul(float(1).sub(g.z.mul(0.3))).toVar();
    const near = pushes(root, g.x, presses);
    const bend = share.wind.mul(gustAt(world).mul(0.3)).add(sin(share.time.mul(3).add(r1.mul(30))).mul(0.04)).add(near.push).add(vec2(r2.sub(0.5), fract(r2.mul(9)).sub(0.5)).mul(0.5)).toVar();
    const ang = clamp(length(bend).add(near.flat.mul(0.9)), 0, 1.45).toVar();
    const dir = bend.div(length(bend).add(1e-5));
    const axis = vec3(dir.x.mul(sin(ang)), cos(ang), dir.y.mul(sin(ang))).toVar();
    const base = vec3(root.x, g.x, root.y).toVar();
    const left = cropped(crops, root).toVar(), headed = left.greaterThan(0.9); // grazed, the head is gone and only a stub of stem stands

    const stem = q.lessThan(0).toVar();
    const spin = q.mul(2.39996).add(r1.mul(6.28)).toVar();
    const out = vec3(cos(spin), 0, sin(spin)).toVar(), tan = vec3(sin(spin).negate(), 0, cos(spin)).toVar();
    const up = q.div(4).toVar(); // 0 low on the head, 1 at its tip
    // bluebonnet: a tapering spike of florets. daisy: a ring of petals round a center
    const cone = float(1).sub(up.mul(0.75));
    const floret = axis.mul(tall.add(up.mul(0.085)).add(P.y.mul(0.02))).add(out.mul(cone.mul(0.018))).add(tan.mul(P.x.mul(cone.mul(0.022))));
    const size = r2.mul(0.006).add(0.018);
    const middle = q.greaterThan(3.5);
    const petal = axis.mul(tall.add(select(middle, float(0.004), P.y.mul(0.003)))).add(out.mul(select(middle, P.y.mul(size.mul(0.35)), P.y.add(0.5).mul(size)))).add(tan.mul(P.x.mul(size.mul(select(middle, 0.6, 0.55)))));
    const thread = axis.mul(select(headed, tall, tall.min(left.mul(BITE))).mul(P.y.add(0.5))).add(vec3(cos(r1.mul(9)), 0, sin(r1.mul(9))).mul(P.x.mul(0.004)));
    const local = select(stem, thread, select(blue, floret, petal).mul(select(headed, 1, 0))).mul(on);
    const pos = base.add(local).toVar();

    const yellow = select(middle, vec3(0.30, 0.13, 0.01), vec3(0.85, 0.56, 0.015));
    const white = select(middle, vec3(0.75, 0.50, 0.03), vec3(0.72, 0.70, 0.62));
    const violet = select(up.greaterThan(0.82), vec3(0.55, 0.55, 0.68), mix(vec3(0.030, 0.026, 0.23), vec3(0.11, 0.07, 0.42), fract(q.mul(0.37).add(r1))));
    vColor.assign(select(stem, vec3(0.085, 0.13, 0.025), select(blue, violet, select(kind.equal(1), white, yellow))));
    const N = normalize(select(blue.and(stem.not()), out.add(vec3(0, 0.7, 0)), vec3(0, 1, 0).add(axis)));
    vNormal.assign(toView(N));
    vAlong.assign(toView(axis));
    vShade.assign(vec3(select(stem, P.y.add(0.5).mul(0.7).add(0.3), 1), 0.35, 0));
    return pos.sub(tile);
  })());
}

// ---------------------------------------------------------------- geometry
let seedState = 1;
const chance = () => ((seedState = (Math.imul(seedState, 1664525) + 1013904223) >>> 0) / 4294967296);

/** Roots for one tile, in clumps, in random order so any leading slice is an even thinning. */
function roots(count, T, spacing) {
  const a = new Float32Array(count * 4), b = new Float32Array(count * 4);
  const side = Math.max(1, Math.round(T / spacing)), clumps = [];
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) clumps.push([((i + chance()) * T) / side, ((j + chance()) * T) / side, 0.55 + 0.9 * chance() ** 1.3, chance(), 0.35 + 0.65 * chance()]);
  for (let n = 0; n < count; n++) {
    const c = clumps[(chance() * clumps.length) | 0];
    const at = chance() * 6.2832, loose = chance() < 0.62, far = loose ? spacing * chance() : spacing * 0.5 * c[4] * Math.sqrt(chance());
    a.set([wrap(c[0] + Math.cos(at) * far, T), wrap(c[1] + Math.sin(at) * far, T), (n + 0.5) / count, at], n * 4);
    b.set([c[2] * (loose ? 0.8 : 1), chance(), chance() * 6.2832, c[3]], n * 4);
  }
  return [new THREE.InstancedBufferAttribute(a, 4), new THREE.InstancedBufferAttribute(b, 4)];
}

/** Blade outline: x is the side and width, y the height along it, z which blade of a tuft. */
function outline(levels, blades = 1) {
  const pos = [], index = [];
  for (let k = 0; k < blades; k++) {
    const base = pos.length / 3;
    for (let i = 0; i < levels.length - 1; i++) pos.push(-levels[i][1], levels[i][0], k, levels[i][1], levels[i][0], k);
    pos.push(0, 1, k);
    for (let i = 0; i < levels.length - 2; i++) { const o = base + i * 2; index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    const o = base + (levels.length - 2) * 2;
    index.push(o, o + 1, o + 2);
  }
  return { position: new THREE.Float32BufferAttribute(pos, 3), index: new THREE.Uint16BufferAttribute(index, 1) };
}

function flowerShape() {
  const pos = [], quad = [], index = [];
  for (let q = -1; q < 5; q++) {
    const o = pos.length / 3;
    pos.push(-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0);
    quad.push(q, q, q, q);
    index.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  return { position: new THREE.Float32BufferAttribute(pos, 3), quad: new THREE.Float32BufferAttribute(quad, 1), index: new THREE.Uint16BufferAttribute(index, 1) };
}

// ---------------------------------------------------------------- tiles
/** A square grid of tile meshes that wraps around as he moves. */
class Tiles {
  constructor(ring, shape, attrs, count, mat, group, radius) {
    this.ring = ring; this.count = count; this.material = mat;
    const { index, ...verts } = shape;
    this.lods = FRACTIONS.map((f) => {
      const g = new THREE.InstancedBufferGeometry();
      g.setIndex(index);
      for (const name in verts) g.setAttribute(name, verts[name]);
      g.setAttribute('a', attrs[0]);
      if (attrs[1]) g.setAttribute('b', attrs[1]);
      g.instanceCount = Math.max(1, Math.ceil(count * f));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(ring.T / 2, 0.3, ring.T / 2), radius);
      return g;
    });
    this.size = Math.ceil((2 * ring.out[1]) / ring.T) + 2;
    this.meshes = [];
    for (let n = 0; n < this.size * this.size; n++) {
      const m = new THREE.Mesh(this.lods[0], mat);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.visible = false;
      m.userData = { i: NaN, j: NaN, y: 0, flowers: true };
      this.meshes.push(m);
      group.add(m);
    }
  }

  update(x, z, drifts) {
    const r = this.ring, T = r.T, M = this.size, slack = 1.5;
    const i0 = Math.floor(x / T) - (M >> 1), j0 = Math.floor(z / T) - (M >> 1);
    for (let j = j0; j < j0 + M; j++) for (let i = i0; i < i0 + M; i++) {
      const m = this.meshes[wrap(j, M) * M + wrap(i, M)], u = m.userData;
      const nx = Math.max(i * T - x, 0, x - (i + 1) * T), nz = Math.max(j * T - z, 0, z - (j + 1) * T);
      const lo = Math.max(0, Math.hypot(nx, nz) - slack), hi = Math.hypot(Math.max(Math.abs(x - i * T), Math.abs(x - (i + 1) * T)), Math.max(Math.abs(z - j * T), Math.abs(z - (j + 1) * T))) + slack;
      // the most of this ring any blade in the tile can ask for
      let most = Math.max(weight(r, lo), weight(r, hi));
      if (r.in) { if (r.in[1] > lo && r.in[1] < hi) most = Math.max(most, weight(r, r.in[1])); }
      if (most <= 0.001) { m.visible = false; continue; }
      if (u.i !== i || u.j !== j) {
        u.i = i; u.j = j;
        u.y = height((i + 0.5) * T + origin.x, (j + 0.5) * T + origin.z);
        m.position.set(i * T, u.y, j * T);
        m.updateMatrix();
        m.matrixWorldNeedsUpdate = true;
        if (drifts) u.flowers = drifts(i * T, j * T, T);
      }
      let lod = FRACTIONS.length - 1;
      const want = Math.min(1, most * 1.14);
      while (lod > 0 && FRACTIONS[lod] < want) lod--;
      m.geometry = this.lods[lod];
      m.visible = !drifts || u.flowers;
    }
  }

  reset() { for (const m of this.meshes) m.userData.i = NaN; }
  dispose() { for (const g of this.lods) g.dispose(); this.material.dispose(); }
}

/** Whether any wildflower drift touches a tile. */
const drifted = (x, z, T) => {
  for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
    const wx = x + (i * T) / 4 + origin.x, wz = z + (j * T) / 4 + origin.z;
    if (noise(wx / 19 + 7.7, wz / 19 - 3.3) + 0.3 * noise(wx / 5, wz / 5) > 0.18) return true;
  }
  return false;
};

export class Grass {
  /** density scales the blade counts of the quality level. */
  constructor({ scene, quality = 'medium', density = 1 }) {
    const q = QUALITY[quality] ?? QUALITY.medium, [R0, R1, R2] = q.R;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'grass';
    this.group.matrixAutoUpdate = false;
    scene.add(this.group);
    this.focus = uniform(new THREE.Vector2());
    this.near = new Window(256, 0.5, ground, 4);
    this.far = new Window(256, 2, ground, 4);
    this.presses = new Presses();
    this.crops = new Crops();
    this.lips = uniform(new THREE.Vector3()); // where his lips gather the blades (scene x, z) and how hard
    this.last = new THREE.Vector2(NaN, NaN);
    this.tiled = new THREE.Vector2(NaN, NaN);

    const rings = [
      { T: 8, out: [R0 - 6, R0 + 2], thin: [6, R0], spacing: 0.22, width: 0.012, levels: quality === 'low' ? [[0, 1], [0.6, 0.75], [1, 0]] : [[0, 1], [0.4, 0.92], [0.74, 0.62], [1, 0]] },
      { T: 16, in: [R0 - 6, R0 + 2], out: [R1 - 10, R1 + 2], thin: [R0, R1], spacing: 0.55, width: 0.024, levels: [[0, 1], [0.6, 0.7], [1, 0]] },
      { T: 64, in: [R1 - 10, R1 + 2], out: [R2 * 0.78, R2], thin: [R1, R2 * 0.8], spacing: 1.3, width: 0.075, levels: [[0, 1], [1, 0]], tuft: 3 },
    ];
    seedState = 9157;
    this.rings = rings.map((r, k) => {
      let area = 0;
      for (let d = 0.25; d < r.out[1]; d += 0.5) area += weight(r, d) * d * Math.PI;
      const perM2 = (q.blades[k] * density) / area;
      const count = Math.round(perM2 * r.T * r.T);
      // fewer blades are drawn wider, so cover stays the same
      r.width *= Math.min(1.8, Math.max(0.85, Math.sqrt([250, 20, 1.4][k] / perM2)));
      const win = k < 2 ? this.near : this.far;
      return new Tiles(r, outline(r.levels, r.tuft), roots(count, r.T, r.spacing), count, bladeMaterial(r, k, win, this.presses, this.crops, this.lips, this.focus), this.group, r.T * 0.75 + [2, 4, 12][k]);
    });
    const reach = Math.min(42, R1 - 8), fr = { T: 16, out: [reach, reach + 1], thin: [reach, reach + 1] };
    const fc = q.flowers * 224;
    this.flowers = new Tiles(fr, flowerShape(), [roots(fc, 16, 0.6)[0]], fc, flowerMaterial(16, reach, this.near, this.presses, this.crops, this.focus), this.group, 13);

    this.dead = false;
    onShift((dx, dz) => {
      if (this.dead) return;
      this.near.shift(dx, dz); this.far.shift(dx, dz); this.presses.shift(dx, dz); this.crops.shift(dx, dz);
      this.lips.value.z = 0;
      this.last.x += dx; this.last.y += dz;
      this.tiled.set(NaN, NaN);
      for (const t of [...this.rings, this.flowers]) t.reset();
    });
  }

  /** Presses the grass down along a way gone: Cuervo's track. */
  press(x, z, radius, depth, mx, mz) { this.presses.stamp(x, z, radius, depth, mx, mz, share.time.value); }

  /** Crops the blades rooted within `radius` to `to` of their height. */
  bite(x, z, radius, to) { this.crops.bite(x, z, radius, to); }

  /** Draws the blades round a spot together toward it, `amount` 0 to 1. */
  lean(x, z, amount) { this.lips.value.set(x, z, amount); }

  /** How much of its height the grass round a spot still has. */
  left(x, z, radius) { return this.crops.left(x, z, radius); }

  /** x, z: whoever is looking, in scene meters. him: where the horse stands. */
  update(x, z, camera, dt, him) {
    this.focus.value.set(x, z);
    this.near.update(x, z, 2);
    this.far.update(x, z, 1);

    const p = this.presses, now = share.time.value;
    p.move(x, z);
    for (let i = 0; i < 4; i++) {
      const h = hooves.array[i];
      if (h.w > 0.2) p.stamp(h.x, h.z, 0.3, Math.min(1, h.w) * 0.95, share.ahead.value.x, share.ahead.value.y, now);
    }
    const mx = x - this.last.x, mz = z - this.last.y, moved = Math.hypot(mx, mz);
    if (!(moved < 4)) this.last.set(x, z);
    else if (moved > 0.18) {
      p.stamp(x, z, 0.6, 0.8, mx / moved, mz / moved, now);
      this.last.set(x, z);
    }
    p.flush();
    if (him) this.crops.move(him.x, him.z);
    this.crops.update(dt);

    if (!(Math.hypot(x - this.tiled.x, z - this.tiled.y) < 1)) {
      this.tiled.set(x, z);
      for (let k = 0; k < 3; k++) this.rings[k].update(x, z);
      this.flowers.update(x, z, drifted);
    }
  }

  dispose() {
    this.dead = true;
    this.scene.remove(this.group);
    for (const t of this.rings) t.dispose();
    this.flowers.dispose();
    this.near.texture.dispose(); this.far.texture.dispose(); this.presses.texture.dispose(); this.crops.texture.dispose();
  }
}
