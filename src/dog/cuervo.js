/**
 * Cuervo's mind. A boxer: glued to his people and his horse, always a little too much, asleep a minute later.
 * He keeps near Sparky, clear of his feet; sniffs, runs mad circles, bows and barks to play, lays a paw on Sparky's leg to be noticed;
 * a whistle brings him at a run, and he stays to be rubbed. He pants, sneezes, talks, snores, and now and then he goes
 * after the wild horses.
 */
import * as THREE from 'three/webgpu';
import { Dog } from './dog.js';
import { share, origin } from '../world/space.js';
import { pondsNear, water } from '../world/height.js';

const R = Math.random, { clamp } = THREE.MathUtils;
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const soft = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const elbow = new THREE.Vector3(), knee = new THREE.Vector3();
/** What comes out of his throat, as against his nose and his feet: one at a time, well spaced. */
const VOICES = new Set(['bark', 'woo', 'whine', 'grunt', 'woof', 'whimper', 'yawl', 'snore']);
const TROT = 5.5; // m/s: faster than this and he has been running
const KEEP = 3; // m of daylight he leaves a wild horse

export class Cuervo extends Dog {
  /** dog: what loadCuervo() gave. herd: the wild horses, if there are any. */
  constructor(world) {
    super(world, { tracks: true });
    this.herd = world.herd ?? null; this.trees = world.trees;
    this.clock = 0; this.gap = 0; this.lull = 0; this.chain = 0; this.spoke = -99; // voices: none before `gap`, few before `lull`
    this.ran = 0; this.fast = 0; this.hot = 0; this.sunned = 0; this.look1 = 0; this.keen = false;
    this.itch = 0; this.sneezing = -1; this.sniffed = false; this.breathed = 4;
    this.slept = 0; this.snored = 0; this.petted = false; this.asking = false; this.parted = -99;
    this.armed = true; this.greet = true; this.rest3 = 0; // the band must go off before it can tempt him again; and 3 minutes between chases
    this.chaser = { place: this.place, speed: 0 };
    this.gaze = 0; this.prey = null; this.hitX = 0; this.hitZ = 0; this.solids = []; this.used = 0;
  }

  odds(pool) { return { sniff: 3, zoom: 2.6 * (1 - this.puff) ** 2, bow: 2.2 * (1 - this.puff), watch: 1.4 + this.puff, rest: 0.4 + 4 * this.puff, knock: 1.3, stretch: this.puff < 0.2 ? 0.7 : 0, drink: pool ? 1 + 2.5 * this.puff : 0 }; }
  lasts() { return { ...super.lasts(), knock: 20, rest: 20 + R() * 30 }; }

