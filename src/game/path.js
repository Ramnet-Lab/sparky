/** Keeps Sparky out of walls, fences and trunks. Like a real horse he looks ahead, bends round what he can, and pulls up at what he cannot. */
import { origin } from '../world/space.js';

const NONE = [], CHEST = 0.55; // CHEST: how far it is ahead of his middle
const HALF = 0.42; // half his width and a little air
/** Meters he needs to stop from speed v, with some to spare (his hooves only brake while they bear), and the speed that can be stopped in d. */
const halt = (v) => 0.45 * v + (v * v) / (1.8 + 0.145 * v);
const safe = (d) => { const k = 0.81 - 0.145 * d; return (Math.sqrt(k * k + 7.67 * d) - k) / 2.13; };
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Path {
  constructor(boxes, trees) { this.boxes = boxes; this.trees = trees; this.trunks = []; this.close = []; }

  /** Meters he can go from (x, z) along a heading before something is in the way, up to `far`. */
  clear(x, z, heading, far, trunks = this.trunks) {
    const sx = Math.sin(heading), sz = Math.cos(heading);
    let best = far;
    for (const t of trunks) {
      const dx = t.x - x, dz = t.z - z, along = dx * sx + dz * sz, side = Math.abs(dx * sz - dz * sx), r = t.r + HALF;
      if (side < r && along > 0) best = Math.min(best, along - Math.sqrt(r * r - side * side));
    }
    for (const b of this.close) { // a ray against the box grown by half his width
      const ox = x - b.x, oz = z - b.z;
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

  /** Bends a wish to what is possible. Returns [speed, course]. */
  guide(stride, speed, course) {
    const { x, z } = stride.place, far = 3 + stride.speed * 1.5, long = Math.max(far, halt(stride.speed) + 2), wx = x + origin.x, wz = z + origin.z;
    this.trees.blockers(x, z, far + 6, this.trunks);
    this.close.length = 0;
    if (Math.hypot(wx, wz) < long + 150) for (const b of this.boxes) {
      const bx = b.x - origin.x, bz = b.z - origin.z;
      if (Math.abs(bx - x) < long + b.hx + 3 && Math.abs(bz - z) < long + b.hz + 3) this.close.push({ x: bx, z: bz, hx: b.hx, hz: b.hz });
    }
    if (!speed || course === null || (!this.trunks.length && !this.close.length)) return [speed, course];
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
    return [most < Math.min(speed, 0.5) ? 0 : Math.min(speed, most), pick];
  }
}
