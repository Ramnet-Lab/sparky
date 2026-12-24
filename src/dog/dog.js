/**
 * What every dog's mind does: keeping by his people, getting about and round things (and each other), being called,
 * being rubbed, sitting and lying down, and the amusements any dog has. Each dog adds what is his own: his odds, his
 * sounds, his tricks.
 */
import * as THREE from 'three/webgpu';
import { origin, onShift, share } from '../world/space.js';
import { bare, damp, pondsNear, water, edge } from '../world/height.js';
import { Path } from '../game/path.js';
import { Body, POSES } from './body.js';
import { dogCircles } from '../game/walker.js';

const { clamp, lerp } = THREE.MathUtils, R = Math.random;
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a)), soft = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const v = new THREE.Vector3();
/** Along a dog from his middle, and how thick: as big as Cuervo. */
const SIZES = [[-0.27, 0.16], [0, 0.18], [0.27, 0.16]];
/** Which sound each thing he says is: a name, or something that picks one. */
const SOUNDS = { bark: 'bark', woo: 'woo', whine: 'whine', grunt: 'grunt', call: 'whistle' };
const deep = (x, z) => water(x + origin.x, z + origin.z);

export class Dog {
  /** Every dog there is: they keep out of each other. */
  static all = [];

  /** dog: what loadPet() gave. own: what is his, over what follows from his size: { top, run, half, sizes, sounds, stays, beside, tracks, boss }. */
  constructor({ dog, ground, stride, camera, sound, blockers, trees, pools, dust, press }, own = {}) {
    this.dog = dog; this.body = new Body(dog, ground); this.stride = stride; this.camera = camera; this.sound = sound; this.pools = pools; this.dust = dust; this.press = press; this.ground = ground;
    const k = this.body.k, size = this.size = dog.scale ?? 1;
    this.sizes = own.sizes ?? SIZES.map(([a, r]) => [a * size * k.len, r * size * k.wide]);
    this.half = own.half ?? 0.17 * size * k.wide; this.tall = size * k.h; this.reach = size * k.len;
    this.top = own.top ?? 13.2; this.run = own.run ?? 11.5; this.pace = this.top / 13.2; // m/s flat out, and coming when called
    this.stays = own.stays ?? 2.5; this.beside = own.beside ?? 1.75; // how long he keeps at her side once she stands, and how far out
    this.sounds = { ...SOUNDS, ...own.sounds }; this.shadows = !!own.shadows; this.boss = !!own.boss; this.tracks = !!own.tracks; // tracks: the grass and the horses follow him
    this.ring = []; this.puffing = 0;
    this.path = new Path(blockers, trees, this.half); this.path.reckless = this.tall < 0.4; // a small dog goes under the rails
    this.root = dog.root; this.place = this.body.place;
    this.speed = 0; this.spin = 0; this.doing = 'follow'; this.t = 0; this.long = 9; this.part = 0; this.side = -1; this.goal = new THREE.Vector3(); this.eyed = new THREE.Vector3(); this.puff = 0; this.last = '';
    this.called = 0; // 0 his own dog, 1 on his way, 2 here with her
    this.love = 0; this.touch = 0; this.spot = null; this.quiet = 0; this.want = 'stand'; this.held = 0;
    this.lean = 1; this.hits = 0; this.near = 0; this.over = true; this.sweet = null;
    this.voice = null; this.next = { sniff: 0, bark: 0, lick: 4, lap: 0, tilt: 3, print: 0 };
    this.far = 0; this.pan = 0; this.old = { x: 0, z: 0 };
    this.onNews = null; // ('here' | 'gone' | 'bark' | 'whistled')
    this.her = null; // set by the game: her on her own feet ({ on, place, yaw, speed }); while on, a whistle means her, not the horse
    this.body.onPaw = (leg, speed) => this.paw(leg, speed);
    onShift((dx, dz) => { this.body.shift(dx, dz); this.goal.x += dx; this.goal.z += dz; this.old.x += dx; this.old.z += dz; if (this.was) { this.was.x += dx; this.was.z += dz; } });
    Dog.all.push(this);
  }

  get here() { return this.called === 2; }
  get coming() { return this.called === 1; }
  get still() { return this.speed < 0.15; }
  /** Off on something of his own that the usual keeping-by does not cut short. */
  get busy() { return false; }

  put(x, z, yaw) { this.body.put(x, z, yaw); this.speed = this.spin = 0; this.old.x = x; this.old.z = z; }

  // ---------------------------------------------------------------- noises and paws
  hear() {
    const c = this.camera, p = this.place;
    v.set(p.x, p.y + 0.6 * this.tall, p.z); this.far = Math.max(0, v.distanceTo(c.position) - 1.5); v.applyMatrix4(c.matrixWorldInverse); this.pan = clamp(v.x / Math.max(2, v.length()), -1, 1) * 0.8;
  }
  say(name, how = {}) { const s = this.sound.play(name, { at: this.place, ...how }); if (s) this.voice = { t: 0, name, ...s }; return s; }
  voiceOf(role) { const s = this.sounds[role] ?? role; return typeof s === 'function' ? s(this) : s; }
  utter(role, how) { return this.say(this.voiceOf(role), how); }
  bark(role = 'bark') { if (this.voice && [this.voiceOf('bark'), this.voiceOf('woo')].includes(this.voice.name)) return; this.utter(role, { rate: 0.94 + R() * 0.1 }); if (role === 'bark') { this.body.bounce.v += 0.32; this.onNews?.('bark'); } }
  paw(leg, speed) {
    const { x, z } = leg.at, wx = x + origin.x, wz = z + origin.z, wet = water(wx, wz);
    if (wet > 0.01) { this.pools.drop(x, z, clamp(0.12 + speed * 0.1, 0, 0.7)); if (speed > 1.5) this.dust.splash(leg.at, leg.at.y + wet, speed * 0.45, { x: Math.sin(this.body.yaw), z: Math.cos(this.body.yaw) }); }
    else if (speed > 5 && damp(wx, wz) < 0.05 && bare(wx, wz) > 0.5) this.dust.kick(leg.at, speed * 0.3, 1, { x: Math.sin(this.body.yaw), z: Math.cos(this.body.yaw) });
    if (speed > 0.4) this.sound.dogStep?.(this.far, this.pan, speed, this.place);
  }