  /**
   * Hey. He comes up beside Sparky's foreleg and lays a paw on it, pats it twice, leaves it there and looks up at him.
   * The spot is found on Sparky's own skin, and kept: the paw is on him, not near him.
   */
  knock(dt) {
    const s = this.stride, b = this.body, p = this.place, S = this.beast, sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
    if (!S || s.speed > 0.15) { this.t = 99; return; }
    b.wag = 0.8;
    if (!this.part) { this.part = 1; const dx = p.x - s.place.x, dz = p.z - s.place.z; this.flank = dx * cos - dz * sin >= 0 ? 1 : -1; this.leg = null;
      const of = (n) => S.coat.skeleton.bones.find((q) => q.name.replace(/[.]/g, '') === `DEF-${n}${this.flank > 0 ? 'L' : 'R'}`); this.bones_ = [of('forearm'), of('forefoot')]; }
    // the leg is where the leg is: on the line from its elbow to its knee, level with his chest
    const [bone, below] = this.bones_, high = p.y + 0.46; elbow.setFromMatrixPosition(bone.matrixWorld); knee.setFromMatrixPosition(below.matrixWorld);
    elbow.lerp(knee, Math.max(0, Math.min(1, (elbow.y - high) / (elbow.y - knee.y || 1))));
    // he stands out from it and a little ahead of it, turned in toward it
    const side = this.flank, legX = elbow.x, legZ = elbow.z, out = 0.66, fore = 0.2;
    const x = legX + cos * side * out + sin * fore, z = legZ - sin * side * out + cos * fore, off = Math.hypot(x - p.x, z - p.z);
    b.look = this.eyed.set(s.place.x + sin * 1.1, s.place.y + 1.45, s.place.z + cos * 1.1); // up at his face
    if (this.part === 1) {
      this.goal.set(x, 0, z);
      if (off > 0.30 && this.t < 9) { this.go(x, z, 1.8, 0.1); return; }
      this.face(legX, legZ); const k = Math.min(0.5, off * 3) / (off || 1); if (off > 0.04) { b.shove.x += (x - p.x) * k; b.shove.z += (z - p.z) * k; }
      if (off < 0.10 && Math.abs(this.turn) < 0.16 && this.still) {
        // the paw on the side the leg is, and the spot on the front of that leg level with his chest
        const lx = legX - p.x, lz = legZ - p.z, l = this.paw_ = b.legs.find((q) => q.k && q.s === (lx * Math.cos(b.yaw) - lz * Math.sin(b.yaw) >= 0 ? 1 : -1)); b.side = l.s;
        const from = this.eye_ ??= p.clone(), way = this.way_ ??= p.clone(); from.set(p.x + Math.cos(b.yaw) * l.s * 0.09 + Math.sin(b.yaw) * 0.1, high, p.z - Math.sin(b.yaw) * l.s * 0.09 + Math.cos(b.yaw) * 0.1);
        way.set(legX, from.y, legZ).sub(from).setY(0).normalize(); S.pose();
        const hit = S.ray(from, way);
        if (!hit || hit.far > 0.55) { if (this.t > 11) this.t = 99; b.shove.addScaledVector(way, 0.35); return; } // out of reach: a step closer first
        this.leg = bone.worldToLocal(hit.point.clone()); this.out = way.clone().negate(); this.on = p.clone(); this.part = 2; this.t = 0; this.taps = 0;
      } else if (this.t > 11) this.t = 99;
      return;
    }
    const t = this.t, l = this.paw_, up = t < 4.4; this.face(legX, legZ); this.want = up ? 'paw' : 'stand'; l.pull = up ? 1 : 0;
    // two pats, then it stays; the pad's own thickness keeps it on the skin and not in it
    const lift = t < 0.45 ? 1 - t / 0.45 : t < 1.5 ? Math.abs(Math.sin((t - 0.45) / 0.525 * Math.PI)) * 0.55 : 0;
    this.on.copy(this.leg); bone.localToWorld(this.on); this.on.addScaledVector(this.out, 0.026 + lift * 0.10); this.on.y += lift * 0.05 - 0.05 * Math.max(0, Math.min(1, (t - 3.4) / 1)); // and slides off
    l.on = up ? this.on : null;
    if (this.taps === 0 && t > 0.45) { this.taps = 1; this.onNews?.('knock'); }
    if (this.taps === 1 && t > 1.7) { this.taps = 2; this.utter('whine', { level: 0.5 }); }
    if (t > 5.2) this.t = 99;
  }

  get busy() { return this.doing === 'chase'; }

  // ---------------------------------------------------------------- his voice
  /** Whether he may give tongue: nothing else sounding, and long enough since the last. must: it is too good to keep in. */
  may(must = false) { return !this.voice && this.sneezing < 0 && this.clock >= this.gap && (must || this.clock >= this.lull); }
  say(name, how, must) {
    if (!VOICES.has(name)) return super.say(name, how);
    if (!this.may(must)) return null;
    const s = super.say(name, how);
    if (!s) return s;
    this.gap = this.clock + s.seconds + 4;
    if (name !== 'snore') { // three close together, and he has said his piece for a while
      this.chain = this.clock - this.spoke < 15 ? this.chain + 1 : 1; this.spoke = this.clock;
      if (this.chain >= 3) { this.lull = this.clock + 30; this.chain = 0; }
    }
    return s;
  }
  bark(role) { if (this.may()) super.bark(role); }
  /** The long whine that talks: he wants something. */
  plead() { return this.may() && this.say(R() < 0.5 ? 'whimper' : 'yawl', { rate: 0.95 + R() * 0.1 }); }

