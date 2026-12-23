/** Keeps Sparky out of walls, fences and trunks. Like a real horse he looks ahead, bends round what he can, and pulls up at what he cannot. */
import { origin } from '../world/space.js';

const HALF = 0.42; // half his width and a little air
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Path {
  constructor(boxes, trees) { this.boxes = boxes; this.trees = trees; this.trunks = []; this.close = []; }

  /** Meters he can go from (x, z) along a heading before something is in the way, up to `far`. */
  clear(x, z, heading, far) {
    const sx = Math.sin(heading), sz = Math.cos(heading);
    let best = far;
    for (const t of this.trunks) {
      const dx = t.x - x, dz = t.z - z, along = dx * sx + dz * sz, side = Math.abs(dx * sz - dz * sx), r = t.r + HALF;
      if (side < r && along > 0) best = Math.min(best, along - Math.sqrt(r * r - side * side));
    }
    for (const b of this.close) { // a ray against the box grown by half his width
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
    const { x, z } = stride.place, far = 3 + stride.speed * 1.5, wx = x + origin.x, wz = z + origin.z;
    this.trees.blockers(x, z, far + 6, this.trunks);
    this.close.length = 0;
    if (Math.hypot(wx, wz) < far + 60) for (const b of this.boxes) {
      const bx = b.x - origin.x, bz = b.z - origin.z;
      if (Math.abs(bx - x) < far + b.hx + 3 && Math.abs(bz - z) < far + b.hz + 3) this.close.push({ x: bx, z: bz, hx: b.hx, hz: b.hz });
    }
    if (!speed || course === null || (!this.trunks.length && !this.close.length)) return [speed, course];
    // of the headings near the one asked for, the first that is open
    const px = x + Math.sin(stride.yaw) * 0.55, pz = z + Math.cos(stride.yaw) * 0.55; // from his chest
    const need = Math.min(far, 1.6 + stride.speed * 0.9);
    let pick = course, room = this.clear(px, pz, course, far);
    for (let i = 1; i <= 7 && room < need; i++) for (const side of near(course - stride.yaw) >= 0 ? [1, -1] : [-1, 1]) {
      const h = course + side * i * 0.17, r = this.clear(px, pz, h, far);
      if (r > room + 0.4) { room = r; pick = h; }
      if (room >= need) break;
    }
    // never faster than he can stop in the room straight ahead of him
    const ahead = this.clear(px, pz, stride.yaw, far) - 0.75, most = ahead <= 0 ? 0 : Math.sqrt(2 * 2.6 * ahead);
    return [ahead >= far - 0.8 ? speed : Math.min(speed, most < 0.5 ? 0 : most), pick];
  }
}
