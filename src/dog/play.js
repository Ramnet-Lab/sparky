/**
 * What the two dogs play at with each other. Cuervo is ten times Boozy's weight and never uses it: he bows, waits to be
 * chased, lets himself be caught, and gives up the rope a little at a time, so that Boozy pulls him in and wins.
 * Everything here is only what they want: their own paws carry them, as anywhere else.
 */
import * as THREE from 'three/webgpu';
import { origin, onShift } from '../world/space.js';
import { water } from '../world/height.js';
import { Rope } from './rope.js';

const { clamp, lerp } = THREE.MathUtils, V = () => new THREE.Vector3(), R = Math.random;
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a)), soft = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const flat = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const a = V(), b = V(), down = V();

/** Where a dog holds something: behind the lip, under the nose. */
function mouth(d, out) {
  const o = d.body, size = o.size * o.k.snout;
  a.copy(o.noseAt).sub(o.headAt); down.set(0, -1, 0).applyQuaternion(o.q.head).applyQuaternion(o.root.quaternion);
  return out.copy(o.headAt).addScaledVector(a, 0.80).addScaledVector(down, 0.052 * size);
}

export class Play {
  /** big, small: Cuervo and Boozy. horse: his stride. clear(x, z): room for a rope there. */
  constructor({ scene, ground, big, small, horse, clear }) {
    Object.assign(this, { big, small, horse, clear }); big.play = small.play = this;
    this.rope = new Rope({ scene, ground }); this.kind = null; this.wait = 18 + R() * 20; this.t = 0; this.part = ''; this.last = R() < 0.5 ? 'tug' : 'chase';
    this.bites = [V(), V()]; this.center = V(); this.goes = 0; this.lost = 0; this.balls = [{}, {}];
    onShift((dx, dz) => { for (const p of [this.center, ...this.bites]) { p.x += dx; p.z += dz; } });
  }

  /** Leaves the rope somewhere round a place. */
  drop(x, z, least = 4, most = 9) {
    for (let i = 0; i < 30; i++) { const h = R() * 6.283, r = lerp(least, most, R()), px = x + Math.sin(h) * r, pz = z + Math.cos(h) * r; if (water(px + origin.x, pz + origin.z) < -0.05 && this.clear(px, pz)) { this.rope.put(px, pz, R() * 6.283); return true; } }
    return false;
  }
  free(d) { return !d.called && !d.busy && d.doing !== 'game' && d.doing !== 'yield' && d.doing !== 'drink' && d.body.pose !== 'belly'; }
  get ready() {
    const { big, small, horse } = this, her = big.her;
    return horse.speed < 0.5 && !(her?.on && her.speed > 0.3) && this.free(big) && this.free(small) && flat(big.place, small.place) < 16 && flat(big.place, horse.place) < 18 && big.puff < 0.6 && small.puff < 0.6;
  }
  begin(kind) {
    this.kind = kind; this.last = kind; this.center.copy(this.big.place); this.goes = 2 + (R() < 0.5 ? 1 : 0); this.side = R() < 0.5 ? 1 : -1;
    for (const d of [this.big, this.small]) d.begin('game', 90);
    this.next(kind === 'tug' ? 'fetch' : 'ask');
  }
  next(part) { this.part = part; this.t = 0; this.said = 0; this.crept = 0; }
  /** The game is over, however it ended. */
  end(happy = true) {
    const { big, small } = this; this.kind = null; this.wait = 35 + R() * 55; this.rope.held[0] = this.rope.held[1] = null;
    for (const d of [big, small]) { d.body.grip = 0; if (d.doing === 'game') d.begin(happy && d === big ? 'shake' : 'follow', happy && d === big ? 1.6 : 7); }
  }