  // ---------------------------------------------------------------- every frame
  update(dt) {
    const b = this.body, s = this.stride, p = this.place, h = this.her?.on ? this.her : s;
    this.clock += dt;
    super.update(dt);
    const away = Math.hypot(p.x - h.place.x, p.z - h.place.z);
    // the jaw, for the voices the rest of him does not know
    if (this.voice?.name === 'whimper') b.gape = this.voice.loud(this.voice.t) * 0.25;
    else if (this.voice?.name === 'yawl') b.gape = this.voice.loud(this.voice.t) * 0.55;

    // asleep: eyes shut, and after a good while a snore on every other breath
    this.slept = this.doing === 'rest' && b.pose === 'lie' && this.still ? this.slept + dt : 0;
    if (this.doing !== 'stay') b.squint += ((this.slept > 8 ? 1.5 : 0) - b.squint) * (1 - Math.exp(-dt * 2));
    const breath = Math.floor(b.breath / 2);
    if (this.slept > 20 && breath !== this.snored && b.pant < 0.3) this.say('snore', { level: 0.8 });
    this.snored = breath;

    // his nose, when his mouth is shut and she is near enough to hear it
    if (b.pant < 0.2 && (this.far < 3.5 || away < 5) && !this.slept) { this.breathed -= dt; if (this.breathed < 0 && !this.voice) { this.breathed = 6 + R() * 8; this.say('nose', { level: 0.7 }); } }

    // what he wants of her
    if (this.touch > 0) { this.petted = true; this.asking = false; }
    if (!this.called && this.petted && this.doing !== 'stay') this.petted = false;
    if (this.doing === 'stay' && this.petted && !this.asking && this.quiet > 6 && away < 5 && this.plead()) this.asking = true;
    if (this.here) this.parted = this.clock;
    if (this.clock - this.parted < 8 && s.speed > 1.5 && !this.her?.on && away > 3 && this.plead()) this.parted = -99; // she is riding off without him

    this.tempt(dt);
    this.chaser.speed = this.speed;
    this.sneezes(dt);
  }

  pants(dt) { // boxers pant: after a run, out of breath, in the sun, and for pure interest
    this.fast = this.speed > TROT ? this.fast + dt : 0; // a few quick steps to catch up are not a run
    this.ran = this.fast > 2 ? 25 : Math.max(0, this.ran - dt);
    if ((this.look1 -= dt) <= 0) { // the sun and the shade are looked at once a second
      this.look1 = 1; const sun = share.sun.value, p = this.place;
      this.sunned = sun.y > 0.35 && this.trees.shade(p.x, p.y, p.z, sun) < 0.4 ? Math.min(150, this.sunned + 1) : Math.max(0, this.sunned - 4);
    }
    const asleep = this.slept > 8; // in the sun it comes in spells: between them his mouth shuts and his nose is heard
    const now = Math.max(super.pants(), 0.8 * soft(this.ran, 0, 9), this.puff > 0.2 ? 0.7 : 0,
      asleep ? 0 : this.sunned > 120 && this.clock % 45 < 30 ? 0.45 : 0, this.keen && this.doing === 'watch' && this.part === 2 ? 0.65 : 0, this.doing === 'chase' && this.part >= 2 ? 1 : 0);
    this.hot = now > this.hot ? now : Math.max(now, this.hot - dt * 0.09); // it goes off slowly
    return this.hot;
  }

  // ---------------------------------------------------------------- sneezing
  sneeze() { this.itch = 4; }
  sneezes(dt) {
    const b = this.body;
    if (this.sneezing < 0) {
      if (this.itch <= 0) return;
      this.itch -= dt;
      if (this.voice && VOICES.has(this.voice.name) || this.speed > 1.5 || b.nose !== null || b.pose === 'belly' || this.doing === 'chase') return;
      this.itch = 0; this.sneezing = 0;
    }
    const was = this.sneezing, t = this.sneezing += dt;
    if (was < 0.42 && t >= 0.42) this.say('sneeze', { level: 0.8 });
    b.jolt = t < 0.42 ? -0.5 * soft(t, 0, 0.35) : t < 0.7 ? -0.5 + 1.45 * soft(t, 0.42, 0.52) : 0.95 * (1 - soft(t, 0.7, 0.95)); // back, snap down, up again
    if (t > 0.75 && this.doing !== 'shake') b.shake = 0.4 * Math.sin(Math.PI * clamp((t - 0.75) / 0.65, 0, 1)); // and the loose face
    if (t > 1.4) { this.sneezing = -1; b.jolt = 0; }
  }

