/** Grows the individual trees: a woody skeleton of swept tubes and clumps of leaf cards. Meters, foot at 0,0,0. */

/** Tile of the foliage atlas (column, row from the top) each kind of leaf sits in. */
const TILE = { oak: [0, 0], elm: [1, 0], cedar: [0, 1], brush: [1, 1] };

export const SPECIES = [
  { name: 'liveoak', leaf: 'oak', seed: 11, height: 8.0, rx: 6.0, ry: 3.0, cy: 4.8, low: -0.78, fork: 1.8, trunk: 0.46, limbs: 6, sag: 1, clumps: 108, cr: 1.05, cards: 15, card: 0.88, block: 0.62 },
  { name: 'liveoak', leaf: 'oak', seed: 29, height: 7.4, rx: 6.4, ry: 2.8, cy: 4.4, low: -0.82, fork: 1.6, trunk: 0.52, limbs: 5, sag: 1.3, clumps: 112, cr: 1.0, cards: 15, card: 0.88, block: 0.7 },
  { name: 'liveoak', leaf: 'oak', seed: 47, height: 8.6, rx: 5.5, ry: 3.3, cy: 5.1, low: -0.72, fork: 2.1, trunk: 0.4, limbs: 6, sag: 0.6, clumps: 100, cr: 1.05, cards: 15, card: 0.88, block: 0.55 },
  { name: 'cedarelm', leaf: 'elm', seed: 53, height: 11.0, rx: 3.9, ry: 4.3, cy: 6.9, low: -0.85, fork: 2.6, trunk: 0.3, limbs: 5, sag: 0, clumps: 84, cr: 0.85, cards: 14, card: 0.82, block: 0.4 },
  { name: 'postoak', leaf: 'elm', seed: 71, height: 9.8, rx: 4.3, ry: 3.6, cy: 6.3, low: -0.7, fork: 2.2, trunk: 0.34, limbs: 6, sag: 0.3, clumps: 74, cr: 0.95, cards: 15, card: 0.86, block: 0.45 },
  { name: 'redcedar', leaf: 'cedar', seed: 83, height: 6.6, rx: 1.85, clumps: 120, cr: 0.46, cards: 9, card: 0.74, trunk: 0.19, block: 1.6 },
  { name: 'redcedar', leaf: 'cedar', seed: 97, height: 5.2, rx: 1.9, clumps: 100, cr: 0.45, cards: 9, card: 0.72, trunk: 0.17, block: 1.65 },
  { name: 'brush', leaf: 'brush', seed: 101, height: 1.7, rx: 1.45, clumps: 24, cr: 0.38, cards: 10, card: 0.52, trunk: 0.05, block: 1.25 },
  { name: 'brush', leaf: 'brush', seed: 113, height: 1.2, rx: 1.1, clumps: 16, cr: 0.34, cards: 10, card: 0.48, trunk: 0.04, block: 0.95 },
];

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = len(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function rng(seed) {
  let s = seed >>> 0;
  return (a = 0, b = 1) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return a + (b - a) * (((t ^ (t >>> 14)) >>> 0) / 4294967296);
  };
}

/** A curve from p0 to p2 pulled toward p1, roughened so no limb is a clean arc. */
function curve(p0, p1, p2, n, gnarl, rand) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t, g = gnarl * Math.sin(Math.PI * t);
    out.push([0, 1, 2].map((k) => u * u * p0[k] + 2 * u * t * p1[k] + t * t * p2[k] + rand(-g, g)));
  }
  return out;
}

class Buffer {
  position = []; normal = []; uv = []; a = []; index = [];

  vertex(p, n, u, v, w, phase, flutter, ao) {
    this.position.push(p[0], p[1], p[2]); this.normal.push(n[0], n[1], n[2]); this.uv.push(u, v); this.a.push(w, phase, flutter, ao);
    return this.position.length / 3 - 1;
  }

