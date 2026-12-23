/** Sparky's own mind, for automatic mode: he wanders, runs for the joy of it, eats, drinks, and goes to see the wild ones. */
import { MathUtils } from 'three/webgpu';
import { bare, edge, pond, pondsNear, shore, water, woods } from '../world/height.js';
import { origin } from '../world/space.js';
import { thick } from '../world/water.js';

const { clamp } = MathUtils, rand = (a, b) => a + Math.random() * (b - a), near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const PACES = [['amble', 1.5, 0.42, 14, 30], ['trot', 3.7, 0.26, 10, 22], ['lope', 6.4, 0.18, 9, 18], ['run', 11.5, 0.14, 7, 13]]; // speed, share of the time, how long

export class Will {
  /** `clear(x, z, heading, far)`: open meters from a scene point along a heading. */
  constructor({ stride, habits, herd, clear }) {
    Object.assign(this, { stride, habits, herd, clear });
    this.hunger = rand(0.45, 0.7); this.thirst = rand(0.35, 0.65); this.lonely = rand(0.2, 0.5); this.puff = 0;
    this.on = false; this.doing = 'roam'; this.t = 0; this.long = 8; this.speed = 1.5; this.course = 0; this.stuck = 0;
    this.goal = null; // in world meters
    this.wish = [0, null];
  }

  /** He takes himself in hand again. */
  start() { if (this.on) return; this.on = true; this.course = this.stride.yaw; this.begin('roam', 7); this.speed = 1.6; }
  stop() { if (!this.on) return; this.on = false; this.stride.graze = 0; this.stride.glance = 0; this.habits.set('none'); this.habits.wet = false; this.habits.point = null; this.goal = null; }

  begin(doing, long = 10) { this.doing = doing; this.t = 0; this.long = long; this.part = 0; this.stuck = 0; if (doing !== 'graze' && doing !== 'drink') { this.stride.graze = 0; this.habits.set('none'); this.habits.wet = false; } }

  /** Needs grow whether or not he is being ridden. */
  live(dt) {
    const v = this.stride.speed;
    this.hunger = Math.min(1, this.hunger + dt * (0.0026 + v * 0.0003)); this.thirst = Math.min(1, this.thirst + dt * (0.0008 + v * 0.0002)); this.lonely = Math.min(1, this.lonely + dt * 0.0014);
    this.puff = clamp(this.puff + dt * (v > 5 ? (v - 4) * 0.008 : -0.035), 0, 1);
  }

  /** Returns [speed, course] for this moment. */
  update(dt) {
    const s = this.stride, x = s.place.x + origin.x, z = s.place.z + origin.z, h = this.habits;
    this.t += dt;
    this[this.doing](dt, x, z, s, h);
    // whatever he is up to, he goes round ponds, not through them
    let [speed, course] = this.wish;
    if (speed && this.doing !== 'drink') course = this.skirt(x, z, course, 6 + s.speed * 3);
    // a wall, a fence or a thicket has him: pick another way
    if (speed > 0.5 && s.speed < 0.25) {
      if (Math.abs(near(course - s.yaw)) < 0.5) this.stuck += dt; // still turning is not stuck
      if (this.stuck > 1.6) { this.course = this.open(s); this.begin('roam', 12); this.look = 8; this.speed = 1.6; return [this.speed, this.course]; }
    } else this.stuck = Math.max(0, this.stuck - dt);
    return [speed, course];
  }

  /** The heading with the most open ground, and of those the one that takes least turning. */
  open(s) {
    let best = s.yaw + Math.PI, most = -1;
    for (let i = -8; i < 8; i++) { const c = s.yaw + i * Math.PI / 8, k = Math.min(this.clear(s.place.x, s.place.z, c, 12), soaked(s.place.x + origin.x + Math.sin(c) * 5, s.place.z + origin.z + Math.cos(c) * 5) ? 2 : 12) - Math.abs(i) * 0.15; if (k > most) { most = k; best = c; } }
    return best;
  }

  skirt(x, z, course, far) {
    for (let i = 0; i <= 8; i++) for (const side of i ? [1, -1] : [1]) {
      const c = course + side * i * 0.22 * (this.lean ?? 1);
      let dry = true;
      for (let d = 2; d <= far && dry; d += 2) if (soaked(x + Math.sin(c) * d, z + Math.cos(c) * d)) dry = false;
      if (dry) { if (i) this.lean = side * (this.lean ?? 1); else this.lean = 1; return c; }
    }
    return course;
  }

  go(speed, course) { this.wish[0] = speed; this.wish[1] = course; }