  posture(dt) { // the last word on where he looks before his body moves: at the horses while he tells them off
    if (this.clock < this.gaze && this.herd?.horses) this.body.look = this.eyed;
    super.posture(dt);
  }

  begin(doing, long) {
    const was = this.doing;
    super.begin(doing, long);
    if (doing !== 'chase') { this.prey = null; if (this.herd?.chaser === this.chaser) this.herd.chaser = null; }
    if ((was === 'zoom' || was === 'game' || was === 'bow') && R() < 0.3) this.itch = 4; // boxers sneeze when they play
    if (doing === 'watch') this.keen = R() < 0.75;
    this.sniffed = false;
  }

  // ---------------------------------------------------------------- his ways with what any dog does
  sniff(dt) {
    super.sniff(dt);
    if (!(this.pause > 0)) this.sniffed = false;
    else if (!this.sniffed && !this.voice) { this.sniffed = true; if (R() < 0.6) { this.say('huff', { level: 0.8 }); this.next.sniff = 0.8 + R(); } }
  }
  bow(dt, away) {
    const b = this.body;
    if (this.part && this.t > 4.8 && this.stride.speed < 0.5) { // nobody has taken him up on it: down he goes again, and says so
      const s = this.stride; this.face(s.place.x, s.place.z); this.want = 'bow'; b.wag = 1; b.look = this.eyed.set(s.place.x, s.place.y + 1.3, s.place.z);
      if (this.part < 9) { this.long = 9; if (this.plead()) { this.part = 9; this.long = this.t + 2; } } // it waits its turn to speak
      if (this.t > 8 || this.part === 9 && this.t > this.long - 0.2) this.begin('zoom', 5);
      return;
    }
    const was = this.t - dt;
    super.bow(dt, away);
    if (this.part && was < 2.7 && this.t >= 2.7 && R() < 0.3) this.itch = 2;
  }
  rest(dt) {
    const b = this.body;
    if (!this.part && (this.shaded = this.puff > 0.6 && this.shady())) { this.part = 1; this.long = Math.max(this.long, 30); }
    if (this.shaded && this.part && this.t <= 10 && this.go(this.goal.x, this.goal.z, 2.6, 0.5) >= 0.5) return; // making for the shade
    super.rest(dt);
    if (this.slept > 6) { b.look = null; b.wag = 0; }
  }
  /** Sets the goal under the nearest crown within 20 m, if there is one he can lie down in. */
  shady() {
    const p = this.place, sun = share.sun.value, a0 = R() * 6.28;
    for (let r = 0; r <= 20; r += 4) for (let i = 0; i < (r ? 10 : 1); i++) {
      const a = a0 + i * 0.628, x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (this.trees.shade(x, p.y, z, sun) < 0.6 || water(x + origin.x, z + origin.z) > 0) continue;
      this.path.around(x, z, 3);
      if (this.path.clear(x, z, 0, 0.7) < 0.6 || this.path.clear(x, z, Math.PI, 0.7) < 0.6) continue;
      this.goal.set(x, 0, z); return true;
    }
    return false;
  }
  give(boss, herding) { if (this.doing !== 'chase') super.give(boss, herding); } // nobody herds him off a chase
  choose() {
    const p = this.place;
    if (this.puff > 0.6 && this.stride.speed < 0.5 && this.doing !== 'drink' && this.doing !== 'rest') { // hot: water, or shade
      const pool = pondsNear(p.x + origin.x, p.z + origin.z, 20)[0];
      if (pool && R() < 0.5) { this.pool = pool; this.begin('drink', this.lasts().drink); } else this.begin('rest', this.lasts().rest);
      return;
    }
    super.choose();
  }

