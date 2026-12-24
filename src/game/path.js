/** Keeps Sparky (and Cuervo) out of walls, fences and trunks. Like a real horse he looks ahead, bends round what he can, and pulls up at what he cannot. */
import { origin } from '../world/space.js';

const NONE = [], CHEST = 0.55; // CHEST: how far it is ahead of his middle
const NOSE = 1.25, REAR = 0.95, BODY = 0.33; // his length ahead of and behind his middle, and half his width
const HALF = 0.42; // half his width and a little air
/** Meters he needs to stop from speed v, with some to spare (his hooves only brake while they bear), and the speed that can be stopped in d. */
const halt = (v) => 0.45 * v + (v * v) / (1.8 + 0.145 * v);
const safe = (d) => { const k = 0.81 - 0.145 * d; return (Math.sqrt(k * k + 7.67 * d) - k) / 2.13; };
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Path {
  /** half: half the animal's width and a little air. */
  constructor(boxes, trees, half = HALF) {
    this.boxes = boxes; this.trees = trees; this.half = half; this.trunks = []; this.close = [];
    this.bold = false; this.crash = null; this.point = { x: 0, z: 0 }; // ridden, he goes where he is put, and rails can break
  }

  /** Gathers what stands near (x, z): trunks within r, walls and rails within `long`. */
  around(x, z, r, long = r) {
    this.trees.blockers(x, z, r, this.trunks);
    this.close.length = 0;
    if (Math.hypot(x + origin.x, z + origin.z) < long + 150) for (const b of this.boxes) {
      const bx = b.x - origin.x, bz = b.z - origin.z;
      if (Math.abs(bx - x) < long + b.hx + 3 && Math.abs(bz - z) < long + b.hz + 3) this.close.push({ x: bx, z: bz, hx: b.hx, hz: b.hz, rail: b.rail, box: b });
    }
  }

  /** Meters he can go from (x, z) along a heading before something is in the way, up to `far`. */
  clear(x, z, heading, far, trunks = this.trunks) {
    const sx = Math.sin(heading), sz = Math.cos(heading), HALF = this.half;
    let best = far;
    for (const t of trunks) {
      const dx = t.x - x, dz = t.z - z, along = dx * sx + dz * sz, side = Math.abs(dx * sz - dz * sx), r = t.r + HALF;
      if (side < r && along > 0) best = Math.min(best, along - Math.sqrt(r * r - side * side));
    }
    for (const b of this.close) { // a ray against the box grown by half his width
      if (b.rail && this.reckless) continue;
      const ox = x - b.x, oz = z - b.z;
      if (Math.abs(ox) < b.hx && Math.abs(oz) < b.hz) { // in the middle of it: the only way is out by the nearest face
        if ((b.hx - Math.abs(ox) < b.hz - Math.abs(oz) ? sx * Math.sign(ox || 1) : sz * Math.sign(oz || 1)) < 0.2) best = 0;
        continue;
      }
      if (Math.abs(ox) < b.hx + HALF && Math.abs(oz) < b.hz + HALF) { // already brushing it (his chest swings in when he turns on the spot): any way that does not bring him nearer is open
        const dx = ox - Math.max(-b.hx, Math.min(b.hx, ox)), dz = oz - Math.max(-b.hz, Math.min(b.hz, oz));
        if (dx * sx + dz * sz < 0) best = 0;
        continue;
      }
      let lo = 0, hi = best, out = false;
      for (const [p, s, c, h] of [[x, sx, b.x, b.hx + HALF], [z, sz, b.z, b.hz + HALF]]) {
        if (Math.abs(s) < 1e-6) { if (Math.abs(p - c) > h) out = true; continue; }
        const a = (c - h - p) / s, d = (c + h - p) / s;
        lo = Math.max(lo, Math.min(a, d)); hi = Math.min(hi, Math.max(a, d));
      }
      if (!out && lo <= hi && hi > 0) best = Math.min(best, lo);
    }
    return Math.max(0, best);
  }

  /**
   * What stands in the way is solid. His whole length, nose to rump, is kept out of trunks, brush, walls and rails: where he would touch,
   * he is turned and moved aside as a body of his length would be, with his hooves left where they stand. Returns how hard he is stopped, 0..1.
   */
  keep(stride) {
    const p = stride.place, was = (this.free ??= { x: p.x, z: p.z, yaw: stride.yaw, ox: origin.x, oz: origin.z });
    if (Math.hypot(p.x - was.x - was.ox + origin.x, p.z - was.z - was.oz + origin.z) > 2) Object.assign(was, { x: p.x, z: p.z, yaw: stride.yaw, ox: origin.x, oz: origin.z }); // set down somewhere new
    let stop = 0, deep = 0;
    for (let k = 0; k < 6; k++) {
      deep = 0;
      const sx = Math.sin(stride.yaw), sz = Math.cos(stride.yaw);
      const meet = (cx, cz, a, r) => { // a point of his spine `a` ahead of his middle, and the nearest solid point
        const x = p.x + sx * a - cx, z = p.z + sz * a - cz, d = Math.hypot(x, z), in_ = r - d;
        if (in_ <= 0) return;
        deep = Math.max(deep, in_);
        const nx = d > 1e-4 ? x / d : -sx, nz = d > 1e-4 ? z / d : -sz, arm = a * (sz * nx - sx * nz), l = in_ / (1 + (arm * arm) / 0.55);
        p.x += nx * l; p.z += nz * l; stride.yaw += Math.max(-0.03, Math.min(0.03, (arm / 0.55) * l));
        stop = Math.max(stop, -(nx * sx + nz * sz) * (stride.way ?? 1));
      };
      for (const t of this.trunks) {
        const a = Math.max(-REAR, Math.min(NOSE, (t.x - p.x) * sx + (t.z - p.z) * sz));
        meet(t.x, t.z, a, t.r + (a > 0.8 ? 0.2 : BODY));
      }
      for (const b of this.close) for (let i = 0; i <= 6; i++) {
        const a = -REAR + (NOSE + REAR) * i / 6, x = p.x + sx * a, z = p.z + sz * a, r = a > 0.8 ? 0.2 : BODY;
        const cx = Math.max(b.x - b.hx, Math.min(b.x + b.hx, x)), cz = Math.max(b.z - b.hz, Math.min(b.z + b.hz, z));
        if (b.rail && (b.rail.down || Math.hypot(x - cx, z - cz) < r && this.meetRail(b, stride, a, cx, cz))) continue;
        meet(cx, cz, a, r);
      }
      if (deep < 0.002) break;
    }
    if (deep > 0.03) { p.x = was.x + was.ox - origin.x; p.z = was.z + was.oz - origin.z; stride.yaw = was.yaw; stop = 1; } // wedged between two: he does not go in
    else Object.assign(was, { x: p.x, z: p.z, yaw: stride.yaw, ox: origin.x, oz: origin.z });
    if (stop > 0) { stride.speed *= 1 - 0.9 * stop; stride.turning *= 0.6; }
    return stop;
  }

  /** He has reached a rail `a` meters ahead of his middle. True if it is not in his way: cleared in the air, or gone. */
  meetRail(b, stride, a, x, z) {
    const clear = stride.under?.(a), over = clear !== undefined && clear >= 0.35;
    if (this.bold && this.crash && !(clear >= 1) && stride.way > 0) {
      this.point.x = x; this.point.z = z;
      if (this.crash(b.box, stride, this.point, over ? clear : 0)) return true;
    }
    return over;
  }

  /** Meters from (x, z) along a heading to the nearest standing rail, or Infinity. */
  rail(x, z, heading, far = 14) {
    const sx = Math.sin(heading), sz = Math.cos(heading), air = 0.2;
    let best = Infinity;
    for (const b of this.close) {
      if (!b.rail || b.rail.down) continue;
      let lo = 0, hi = far;
      for (const [p, s, c, h] of [[x, sx, b.x, b.hx + air], [z, sz, b.z, b.hz + air]]) {
        if (Math.abs(s) < 1e-6) { if (Math.abs(p - c) > h) hi = -1; continue; }
        const a = (c - h - p) / s, d = (c + h - p) / s;
        lo = Math.max(lo, Math.min(a, d)); hi = Math.min(hi, Math.max(a, d));
      }
      if (lo <= hi) best = Math.min(best, (lo + hi) / 2);
    }
    return best;
  }

  /**
   * Keeps a small animal out of what is solid. at: his place, moved. was: where he stood free last (null at first). sizes: [along him, how thick] of the round parts he is made of.
   * He is taken there in short steps, so he cannot jump through a thin door however fast he runs. Returns how hard he was stopped, 0..1.
   */
  hold(at, yaw, sizes, was) {
    const sx = Math.sin(yaw), sz = Math.cos(yaw), tx = at.x - was.x, tz = at.z - was.z, far = Math.hypot(tx, tz), n = far > 3 ? 1 : Math.max(1, Math.ceil(far / 0.1));
    if (far > 3) { was.x = at.x; was.z = at.z; } // set down somewhere new
    let x = was.x, z = was.z, stop = 0;
    for (let i = 0; i < n; i++) {
      const fx = x, fz = z; let deep = 0;
      if (far <= 3) { x += tx / n; z += tz / n; }
      for (let k = 0; k < 5; k++) {
        deep = 0;
        const meet = (dx, dz, d, r) => { if (d >= r) return; const l = r - d; deep = Math.max(deep, l); if (d < 1e-5) return; x += dx / d * l; z += dz / d * l; if (far > 1e-5) stop = Math.max(stop, -(dx * tx + dz * tz) / d / far); };
        for (const [a, r] of sizes) {
          for (const t of this.trunks) { const dx = x + sx * a - t.x, dz = z + sz * a - t.z; meet(dx, dz, Math.hypot(dx, dz), t.r + r); }
          for (const b of this.close) {
            if (b.rail && (b.rail.down || this.reckless)) continue;
            const px = x + sx * a - b.x, pz = z + sz * a - b.z, ex = b.hx - Math.abs(px), ez = b.hz - Math.abs(pz);
            if (ex > 0 && ez > 0) { if (ex < ez) x += (px < 0 ? -1 : 1) * (ex + r); else z += (pz < 0 ? -1 : 1) * (ez + r); deep = Math.max(deep, r); continue; }
            const dx = px - Math.max(-b.hx, Math.min(b.hx, px)), dz = pz - Math.max(-b.hz, Math.min(b.hz, pz)); meet(dx, dz, Math.hypot(dx, dz), r);
          }
        }
        if (deep < 0.002) break;
      }
      if (deep > 0.04 && far <= 3) { x = fx; z = fz; stop = 1; break; } // wedged between two: he does not go in
    }
    was.x = at.x = x; was.z = at.z = z;
    return stop;
  }

  /** Is a spot free of walls and trunks, with `r` to spare? Asks what around() gathered. */
  open(x, z, r) { return !this.trunks.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r) && !this.close.some((b) => Math.hypot(Math.max(0, Math.abs(x - b.x) - b.hx), Math.max(0, Math.abs(z - b.z) - b.hz)) < r); }

  /** Backing up: he goes no farther than there is room behind him, and lines his rump up with the way out (a stall door, a gap). Returns [speed, course]. */
  behind(stride, speed, course) {
    const { x, z } = stride.place, far = REAR + 3, need = REAR + 2.2; this.around(x, z, 6);
    const back = (h) => this.clear(x, z, h + Math.PI, far);
    let pick = course ?? stride.yaw, room = back(pick);
    if (room < need) for (let i = 1, from = pick; i <= 6 && room < need; i++) for (const side of [1, -1]) { const h = from + side * i * 0.12, r = back(h); if (r > room + 0.3) { room = r; pick = h; } }
    return [Math.min(speed, Math.sqrt(2 * 0.7 * Math.max(0, back(stride.yaw) - REAR - 0.1))), pick];
  }

  /** Bends a wish to what is possible. Returns [speed, course]. */
  guide(stride, speed, course) {
    const { x, z } = stride.place, far = 3 + stride.speed * 1.5, long = Math.max(far, halt(stride.speed) + 2);
    this.around(x, z, far + 6, long);
    this.reckless = this.bold; // ridden, rails do not turn or slow him ahead of time
    if (!speed || course === null || (!this.trunks.length && !this.close.length)) { this.reckless = false; return [speed, course]; }
    // of the headings near the one asked for, the first that is open
    const open = (h, d, trunks) => Math.max(0, this.clear(x, z, h, d + CHEST, trunks) - CHEST); // from his middle, so a thin rail cannot slip in behind his chest as he turns
    const need = Math.min(far, 1.6 + stride.speed * 0.9);
    let pick = course, room = open(course, far);
    for (let i = 1; i <= 7 && room < need; i++) for (const side of near(course - stride.yaw) >= 0 ? [1, -1] : [-1, 1]) {
      const h = course + side * i * 0.17, r = open(h, far);
      if (r > room + 0.4) { room = r; pick = h; }
      if (room >= need) break;
    }
    // never faster than he can stop in the room straight ahead of him; a trunk he can also step round
    const ahead = open(stride.yaw, far) - 0.75, wall = this.close.length ? open(stride.yaw, long, NONE) - 0.75 : long;
    let most = ahead >= far - 0.8 ? speed : ahead <= 0 ? 0 : Math.sqrt(2 * 2.6 * ahead);
    if (wall < long - 0.8) most = Math.min(most, wall <= 0 ? 0 : safe(wall));
    this.reckless = false;
    return [most < Math.min(speed, 0.5) ? 0 : Math.min(speed, most), pick];
  }
}