  roam(dt, x, z, s, h) {
    // an easy, wandering line; open country draws him, woods and steep ground do not
    this.course += (Math.sin(this.t * 0.23 + x * 0.01) * 0.10 + Math.sin(this.t * 0.61) * 0.05) * dt;
    if (!(this.look > this.t)) {
      this.look = this.t + 1;
      const worth = (c) => { let k = 0; for (const d of [14, 34, 60]) k += woods(x + Math.sin(c) * d, z + Math.cos(c) * d); return k + Math.abs(near(c - s.yaw)) * 0.12; };
      const home = Math.hypot(x, z) < 60 ? near(Math.atan2(x, z) - this.course) * 0.2 : 0;
      let best = this.course + home, low = worth(best) - 0.12;
      for (const o of [-0.5, 0.5, -1, 1, -1.6, 1.6]) { const k = worth(this.course + o); if (k < low) { low = k; best = this.course + o; } }
      this.course += near(best - this.course) * 0.5;
    }
    this.go(this.speed, this.course);
    h.point = null;
    if (this.t > this.long) this.next(x, z, s);
  }

  next(x, z, s) {
    const band = this.herd?.band, wild = band && band.far < 420 && band.state !== 'flee';
    const pool = this.thirst > 0.55 ? pondsNear(x, z, 700)[0] : null, close = pool && Math.hypot(pool.x - x, pool.z - z) < 260;
    if (pool && (this.thirst > 0.85 || close)) { this.goal = this.bank(pool, x, z); this.begin('drink', 200); return; }
    if (wild && this.lonely > 0.55) { this.begin('visit', 120); return; }
    if (this.hunger > 0.55 && bare(x, z) < 0.25 && woods(x, z) < 0.6) { this.begin('graze', rand(22, 38)); return; }
    if (this.puff > 0.6 || Math.random() < 0.22) { this.begin('rest', rand(7, 13)); return; }
    let r = Math.random(), p = PACES[0];
    const fresh = 1 - this.puff;
    for (const q of PACES) { p = q; r -= q[2] * (q === PACES[0] ? 2 - fresh : fresh); if (r < 0) break; }
    this.begin('roam', rand(p[3], p[4])); this.speed = p[1] * rand(0.92, 1.05);
    if (p[0] === 'run' && Math.random() < 0.5) this.habits.say(Math.random() < 0.3 ? 'whinny' : 'snort');
  }

  graze(dt, x, z, s, h) {
    // a few bites, a slow step, a look round with a full mouth
    const k = this.t % 13;
    if (this.t > this.long) { this.hunger = 0.1; this.course = s.yaw; this.begin('roam', rand(8, 16)); this.speed = 1.45; h.set('none'); return; }
    h.set('graze');
    if (h.phase === 'chew' && this.up === undefined) this.up = Math.random() < 0.55;
    if (h.phase === 'bite') this.up = undefined;
    s.graze = h.phase === 'chew' && this.up ? 0.12 : 1;
    s.glance = this.up ? 0.35 * Math.sin(this.t * 0.5) : 0;
    this.go(0, null);
    if (k > 11.6 && h.phase === 'chew' && !this.up) { s.graze = 0.9; }
  }

  rest(dt, x, z, s, h) {
    this.go(0, null);
    s.glance = 0.5 * Math.sin(this.t * 0.45);
    if (!this.part && this.t > 2) { this.part = 1; const r = Math.random(); h.say(r < 0.32 ? 'yawn' : r < 0.64 ? 'shake' : r < 0.78 ? 'snort' : r < 0.9 ? 'nicker' : 'sigh'); }
    if (this.t > this.long) { s.glance = 0; this.course = s.yaw + rand(-0.8, 0.8); this.begin('roam', rand(10, 20)); this.speed = 1.6; }
  }