  // ---------------------------------------------------------------- the wild horses
  /** Daylight from a spot to the nearest wild horse; leaves that horse in `prey` and the nearest bit of it in hitX, hitZ. */
  wildGap(x, z) {
    let best = 1e9; this.prey = null;
    if (!this.herd?.placed) return best;
    for (const h of this.herd.horses) {
      if (Math.hypot(h.x - x, h.z - z) - 2.6 > best) continue;
      const c = h.c;
      for (let i = 0; i < c.length; i += 3) {
        if (c[i + 2] < 0) continue;
        const d = Math.hypot(c[i] - x, c[i + 1] - z) - c[i + 2];
        if (d < best) { best = d; this.prey = h; this.hitX = c[i]; this.hitZ = c[i + 1]; }
      }
    }
    return best;
  }
  /** The horses as things to run round, with more room while he is after them. */
  wild(T, reach) {
    if (!this.herd?.placed) return;
    const p = this.place, more = this.doing === 'chase' ? KEEP + 0.4 : 0.15; // chasing, the daylight is part of the horse: he bends round it or pulls up
    this.used = 0;
    for (const h of this.herd.horses) {
      if (Math.hypot(h.x - p.x, h.z - p.z) > reach + 4) continue;
      const c = h.c;
      for (let i = 0; i < c.length; i += 6) { // every other circle: they lap well over
        if (c[i + 2] < 0) continue;
        const o = this.solids[this.used++] ??= { x: 0, z: 0, r: 0, horse: true };
        o.x = c[i]; o.z = c[i + 1]; o.r = c[i + 2] + more; T.push(o);
      }
    }
  }
  apart(dt) {
    super.apart(dt);
    const p = this.place;
    if (this.doing === 'chase') for (const o of this.path.trunks) { // at that pace a trunk can be shaved: never into it
      const x = p.x - o.x, z = p.z - o.z, d = Math.hypot(x, z), r = o.r + this.half;
      if (!o.horse && d < r && d > 1e-4) { const k = Math.min(r - d, 2.4 * dt) / d; p.x += x * k; p.z += z * k; }
    }
    if (!this.herd?.placed) return;
    const sx = Math.sin(this.body.yaw), sz = Math.cos(this.body.yaw);
    for (const h of this.herd.horses) {
      if (Math.hypot(h.x - p.x, h.z - p.z) > 3) continue;
      const c = h.c;
      for (let i = 0; i < c.length; i += 3) if (c[i + 2] > 0) this.shove(c[i], c[i + 1], c[i + 2], sx, sz, dt);
    }
  }