  /** Once a frame, before the dogs. */
  update(dt) {
    const { big, small, rope, horse } = this;
    if (!this.kind) {
      if ((this.wait -= dt) < 0 && this.ready) this.begin(this.last === 'chase' && flat(rope.middle, big.place) < 22 ? 'tug' : 'chase');
      // left far behind and out of sight, it turns up again near them: one of them brought it along
      if (flat(rope.middle, horse.place) > 60) { this.lost += dt; if (this.lost > 3 && horse.speed < 6) { b.copy(horse.place); if (this.drop(b.x - Math.sin(horse.yaw) * 14, b.z - Math.cos(horse.yaw) * 14, 0, 6)) this.lost = 0; } }
    } else if (big.doing !== 'game' || small.doing !== 'game') this.end(false);
    else { this.t += dt; if (this.t > 26) this.end(false); }
    [big, small].forEach((d, i) => { if (d.body.grip) mouth(d, this.bites[i]); const c = this.balls[i], s = d.size, y = d.body.yaw, k = 0.10 * d.reach; c.x = d.place.x + Math.sin(y) * k; c.z = d.place.z + Math.cos(y) * k; c.y = d.place.y + 0.42 * d.tall; c.r = 0.12 * s * d.body.k.wide; });
    rope.update(dt, this.balls);
  }
  /** What this dog does in it. */
  turn(d, dt) { this[this.kind + (d === this.big ? 'Big' : 'Small')]?.(d, dt); }
  watch(d, o, up = 0.8) { d.body.look = d.eyed.set(o.place.x + Math.sin(o.body.yaw) * 0.3 * o.reach, o.place.y + up * o.tall, o.place.z + Math.cos(o.body.yaw) * 0.3 * o.reach); }

  // ---------------------------------------------------------------- chase me
  chaseBig(d, dt) {
    const o = this.small, b = d.body, p = d.place, q = o.place, gap = flat(p, q), t = this.t;
    b.wag = 1; this.watch(d, o);
    if (this.part === 'ask') { // down in front, his behind in the air and going: come and get me
      if (gap > 5 && !this.crept) { d.goal.copy(q); d.go(q.x, q.z, 4, 3.4); this.t = Math.min(t, 0.2); return; }
      this.crept = 1; d.face(q.x, q.z);
      if (Math.abs(d.turn) < 0.5 || t > 1.5) d.want = 'bow';
      if (b.pose === 'bow') { b.wiggle = 0.55; b.bean = Math.sin(t * 9) * 0.5; if (this.said < 1 && t > 0.8) { this.said = 1; d.bark('woo'); } if (this.said < 2 && t > 2.2) { this.said = 2; d.bark(); } }
      if (b.pose === 'bow' && t > 1.2 && (gap < 0.75 + 0.5 * (d.reach + o.reach) * 0.5 || t > 7)) { this.next('run'); this.for = 4 + R() * 3; b.bean = 0; d.want = 'stand'; }
    } else if (this.part === 'run') { // off, and never so fast that he would lose him
      b.look = null; b.bean = 0; d.want = b.pose === 'bow' ? 'stand' : t > 0.7 ? 'tuck' : 'stand';
      let h = gap > 0.05 ? Math.atan2(p.x - q.x, p.z - q.z) : b.yaw; h += this.side * 0.75 * Math.sin(t * 1.4 + 0.6); // he jinks
      const off = flat(p, this.center), home = Math.atan2(this.center.x - p.x, this.center.z - p.z); h += near(home + this.side * 0.9 - h) * soft(off, 4, 9);
      d.goal.set(p.x + Math.sin(h) * 5, 0, p.z + Math.cos(h) * 5); d.go(d.goal.x, d.goal.z, 9, 0.1);
      d.wish = clamp(Math.max(o.speed, 2.6) + (1.9 - gap) * 1.5, 2.2, 8);
      if (t > this.for) this.next(--this.goes > 0 ? 'ask' : 'caught');
    } else { // enough: he lies down for him
      if (t < 0.5 || (gap > 1.5 && t < 4)) { d.wish = t < 0.5 ? 1.5 : 0; d.course = b.yaw; if (t > 0.5) d.face(q.x, q.z); return; }
      if (d.want !== 'lie') { d.want = 'lie'; this.over = 0; }
      b.wag = 1; if (b.pose === 'lie') { this.over += dt; if (this.over > 3.6) this.end(); }
    }
  }
  chaseSmall(d, dt) {
    const o = this.big, b = d.body, p = d.place, q = o.place, gap = flat(p, q), t = this.t;
    this.watch(d, o, 0.7); b.wag = 0.7;
    if (this.part === 'ask') {
      if (o.body.pose !== 'bow' || t < 1.5) { b.proud = 1; b.wag = 0.3; d.face(q.x, q.z); return; } // he lets him wait
      b.proud = 0; b.nose = gap > 1.6 ? 0.10 : null; d.goal.copy(q); d.go(q.x, q.z, 5, 0.5); d.wish = Math.max(d.wish, 1.6);
      if (this.said < 3 && gap < 2.2) { this.said = 3; d.bark(); }
    } else if (this.part === 'run') {
      const x = q.x - Math.sin(o.body.yaw) * 0.45, z = q.z - Math.cos(o.body.yaw) * 0.45;
      b.nose = null; d.goal.set(x, 0, z); d.go(x, z, 8.5, 0.15); if (gap > 0.9) d.wish = clamp(o.speed + (gap - 0.8) * 1.4, 2, 8.5);
      if (t > this.said * 1.7 + 0.8) { this.said++; d.bark(R() < 0.7 ? 'bark' : 'growl'); }
    } else { // and stands over him, chest out: that is settled, then
      const h = o.body.yaw, s = -this.side, x = q.x + Math.sin(h) * 0.35 + Math.cos(h) * s * 0.62, z = q.z + Math.cos(h) * 0.35 - Math.sin(h) * s * 0.62;
      d.goal.set(x, 0, z); if (d.go(x, z, 3, 0.15) < 0.4 || t > 3) { d.face(q.x, q.z); b.proud = 1; if (o.body.pose === 'lie' && this.said < 1) { this.said = 1; d.utter('growl', { level: 0.7 }); } }
    }
  }

