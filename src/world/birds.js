/**
 * Crows that walk and peck in the pasture, a loose flock of red-winged blackbirds, and now and then a red-tailed hawk on a thermal.
 * Each flies as a point with weight, lift, drag and the push of its wings; it is posed and drawn on the GPU (bird-look.js).
 */
import * as THREE from 'three/webgpu';
import { uniformArray } from 'three/tsl';
import { at as place } from '../files.js';
import { bare, water } from './height.js';
import { origin, onShift, share } from './space.js';
import { KINDS, makeBird } from './bird-shape.js';
import { makeLook, SLOTS } from './bird-look.js';

const COUNT = { low: { crow: 5, song: 12, hawk: 1 }, medium: { crow: 10, song: 29, hawk: 1 }, high: { crow: 16, song: 53, hawk: 1 } };
const NEAR = { crow: 17, song: 9, hawk: 30 }; // meters within which the full mesh is worn
const TILE = 120, FIELDS = 6, G = 9.81, TAU = Math.PI * 2; // TILE, FIELDS: how trees.js keeps its trees
// cruise m/s, wing beats a second, most push from the wings m/s2, push straight up when slow, lift per (m/s)2
const FLIGHT = {
  crow: { cruise: 11, beat: 4, push: 5, hover: 14, lift: 0.26, turn: 1.4 },
  song: { cruise: 9, beat: 11, push: 7, hover: 16, lift: 0.40, turn: 2.4 },
  hawk: { cruise: 9.5, beat: 2.6, push: 3.5, hover: 10, lift: 0.30, turn: 1.0 },
};
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x), rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => a - TAU * Math.round(a / TAU);
const toward = (v, to, rate, dt) => v + (to - v) * (1 - Math.exp(-rate * dt));
const smooth = (t) => { const x = clamp(t); return x * x * (3 - 2 * x); };
const inBarn = (x, z, m = 0) => { const wx = x + origin.x, wz = z + origin.z; return Math.abs(wx) < 7.6 + m && wz < 1.6 + m && wz > -21.4 - m; };
const idle = (fn) => (globalThis.requestIdleCallback ? requestIdleCallback(fn, { timeout: 600 }) : setTimeout(fn, 60));

const a3 = new THREE.Vector3(), b3 = new THREE.Vector3(), inv = new THREE.Quaternion(), turned = new THREE.Euler(0, 0, 0, 'YXZ'), EYE = new THREE.Vector3(), AHEAD = new THREE.Vector3();

function makeOne(kind, i) {
  return {
    kind, i, K: KINDS[kind], F: FLIGHT[kind], size: rand(0.94, 1.07), hen: kind === 'song' && i % 2 ? 1 : 0,
    pos: new THREE.Vector3(0, -50, 0), vel: new THREE.Vector3(1, 0, 0), q: new THREE.Quaternion(), goal: new THREE.Vector3(), base: new THREE.Vector3(),
    feet: [new THREE.Vector3(), new THREE.Vector3()], from: [new THREE.Vector3(), new THREE.Vector3()], to: [new THREE.Vector3(), new THREE.Vector3()], local: [new THREE.Vector3(), new THREE.Vector3()],
    state: 'air', act: 'look', t: 0, len: 1, stay: 20, spot: null, next: null,
    yaw: rand(0, TAU), pitch: 0, roll: 0, phase: rand(0, TAU), amp: 0, fold: 0, sweep: 0, tail: 0, headYaw: 0, headPitch: 0, lookYaw: 0, lookPitch: 0, lookT: 0, gape: 0, dz: 0, dy: 0,
    curl: 1, wrap: 0, sway: 0, swayAt: 0, slopeX: 0, slopeZ: 0, bp: 0, crouch: 0, boost: 0, bound: rand(0, 0.7), step: 0, gait: 0, pressed: 0, peckK: 1, cawed: 0, late: 0, flare: 0,
  };
}

export class Birds {
  constructor({ scene, ground, trees, sound, quality = 'medium', threats = () => [], press = null }) {
    this.scene = scene; this.ground = ground; this.trees = trees; this.sound = sound; this.quality = quality; this.threats = threats; this.press = press;
    const count = COUNT[quality] ?? COUNT.medium;
    this.all = [];
    for (const kind of ['crow', 'song', 'hawk']) for (let i = 0; i < count[kind]; i++) this.all.push(makeOne(kind, i));
    this.crows = this.all.filter((b) => b.kind === 'crow'); this.songs = this.all.filter((b) => b.kind === 'song'); this.hawk = this.all.find((b) => b.kind === 'hawk');
    this.meshes = {}; this.ready = false; this.placed = false; this.clock = 0; this.tick = 0; this.nextOff = 0; this.frozen = false;
    this.flock = { at: new THREE.Vector3(), timer: 0, rest: false };
    this.thermal = { at: new THREE.Vector3(), angle: rand(0, TAU), high: rand(62, 105), timer: rand(70, 140), gone: false };
    this.group = { at: new THREE.Vector3(), want: 3 + (Math.random() * 3 | 0), timer: rand(30, 60) };
    this.perches = new Map(); this.hits = []; this.soundState = 0; this.quiet = { caw: 0, tweet: 3, flutter: 0 };
    onShift((dx, dz) => this.shift(dx, dz));
    // one mesh a slice of idle time, so nothing holds up the start
    const jobs = [];
    for (const kind of ['crow', 'song', 'hawk']) for (const near of [true, false]) jobs.push([kind, near, count[kind]]);
    const work = () => {
      if (this.dead) return;
      const [kind, near, n] = jobs.shift();
      this.make(kind, near, n);
      if (jobs.length) idle(work); else this.ready = true;
    };
    idle(work);
  }

  make(kind, near, count) {
    const data = uniformArray(Array.from({ length: count * SLOTS }, () => new THREE.Vector4()), 'vec4');
    const geometry = makeBird(kind, near);
    const mesh = new THREE.Mesh(geometry, makeLook(kind, data));
    mesh.name = `birds-${kind}-${near ? 'near' : 'far'}`;
    mesh.frustumCulled = false; mesh.visible = false;
    mesh.castShadow = near && this.quality !== 'low'; mesh.receiveShadow = near;
    this.scene.add(mesh);
    this.meshes[kind + (near ? 0 : 1)] = { mesh, data: data.array, n: 0 };
  }

  shift(dx, dz) {
    for (const b of this.all) {
      for (const v of [b.pos, b.goal, b.base, ...b.feet, ...b.from, ...b.to]) { v.x += dx; v.z += dz; }
      for (const s of [b.spot, b.next]) if (s) { s.x += dx; s.z += dz; }
    }
    for (const v of [this.flock.at, this.thermal.at, this.group.at]) { v.x += dx; v.z += dz; }
  }