  /** A tube along a path. r0 to r1 in radius; weight(p) says how far the wind moves a point. */
  tube(path, r0, r1, sides, weight, phase, ao, flare = 0) {
    const around = Math.max(1, Math.round((r0 * 6.28) / 1.1)), rings = [];
    let side = null, run = 0;
    for (let i = 0; i < path.length; i++) {
      const t = i / (path.length - 1), p = path[i];
      const d = unit(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]));
      side = side ? unit(add(side, d, -(side[0] * d[0] + side[1] * d[1] + side[2] * d[2]))) : unit(cross(d, Math.abs(d[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0]));
      const other = cross(d, side);
      if (i) run += len(sub(p, path[i - 1]));
      const ring = [];
      for (let j = 0; j <= sides; j++) {
        const q = (j / sides) * Math.PI * 2, n = add([side[0] * Math.cos(q), side[1] * Math.cos(q), side[2] * Math.cos(q)], other, Math.sin(q));
        // roots swell unevenly out of the ground
        const swell = flare ? 1 + flare * Math.exp(-Math.max(0, p[1]) / 0.35) * (0.6 + 0.4 * Math.sin(q * 5 + 1.7)) : 1;
        const r = (r0 + (r1 - r0) * t) * swell;
        ring.push(this.vertex(add(p, n, r), n, (j / sides) * around, run / 1.2, weight(p), phase, 0, ao(p)));
      }
      rings.push(ring);
    }
    for (let i = 1; i < rings.length; i++) for (let j = 0; j < sides; j++) {
      const a = rings[i - 1][j], b = rings[i - 1][j + 1], c = rings[i][j], d = rings[i][j + 1];
      this.index.push(a, b, c, b, d, c);
    }
  }

  /** A leaf sprig: stalk at `base`, reaching `size` along `up`. Folded a little down the middle when `fold` is set. */
  card(base, up, side, size, tile, normalAt, weight, phase, aoAt, fold) {
    const face = unit(cross(side, up)), columns = fold ? 3 : 2, first = this.position.length / 3;
    for (let r = 0; r < 2; r++) for (let c = 0; c < columns; c++) {
      const u = c / (columns - 1);
      let p = add(add(base, up, r * size), side, (u - 0.5) * size);
      if (fold && c !== 1) p = add(p, face, -0.16 * size);
      // half a texel inside its tile so neighbors never bleed in
      this.vertex(p, normalAt(p), (tile[0] + 0.004 + u * 0.992) / 2, (tile[1] + 0.996 - r * 0.992) / 2, weight(p), phase, 0.35 + 0.65 * r, aoAt(p));
    }
    for (let c = 0; c < columns - 1; c++) {
      const a = first + c, b = a + 1, d = a + columns, e = d + 1;
      this.index.push(a, b, d, b, e, d);
    }
  }

  done() {
    return {
      position: new Float32Array(this.position), normal: new Float32Array(this.normal), uv: new Float32Array(this.uv), a: new Float32Array(this.a),
      index: this.position.length / 3 > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index),
    };
  }
}