  // ---------------------------------------------------------------- tug of war
  /** Goes to an end of the rope and takes it. True once he has it. */
  take(d, i, dt) {
    const b = d.body, at = this.rope.end(i), p = d.place, reach = 0.47 * d.reach, bite = this.bites[d === this.big ? 0 : 1], gap = flat(p, at);
    d.goal.set(at.x, 0, at.z); b.look = d.eyed.copy(at);
    if (gap > reach + 0.12) { d.go(at.x, at.z, 3.2, reach); d.wish = Math.max(d.wish, 0.5); b.nose = gap < reach + 0.8 ? 0.10 * d.tall : null; return false; }
    d.face(at.x, at.z); b.nose = Math.max(0.012, at.y - p.y - 0.01); mouth(d, bite);
    const dx = at.x - bite.x, dz = at.z - bite.z, off = Math.hypot(dx, dz), k = Math.min(0.45, off * 3) / (off || 1);
    b.shove.x += dx * k; b.shove.z += dz * k; b.gape = 0.3; // the last bit, by small steps
    this.crept += dt;
    if (bite.distanceTo(at) < 0.07 || this.crept > 3 && bite.distanceTo(at) < 0.16) { b.grip = 1; b.gape = 0; this.rope.held[i] = bite; this.crept = 0; return true; }
    return false;
  }
  tugSmall(d, dt) {
    const o = this.big, b = d.body, t = this.t; b.wag = 0.6; if (this.part !== 'fetch') this.watch(d, o, 0.75);
    if (this.part === 'fetch') { // it is his rope
      if (this.mine === undefined) this.mine = flat(d.place, this.rope.end(0)) < flat(d.place, this.rope.end(1)) ? 0 : 1;
      if (this.take(d, this.mine, dt)) this.next('offer');
    } else if (this.part === 'offer') { // here, take the other end
      b.nose = null; b.proud = 1; d.face(o.place.x, o.place.z);
    } else if (this.part === 'tug') this.pull(d, o, dt);
    else { // won: a lap of honor with it, dragging
      const x = o.place.x, z = o.place.z, h = Math.atan2(d.place.x - x, d.place.z - z) + this.side * 0.8; b.nose = null; b.proud = 1; b.wag = 1;
      if (t < 0.35) { b.shove.x -= Math.sin(b.yaw) * 0.9; b.shove.z -= Math.cos(b.yaw) * 0.9; d.face(x, z); return; } // it came loose all at once
      d.goal.set(x + Math.sin(h) * 2.6, 0, z + Math.cos(h) * 2.6);
      if (t < 6.5) { d.go(d.goal.x, d.goal.z, 2.6, 0.1); d.wish = 2.3; } else { this.rope.held[this.mine] = null; b.grip = 0; this.mine = undefined; if (t > 7.2) this.end(); }
    }
  }
  tugBig(d, dt) {
    const o = this.small, b = d.body, t = this.t; b.wag = 0.9; if (this.part !== 'offer') this.watch(d, o, 0.8);
    if (this.part === 'fetch') { const m = this.rope.middle; if (flat(d.place, m) > 2.4) { d.goal.copy(m); d.go(m.x, m.z, 2.6, 1.9); } else d.face(m.x, m.z); if (t > 14) { this.mine = undefined; this.end(false); } } else if (this.part === 'offer') {
      if (t > 0.7 && this.take(d, 1 - this.mine, dt)) { this.next('tug'); this.for = 9 + R() * 4; this.set = 0; }
      if (t > 12) { this.mine = undefined; this.end(false); }
    } else if (this.part === 'tug') {
      this.pull(d, o, dt);
      if (t > this.for) { b.grip = 0; this.rope.held[1 - this.mine] = null; this.next('won'); d.want = 'stand'; b.nose = null; }
    } else { d.face(o.place.x, o.place.z); b.wag = 1; if (t > 0.9 && t < 5) { d.want = Math.abs(d.turn) < 0.6 || b.pose === 'bow' ? 'bow' : 'stand'; b.wiggle = 0.5; if (!this.said) { this.said = 1; d.bark('woo'); } } else d.want = 'stand'; }
  }
  /** Both lean back on it. The rope lets neither go farther than its length; which way the two of them move is who pulls harder, and that is Cuervo's to decide. */
  pull(d, o, dt) {
    const b = d.body, mine = d === this.big, [m, s] = this.bites, dx = s.x - m.x, dz = s.z - m.z, far = Math.hypot(dx, dz) || 1, ux = dx / far, uz = dz / far, t = this.t;
    if (mine) { // toward Boozy is more than nothing: at first he gives him a fight, then less and less of one
      const heave = Math.max(0, Math.sin(t * 5.2)) ** 2, tease = 0.30 * Math.max(0, Math.sin(t * 1.25 + 2.6)) * (1 - soft(t, this.for * 0.45, this.for * 0.7));
      this.goes_ = (0.10 + 0.42 * soft(t, 1, this.for * 0.6)) * (0.35 + 1.3 * heave) * soft(t, 0.5, 1.6) - tease;
    }
    const slack = (far - this.rope.long * 0.94) * 4, v = (this.goes_ ?? 0) + (mine ? 0.5 : -0.5) * clamp(slack, -0.7, 0.7);
    b.shove.x += ux * v; b.shove.z += uz * v;
    d.face(o.place.x, o.place.z, 0.8); d.want = 'tug';
    const whip = Math.sin(t * 11 + (mine ? 1.2 : 0)) * soft(Math.sin(t * 1.9 + (mine ? 0 : 1.6)), 0.2, 0.8); // he worries it
    b.look = d.eyed.set(o.body.headAt.x + uz * whip * 0.28, o.body.headAt.y + (mine ? 0 : 0.05), o.body.headAt.z - ux * whip * 0.28); b.tilt = whip * 0.22;
    b.nose = mine ? Math.max(0.16, this.small.body.noseAt.y - this.small.place.y + 0.10) : null; b.excite = 1;
    const n = mine ? 'nb' : 'ns'; this[n] = (this[n] ?? 0.4) - dt; if (this[n] < 0) { this[n] = (mine ? 2.4 : 1.3) + R() * 1.6; d.utter(mine ? 'grunt' : 'growl', { level: mine ? 0.5 : 0.7 }); }
  }
}