  // ---------------------------------------------------------------- calling and rubbing
  /** She whistled. */
  call() {
    this.sound.play(this.voiceOf('call')); this.called = 1; this.held = 0; this.quiet = 0; this.want = 'stand'; this.body.nose = null; this.spotted = false;
    this.begin('come', 40); this.wait = this.far > 12 ? 0.45 : 0.28;
  }
  /** Off you go. */
  free() { if (!this.called) return; this.called = 0; this.touch = 0; this.want = 'stand'; this.begin(R() < 0.6 && this.puff < 0.5 ? 'zoom' : 'follow', 8); this.onNews?.('gone'); }

  /** A hand on him, at a point of his resting body. */
  rub({ rest, speed }) {
    if (this.called !== 2) { this.called = 2; this.held = 0; this.begin('stay', 1e9); this.onNews?.('here'); }
    if (!this.sweet || this.quiet > 2.5) this.fresh(); // a new scratch: his best spot has moved, and so has his mood
    this.touch = 0.5; this.quiet = 0;
    this.love = Math.min(1, this.love + clamp(speed, 0.05, 1) * 0.011);
    const k = this.body.k, x = rest.x / k.wide, y = rest.y / k.h, z = rest.z / k.len; // the same place on Cuervo
    this.body.side = this.want === 'belly' || this.body.pose === 'belly' ? this.body.side : Math.abs(x) > 0.03 ? Math.sign(x) : this.body.side;
    this.spot = z > 0.17 && y > 0.52 && (z < 0.33 || y < 0.66) ? 'neck' : z > 0.28 && y > 0.66 ? (y > 0.83 ? 'ears' : z > 0.38 ? 'chin' : 'cheek') : y < 0.3 ? 'leg' : z < -0.2 && y > 0.42 ? 'rump' : z > 0.08 && y < 0.6 ? 'chest' : y < 0.44 ? 'belly' : 'back';
    this.sound.rub(clamp(speed / 0.8, 0.15, 1));
    // how near she is to it: on his chest, or along his ribs and belly
    const [chest, ribs] = this.sweet, d = Math.min(Math.hypot(Math.abs(x) - chest[0], y - chest[1], z - chest[2]), Math.hypot(Math.abs(x) - ribs[0], y - ribs[1], z - ribs[2]));
    this.near = this.spot === 'neck' ? 1 : 1 - soft(d, 0.055, 0.12); this.off = clamp(x / 0.05, -1, 1); // off: how far round to one side of him she is
  }

  fresh() { this.sweet = [[0.02 + R() * 0.05, 0.40 + R() * 0.12, 0.20 + R() * 0.05], [0.05 + R() * 0.06, 0.36 + R() * 0.05, -0.12 + R() * 0.16]]; this.over = R() < 0.4; this.hits = 0; }