  // ------------------------------------------------------------------ where a bird may stand
  /** Dry open ground clear of trunks and the barn, or null. */
  openSpot(x, z, clear = 0.7) {
    if (inBarn(x, z, 0.6) || water(x + origin.x, z + origin.z) > -0.04) return null;
    const wx = x + origin.x, wz = z + origin.z;
    if (wz > -1 && wz < 8.5 && ((wx > 6.4 && wx < 9) || (wx < -6.4 && wx > -11))) return null; // the rail, the barrel and the bales
    this.trees?.blockers(x, z, clear, this.hits);
    if (this.hits.length) return null;
    const y = this.ground(x, z), gx = (this.ground(x + 0.1, z) - y) / 0.1, gz = (this.ground(x, z + 0.1) - y) / 0.1;
    if (Math.hypot(gx, gz) > 0.6) return null;
    return { x, y, z, ground: true, yaw: rand(0, TAU), sway: 0, swayAt: 0, tree: null, dx: 1, dz: 0, rise: 0 };
  }

  /** Twelve places to stand on one kind of tree: the tops of bare-ish limbs, and the top of the crown. */
  perchesOf(v) {
    let list = this.perches.get(v);
    if (list) return list;
    const p = v.geometry.getAttribute('position'), nr = v.geometry.getAttribute('normal'), a = v.geometry.getAttribute('a'), index = v.geometry.index.array;
    const cell = (x, y, z) => (Math.floor(x / 0.45) + 40) * 6400 + (Math.floor(y / 0.45) + 8) * 80 + Math.floor(z / 0.45) + 40;
    const leaves = new Map();
    let top = 0;
    for (let i = 0; i < p.count; i++) if (a.getZ(i) > 0) { const k = cell(p.getX(i), p.getY(i), p.getZ(i)); leaves.set(k, (leaves.get(k) ?? 0) + 1); top = Math.max(top, p.getY(i)); }
    const near = (x, y, z) => { let n = 0; for (let dx = -1; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) for (let dz = -1; dz < 2; dz++) n += leaves.get(cell(x + dx * 0.4, y + dy * 0.4 + 0.1, z + dz * 0.4)) ?? 0; return n; };
    const found = [], low = v.spec.name === 'brush' ? 0.6 : 2.2;
    for (let t = 0; t < index.length; t += 6) {
      const i = index[t], j = index[t + 2];
      if (a.getZ(i) > 0 || nr.getY(i) < 0.82) continue;
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y < low || Math.hypot(x, z) < v.spec.trunk * 2) continue;
      const dx = p.getX(j) - x, dy = p.getY(j) - y, dz = p.getZ(j) - z, flat = Math.hypot(dx, dz);
      if (flat < 0.02 || Math.abs(dy) > flat * 0.7) continue; // nothing to stand on that is nearly upright
      // open air round it shows him off; far out on the limb is better than deep inside
      found.push({ x, y, z, dx: dx / flat, dz: dz / flat, rise: dy / flat, w: a.getX(i), ph: a.getY(i), score: near(x, y, z) - Math.hypot(x, z) * 6 + Math.random() * 8 });
    }
    found.sort((m, n) => m.score - n.score);
    list = [];
    for (const f of found) { if (list.length >= 9) break; if (list.every((o) => Math.hypot(o.x - f.x, o.y - f.y, o.z - f.z) > 0.7)) list.push(f); }
    // and the crown's own top, one in each third
    for (let s = 0; s < 3; s++) {
      let best = -1;
      for (let i = 0; i < p.count; i++) if (a.getZ(i) > 0 && Math.floor((Math.atan2(p.getZ(i), p.getX(i)) + Math.PI) / TAU * 2.999) === s && (best < 0 || p.getY(i) > p.getY(best))) best = i;
      if (best >= 0) list.push({ x: p.getX(best), y: p.getY(best) - 0.02, z: p.getZ(best), dx: 1, dz: 0, rise: 0, w: a.getX(best), ph: a.getY(best), crown: true });
    }
    this.perches.set(v, list);
    return list;
  }

  /** A free perch in some tree between lo and hi meters of a point, the nearer ones in view favored. */
  pickPerch(cx, cz, lo, hi, big) {
    const trees = this.trees;
    if (!trees?.ready) return null;
    let pick = null, o0 = 0, seen = 0;
    const wx = cx + origin.x, wz = cz + origin.z;
    for (let tz = Math.floor((wz - hi) / TILE); tz <= Math.floor((wz + hi) / TILE); tz++) for (let tx = Math.floor((wx - hi) / TILE); tx <= Math.floor((wx + hi) / TILE); tx++) {
      const t = trees.tiles.get((tx + 32768) * 65536 + (tz + 32768));
      if (!t) continue;
      for (let i = 0; i < t.n; i++) {
        const o = i * FIELDS, d = Math.hypot(t.data[o] - wx, t.data[o + 2] - wz);
        if (d < lo || d > hi || (big && trees.variants[t.data[o + 3]].spec.name === 'brush')) continue;
        const dx = t.data[o] - origin.x - EYE.x, dz = t.data[o + 2] - origin.z - EYE.z, w = dx * AHEAD.x + dz * AHEAD.z > 0 ? 4 : 1;
        seen += w;
        if (Math.random() * seen < w) { pick = t; o0 = o; }
      }
    }
    if (!pick) return null;
    const d = pick.data, v = trees.variants[d[o0 + 3]], list = this.perchesOf(v);
    if (!list.length) return null;
    const c = Math.cos(d[o0 + 4]) * d[o0 + 5], s = Math.sin(d[o0 + 4]) * d[o0 + 5], size = d[o0 + 5], start = Math.random() * list.length | 0;
    for (let k = 0; k < list.length; k++) {
      const p = list[(start + k) % list.length];
      const x = d[o0] - origin.x + c * p.x + s * p.z, y = d[o0 + 1] + size * p.y, z = d[o0 + 2] - origin.z - s * p.x + c * p.z;
      if (this.taken(x, y, z)) continue;
      return { x, y, z, ground: false, dx: (c * p.dx + s * p.dz) / size, dz: (-s * p.dx + c * p.dz) / size, rise: p.rise, sway: p.w, swayAt: p.ph, crown: p.crown, tree: pick, tx: pick.tx, tz: pick.tz, yaw: 0 };
    }
    return null;
  }

  taken(x, y, z) {
    for (const b of this.all) for (const s of [b.spot, b.next]) if (s && Math.abs(s.x - x) < 0.35 && Math.abs(s.y - y) < 0.35 && Math.abs(s.z - z) < 0.35) return true;
    return false;
  }

  /** The tree under a spot has been put away. */
  unloaded(spot) { return spot.tree && (this.trees.tiles.get((spot.tx + 32768) * 65536 + (spot.tz + 32768)) !== spot.tree || spot.tree.tx !== spot.tx); }

  // ------------------------------------------------------------------ changes of mind
  /** Sets a bird down on a spot at once, or at the end of a landing. */
  settle(b, spot, yaw) {
    b.spot = spot; b.next = null; b.state = 'sit'; b.vel.set(0, 0, 0); b.roll = 0; b.pitch = 0; b.curl = 0; b.fold = 1; b.amp = 0; b.boost = 0; b.tail = 0; b.flare = 0;
    if (yaw === undefined) {
      yaw = spot.ground ? spot.yaw : Math.atan2(-spot.dz, spot.dx); // across the limb, facing either side
      if (!spot.ground && Math.random() < 0.5) yaw += Math.PI;
    }
    b.yaw = yaw; b.base.set(spot.x, spot.y, spot.z);
    const sep = b.K.perchSep * b.size;
    for (let k = 0; k < 2; k++) {
      const f = b.feet[k], side = k ? -1 : 1;
      if (spot.ground) {
        f.set(spot.x + Math.cos(yaw) * side * sep + Math.sin(yaw) * side * 0.008, 0, spot.z - Math.sin(yaw) * side * sep + Math.cos(yaw) * side * 0.008);
        f.y = this.ground(f.x, f.z);
      } else {
        const along = (Math.cos(yaw) * spot.dx - Math.sin(yaw) * spot.dz) * side * sep;
        f.set(spot.x + spot.dx * along, spot.y + spot.rise * along, spot.z + spot.dz * along);
      }
    }
    b.wrap = spot.ground || spot.crown ? 0 : 0.8;
    b.sway = spot.sway; b.swayAt = spot.swayAt;
    this.doing(b, 'look', rand(0.8, 3));
    b.stay = spot.ground ? rand(30, 75) : rand(14, 50);
    if (spot.ground) this.press?.(spot.x, spot.z, 0.3, 0.6, Math.sin(yaw), Math.cos(yaw));
  }

  doing(b, act, len) { b.act = act; b.t = 0; b.len = len; b.cawed = 0; if (act === 'peck') this.aimPeck(b); }

  /** Heads for a spot and lands on it. */
  landOn(b, spot) {
    if (!spot) return false;
    if (b.state === 'sit') this.lift(b, b.pos.x - (spot.x - b.pos.x), b.pos.z - (spot.z - b.pos.z), 0);
    b.next = spot; b.spot = null;
    if (b.state === 'air') { b.state = 'land'; b.t = 0; b.step = 0; }
    return true;
  }

  /** Away from fx,fz after `late` seconds. */
  lift(b, fx, fz, late = 0) {
    if (b.state !== 'sit') return;
    b.state = 'off'; b.t = 0; b.late = late;
    const dx = b.pos.x - fx, dz = b.pos.z - fz, d = Math.hypot(dx, dz) || 1, turn = rand(-0.7, 0.7), c = Math.cos(turn), s = Math.sin(turn);
    const x = (dx * c + dz * s) / d, z = (-dx * s + dz * c) / d, far = rand(28, 60);
    b.goal.set(b.pos.x + x * far, 0, b.pos.z + z * far);
    b.goal.y = this.ground(b.goal.x, b.goal.z) + rand(8, 15);
  }

  /** Leaves the ground or branch with a kick of the legs and the first hard stroke. */
  jump(b) {
    const x = b.goal.x - b.pos.x, z = b.goal.z - b.pos.z, d = Math.hypot(x, z) || 1;
    b.vel.set((x / d) * 2.2, b.kind === 'song' ? 2.4 : 2.9, (z / d) * 2.2);
    b.yaw = Math.atan2(x, z); b.boost = 1.6; b.phase = Math.PI * 0.5; b.spot = null; b.sway = 0;
    if (b.next) { b.state = 'land'; b.step = 0; b.t = 0; } else { b.state = 'air'; b.t = 0; }
    this.say('flutter', b, b.kind === 'crow' ? 0.55 : 0.3, b.kind === 'crow' ? 1 : 1.35, 0.25);
  }

  /** Far out of sight: brought round again, high and behind the eye. */
  recycle(b, far = 110) {
    const a = Math.atan2(-AHEAD.x, -AHEAD.z) + rand(-1.3, 1.3);
    b.pos.set(EYE.x + Math.sin(a) * far, 0, EYE.z + Math.cos(a) * far);
    b.pos.y = this.ground(b.pos.x, b.pos.z) + rand(10, 18);
    b.vel.set(-Math.sin(a) * b.F.cruise, 0, -Math.cos(a) * b.F.cruise);
    b.state = 'air'; b.spot = b.next = null; b.fold = 0; b.curl = 1; b.sway = 0; b.t = 0;
    this.newGoal(b);
  }

  newGoal(b) {
    const a = rand(0, TAU), d = rand(10, 55);
    b.goal.set(EYE.x + Math.sin(a) * d + AHEAD.x * 15, 0, EYE.z + Math.cos(a) * d + AHEAD.z * 15);
    b.goal.y = this.ground(b.goal.x, b.goal.z) + rand(7, 19);
    b.t = 0;
  }

  /** A patch of open ground for a crow, by the others if there are any. */
  feeding(b) {
    for (let k = 0; k < 24; k++) {
      let x, z, mate = null;
      for (const o of this.crows) if (o !== b && o.state === 'sit' && o.spot.ground) { mate = o; if (Math.random() < 0.5) break; }
      if (mate && k < 8) { const a = rand(0, TAU), d = rand(1, 3.5); x = mate.pos.x + Math.sin(a) * d; z = mate.pos.z + Math.cos(a) * d; }
      else { const a = Math.atan2(AHEAD.x, AHEAD.z) + rand(-0.75, 0.75) * (k < 20 ? 1 : 4), d = rand(12, 34); x = EYE.x + Math.sin(a) * d; z = EYE.z + Math.cos(a) * d; }
      if (this.scary(x, z, 4) || (k < 18 && bare(x + origin.x, z + origin.z) < 0.25)) continue; // where the grass is thin they can be seen, and can walk
      const spot = this.openSpot(x, z);
      if (spot) return spot;
    }
    return null;
  }

  /** The threat within reach of a point, or null. */
  scary(x, z, extra = 0) {
    const list = this.near;
    if (list) for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (Math.hypot(t.x - x, t.z - z) - t.r < 6.5 + Math.min(8, t.speed * 1.3) + extra) return t;
    }
    return null;
  }

  populate() {
    this.placed = true;
    this.flock.at.set(EYE.x + AHEAD.x * 28 + rand(-10, 10), 0, EYE.z + AHEAD.z * 28 + rand(-10, 10));
    this.thermal.at.set(EYE.x + AHEAD.x * 70 + rand(-25, 25), 0, EYE.z + AHEAD.z * 70 + rand(-25, 25));
    for (const b of this.all) {
      b.pos.set(this.flock.at.x + rand(-6, 6), 0, this.flock.at.z + rand(-6, 6));
      b.pos.y = this.ground(b.pos.x, b.pos.z) + rand(7, 11);
      b.vel.set(rand(-1, 1), 0, rand(-1, 1)).setLength(b.F.cruise);
      this.newGoal(b);
      if (b.kind === 'crow') {
        const spot = b.i < this.group.want ? this.feeding(b) : b.i < this.crows.length * 0.75 ? this.pickPerch(EYE.x, EYE.z, 8, 60, true) : null;
        if (spot) this.settle(b, spot);
        else { b.pos.set(b.goal.x + rand(-20, 20), b.goal.y, b.goal.z + rand(-20, 20)); }
      }
    }
    const h = this.hawk;
    if (h) { const t = this.thermal; h.pos.set(t.at.x + 30, this.ground(t.at.x, t.at.z) + t.high, t.at.z); h.vel.set(0, 0, h.F.cruise); t.angle = Math.PI / 2; }
  }

  direct(dt) {
    const g = this.group, f = this.flock;
    if ((g.timer -= dt) < 0) { g.timer = rand(30, 70); g.want = 2 + (Math.random() * 5 | 0); }
    let feeding = 0;
    for (const b of this.crows) if ((b.state === 'sit' && b.spot.ground) || b.next?.ground) feeding++;
    for (const b of this.crows) {
      if (b.state === 'sit') {
        if ((b.stay -= dt) > 0) continue;
        b.stay = rand(10, 30);
        if (!b.spot.ground && Math.random() < 0.45 && this.landOn(b, this.pickPerch(b.pos.x, b.pos.z, 0, 14, true))) continue;
        this.lift(b, b.pos.x + rand(-5, 5), b.pos.z + rand(-5, 5), rand(0, 0.5));
      } else if (b.state === 'air') {
        if (b.t < 2.5) continue;
        if (feeding < g.want && Math.random() < 0.5 && this.landOn(b, this.feeding(b))) { feeding++; continue; }
        if (Math.hypot(b.goal.x - b.pos.x, b.goal.z - b.pos.z) < 7 || b.t > 18) {
          if (Math.random() < 0.55 && this.landOn(b, this.pickPerch(EYE.x, EYE.z, 8, 60, true))) continue;
          this.newGoal(b);
        }
      }
    }
    // the flock roams, then drops into a tree together, then is off again
    if ((f.timer -= dt) < 0) {
      f.rest = !f.rest && this.placed;
      f.timer = f.rest ? rand(12, 30) : rand(14, 32);
      const tree = f.rest ? this.pickPerch(EYE.x, EYE.z, 7, 42, false) : null;
      if (tree) f.at.set(tree.x, tree.y, tree.z);
      else {
        f.rest = false;
        const a = Math.atan2(AHEAD.x, AHEAD.z) + rand(-1.6, 1.6), d = rand(18, 55);
        f.at.set(EYE.x + Math.sin(a) * d, 0, EYE.z + Math.cos(a) * d);
      }
    }
    for (const b of this.songs) {
      if (f.rest && b.state === 'air' && Math.random() < dt * 0.9) this.landOn(b, this.pickPerch(f.at.x, f.at.z, 0, 11, false));
      else if (!f.rest && b.state === 'sit' && Math.random() < dt * 0.8) this.lift(b, b.pos.x + rand(-5, 5), b.pos.z + rand(-5, 5));
      else if (!f.rest && b.next) { b.next = null; b.state = 'air'; }
    }
    for (const b of this.all) {
      if (b !== this.hawk && Math.hypot(b.pos.x - EYE.x, b.pos.z - EYE.z) > 190) this.recycle(b);
      const s = b.spot ?? b.next;
      if (s && this.unloaded(s)) { if (b.state === 'sit') this.lift(b, b.pos.x + 1, b.pos.z); b.next = null; if (b.state === 'land') b.state = 'air'; }
    }
  }

  // ------------------------------------------------------------------ flight
  /** One step as a body with weight: the wings give lift across the path, push along it, and drag holds it back. */
  fly(b, dt, tx, ty, tz, speed, updraft = 0) {
    const F = b.F, p = b.pos, v = b.vel, V = Math.max(v.length(), 0.3), fx = v.x / V, fy = v.y / V, fz = v.z / V;
    const dx = tx - p.x, dy = ty - p.y, dz = tz - p.z, flat = Math.hypot(dx, dz) || 1;
    const climb = clamp(dy * 0.45, -2.5, 2.8);
    const turn = F.turn * (b.state === 'land' ? 1.3 : 0.6);
    let ax = ((dx / flat) * speed - v.x) * turn, ay = (climb - v.y) * 2.2 + G, az = ((dz / flat) * speed - v.z) * turn;
    const floor = this.ground(p.x + v.x * 0.7, p.z + v.z * 0.7);
    const height = p.y - this.ground(p.x, p.z);
    if (p.y + v.y * 0.7 < floor + (b.state === 'land' ? 0.8 : 2.5) && b.boost <= 0) ay += 9; // coming in to land he may skim
    if (inBarn(p.x + v.x, p.z + v.z, 1) && p.y < 12) ay += 14;
    if (height < 4) {
      this.trees?.blockers(p.x + v.x * 0.45, p.z + v.z * 0.45, 0.9, this.hits);
      for (let i = 0; i < this.hits.length; i++) {
        const h = this.hits[i], ox = p.x + v.x * 0.45 - h.x, oz = p.z + v.z * 0.45 - h.z, o = Math.hypot(ox, oz) || 1;
        ax += (ox / o) * 14; az += (oz / o) * 14;
      }
    }
    const along = ax * fx + ay * fy + az * fz;
    let nx = ax - along * fx, ny = ay - along * fy, nz = az - along * fz;
    const want = Math.hypot(nx, ny, nz) || 1;
    // wings carry by speed; slow, it is the stroke itself that holds the bird up
    const hover = (b.boost > 0 ? F.hover * 1.4 : F.hover) * clamp(1.15 - V / F.cruise);
    const lift = Math.min(want, Math.min(30, F.lift * V * V) + hover);
    nx /= want; ny /= want; nz /= want;
    const drag = 0.006 * V * V + (0.45 * lift * lift) / Math.max(V * V, 30);
    const push = clamp(along + drag, 0, b.boost > 0 ? F.push * 1.6 : F.push);
    let power = 1;
    if (b.kind === 'song' && b.boost <= 0 && V > 6) { // bounding: beat, then shut and drop
      b.bound = (b.bound + dt) % 0.62;
      power = b.bound < 0.38 ? 1.6 : 0;
    }
    const L = lift * power, T = push * power;
    v.x += (nx * L + fx * (T - drag * (power ? 1 : 0.5))) * dt;
    v.y += (ny * L + fy * (T - drag * (power ? 1 : 0.5)) - G) * dt;
    v.z += (nz * L + fz * (T - drag * (power ? 1 : 0.5))) * dt;
    p.addScaledVector(v, dt);
    p.y += updraft * dt;
    const least = this.ground(p.x, p.z) + (b.boost > 0 ? b.K.stand * 0.9 : 0.35);
    if (p.y < least) { p.y = least; v.y = Math.max(v.y, 0.5); }
    // trunks are solid
    if (height < 4) {
      this.trees?.blockers(p.x, p.z, 0.12, this.hits);
      for (let i = 0; i < this.hits.length; i++) {
        const h = this.hits[i], ox = p.x - h.x, oz = p.z - h.z, o = Math.hypot(ox, oz) || 1, r = h.r + 0.12;
        if (o < r) { p.x = h.x + (ox / o) * r; p.z = h.z + (oz / o) * r; }
      }
    }
    if (inBarn(p.x, p.z) && p.y < 9.3) p.y = 9.3;
    // attitude: nose along the path (and up when slow), banked into the turn
    const s = Math.hypot(v.x, v.z), hx = v.x / (s || 1), hz = v.z / (s || 1), bank = Math.atan2(nx * L * hz - nz * L * hx, Math.max(4, ny * L));
    if (s > 0.6) b.yaw += wrap(Math.atan2(v.x, v.z) - b.yaw) * (1 - Math.exp(-9 * dt));
    b.pitch = toward(b.pitch, clamp(-Math.atan2(v.y, s) * (power ? 1 : 0.5), -0.8, 0.7) - clamp(1 - V / F.cruise) * 0.55, 7, dt);
    b.roll = toward(b.roll, -clamp(bank, -1, 1), 5, dt);
    // the wings: hard off the ground, easy in a descent, still on a glide
    let swing = b.kind === 'hawk' ? (b.boost > 0 || along > 2.2 ? 0.5 : 0) : along < -1.2 && b.boost <= 0 ? 0.06 : 0.6 + 0.4 * clamp(push / F.push);
    let fold = 0;
    if (b.boost > 0) swing = 1.15;
    if (!power) { swing = 0; fold = 0.86; }
    b.amp = toward(b.amp, swing, power && b.kind === 'song' ? 40 : 9, dt);
    b.fold = toward(b.fold, fold, b.kind === 'song' ? 30 : 16, dt);
    b.phase += dt * TAU * F.beat * (b.boost > 0 ? 1.3 : 1) * (swing > 0.02 ? 1 : 0.15);
    b.sweep = toward(b.sweep, b.kind === 'hawk' ? (V > 12 ? 0.35 : 0) : swing < 0.1 ? 0.3 : 0.05, 4, dt);
    b.tail = toward(b.tail, b.kind === 'hawk' ? 0.55 : clamp(Math.abs(bank) * 1.2 + (b.boost > 0 ? 0.7 : 0.08)), 5, dt);
  }

  /** The last stretch: brake against the air, nose up, wings and tail wide, feet out. */
  approach(b, dt, s) {
    const p = b.pos, v = b.vel, F = b.F, stand = b.K.stand * b.size;
    if (b.step === 0) { // first to a point short of it and a little above
      const dx = s.x - p.x, dz = s.z - p.z, d = Math.hypot(dx, dz) || 1, back = Math.min(3.5, d * 0.8), rise = s.ground ? 1.5 : 0.9;
      this.fly(b, dt, s.x - (dx / d) * back, s.y + stand + rise + clamp(d - 14, 0, 7), s.z - (dz / d) * back, F.cruise * clamp(d / 16, 0.45, 1));
      if (Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) < 5 || b.t > 14) b.step = 1;
      return;
    }
    const dx = s.x - p.x, dy = s.y + stand - p.y, dz = s.z - p.z, d = Math.hypot(dx, dy, dz) || 1e-4;
    const speed = Math.min(F.cruise * 0.75, 0.55 + d * 1.7);
    // come in from above: the height is made up last
    const over = Math.min(0.5, Math.hypot(dx, dz) * 0.35), ey = dy + over, e = Math.hypot(dx, ey, dz) || 1e-4;
    let ax = ((dx / e) * speed - v.x) * 5.5, ay = ((ey / e) * speed - v.y) * 5.5, az = ((dz / e) * speed - v.z) * 5.5;
    const a = Math.hypot(ax, ay, az);
    if (a > 24) { ax *= 24 / a; ay *= 24 / a; az *= 24 / a; }
    v.x += ax * dt; v.y += ay * dt; v.z += az * dt;
    p.addScaledVector(v, dt);
    const least = this.ground(p.x, p.z) + stand * 0.8;
    if (p.y < least) { p.y = least; v.y = Math.max(0, v.y); }
    const flare = smooth(1 - (d - 0.35) / 2.4);
    b.flare = flare;
    if (Math.hypot(dx, dz) > 0.25) b.yaw += wrap(Math.atan2(dx, dz) - b.yaw) * (1 - Math.exp(-7 * dt));
    b.pitch = toward(b.pitch, -0.95 * flare * smooth(d / 0.25), 10, dt);
    b.roll = toward(b.roll, 0, 6, dt);
    b.amp = toward(b.amp, 0.55 + 0.6 * flare, 8, dt);
    b.fold = toward(b.fold, 0, 14, dt);
    b.sweep = toward(b.sweep, -0.18 * flare, 6, dt);
    b.tail = toward(b.tail, 0.15 + 0.85 * flare, 7, dt);
    b.phase += dt * TAU * F.beat * (1 + 0.35 * flare);
    if (d < 0.07 || (d < 0.16 && v.length() < 0.9) || b.t > 24) {
      const yaw = s.ground ? b.yaw : Math.atan2(-s.dz, s.dx);
      this.settle(b, s, s.ground || Math.cos(yaw - b.yaw) > 0 ? yaw : yaw + Math.PI);
      // what is left of the drop and the stroke plays out as he settles
      b.pitch = -0.4; b.fold = 0.05; b.amp = 0.5; b.crouch = 0; b.tail = 0.8; this.doing(b, 'settle', 0.55);
    }
  }

  // ------------------------------------------------------------------ on the ground and on the branch
  /** Where the bill tip is, above the ground under it, with the body tipped by k. */
  tipHeight(b, k) {
    const K = b.K, bp = 0.9 * k, hp = 0.8 * k, c = Math.cos(hp), s = Math.sin(hp);
    const ty = K.tip[1] - K.neck[1], tz = K.tip[2] - K.neck[2];
    const y = ty * c - tz * s + K.neck[1] - 0.026 * k * K.s, z = ty * s + tz * c + K.neck[2] + 0.02 * k * K.s;
    const cb = Math.cos(bp), sb = Math.sin(bp), hy = K.hip[1], hz = K.hip[2];
    const oy = hy - (hy * cb - hz * sb), oz = hz - (hy * sb + hz * cb);
    const up = (oy + y * cb - z * sb - 0.032 * k * K.s) * b.size, fwd = (oz + y * sb + z * cb) * b.size;
    const x = b.base.x + Math.sin(b.yaw) * fwd, zz = b.base.z + Math.cos(b.yaw) * fwd;
    return b.base.y + K.stand * b.size + up - (b.spot?.ground ? this.ground(x, zz) : b.base.y);
  }

  aimPeck(b) {
    let lo = 0, hi = 1.45;
    for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (this.tipHeight(b, m) > 0.002) lo = m; else hi = m; }
    b.peckK = (lo + hi) / 2;
  }

  /** One foot swings while the other holds; the head holds still in space and then darts ahead. */
  walk(b, dt, speed) {
    const T = 0.27, swing = 0.62 * T, sep = b.K.perchSep * b.size;
    const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
    b.gait += dt;
    const n = Math.floor(b.gait / T), t = b.gait - n * T, k = n & 1;
    const go = speed * clamp(b.gait / (2 * T)); // gathers way, so the first foot is not left behind
    b.base.x += sin * go * dt; b.base.z += cos * go * dt;
    if (n !== b.step) { // the other foot lands for good, and this one lifts
      if (b.step >= 0) b.feet[b.step & 1].copy(b.to[b.step & 1]);
      b.step = n;
      b.from[k].copy(b.feet[k]);
      const ahead = speed * (swing + (2 * T - swing) / 2), side = (k ? -1 : 1) * sep;
      const to = b.to[k];
      to.set(b.base.x + sin * ahead + cos * side, 0, b.base.z + cos * ahead - sin * side);
      to.y = this.ground(to.x, to.z);
    }
    const u = clamp(t / swing), f = b.feet[k];
    f.lerpVectors(b.from[k], b.to[k], smooth(u));
    f.y += Math.sin(Math.PI * u) * 0.022 * b.K.s;
    if (u >= 1) f.copy(b.to[k]);
    const A = (speed * T * 0.62) / 2 / b.size, q = t / T;
    b.dz = q < 0.38 ? -A + 2 * A * smooth(q / 0.38) : A - 2 * A * ((q - 0.38) / 0.62);
    b.base.y = (b.feet[0].y + b.feet[1].y) / 2;
    b.crouch = 0.004 * Math.cos((t / T) * TAU);
    b.bp = toward(b.bp, -b.K.upright * 0.55, 8, dt);
    b.roll = Math.sin((b.gait / T) * Math.PI) * 0.035;
  }

  sit(b, dt) {
    const s = b.spot, ground = s.ground, crow = b.kind === 'crow';
    b.t += dt;
    if (ground && (b.pressed -= dt) < 0) { b.pressed = 4; this.press?.(b.pos.x, b.pos.z, 0.55, 0.85, Math.sin(b.yaw), Math.cos(b.yaw)); }
    const t = b.t, u = clamp(t / b.len);
    let hy = 0, hp = 0, gape = 0, bp = 0, crouch = 0, tail = 0, rate = 14, dy = 0, dz = 0;
    if ((b.lookT -= dt) < 0) { b.lookT = rand(0.25, 1.3); b.lookYaw = rand(-1.25, 1.25); b.lookPitch = rand(-0.22, 0.3); }
    switch (b.act) {
      case 'settle': tail = 0.8 * (1 - u); rate = 8; b.fold = toward(b.fold, 1, 9, dt); b.amp = toward(b.amp, 0, 7, dt); b.phase += dt * 22; bp = -0.3 * (1 - u); crouch = 0.03 * Math.sin(Math.PI * u); break;
      case 'walk':
        this.walk(b, dt, b.K.s < 1 ? 0.16 : 0.3);
        break;
      case 'peck': { // down until the bill meets the ground, a tug, up
        const down = smooth(t / 0.2) - smooth((t - 0.5) / 0.22), jab = t > 0.2 && t < 0.5 ? Math.max(0, Math.sin((t - 0.2) * 31)) * 0.09 : 0;
        const k = b.peckK * (down - jab);
        bp = 0.9 * k; hp = 0.8 * k + b.K.upright * 0.8 * (1 - down); dy = -0.026 * k * b.K.s; dz = 0.02 * k * b.K.s; crouch = 0.032 * k * b.K.s; tail = 0.2 * down; rate = 60;
        break;
      }
      case 'swallow': { // head thrown up and back, bill working
        const up = smooth(t / 0.12) - smooth((t - 0.42) / 0.16);
        hp = -0.75 * up; dy = 0.012 * up; gape = up * Math.max(0, Math.sin(t * 28)) * 0.45; bp = -0.08 * up;
        break;
      }
      case 'caw': { // the whole body pumps the call out, tail spread
        const n = Math.floor(t / 0.46), q = (t - n * 0.46) / 0.46, pump = n < 3 ? Math.sin(Math.PI * clamp(q / 0.72)) : 0;
        bp = -0.14 + 0.42 * pump; hp = -0.12 - 0.22 * pump; gape = pump; dz = 0.022 * pump; dy = 0.008 * pump; tail = 0.55 * pump; rate = 30;
        b.fold = 1 - 0.07 * pump;
        if (!b.cawed) { b.cawed = 1; this.say('caw', b, 0.5, rand(0.95, 1.05), 1.5); }
        break;
      }
      case 'preen': { // round to the shoulder or the flank, nibbling
        const on = smooth(t / 0.3) - smooth((t - b.len + 0.3) / 0.3), side = b.len * 10 % 2 < 1 ? 1 : -1;
        hy = side * 2.35 * on; hp = (0.55 + 0.2 * Math.sin(t * 17)) * on; dz = -0.012 * on * b.K.s; bp = 0.1 * on; rate = 12;
        break;
      }
      case 'hop': { // both feet, a real arc under its own weight
        const up = 1.0 * b.K.s + 0.1, air = (2 * up) / G, q = clamp((t - 0.06) / air), h = q > 0 && q < 1 ? up * (q * air) - 0.5 * G * (q * air) ** 2 : 0;
        for (let k = 0; k < 2; k++) b.feet[k].lerpVectors(b.from[k], b.to[k], q).y += h;
        b.base.lerpVectors(a3.addVectors(b.from[0], b.from[1]).multiplyScalar(0.5), b3.addVectors(b.to[0], b.to[1]).multiplyScalar(0.5), q).y += h;
        crouch = t < 0.06 || (q >= 1 && t < air + 0.12) ? 0.016 * b.K.s : 0; bp = 0.12; tail = 0.25 * Math.sin(Math.PI * q); b.fold = 1 - 0.14 * Math.sin(Math.PI * q);
        break;
      }
      default: hy = b.lookYaw; hp = b.lookPitch + b.K.upright * 0.8;
    }
    if (b.act !== 'walk') {
      // stand over the feet, breast up and tail low
      if (b.act !== 'hop') {
        const mx = (b.feet[0].x + b.feet[1].x) / 2, mz = (b.feet[0].z + b.feet[1].z) / 2;
        b.base.x = toward(b.base.x, mx, 8, dt); b.base.z = toward(b.base.z, mz, 8, dt);
        b.base.y = (b.feet[0].y + b.feet[1].y) / 2;
      }
      b.bp = toward(b.bp, bp - (b.act === 'peck' ? 0 : b.K.upright), rate, dt); b.dz = toward(b.dz, dz, rate, dt); b.crouch = toward(b.crouch, crouch, rate, dt); b.roll = toward(b.roll, 0, 8, dt);
      if (b.act !== 'settle') { b.amp = toward(b.amp, 0, 14, dt); b.fold = toward(b.fold, b.act === 'caw' || b.act === 'hop' ? b.fold : 1, 12, dt); }
    } else { hy = b.lookYaw * 0.15; hp = b.K.upright * 0.45; }
    b.headYaw = toward(b.headYaw, hy, b.act === 'preen' ? 9 : 16, dt);
    b.headPitch = toward(b.headPitch, hp, rate, dt);
    b.dy = toward(b.dy, dy, rate, dt);
    b.gape = gape;
    b.tail = toward(b.tail, tail, 10, dt);
    b.pitch = toward(b.pitch, 0, 7, dt);
    b.sweep = toward(b.sweep, 0, 8, dt);
    // what next
    if (t < b.len) return;
    const r = Math.random();
    if (b.act === 'walk') { b.feet[b.step & 1].copy(b.to[b.step & 1]); if (r < 0.65) return this.doing(b, 'peck', 0.75); return this.doing(b, 'look', rand(0.5, 1.8)); }
    if (b.act === 'peck') { if (r < 0.3) return this.doing(b, 'peck', 0.75); return this.doing(b, r < 0.65 ? 'swallow' : 'look', 0.65); }
    if (ground && crow && r < 0.46) { // off to another bit of ground
      let turn = rand(-1.4, 1.4);
      const hx = b.base.x + Math.sin(b.yaw + turn) * 0.6, hz = b.base.z + Math.cos(b.yaw + turn) * 0.6;
      if (!this.openSpot(hx, hz)) turn += Math.PI;
      b.yaw += turn; b.gait = 0; b.step = -1;
      return this.doing(b, 'walk', rand(0.9, 3));
    }
    if (ground && r < (crow ? 0.56 : 0.6)) {
      const turn = rand(-0.8, 0.8), far = (crow ? 0.16 : 0.09) * rand(0.6, 1.3);
      const yaw = b.yaw + turn, cx = b.base.x + Math.sin(yaw) * far, cz = b.base.z + Math.cos(yaw) * far;
      if (this.openSpot(cx, cz)) {
        b.yaw = yaw;
        for (let k = 0; k < 2; k++) {
          const side = (k ? -1 : 1) * b.K.perchSep * b.size;
          b.from[k].copy(b.feet[k]);
          b.to[k].set(cx + Math.cos(yaw) * side, 0, cz - Math.sin(yaw) * side);
          b.to[k].y = this.ground(b.to[k].x, b.to[k].z);
        }
        return this.doing(b, 'hop', 0.4);
      }
    }
    if (ground && r < 0.82) return this.doing(b, 'peck', 0.75);
    if (r < 0.9 && crow) return this.doing(b, 'preen', rand(1.6, 3.5));
    if (r < 0.945 && crow && this.clock > this.quiet.caw) return this.doing(b, 'caw', 1.5);
    if (!crow && Math.random() < 0.3) this.say('tweet', b, 0.3, rand(0.95, 1.08), 1.2);
    return this.doing(b, 'look', rand(0.8, 3));
  }

  // ------------------------------------------------------------------ one bird, one step
  move(b, dt) {
    const stand = b.K.stand * b.size;
    b.boost -= dt;
    if (b.state === 'sit') {
      const scare = this.frozen ? null : this.scary(b.pos.x, b.pos.z, b.spot.ground ? 0 : -3);
      if (scare) { // one after another, never the whole lot at once
        this.nextOff = Math.max(this.nextOff, this.clock) + rand(0.07, 0.22);
        this.lift(b, scare.x, scare.z, Math.min(0.9, this.nextOff - this.clock));
        return this.move(b, 0);
      }
      this.sit(b, dt);
    } else if (b.state === 'off') { // head up, a crouch, and gone
      b.t += dt;
      const u = clamp((b.t - b.late) / 0.16);
      b.headPitch = toward(b.headPitch, -0.25, 20, dt); b.gape = 0; b.act = 'look';
      b.base.y = (b.feet[0].y + b.feet[1].y) / 2;
      b.crouch = 0.03 * b.K.s * u; b.bp = toward(b.bp, -0.35 * u, 20, dt); b.fold = 1 - 0.75 * u * u; b.tail = 0.5 * u; b.dz = toward(b.dz, 0, 20, dt);
      if (u >= 1) { this.pose(b, stand); this.jump(b); }
    }
    if (b.state === 'air') {
      b.t += dt;
      if (b === this.hawk) this.soar(b, dt);
      else if (b.kind === 'song') this.swarm(b, dt);
      else {
        this.fly(b, dt, b.goal.x, b.goal.y, b.goal.z, b.F.cruise);
        if (Math.random() < dt * 0.012) this.say('caw', b, 0.45, rand(0.95, 1.05), 2);
      }
    } else if (b.state === 'land') {
      b.t += dt;
      this.approach(b, dt, b.next);
    }
    if (b.state === 'sit' || b.state === 'off') this.pose(b, stand);
    else {
      turned.set(b.pitch, b.yaw, b.roll);
      b.q.setFromEuler(turned);
      // legs trail back under the tail in flight and swing down and forward to land
      const K = b.K, f = b.state === 'land' && b.step ? b.flare : 0, out = b.boost > 1.2 ? (b.boost - 1.2) / 0.4 : 0, k = Math.max(f, out);
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1;
        a3.set(side * K.perchSep, K.hip[1] - 0.012 * K.s, K.hip[2] - 0.07 * K.s);
        b3.set(side * K.perchSep * 1.2, -K.stand, 0);
        if (f) b3.set(side * K.perchSep * 1.2, -K.stand * 0.9, 0.055 * K.s).applyAxisAngle(ACROSS, -b.pitch); // feet down and ahead, however the body is tipped
        b.local[i].lerpVectors(a3, b3, k);
      }
      b.curl = 1 - f * 0.9;
      b.headYaw = toward(b.headYaw, b.kind === 'hawk' ? Math.sin(this.clock * 0.7) * 0.5 : 0, 4, dt);
      b.headPitch = toward(b.headPitch, b.kind === 'hawk' ? 0.35 : f * 0.6, 6, dt);
      b.dz = toward(b.dz, 0, 8, dt); b.dy = toward(b.dy, 0, 8, dt); b.gape = 0; b.wrap = 0; b.crouch = 0; b.bp = b.pitch;
    }
  }

  /** Puts the body where its feet, crouch and tip say, and the feet into its own frame. */
  pose(b, stand) {
    const K = b.K, pitch = b.bp + b.pitch, c = Math.cos(pitch), s = Math.sin(pitch), hy = K.hip[1], hz = K.hip[2];
    const oy = (hy - (hy * c - hz * s)) * b.size, oz = (hz - (hy * s + hz * c)) * b.size;
    b.pos.set(b.base.x + Math.sin(b.yaw) * oz, b.base.y + stand + oy - b.crouch, b.base.z + Math.cos(b.yaw) * oz);
    turned.set(pitch, b.yaw, b.roll);
    b.q.setFromEuler(turned);
    inv.copy(b.q).invert();
    for (let i = 0; i < 2; i++) b.local[i].copy(b.feet[i]).sub(b.pos).applyQuaternion(inv).divideScalar(b.size);
    b.curl = 0;
    const spot = b.spot;
    if (spot?.ground) {
      const x = b.base.x, z = b.base.z, y = this.ground(x, z), sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
      b.slopeX = (this.ground(x + cos * 0.06, z - sin * 0.06) - y) / 0.06; b.slopeZ = (this.ground(x + sin * 0.06, z + cos * 0.06) - y) / 0.06;
    } else b.slopeX = b.slopeZ = 0;
  }

  /** The flock: keep with the others, not on top of them, and a little each to its own mind. */
  swarm(b, dt) {
    let sx = 0, sy = 0, sz = 0, vx = 0, vy = 0, vz = 0, cx = 0, cy = 0, cz = 0, n = 0;
    const p = b.pos, list = this.songs;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === b || o.state !== 'air') continue;
      const dx = p.x - o.pos.x, dy = p.y - o.pos.y, dz = p.z - o.pos.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 64) continue;
      n++; vx += o.vel.x; vy += o.vel.y; vz += o.vel.z; cx += o.pos.x; cy += o.pos.y; cz += o.pos.z;
      if (d2 < 1.4) { const k = (1.4 - d2) / (Math.sqrt(d2) + 0.05); sx += dx * k; sy += dy * k; sz += dz * k; }
    }
    const f = this.flock.at, wander = this.clock * 0.6 + b.i * 2.4;
    let tx = f.x + Math.sin(wander) * 7, tz = f.z + Math.cos(wander * 0.83) * 7, ty = this.ground(f.x, f.z) + 7 + Math.sin(wander * 0.37) * 3;
    if (n) {
      tx = tx * 0.55 + (cx / n + (vx / n) * 1.2) * 0.45; ty = ty * 0.7 + (cy / n + vy / n) * 0.3; tz = tz * 0.55 + (cz / n + (vz / n) * 1.2) * 0.45;
    }
    b.vel.x += sx * 3.5 * dt; b.vel.y += sy * 2 * dt; b.vel.z += sz * 3.5 * dt;
    this.fly(b, dt, tx, ty, tz, b.F.cruise * (0.92 + 0.16 * Math.sin(wander * 1.7)));
    if (Math.random() < dt * 0.025) this.say('tweet', b, 0.3, rand(0.95, 1.1), 1.4);
  }

  soar(b, dt) {
    const t = this.thermal;
    if ((t.timer -= dt) < 0) { t.gone = !t.gone; t.timer = t.gone ? rand(45, 110) : rand(80, 160); }
    const far = Math.hypot(t.at.x - EYE.x, t.at.z - EYE.z);
    if (far > 150) { t.at.x += (EYE.x - t.at.x) * dt * 0.02; t.at.z += (EYE.z - t.at.z) * dt * 0.02; }
    const around = Math.atan2(b.pos.x - t.at.x, b.pos.z - t.at.z) + 0.5, r = t.gone ? 320 : 30;
    const y = this.ground(t.at.x, t.at.z) + (t.gone ? 140 : t.high);
    this.fly(b, dt, t.at.x + Math.sin(around) * r, y, t.at.z + Math.cos(around) * r, b.F.cruise, clamp(y - b.pos.y, -0.5, 1.4));
  }

  // ------------------------------------------------------------------ sound
  async load() {
    this.soundState = 1;
    try {
      const get = async (f) => { const r = await fetch(place(`sounds/${f}`)); if (!r.ok) throw new Error(f); return r; };
      const s = this.sound, [list, bytes] = await Promise.all([get('birds.json').then((r) => r.json()), get('birds.m4a').then((r) => r.arrayBuffer())]);
      const buffer = await new Promise((ok, no) => s.ctx.decodeAudioData(bytes, ok, no)), lead = s._lead(buffer);
      s.buffers.birds = buffer;
      for (const [name, takes] of Object.entries(list.sprite)) s.index.sprite[name] = takes.map(([from, length]) => [from + lead, length, 'birds']);
      this.soundState = 2;
    } catch { /* silent without them */ }
  }

  /** One call from where the bird is; `gap` keeps the next of its sort away that long. */
  say(name, b, level, rate, gap) {
    if (this.soundState !== 2 || this.clock < this.quiet[name] || !this.sound._live()) return;
    this.quiet[name] = this.clock + gap * rand(1, 2.2);
    this.sound._shot(name, level, 0, rate, this.sound.muffle, this.sound.ctx.currentTime, b.pos);
  }

  // ------------------------------------------------------------------ each frame
  update(dt, camera, time) {
    if (!this.ready) return;
    const e = camera.matrixWorld.elements;
    EYE.set(e[12], e[13], e[14]); AHEAD.set(-e[8], 0, -e[10]).normalize();
    this.clock = time ?? this.clock + dt;
    this.near = this.threats();
    if (!this.placed) { if (this.trees && !this.trees.ready) return; this.populate(); }
    const s = this.sound;
    if (!this.soundState && s?.ctx && s.index && s.buffers.shots) this.load();
    if (dt > 0) {
      if ((this.tick -= dt) < 0) { if (!this.frozen) this.direct(0.5); this.tick = 0.5; }
      for (let i = 0; i < this.all.length; i++) this.move(this.all[i], dt);
    }
    this.draw();
  }

  draw() {
    const M = this.meshes;
    for (const k in M) M[k].n = 0;
    for (let i = 0; i < this.all.length; i++) {
      const b = this.all[i], p = b.pos, close = p.distanceToSquared(EYE) < NEAR[b.kind] ** 2, m = M[b.kind + (close ? 0 : 1)], d = m.data, o = m.n++ * SLOTS;
      d[o].set(p.x, p.y, p.z, b.size);
      d[o + 1].set(b.q.x, b.q.y, b.q.z, b.q.w);
      d[o + 2].set(b.phase % TAU, b.amp, b.fold, b.sweep);
      d[o + 3].set(b.tail, b.headYaw, b.headPitch, b.gape);
      d[o + 4].set(b.local[0].x, b.local[0].y, b.local[0].z, b.hen);
      d[o + 5].set(b.local[1].x, b.local[1].y, b.local[1].z, b.yaw);
      d[o + 6].set(b.dz, b.dy, b.sway ? b.swayAt : b.slopeX, b.slopeZ);
      d[o + 7].set(b.curl, b.wrap, b.sway, 0);
    }
    for (const k in M) { const m = M[k]; m.mesh.geometry.instanceCount = m.n; m.mesh.visible = m.n > 0; }
  }

  dispose() {
    this.dead = true; this.ready = false;
    for (const k in this.meshes) { const m = this.meshes[k].mesh; this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.meshes = {};
  }
}

const ACROSS = new THREE.Vector3(1, 0, 0);