/** Decides where the wood and the clumps of one tree go. Both levels of detail are built from this one plan. */
function plan(s) {
  const rand = rng(s.seed), limbs = [], clumps = [];
  const cedar = s.leaf === 'cedar', brush = s.leaf === 'brush';

  if (cedar) {
    const top = s.height - 0.25;
    limbs.push({ path: curve([0, -0.4, 0], [rand(-0.2, 0.2), top * 0.5, rand(-0.2, 0.2)], [rand(-0.15, 0.15), top, rand(-0.15, 0.15)], 9, 0.05, rand), r0: s.trunk, r1: 0.02, level: 0 });
    // wide skirt at the ground, ragged spire on top, clumps wound round in a spiral so no side is bare
    for (let i = 0; i < s.clumps; i++) {
      const h = Math.pow((i + rand(0, 1)) / s.clumps, 1.12), y = 0.25 + h * (s.height - 0.55);
      const q = i * 2.39996 + rand(-0.4, 0.4), ragged = 1 + 0.45 * Math.sin(q * 2 + h * 9 + s.seed) * Math.sin(h * 17 + q) + (i % 7 === 5 ? 0.45 : 0);
      const reach = s.rx * Math.pow(1 - h, 0.55) * (0.5 + 0.5 * smooth(0, 0.22, h)) * rand(0.55, 1.05) * ragged;
      const c = [Math.cos(q) * reach * 0.82, y, Math.sin(q) * reach * 0.82];
      clumps.push({ c, r: s.cr * (1 - h * 0.45) * rand(0.8, 1.2), from: [0, Math.max(0.1, y - 0.55), 0] });
      if (i % 3 === 0) limbs.push({ path: curve([0, y - 0.5, 0], [c[0] * 0.5, y - 0.35, c[2] * 0.5], c, 3, 0.04, rand), r0: 0.035, r1: 0.008, level: 2 });
    }
    // red cedars rarely keep a single point: two or three lesser spires stand off the main one
    for (let j = 0; j < 3; j++) {
      const q = j * 2.1 + s.seed, x = Math.cos(q) * s.rx * 0.55, z = Math.sin(q) * s.rx * 0.55, top = s.height * rand(0.55, 0.82);
      limbs.push({ path: curve([0, top * 0.25, 0], [x, top * 0.45, z], [x * 1.1, top, z * 1.1], 5, 0.05, rand), r0: 0.06, r1: 0.008, level: 1 });
      for (let i = 0; i < 9; i++) { const h = i / 9; clumps.push({ c: [x * (0.85 + 0.25 * h) + rand(-0.15, 0.15), top * (0.55 + 0.45 * h), z * (0.85 + 0.25 * h) + rand(-0.15, 0.15)], r: s.cr * (1 - h * 0.6) }); }
    }
    return { rand, limbs, clumps };
  }

  const cy = brush ? s.height * 0.5 : s.cy, ry = brush ? s.height * 0.52 : s.ry, low = brush ? -0.8 : s.low;
  // clumps fill a lumpy shell; each new one takes the emptiest of several spots so gaps stay even
  for (let i = 0; i < s.clumps; i++) {
    let best = null, room = -1;
    for (let k = 0; k < 7; k++) {
      const y = rand(low, 1), q = rand(0, 6.2832), flat = Math.sqrt(1 - y * y);
      const lump = 0.86 + 0.2 * Math.sin(q * 3 + s.seed) * Math.sin(y * 4 + q) + rand(-0.06, 0.08);
      const reach = lump * (i % 4 === 3 ? rand(0.35, 0.65) : rand(0.76, 0.98));
      const p = [Math.cos(q) * flat * s.rx * reach, cy + y * ry * reach, Math.sin(q) * flat * s.rx * reach];
      let near = 1e9;
      for (const o of clumps) near = Math.min(near, len(sub(p, o.c)));
      if (near > room) { room = near; best = p; }
    }
    clumps.push({ c: best, r: s.cr * rand(0.72, 1.18) });
  }

  if (!brush) for (const k of clumps) { const floor = 2.5 + k.r; if (k.c[1] < floor) k.c[1] = floor + (k.c[1] - floor) * 0.12; } // grazed clean as high as cattle and horses reach

  if (brush) {
    for (const k of clumps) {
      const foot = [rand(-0.15, 0.15), -0.15, rand(-0.15, 0.15)];
      limbs.push({ path: curve(foot, [k.c[0] * 0.35, k.c[1] * 0.85, k.c[2] * 0.35], k.c, 4, 0.03, rand), r0: s.trunk * rand(0.6, 1), r1: 0.006, level: 1 });
      k.from = foot;
    }
    return { rand, limbs, clumps };
  }

  const fork = [rand(-0.15, 0.15), s.fork, rand(-0.15, 0.15)];
  limbs.push({ path: curve([0, -0.5, 0], [rand(-0.2, 0.2), s.fork * 0.45, rand(-0.2, 0.2)], add(fork, [0, 0.25, 0]), 7, 0.035, rand), r0: s.trunk, r1: s.trunk * 0.8, level: 0, flare: 0.55 });

  // heavy limbs, one per sector round the trunk and a leader up the middle
  const heavy = [];
  for (let i = 0; i <= s.limbs; i++) {
    const q = (i / s.limbs) * 6.2832 + rand(-0.35, 0.35) + s.seed;
    heavy.push({ dir: i === s.limbs ? [0, 1, 0] : unit([Math.cos(q), s.sag > 0.5 ? 0.32 : 0.85, Math.sin(q)]), own: [] });
  }
  for (const k of clumps) {
    const d = unit(sub(k.c, fork));
    let best = heavy[0], most = -2;
    for (const h of heavy) { const m = d[0] * h.dir[0] + d[1] * h.dir[1] + d[2] * h.dir[2]; if (m > most) { most = m; best = h; } }
    best.own.push(k);
  }
  for (const h of heavy) {
    if (!h.own.length) continue;
    const mid = h.own.reduce((m, k) => add(m, k.c, 1 / h.own.length), [0, 0, 0]);
    const end = add(fork, sub(mid, fork), 0.95);
    const upright = h.dir[1] > 0.95;
    // live oak limbs run out low, dip under their own weight, then turn up
    const bend = upright ? add(fork, [rand(-0.5, 0.5), (end[1] - fork[1]) * 0.5, rand(-0.5, 0.5)])
      : [fork[0] + (end[0] - fork[0]) * 0.6, fork[1] + (end[1] - fork[1]) * (s.sag > 0.5 ? 0.12 : 0.3) + rand(-0.2, 0.3) * s.sag, fork[2] + (end[2] - fork[2]) * 0.6];
    const r0 = s.trunk * Math.min(0.72, 0.28 + Math.sqrt(h.own.length / s.clumps));
    const leave = [fork[0], fork[1] - rand(0.05, 0.75), fork[2]];
    const path = curve(upright ? add(fork, [0, -0.25, 0]) : leave, bend, end, 9, 0.12 + 0.1 * s.sag, rand);
    if (s.leaf === 'oak') for (let i = 4; i < 9; i += 2) clumps.push({ c: add([path[i][0], Math.max(path[i][1], 2.9), path[i][2]], [rand(-0.6, 0.6), rand(0.5, 1.1), rand(-0.6, 0.6)]), r: s.cr * 0.8 });
    // nothing heavy sags to where a horse walks: past the trunk the limbs stay over his head
    for (const q of path) q[1] = Math.max(q[1], Math.min(2.75, s.fork + Math.hypot(q[0], q[2]) * 1.1));
    limbs.push({ path, r0, r1: 0.05, level: 1 });
    for (const k of h.own) {
      // branch off where the limb is nearest and still below the clump
      let at = 3, cost = 1e9;
      for (let i = 2; i < path.length - 1; i++) { const c = len(sub(k.c, path[i])) + Math.max(0, path[i][1] - k.c[1]) * 0.8; if (c < cost) { cost = c; at = i; } }
      const from = path[at], half = add(from, sub(k.c, from), 0.5);
      k.from = from;
      const r = Math.min((r0 + (0.05 - r0) * (at / (path.length - 1))) * 0.7, 0.11);
      limbs.push({ path: curve(from, add(half, [rand(-0.4, 0.4), rand(-0.1, 0.55), rand(-0.4, 0.4)]), k.c, 5, 0.09, rand), r0: r, r1: 0.014, level: 2 });
    }
  }
  return { rand, limbs, clumps };
}