  /** The band has come near: a woof at them, and one time in three he is off after them. */
  tempt(dt) {
    this.rest3 = Math.max(0, this.rest3 - dt);
    if (!this.herd?.placed || this.doing === 'chase') return;
    const gap = this.wildGap(this.place.x, this.place.z);
    if (gap > 75) this.armed = this.greet = true;
    if (gap > 60) return;
    if (this.armed && gap <= 55) { // the one throw of the dice for this visit
      this.armed = false;
      const p = this.place, home = Math.hypot(p.x + origin.x, p.z + origin.z) < 22; // not from the barn or its yard, through shut doors
      if (!home && !this.called && this.puff < 0.35 && this.rest3 <= 0 && this.body.pose !== 'belly' && R() < 1 / 3) { this.breakAway(); return; }
    }
    if (this.greet && !this.slept && this.say('woof')) { this.greet = false; this.gaze = this.clock + 1.2; this.eyed.set(this.prey.x, this.prey.y + 1.2, this.prey.z); } // once, as soon as his mouth is free
  }
  /** Away. */
  breakAway() {
    this.begin('chase', 1e9); this.rest3 = 180;
    this.early = R() < 0.25; this.spell = this.early ? 3 : 6 + R() * 8; this.barked = 0;
    this.herd.chaser = this.chaser;
  }
  /** Flat out round to the nearest one's quarters; then he pulls up, looks after them, says so, and trots home. */
  chase(dt, away) {
    const p = this.place, b = this.body, s = this.stride, gap = this.wildGap(p.x, p.z), h = this.prey;
    if (!h) { this.begin('follow', 8); return; }
    b.hark = 1;
    if (!this.part) {
      b.look = this.eyed.set(h.x, h.y + 1.2, h.z);
      if (this.t > this.barked && this.may(true)) { this.say('bark', { rate: 0.94 + R() * 0.1 }, true); b.bounce.v += 0.32; this.barked = this.t + 5; }
      // a curve: wide of its quarters while far off, closing on them as he comes up
      const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw), dx = h.x - p.x, dz = h.z - p.z, d = Math.hypot(dx, dz) || 1, wide = this.side * Math.min(9, d * 0.3);
      const x = h.x - fx * (KEEP + 2) * h.size + (dz / d) * wide, z = h.z - fz * (KEEP + 2) * h.size - (dx / d) * wide;
      this.goal.set(x, 0, z); this.go(x, z, this.top, 0.1); this.wish = this.top;
      if (gap < KEEP + 7) this.wish = clamp(h.speed + (gap - KEEP - 2.5) * 1.5, 0, this.top);
      if (gap < KEEP + 2) { // too close: drop back if he is behind one going his way, else straight off from it
        const off = Math.atan2(p.x - this.hitX, p.z - this.hitZ);
        if (h.speed > 1 && Math.cos(h.yaw - b.yaw) > 0.3 && Math.cos(off - h.yaw) < 0) { this.course = h.yaw + clamp(near(off - h.yaw), -0.6, 0.6); this.wish = Math.max(0, h.speed - 3 - (KEEP + 2 - gap) * 4); }
        else { this.course = off; this.wish = 6; }
      }
      if (this.t > this.spell || away > 80 || this.puff > 0.85 || gap > 70 || this.stuck > 1.2) { this.part = 1; this.t = 0; this.herd.chaser = null; }
    } else if (this.part === 1) { // down through a trot
      this.course = b.yaw; this.wish = this.t < 1 && gap > KEEP + 3 ? 3 : this.speed > 0.5 ? 0.3 : 0; // still steering while he pulls up
      if (this.speed < 0.4 && this.t > 0.3 || this.t > 3) { this.part = 2; this.t = 0; this.long = 2 + R() * 2; this.proudly = false; }
    } else if (this.part === 2) {
      this.face(h.x, h.z); b.look = this.eyed.set(h.x, h.y + 1.2, h.z); b.wag = 0.9; b.proud = 1;
      if (!this.proudly && this.t > 0.7 && this.say('woof', undefined, true)) this.proudly = true;
      if (this.t > this.long && (this.proudly || this.t > 7)) { this.part = 3; this.t = 0; b.proud = 0; }
    } else if (s.speed > 4) this.begin('follow', 8); // she is off at a canter: no time to dawdle
    else if (this.part === 3) { // home at a trot
      const top = Math.max(3.4, s.speed + 1.2); this.go(s.place.x, s.place.z, top, 3.2); b.wag = 0.8;
      if (away < 4.5 || this.t > 45 || this.stuck > 3) { if (R() < 0.5) this.begin('rest', 20 + R() * 20); else { this.part = 4; this.t = 0; this.long = 5 + R() * 4; } }
    } else { // and there he stands, blowing
      this.face(s.place.x, s.place.z); b.wag = 0.8; b.look = this.eyed.set(s.place.x, s.place.y + 1.5, s.place.z);
      if (this.t > this.long || s.speed > 0.9) this.begin('follow', 8);
    }
    if (this.doing === 'chase') this.clearOut();
  }
  /** A horse bearing down on him: whatever he was about, he gets out of its line, to the side he is already on. */
  clearOut() {
    const p = this.place;
    for (const h of this.herd.horses) {
      if (h.speed < 2) continue;
      const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw), dx = p.x - h.x, dz = p.z - h.z, on = dx * fx + dz * fz, over = dx * fz - dz * fx;
      if (on < 0 || on > 6 + h.speed || Math.abs(over) > KEEP + 1.5) continue;
      this.course = h.yaw + (over < 0 ? -1.3 : 1.3); this.wish = this.top; return;
    }
  }
}