  // ---------------------------------------------------------------- getting about
  /** Runs for a place. Returns how far off it is. */
  go(x, z, top, stop = 0.25) {
    const p = this.place, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < stop) { this.wish = 0; return d; }
    this.course = Math.atan2(dx, dz); this.wish = Math.min(top, Math.sqrt(2 * 4.2 * Math.max(0, d - stop * 0.6)) + 0.35);
    return d;
  }
  face(x, z, rate = 1) { this.wish = 0; this.turn = near(Math.atan2(x - this.place.x, z - this.place.z) - this.body.yaw) * rate; }

  steer(dt) {
    const p = this.place, b = this.body, s = this.stride, u = this.speed;
    const up = b.pose === 'stand' || b.pose === 'tuck' || b.pose === 'drink' || b.pose === 'tug', free = up && (b.pose === 'tug' || b.s.drop.v < 0.05) && b.s.air.v < 0.05 && Math.abs(b.s.pitch.v) < 0.2;
    let want = free ? this.wish : 0, w = 0, head = free ? this.turn : 0;
    if (want > 0) {
      const reach = 1.6 + u * 0.75;
      this.path.around(p.x, p.z, reach + 4);
      // his horse is a thing with four hooves: never under it, never across its front
      const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw), more = s.speed * 0.32, T = this.path.trunks, d0 = Math.hypot(p.x - s.place.x, p.z - s.place.z);
      if (d0 < reach + 5) for (let i = -1; i <= 1 + Math.min(2, more); i++) { const k = i * 0.85 + (i > 0 ? 0.15 : 0); T.push({ x: s.place.x + sx * k, z: s.place.z + sz * k, r: 0.62 + s.speed * 0.02 }); }
      if (!this.called) { const c = this.camera.position; T.push({ x: c.x, z: c.z, r: 0.7 }); }
      this.wild?.(T, reach);
      for (const o of Dog.all) if (o !== this && Math.hypot(o.place.x - p.x, o.place.z - p.z) < reach + 2) { const c = dogCircles(o, o.ring); for (let i = 0; i < c.length; i += 3) T.push({ x: c[i], z: c[i + 1], r: c[i + 2] }); }
      const open = (h) => { let far = this.path.clear(p.x, p.z, h, reach); for (let k = 0.7; k < Math.min(far, 3); k += 0.7) if (deep(p.x + Math.sin(h) * k, p.z + Math.cos(h) * k) > (this.called ? 0.38 : 0.26) * this.tall) { far = k - 0.7; break; } return far; };
      const need = Math.min(reach, 1.1 + u * 0.5, 0.4 + Math.hypot(this.goal.x - p.x, this.goal.z - p.z));
      let pick = this.course, room = open(pick);
      const lean = near(this.course - b.yaw) >= 0 ? 1 : -1, first = this.round && this.round.t > 0 ? this.round.s : lean;
      if (room < need) { for (let i = 1; i <= 13; i++) { let got = false; for (const k of [first, -first]) { const h = this.course + k * i * 0.2, r = open(h); if (r > room + 0.25) { room = r; pick = h; this.round = { s: k, t: 0.7 }; } if (room >= need) { got = true; break; } } if (got) break; } }
      if (this.round) this.round.t -= dt;
      const off = head = near(pick - b.yaw), grip = Math.min(2.6 + 0.4 * u, 7.6 / Math.max(u, 0.6));
      w = clamp(off * 7, -grip, grip);
      const ahead = open(b.yaw); // as fast as he can still stop, and slow enough to make the turn
      want = Math.min(want, Math.sqrt(2 * 6.5 * Math.max(0, ahead - 0.45)) + 0.25, Math.abs(off) > 0.5 ? Math.max(0.5, want * (1 - Math.min(0.88, (Math.abs(off) - 0.5) * 0.62)), Math.min(u * 0.86, 5)) : want);
      if (Math.abs(off) > 1.9 && u < 1.5) want = 0.25;
      this.stuck = want < 0.4 && Math.abs(off) < 0.6 ? (this.stuck ?? 0) + dt : 0;
    } else if (free && Math.abs(this.turn) > 0.12) w = clamp(this.turn * 3.2, -2.6, 2.6);
    const push = want > u ? 6.5 * (1 - 0.45 * soft(u, 5, 13)) : 9;
    this.speed = clamp(want, u - push * dt, u + push * dt);
    const twist = 13 + 9 * soft(u, 0.5, 3); this.spin += clamp(w - this.spin, -twist * dt, twist * dt); b.heading = clamp(head, -1.2, 1.2); // he looks where he means to go, his shoulders go after his head, and the rest of him comes round
    b.update(dt, this.speed, this.spin);
    this.speed *= b.got; this.spin *= b.got; // what his legs did not give him he has not got
    // the horse, and where it will be in a moment: he steps out of its way, on his own feet
    const out = (cx, cz, r) => { const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz); if (d < r && d > 1e-4) this.crowd(dx / d, dz / d, r - d, s.speed); };
    const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
    const soon = (s.way ?? 1) * s.speed * (b.afoot ? 0.5 : 1);
    if (Math.hypot(p.x - s.place.x, p.z - s.place.z) < 3 + Math.abs(soon)) { const far = Math.abs(soon), n = Math.ceil(far / 0.6); for (const k of [-0.75, 0, 0.75]) out(s.place.x + sx * k, s.place.z + sz * k, 0.68 - 0.17 + this.half); for (let i = 1; i <= n; i++) { const k = Math.sign(soon) * (0.75 + far * i / n); out(s.place.x + sx * k, s.place.z + sz * k, 0.4 + this.half); } }
    this.apart(dt);
    // walls, doors, trunks and rails have the last word, whatever pushed him
    const was = (this.was ??= { x: p.x, z: p.z });
    if (Math.abs(p.x - was.x) + Math.abs(p.z - was.z) > 1e-4) { this.path.around(p.x, p.z, 2); const stop = this.path.hold(p, b.yaw, this.sizes, was); if (stop > 0.2) this.speed *= 1 - 0.8 * stop; }
  }
  /** Something wants the room he is in: `deep` into it, he goes that way, by stepping there. Down on the ground, he gets up first. */
  crowd(x, z, deep, pace = 0) {
    const u = Math.min(deep * 9, Math.max(2.2, pace * 1.3)), w = this.body.shove; w.x += x * u; w.z += z * u; w.clampLength(0, 3.4);
    if (deep > 0.03 && !this.body.afoot) this.roused = 0.5;
  }

  /** No part of him is in another dog, or in her. */
  apart(dt) {
    const p = this.place, sx = Math.sin(this.body.yaw), sz = Math.cos(this.body.yaw);
    for (const o of Dog.all) {
      if (o === this || Math.hypot(o.place.x - p.x, o.place.z - p.z) > 1.5) continue;
      const c = dogCircles(o, o.ring);
      for (let i = 0; i < c.length; i += 3) this.shove(c[i], c[i + 1], c[i + 2], sx, sz, dt);
    }
    const h = this.her;
    if (h?.on) this.shove(h.place.x, h.place.z, 0.18, sx, sz, dt);
  }
  shove(x, z, round, sx, sz, dt) {
    const p = this.place;
    for (const [a, r] of this.sizes) {
      const dx = p.x + sx * a - x, dz = p.z + sz * a - z, d = Math.hypot(dx, dz), in_ = r + round - d;
      if (in_ > 0 && d > 1e-4) this.crowd(dx / d, dz / d, in_);
    }
  }

  /** Down and up again the way a dog does it: never from his back straight to his feet. */
  posture(dt) {
    const b = this.body, line = ['stand', 'sit', 'lie', 'belly'], want = this.roused > 0 ? 'stand' : this.want;
    this.held += dt; this.roused = Math.max(0, (this.roused ?? 0) - dt);
    let i = line.indexOf(b.pose), j = line.indexOf(want);
    if (i < 0 || j < 0) { if (b.pose !== want && (want === 'tuck' || b.stepping < 0.3)) { b.pose = want; this.held = 0; } return; }
    if (i === j || this.held < POSES[b.pose].time * 0.9 * b.pace || (i === 0 && b.stepping > 0.2)) return;
    b.pose = i === 0 || j === 0 && i < 3 ? (j === 3 ? 'lie' : want) : line[i + Math.sign(j - i)]; this.held = 0;
  }

  begin(doing, long = 8) { this.last = this.doing; this.doing = doing; this.t = 0; this.long = long; this.part = 0; this.want = 'stand'; this.stuck = 0; const b = this.body; b.nose = null; b.box = 0; b.tilt = 0; b.sky = 0; b.stretch = 0; b.shake = 0; b.bean = 0; b.sky = 0; b.kick = 0; b.proud = 0; b.legs.forEach((l) => { l.pull = 0; l.paddle = 0; l.on = null; }); this.lapping = false; }

  /** What next? He leans to play when he is fresh and to lying down when he is not. */
  choose() {
    const s = this.stride, p = this.place, still = s.speed < 0.5;
    if (!still) return this.roam();
    const pool = this.last !== 'drink' && pondsNear(p.x + origin.x, p.z + origin.z, 34)[0];
    const odds = this.odds(pool);
    delete odds[this.doing];
    let r = R() * Object.values(odds).reduce((a, b) => a + b, 0), pick = 'sniff';
    for (const [k, o] of Object.entries(odds)) if ((r -= o) < 0) { pick = k; break; }
    this.pool = pool;
    this.begin(pick, this.lasts()[pick]);
  }
  /** While the horse goes. */
  roam() { const r = R(); this.side = R() < 0.72 ? this.side : -this.side; return r < 0.60 ? this.begin('follow', 7 + R() * 9) : r < 0.80 && this.puff < 0.6 ? this.begin('scout', 9) : this.begin('sniff', 3.5); }
  /** How much he fancies each thing now; pool: water near enough, or none. */
  odds(pool) { return { sniff: 3, zoom: 2.6 * (1 - this.puff) ** 2, bow: 2.2 * (1 - this.puff), watch: 1.4 + this.puff, rest: 0.4 + 4 * this.puff, stretch: this.puff < 0.2 ? 0.7 : 0, drink: pool ? 1 + 2.5 * this.puff : 0 }; }
  /** And how long each lasts, s. */
  lasts() { return { sniff: 8 + R() * 8, zoom: 5.5 + R() * 4, bow: 5.5, watch: 7 + R() * 7, rest: 14 + R() * 14, shake: 1.6, stretch: 2.6, drink: 26 }; }

  /** What he may do first when the barn doors open. */
  firsts() { return ['zoom', 'scout', 'sniff', 'bow', 'stretch', 'watch', 'follow', 'shake']; }

  // ---------------------------------------------------------------- every frame
  update(dt) {
    const b = this.body, s = this.stride, p = this.place, T = this.next;
    this.t += dt; this.wish = 0; this.turn = 0; this.touch = Math.max(0, this.touch - dt);
    this.hear();
    const dx = p.x - s.place.x, dz = p.z - s.place.z, away = Math.hypot(dx, dz);
    // out of sight and left behind: he has been running to catch up the whole while
    if (away > (this.coming ? 26 : 55) && !this.busy) { v.copy(p); v.y += 0.4; v.project(this.camera); if (v.z > 1 || Math.abs(v.x) > 1.1 || away > 90) this.rejoin(this.coming ? 17 : 30); }
    b.look = null; b.wag = 0.25; b.wiggle = lerp(b.wiggle, 0, ease(dt, 5)); b.hark = 0; b.excite = lerp(b.excite, soft(this.speed, 1, 7), ease(dt, 1));
    if (this.called && !(this.here || this.t < 40)) this.free();
    if (!this.called && !this.busy && (this.t > this.long || this.stuck > 1.6)) this.choose();
    if (!this.called && !this.busy && s.speed > 0.9 && !['follow', 'scout', 'sniff'].includes(this.doing) && this.t > 0.8) this.begin('follow', 8);
    if (!this.called && !this.busy && away > 24 && this.doing !== 'follow' && this.doing !== 'scout') this.begin('follow', 7);
    this[this.doing](dt, away);
    this.posture(dt);
    this.steer(dt);
    // wind and heat
    this.puff = clamp(this.puff + (this.speed / this.top) ** 2 * dt * 0.10 - dt * (this.speed < 1 ? 0.018 : 0.006), 0, 1);
    const want = this.pants(dt), pant = b.nose !== null || this.touch > 0 && this.spot === 'chin' ? 0 : want;
    b.pant += (pant - b.pant) * ease(dt, 2.2);
    const panting = this.voice ? 0 : b.pant * 0.8; this.puffing = panting / (1 + this.far / 6); // one panting is heard: the nearest, hardest one
    if (Dog.all.every((o) => o === this || o.puffing < this.puffing || o.puffing === this.puffing && Dog.all.indexOf(o) > Dog.all.indexOf(this))) this.sound.pant?.(panting, this.far, this.pan, this.place);
    if (this.voice) { this.voice.t += dt; b.gape = /bark|woo|sneeze|yap|yip|growlet|peep/.test(this.voice.name) ? this.voice.loud(this.voice.t) * (this.voice.name === 'woo' ? 0.5 : 0.85) : 0; if (this.voice.t > this.voice.seconds) { this.voice = null; b.gape = 0; } }
    // the grass keeps his track
    if (this.tracks) share.dog.value.set(p.x, p.y, p.z), share.dogAhead.value.set(Math.sin(b.yaw), Math.cos(b.yaw)), share.dogDown.value = lerp(share.dogDown.value, b.pose === 'lie' || b.pose === 'belly' || b.pose === 'sit' ? 1 : this.here ? 0.75 : 0, ease(dt, 2.5));
    if (Math.hypot(p.x - this.old.x, p.z - this.old.z) > 0.24) { const mx = p.x - this.old.x, mz = p.z - this.old.z, m = Math.hypot(mx, mz); this.press?.(p.x, p.z, 0.24 * this.reach, 0.62, mx / m, mz / m); this.old.x = p.x; this.old.z = p.z; }
    T.print -= dt; if (b.pose !== 'stand' && T.print < 0 && this.still) { T.print = 1.2; this.press?.(p.x, p.z, 0.55 * this.reach, 0.95, Math.sin(b.yaw), Math.cos(b.yaw)); }
  }

  /** How hard he would pant now, 0 to 1, if his mouth is free. */
  pants() { return clamp(soft(this.puff, 0.10, 0.4) + (this.here ? 0.35 * this.love : 0) + soft(this.speed, 5, 9) * 0.6, 0, 1); }

  rejoin(far) {
    const c = this.camera.position, s = this.stride, a = Math.atan2(c.x - s.place.x, c.z - s.place.z);
    for (let i = 0; i < 12; i++) {
      const h = a + (i % 2 ? 1 : -1) * i * 0.13, x = s.place.x + Math.sin(h) * far, z = s.place.z + Math.cos(h) * far;
      this.path.around(x, z, 4);
      if (deep(x, z) > 0.02 || !this.path.open(x, z, 0.5) || this.path.clear(x, z, h + Math.PI, 2.5) < 2.4 || this.path.clear(x, z, h, 1.2) < 1.1) continue;
      this.put(x, z, h + Math.PI); this.speed = 7; return;
    }
  }

  // ---------------------------------------------------------------- with the horse
  follow(dt, away) { // at his side, a little ahead or behind as the mood takes him
    const h = this.her;
    if ((this.called || this.shadows) && h?.on) { // heel: beside her, at her pace
      const sin = Math.sin(h.yaw), cos = Math.cos(h.yaw), out = this.lean * 0.8, x = h.place.x + cos * out + sin * 0.35, z = h.place.z - sin * out + cos * 0.35, p = this.place;
      this.goal.set(x, 0, z); this.body.wag = 0.8;
      this.body.look = this.eyed.set(h.place.x, h.place.y + 1.3, h.place.z);
      if (h.speed < 0.3) { this.go(h.place.x, h.place.z, 3, 1.25); return; }
      const d = this.go(x, z, this.top, 0.2), along = (x - p.x) * sin + (z - p.z) * cos;
      this.course = Math.atan2(x - p.x + sin * h.speed * 0.6, z - p.z + cos * h.speed * 0.6);
      this.wish = clamp(h.speed + along * 1.5 + Math.max(0, d - 2), 0, this.top);
      return;
    }
    const s = this.stride, t = this.t + this.long, sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), out = this.side * (this.beside + 0.35 * Math.sin(t * 0.5) + s.speed * 0.07), on = 0.5 + 1.0 * Math.sin(t * 0.37) + s.speed * 0.12;
    const lead = 0.45, x = s.place.x + sin * (on + s.speed * lead) + cos * out, z = s.place.z + cos * (on + s.speed * lead) - sin * out, p = this.place;
    this.goal.set(x, 0, z);
    const along = (x - p.x) * sin + (z - p.z) * cos, d = this.go(x, z, this.top, 0.5);
    if (s.speed > 0.4) { this.course = Math.atan2(x - p.x + sin * s.speed * 0.9, z - p.z + cos * s.speed * 0.9); this.wish = clamp(s.speed + (along - s.speed * lead) * 1.1 + (d > 5 ? (d - 5) * 0.5 : 0), 0, this.top); }
    else if (d < 0.9 || away < 2.6) this.wish = 0;
    if (this.speed < 3 && Math.sin(t * 0.9) > 0.5) this.body.look = this.eyed.set(s.place.x + sin * 1.2, s.place.y + 1.6, s.place.z + cos * 1.2);
    this.body.wag = 0.55;
    if (s.speed < 0.4 && this.t > this.stays) this.t = this.long + 1;
  }
  scout(dt, away) { // on ahead at a run, then he looks back: coming?
    const s = this.stride, p = this.place;
    if (!this.part) {
      const far = 11 + s.speed * 2.2, x = s.place.x + Math.sin(s.yaw + this.side * 0.28) * far, z = s.place.z + Math.cos(s.yaw + this.side * 0.28) * far;
      this.goal.set(x, 0, z); this.go(x, z, Math.min(this.top, s.speed + 5)); if (away > far * 0.72 || this.t > 6) { this.part = 1; this.t = 0; this.long = 3.4; }
    } else { this.face(s.place.x, s.place.z); this.body.look = this.eyed.set(s.place.x, s.place.y + 1.5, s.place.z); this.body.wag = 0.8; if (this.t > 0.7 && this.part === 1) { this.part = 2; if (R() < 0.6) this.bark(); } if (away < 4.5) this.t = 99; }
  }

  /** Something the two of them play together: see play.js. */
  game(dt) { this.play?.turn(this, dt); }

  // ---------------------------------------------------------------- his own amusements
  around(least, most, turn = 1.4) { // a clear spot near the horse
    const s = this.stride, p = this.place, a0 = Math.atan2(p.x - s.place.x, p.z - s.place.z);
    for (let i = 0; i < 10; i++) { const a = a0 + (R() - 0.5) * 2 * turn, r = least + R() * (most - least), x = s.place.x + Math.sin(a) * r, z = s.place.z + Math.cos(a) * r; this.path.around(x, z, 3); if (deep(x, z) < 0 && this.path.open(x, z, this.half + 0.1) && this.path.clear(x, z, 0, 0.7) > 0.6 && this.path.clear(x, z, Math.PI, 0.7) > 0.6) { this.goal.set(x, 0, z); return true; } }
    this.goal.copy(p); return false;
  }
  sniff(dt) {
    const T = this.next, b = this.body;
    if (!this.part || this.part === 1 && this.go(this.goal.x, this.goal.z, 0.95, 0.3) < 0.35) { if (!this.part || (this.pause = (this.pause ?? 0) + dt) > 1.6) { this.pause = 0; this.around(2.6, 8); this.part = 1; } }
    b.nose = 0.035; b.wag = 0.5;
    T.sniff -= dt; if (T.sniff < 0) { T.sniff = 1 + R() * 1.6; this.say('sniff', { level: 0.8 }); }
    if (this.t > this.long - 0.6 && R() < dt * 0.7) this.sneeze();
  }
  sneeze() { this.say('sneeze', { level: 0.7 }); }
  zoom(dt) { // the boxer special: flat out, tail tucked, round and round for no reason at all
    const s = this.stride, p = this.place;
    if (!this.part) { this.part = 1; this.way = R() < 0.5 ? 1 : -1; this.size = 5 + R() * 3.5; if (R() < 0.7) this.bark(); }
    const a = Math.atan2(p.x - s.place.x, p.z - s.place.z) + this.way * 0.75, r = this.size + 2.4 * Math.sin(this.t * 1.9), x = s.place.x + Math.sin(a) * r, z = s.place.z + Math.cos(a) * r;
    this.goal.set(x, 0, z); this.go(x, z, 10.5 * this.pace, 0.1); this.wish = (7.6 + 2.6 * Math.sin(this.t * 1.3)) * this.pace;
    this.want = 'tuck'; if (this.t % 3.1 < dt) { if (R() < 0.5) this.way = -this.way; }
  }
  bow(dt, away) { // down in front, up behind: play with me
    const s = this.stride, b = this.body, x = s.place.x + Math.sin(s.yaw + this.side * 0.5) * 3.1, z = s.place.z + Math.cos(s.yaw + this.side * 0.5) * 3.1;
    if (!this.part) { this.goal.set(x, 0, z); if (this.go(x, z, 4.5, 0.5) < 0.6 || this.t > 5) { this.part = 1; this.t = 0; } return; }
    this.face(s.place.x, s.place.z); b.look = this.eyed.set(s.place.x + Math.sin(s.yaw), s.place.y + 1.3, s.place.z + Math.cos(s.yaw)); b.wag = 1;
    const t = this.t; this.want = t > 0.5 && t < 2.5 || t > 3.3 && t < 4.8 ? 'bow' : 'stand';
    if ((this.part === 1 && t > 1.1) || (this.part === 2 && t > 1.75) || (this.part === 3 && t > 3.9)) { this.part++; this.bark(R() < 0.25 ? 'woo' : 'bark'); }
    if (t > 5) { this.begin('zoom', 5); }
  }
  watch(dt) {
    const s = this.stride, b = this.body;
    if (!this.part) { this.part = 1; if (R() < 0.6) this.around(2.6, 5, 0.6); else this.goal.copy(this.place); }
    if (this.go(this.goal.x, this.goal.z, 1.6, 0.4) < 0.45 || this.t > 5) { this.face(s.place.x, s.place.z); if (Math.abs(this.turn) < 0.4 || this.part === 2) { this.part = 2; this.want = 'sit'; } }
    const T = this.next; T.tilt -= dt; if (T.tilt < 0) { T.tilt = 2 + R() * 3.5; b.tilt = b.tilt ? 0 : (R() < 0.5 ? 1 : -1) * 0.36; }
    if (this.part === 2) { const at = Math.sin(this.t * 0.6) > -0.3 ? s.place : this.camera.position; b.look = this.eyed.set(at.x, at.y + (at === s.place ? 1.5 : 0), at.z); }
  }
  rest(dt) {
    const c = this.camera.position;
    if (!this.part) { this.part = 1; this.around(2.8, 5.5, 0.8); }
    if (this.go(this.goal.x, this.goal.z, 1.3, 0.4) < 0.45 || this.t > 6) this.want = 'lie';
    if (Math.sin(this.t * 0.45) > 0.35) this.body.look = this.eyed.set(c.x, c.y - 0.3, c.z);
  }
  shake(dt) {
    const b = this.body; if (!this.part && this.t > 0.15) { this.part = 1; this.say('flap'); this.sound.play('jingle', { at: this.place }); }
    b.shake = Math.sin(Math.PI * clamp((this.t - 0.1) / 1.3, 0, 1)) ** 0.6;
  }
  stretch() { this.want = this.t < 1.8 ? 'stretch' : 'stand'; if (!this.part && this.t > 1.1) { this.part = 1; this.utter('whine', { level: 0.5 }); } this.body.lick = 0; }
  drink(dt) {
    const p = this.place, b = this.body, q = this.pool; if (!q) { this.t = 99; return; }
    if (!this.part) { const a = Math.atan2(p.x + origin.x - q.x, p.z + origin.z - q.z), [ex, ez] = edge(q, a, 1.02); this.goal.set(ex - origin.x, 0, ez - origin.z); this.part = 1; this.sips = 0; }
    const first = !this.boss && Dog.all.find((o) => o.boss && o.doing === 'drink' && o.part === 2); if (first) { this.give(first); return; } // not before he has had his
    if (this.part === 1) { if (this.go(this.goal.x, this.goal.z, 3.5, 0.3 * this.reach) < 0.45 * this.reach && this.reach < 0.9) { const x = q.x - origin.x - this.goal.x, z = q.z - origin.z - this.goal.z, l = Math.hypot(x, z) || 1; this.goal.x += x / l * dt * 0.6; this.goal.z += z / l * dt * 0.6; } // a short dog has to step nearer
      const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw); if (deep(p.x + sin * 0.55 * this.reach, p.z + cos * 0.55 * this.reach) > 0.015 * this.reach * this.reach) { this.part = 2; this.t = 0; this.long = 8.5; } else if (this.t > 14) this.t = 99; }
    if (this.part === 2) {
      this.want = this.t < this.long - 1 ? 'drink' : 'stand'; b.nose = this.t < this.long - 1 ? q.y - p.y + 0.012 : null;
      if (b.nose !== null && b.noseAt.y < q.y + 0.05) { const T = this.next; T.lap -= dt; b.lap = Math.max(0, Math.sin(this.t * 2 * Math.PI * 3.4)); if (T.lap < 0) { T.lap = 0.59; this.say('lap', { level: 0.8 }); this.pools.drop(b.noseAt.x, b.noseAt.z, 0.13); } } else b.lap = 0;
      this.puff = Math.max(0, this.puff - dt * 0.05);
      if (this.t > this.long - 0.1) this.begin('shake', 1.5);
    }
  }

  // ---------------------------------------------------------------- a whistle
  come(dt) {
    const p = this.place, s = this.stride, c = this.camera.position, b = this.body;
    b.look = this.eyed.set(c.x, c.y - 0.25, c.z); b.wag = 1; b.hark = 1;
    if (this.t < this.wait) { this.goal.copy(p); return; } // his head comes up: was that for me?
    if (!this.spotted) { this.spotted = true; this.hail(); }
    const h = this.her;
    if (h?.on) { // to her: a step in front, a bit to one side where she can see him
      let x = 0, z = 0;
      for (const a of [-0.3, 0.3, -0.7, 0.7, -1.2, 1.2, 2.2, -2.2, Math.PI]) {
        x = h.place.x + Math.sin(h.yaw + a) * 1.2; z = h.place.z + Math.cos(h.yaw + a) * 1.2;
        this.path.around(x, z, 3);
        // not in the water, not in or beyond a wall, and not where the horse stands: he could never get there
        const hx = Math.sin(s.yaw), hz = Math.cos(s.yaw), taken = [-0.75, 0, 0.75, 1.3].some((k) => Math.hypot(x - s.place.x - hx * k, z - s.place.z - hz * k) < 0.8);
        if (!taken && deep(x, z) < 0.3 && this.path.clear(x, z, 0, 0.6) > 0.5 && this.path.clear(x, z, Math.PI, 0.6) > 0.5 && this.path.clear(h.place.x, h.place.z, h.yaw + a, 1.2) >= 1.2) break;
      }
      this.goal.set(x, 0, z);
      // he knows no way round a long wall: still not there, and out of her sight, he comes up from behind her
      if (this.t > 7 && Math.hypot(h.place.x - p.x, h.place.z - p.z) > 2) {
        v.copy(p); v.y += 0.4; v.project(this.camera);
        const dist = Math.hypot(p.x - h.place.x, p.z - h.place.z);
        this.path.around(h.place.x, h.place.z, Math.max(7, dist));
        if (v.z > 1 || Math.abs(v.x) > 1.1 || this.path.clear(h.place.x, h.place.z, Math.atan2(p.x - h.place.x, p.z - h.place.z), dist) < dist - 0.3) for (const a of [Math.PI, 2.5, -2.5, 1.7, -1.7]) {
          const bx = h.place.x + Math.sin(h.yaw + a) * 4, bz = h.place.z + Math.cos(h.yaw + a) * 4;
          if (deep(bx, bz) > 0.1 || this.path.clear(h.place.x, h.place.z, h.yaw + a, 4.6) < 4.5) continue;
          this.put(bx, bz, h.yaw + a + Math.PI); this.speed = 4; this.t = this.wait; return;
        }
      }
      // goes round her, not through her
      const dx = x - p.x, dz = z - p.z, l = dx * dx + dz * dz || 1, t = clamp(((h.place.x - p.x) * dx + (h.place.z - p.z) * dz) / l, 0, 1), ox = p.x + dx * t - h.place.x, oz = p.z + dz * t - h.place.z, o = Math.hypot(ox, oz);
      if (o < 0.7 && t < 0.95) { const m = Math.sqrt(l), k = ox * -dz + oz * dx < 0 ? -1 : 1; this.go(h.place.x - (dz / m) * k * 1.1, h.place.z + (dx / m) * k * 1.1, this.run, 0.1); return; }
      if (this.go(x, z, this.run, 0.2) < 0.35 || (this.stuck > 0.8 || this.t > 8) && Math.hypot(h.place.x - p.x, h.place.z - p.z) < 3) { this.lean = -1; this.heel = false; this.arrive(); }
      return;
    }
    const riding = s.speed > 0.8, flat = Math.atan2(c.x - s.place.x, c.z - s.place.z), base = Math.hypot(c.x - s.place.x, c.z - s.place.z) < 1.4 ? s.yaw + 1.6 : flat;
    let best = null, least = 1e9;
    for (const a of [0.55, -0.55, 0.95, -0.95, 1.4, -1.4, 2]) { const x = s.place.x + Math.sin(base + a) * 2.5, z = s.place.z + Math.cos(base + a) * 2.5; if (deep(x, z) > 0.1) continue; const d = Math.hypot(x - p.x, z - p.z) + Math.abs(a) * 0.8; if (d < least) { this.path.around(x, z, 3); if (this.path.clear(x, z, 0, 0.6) < 0.5 || this.path.clear(x, z, Math.PI, 0.6) < 0.5) continue; least = d; best = [x, z]; } }
    if (riding) { this.follow(dt, 0); b.wag = 1; if (this.t > 14) this.free(); return; }
    if (!best) best = [s.place.x + Math.sin(base) * 3, s.place.z + Math.cos(base) * 3];
    this.goal.set(best[0], 0, best[1]);
    if (this.go(best[0], best[1], this.run, 0.3) < 0.55 || this.stuck > 0.8 && this.far < 7) { this.lean = R() < 0.5 ? 1 : -1; this.arrive(); }
  }

  hail() { if (this.far > 9 || R() < 0.4) this.bark(); } // on his way
  arrive() { this.called = 2; this.quiet = 0; this.begin('stay', 1e9); this.onNews?.('here'); }

  /** With her: he wriggles, sits, and lets himself be rubbed until he is a puddle. */
  stay(dt) {
    const h = this.her;
    if (h?.on) { // she walks off: he goes with her, and sits again when she stops
      // by her side his nose and his rump stay out of walls, rails and trunks too, however he turns or sits
      const q = this.place, sx = Math.sin(this.body.yaw), sz = Math.cos(this.body.yaw);
      this.path.around(q.x, q.z, 2);
      for (const a of [-0.27 * this.reach, 0, 0.27 * this.reach]) {
        const out = (cx, cz, r) => { const x = q.x + sx * a - cx, z = q.z + sz * a - cz, l = Math.hypot(x, z); if (l < r && l > 1e-4) this.crowd(x / l, z / l, r - l); };
        for (const o of this.path.trunks) out(o.x, o.z, o.r + this.half);
        for (const o of this.path.close) {
          const x = q.x + sx * a, z = q.z + sz * a, ex = o.hx - Math.abs(x - o.x), ez = o.hz - Math.abs(z - o.z);
          if (ex > 0 && ez > 0) { if (ex < ez) this.crowd(Math.sign(x - o.x), 0, ex + this.half); else this.crowd(0, Math.sign(z - o.z), ez + this.half); }
          else out(clamp(x, o.x - o.hx, o.x + o.hx), clamp(z, o.z - o.hz, o.z + o.hz), this.half);
        }
      }
      const d = Math.hypot(h.place.x - this.place.x, h.place.z - this.place.z);
      this.heel = h.speed > 0.3 || d > (this.heel ? 1.6 : 2.4);
      if (this.heel) { const b = this.body; this.want = 'stand'; b.bean = 0; b.kick = 0; b.sky = 0; b.stretch = 0; this.t = Math.max(this.t, 4.2); this.quiet = 0; this.follow(dt, 0); return; }
    }
    const b = this.body, c = this.camera.position, T = this.next, rubbed = this.touch > 0, spot = rubbed ? this.spot : null, down = b.pose === 'belly' || this.want === 'belly';
    this.goal.copy(this.place); this.quiet += dt;
    this.love = Math.max(0, this.love - dt * (rubbed ? 0 : 0.035));
    if (!down) b.look = this.eyed.set(c.x, c.y - 0.2, c.z);
    b.wag = rubbed ? 0.9 : 0.6;
    const t = this.t;
    b.bean = 0;
    if (t < 4.2 && !rubbed) { // so glad that he folds up sideways, his face and his rump both turned to her, first on one side and then on the other
      b.wiggle = lerp(b.wiggle, 1, ease(dt, 9)); b.wag = 1;
      const way = t < 0.35 ? 0 : (Math.floor((t - 0.35) / 0.95) % 2 ? -1 : 1) * this.lean; b.bean = way * (t > 3.7 ? 0 : 1);
      this.turn = near(Math.atan2(c.x - this.place.x, c.z - this.place.z) + way * 0.55 - b.yaw) * 0.8; if (!this.part && t > 0.5) { this.part = 1; this.utter(R() < 0.5 ? 'whine' : 'woo', { level: 0.7 }); } }
    else if (!down && b.pose !== 'lie') { const off = near(Math.atan2(c.x - this.place.x, c.z - this.place.z) - b.yaw); if (Math.abs(off) > 0.9 && !rubbed) { this.want = 'stand'; this.face(c.x, c.z); } else if (Math.abs(off) < 0.5 || rubbed) this.want = spot === 'rump' ? 'stand' : 'sit'; else if (this.want === 'stand') this.face(c.x, c.z); }
    // over he goes, belly up, once he has had enough rubbing to melt
    if (rubbed && !down && this.over && (this.love > 0.62 || this.love > 0.34 && (spot === 'belly' || spot === 'chest')) && this.hits < 0.1 && t > 3) { this.want = 'belly'; const across = Math.sin(b.yaw) * (c.z - this.place.z) - Math.cos(b.yaw) * (c.x - this.place.x); b.side = across > 0 ? 1 : -1; this.bellied = 0; this.utter('grunt'); }
    if (down) { this.bellied = (this.bellied ?? 0) + dt; if (rubbed) this.bellied = Math.min(this.bellied, 3); if (this.bellied > 9) { this.want = this.love > 0.2 ? 'lie' : 'sit'; this.love = Math.min(this.love, 0.3); } }
    // each place has its own delight
    const right = rubbed && (spot === 'chest' || spot === 'belly' || spot === 'neck') ? this.near : 0; this.hits = right > 0.3 ? Math.min(1, this.hits + dt * 1.6) : Math.max(0, this.hits - dt * 2.2);
    const going = soft(this.hits, 0.15, 0.7), seated = b.pose === 'sit' && b.s.squat.v > 0.8;
    b.kick = lerp(b.kick, going * (down || seated ? 1 : 0), ease(dt, 9)); // that is the spot: his leg goes by itself
    b.legs.forEach((l) => { if (!l.k) l.paddle = lerp(l.paddle, seated && l.s === b.side ? going : 0, ease(dt, 10)); });
    // and up goes his chin; a hand on one side of his neck, and his face goes to the other, to stretch the skin for it
    this.reaching = lerp(this.reaching ?? 0, spot === 'neck' || spot === 'chin' ? 1 : 0, ease(dt, spot ? 4 : 2));
    b.sky = Math.max(seated ? soft(this.hits, 0.35, 1) : 0, this.reaching * (0.62 + 0.18 * Math.sin(t * 1.7) - 0.16 * Math.abs(b.stretch))) * (down ? 0 : 1);
    b.stretch = lerp(b.stretch, spot === 'neck' && !down ? -this.off * 0.85 : 0, ease(dt, 5));
    b.squint = lerp(b.squint, spot === 'ears' || spot === 'cheek' ? 1 : rubbed ? 0.55 : 0, ease(dt, 5));
    b.tilt = spot === 'ears' || spot === 'cheek' ? -this.body.side * 0.30 : rubbed || down ? 0 : b.tilt;
    if (spot === 'rump') { b.wiggle = lerp(b.wiggle, 1, ease(dt, 6)); b.wag = 1; b.bean = 0.35 * b.side; }
    if (!rubbed && !down) { T.tilt -= dt; if (T.tilt < 0) { T.tilt = 1.8 + R() * 3; b.tilt = b.tilt ? 0 : (R() < 0.5 ? 1 : -1) * 0.38; } }
    T.lick -= dt; if (T.lick < 0) { T.lick = (rubbed ? 3 : 7) + R() * 5; this.licking = 0.9; if (rubbed) this.utter(R() < 0.7 ? 'grunt' : 'whine', { level: 0.7 }); }
    this.licking = Math.max(0, (this.licking ?? 0) - dt); b.lick = this.licking > 0 && !b.pant ? Math.max(0, Math.sin(this.licking * 11)) * 0.8 : 0;
    if (!rubbed && !down && this.quiet > 7 && t > 8 && !this.asked) { this.asked = 1; this.askT = 0; } // a paw: well?
    if (this.asked === 1) { this.askT += dt; if (b.pose !== 'sit' || this.askT > 1.5) { this.asked = 2; b.legs.forEach((l) => { l.pull = 0; }); b.box = 0; } else { const l = b.legs.find((q) => q.k && q.s === b.side); l.pull = this.askT < 1.1 ? 1 : 0; b.box = Math.max(0, Math.sin(this.askT * 5.5)) * 0.8; } }
    if (rubbed) this.asked = 0;
    this.rubbed(dt, spot);
    if (this.quiet > 40 && !h?.on) this.free(); // on foot he stays with her until she sends him off
  }
  /** What a hand does to him beyond that; spot: where it is, or null. */
  rubbed() {}

  // ---------------------------------------------------------------- making way for one who is in charge
  /** He comes on with his chest out (herding: at the heels): leave him whatever he wants. */
  give(boss, herding = false) {
    if (this.called || this.doing === 'yield' && !herding) return;
    this.to = boss; this.begin('yield', herding ? 3.5 : 5); this.herded = herding;
  }
  yield(dt) { // stop, head down, look elsewhere, then get out of his way
    const p = this.place, b = this.body, o = this.to.place, dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz) || 1;
    b.proud = -1; b.wag = 0.1; b.look = this.eyed.set(p.x + dx / d * 3 + dz / d, p.y + 0.2 * this.tall, p.z + dz / d * 3 - dx / d);
    if (!this.part && this.t > (this.herded ? 0.15 : 1.3) && b.pose === 'stand') {
      this.part = 1;
      for (const a of [0, 0.7, -0.7, 1.4, -1.4]) { const h = Math.atan2(dx, dz) + a, x = p.x + Math.sin(h) * 2.2, z = p.z + Math.cos(h) * 2.2; this.path.around(x, z, 3); this.goal.set(x, 0, z); if (deep(x, z) < 0 && this.path.clear(p.x, p.z, h, 2.2) > 2) break; }
    }
    if (this.part) this.go(this.goal.x, this.goal.z, this.herded ? 2.4 : 0.9, 0.3);
  }
}