/** Builds one level. detail 0 is close up, 1 is the middle distance. thin (0 to 1) drops cards and grows the rest. */
function build(s, p, detail, thin) {
  const out = new Buffer(), rand = rng(s.seed + 1000 + detail);
  const cedar = s.leaf === 'cedar', brush = s.leaf === 'brush', H = s.height, tile = TILE[s.leaf];
  const cy = cedar ? H * 0.45 : brush ? H * 0.4 : s.cy, ry = cedar ? H * 0.55 : brush ? H * 0.6 : s.ry;
  const weight = (q) => clamp01(Math.pow(clamp01(q[1] / H), 1.4) * 0.75 + (Math.hypot(q[0], q[2]) / s.rx) * (cedar ? 0.15 : 0.4) * clamp01(q[1] / H * 2));
  // how deep in the crown a point is, 0 at the heart and 1 at the skin
  const depth = (q) => {
    if (cedar) return Math.hypot(q[0], q[2]) / (s.rx * Math.max(0.18, Math.pow(1 - clamp01(q[1] / H), 0.62)));
    return Math.hypot(q[0] / s.rx, (q[1] - cy) / ry, q[2] / s.rx);
  };
  const woodShade = (q) => (cedar ? 0.55 : q[1] < 0.3 ? 0.6 + q[1] : 1 - 0.55 * smooth(cy - ry * 0.9, cy, q[1]));

  p.limbs.forEach((l, i) => {
    if (detail && l.level === 2 && (cedar || i % 2)) return;
    const sides = l.level === 0 ? (detail ? 6 : 11) : l.level === 1 ? (detail ? 4 : 7) : detail ? 3 : 4;
    const path = detail ? l.path.filter((_, k) => k % 2 === 0 || k === l.path.length - 1) : l.path;
    out.tube(path, l.r0, l.r1, sides, weight, (i * 1.7) % 6.28, woodShade, l.flare ?? 0);
  });

  const every = detail ? (brush ? 3 : 4) : 1;
  p.clumps.forEach((k, ci) => {
    const n = Math.max(2, Math.round((k.r / s.cr) * s.cards * (1 - thin) / every)), size = s.card * Math.sqrt(every) * (1 + thin * 0.6);
    const phase = (ci * 2.4) % 6.28, tone = rand(0.82, 1.06);
    for (let i = 0; i < n; i++) {
      let v;
      do v = [rand(-1, 1), rand(-1, 1), rand(-1, 1)]; while (len(v) > 1);
      const off = [v[0] * k.r, v[1] * k.r * 0.62, v[2] * k.r], at = add(k.c, off);
      const away = unit([at[0], cedar ? 0 : (at[1] - cy) * 1.2, at[2]]);
      const up = unit(add(add(unit(off), away, 0.6), [rand(-0.6, 0.6), cedar ? rand(0.2, 1.1) : rand(-0.5, 0.7), rand(-0.6, 0.6)]));
      const side = unit(cross(up, unit([rand(-1, 1), rand(-1, 1), rand(-1, 1)])));
      // normals lean out of the crown and out of the clump, so light models masses and not cards
      const normalAt = (q) => unit(add(add(cedar ? unit([q[0], s.rx * 0.45, q[2]]) : unit([q[0] / s.rx, (q[1] - cy) / ry, q[2] / s.rx]), unit(sub(q, k.c)), 0.55), [0, 0.25, 0]));
      const aoAt = (q) => tone * (0.46 + 0.54 * smooth(0.4, 1.02, depth(q))) * (0.78 + 0.22 * smooth(-0.9, 0.5, (q[1] - k.c[1]) / k.r));
      out.card(add(at, up, -size * 0.45), up, side, size, tile, normalAt, weight, phase + rand(-0.5, 0.5), aoAt, !detail);
    }
  });
  return out.done();
}

/** One individual, both mesh levels. thin trades leaf cards for larger ones on small machines. */
export function grow(s, thin = 0) {
  const p = plan(s), near = build(s, p, 0, thin), mid = build(s, p, 1, thin);
  return { near, mid };
}