  /** The easiest open place on the bank: near him, and clear of cattails. */
  bank(p, x, z) {
    let best = null, low = Infinity;
    const from = Math.atan2(x - p.x, z - p.z);
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2, e = edge(p, a), way = Math.atan2(e[0] - p.x, e[1] - p.z);
      let reeds = 0;
      for (const o of [-0.16, -0.08, 0, 0.08, 0.16]) reeds += thick(p, a + o);
      const cost = reeds * 3 + Math.abs(near(way - from)) * 0.5 + woods(e[0] + Math.sin(way) * 5, e[1] + Math.cos(way) * 5) * 2;
      if (cost < low) { low = cost; best = { x: e[0], z: e[1], way, pond: p }; }
    }
    return best;
  }

  drink(dt, x, z, s, h) {
    const g = this.goal, out = 9, ax = g.x + Math.sin(g.way) * out, az = g.z + Math.cos(g.way) * out;
    h.point = null;
    if (this.part === 0) { // round to the open side first, outside the reeds
      const d = Math.hypot(ax - x, az - z), dir = Math.atan2(ax - x, az - z);
      this.go(d > 90 ? 6.2 : d > 32 ? 3.6 : clamp(d * 0.35, 1.2, 1.7), this.skirt(x, z, dir, Math.min(d, 6 + s.speed * 3)));
      if (d < 3) { this.part = 1; }
      if (this.t > this.long) { this.thirst = 0.3; this.begin('roam', 12); }
      return;
    }
    if (this.part === 1) { // then straight down to the water, slowly
      const fore = 0.62, px = x + Math.sin(s.yaw) * fore, pz = z + Math.cos(s.yaw) * fore, left = (0.11 - water(px, pz)) * 4 + Math.max(0, shoreLeft(px, pz, g) - 0.4) * 0.5; // until his front hooves stand in 11 cm of water
      const cross = (x - g.x) * Math.cos(g.way) - (z - g.z) * Math.sin(g.way); // how far he is off the line
      this.go(left > 0.05 && !this.halt ? clamp(left * 1.5, 0.6, 1.3) : 0, g.way + Math.PI + clamp(cross * 0.35, -0.5, 0.5));
      if (left <= 0.05) this.halt = true;
      if (this.halt && s.speed < 0.05) { this.halt = false; this.part = 2; this.since = 0; this.gulps = rand(9, 14); h.set('drink'); }
      return;
    }
    // the lips come down until they touch, and stay there
    this.go(0, null);
    this.since += dt;
    const drinking = this.since < this.gulps;
    if (drinking) h.sup(dt, g.pond.y, wetAt);
    else { h.wet = false; s.graze = 0; h.set('none'); s.glance = 0.3 * Math.sin(this.since); }
    if (this.since > this.gulps + 4.5) {
      if (this.part === 2) { this.part = 3; this.since = 0; this.gulps = rand(5, 8); h.set('drink'); return; } // and once more
      this.thirst = 0.02; s.glance = 0; this.course = g.way + rand(-0.5, 0.5); this.begin('roam', rand(12, 20)); this.speed = 1.5;
      if (Math.random() < 0.6) h.say(Math.random() < 0.5 ? 'snort' : 'sigh');
    }
  }

  /** The wild band: he calls, comes nearer, and stands off to watch. If they are on the move he runs along. */
  visit(dt, x, z, s, h) {
    const b = this.herd?.band;
    if (!b || b.far > 520 || this.t > this.long) { this.lonely = 0.1; this.course = s.yaw; s.glance = 0; this.begin('roam', 14); this.speed = 1.6; return; }
    const dir = Math.atan2(b.x - s.place.x, b.z - s.place.z), off = near(dir - s.yaw);
    h.point = off;
    if (this.part === 0) { this.go(0, dir); s.glance = clamp(off, -0.8, 0.8); if (this.t > 1.4) { h.say('whinny'); this.herd.answer?.(); this.part = 1; } return; }
    if (this.part === 1 && this.t < 5) { this.go(0, dir); return; }
    if ((b.state === 'flee' || b.state === 'roam') && b.speed > 3) { // beside them, a little behind
      const side = Math.sign(near(b.yaw - dir)) || 1; this.go(clamp(b.speed + (b.far - 40) * 0.05, 3, 12.5), b.far > 60 ? dir : b.yaw + side * 0.1); return;
    }
    if (b.far > 72) { this.go(b.far > 170 ? 6.3 : b.far > 105 ? 3.5 : 1.6, dir); return; }
    this.go(0, Math.abs(off) > 0.5 ? dir : null); s.glance = clamp(off, -0.8, 0.8);
    this.stood = (this.stood ?? 0) + dt;
    if (this.stood > 9 && this.part === 1) { this.part = 2; h.say(Math.random() < 0.75 ? 'nicker' : 'whinny'); }
    if (this.stood > 20) { this.stood = 0; this.lonely = 0; s.glance = 0; this.course = s.yaw + (Math.random() < 0.5 ? 1 : -1) * rand(0.8, 1.6); this.begin('roam', 14); this.speed = 1.6; }
  }
}

export const wetAt = (x, z) => water(x + origin.x, z + origin.z) > 0; // scene meters
const soaked = (x, z) => { const p = pond(x, z); return !!p && shore(p, x, z) < 1.18; };
/** Meters from a spot straight to the water's edge, along the way in. */
function shoreLeft(x, z, g) { return (x - g.x) * Math.sin(g.way) + (z - g.z) * Math.cos(g.way); }
