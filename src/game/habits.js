/** The small things a horse does: chewing, sipping, neighing, blinking, listening, swatting flies, enjoying a brush. */
import * as THREE from 'three/webgpu';
import { noise } from '../world/height.js';

const { clamp } = THREE.MathUtils, rand = (a, b) => a + Math.random() * (b - a), near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const bump = (t) => (t > 0 && t < 1 ? Math.sin(Math.PI * t) : 0);
const LIPS = [['lipU', 0, 1.363, 1.473], ['lipU', 0, 1.348, 1.462], ['lipL', 0, 1.327, 1.438], ['lipL', 0, 1.320, 1.414]]; // the lowest of his mouth, whichever way he holds his head
const MOUTH = { // how each voice shapes his face: jaw, upper lip, lower lip, nostrils, head up
  whinny: { jaw: 0.72, lift: 0.55, droop: 0.45, flare: 1, up: 0.34 }, nicker: { jaw: 0.10, lift: 0.18, droop: 0.12, flare: 1, up: 0.03 },
  trumpet: { jaw: 0.95, lift: 0.75, droop: 0.6, flare: 1.5, up: 0.52, rise: 0.5, quiver: 1 }, // for a mare: everything he has
  snort: { jaw: 0.05, lift: 0.35, droop: 0.4, flare: 1.4, up: -0.06, flutter: 1 }, sigh: { jaw: 0.08, lift: 0.1, droop: 0.55, flare: 0.8, up: -0.05, flutter: 0.35 },
  yawn: { jaw: 1, lift: 0.95, droop: 0.9, flare: 0.5, up: 0.16, shut: 1 }, shake: { jaw: 0.04, lift: 0.2, droop: 0.5, flare: 0.3, up: 0, flutter: 0.8 },
};

export class Habits {
  /** `sip(x, z)`: his lips touch the water there. `grass`: what he grazes. */
  constructor({ stride, face, sound, grass, sip = () => {} }) {
    Object.assign(this, { stride, face, sound, grass, sip });
    this.pace = 0; this.stepping = false; this.walked = 0; this.strain = 0; this.dip = 1; // the slow step on to fresh grass, and how far down his neck reaches
    this.side = 0; this.turn = 0; this.out = 0; // where he holds his muzzle over the grass
    this.front = new THREE.Vector3();
    this.act = 'none'; // none, graze, drink
    this.t = 0; // seconds into it
    this.voice = null;
    this.blink = 2; this.lash = 1; this.fly = rand(6, 14); this.swat = 1; this.quiet = rand(20, 45);
    this.beat = 0; this.beats = 0; this.chews = 0; this.phase = 'bite'; this.held = 0;
    this.joy = 0; this.where = null; this.loved = 0; this.clock = rand(0, 99);
    this.rubs = 0; this.from = 0; this.pull = { a: 0, v: 0, up: 0, vu: 0 }; // his neck drawn out long, away from the hand that scratches it
    this.itch = 0; this.poke = 0; this.spot = Math.random() < 0.5; // how good a scratch on the neck is
    this.sour = 0; this.wary = 0; this.shy = 1; this.dodge = { up: 0, vu: 0, side: 0, vs: 0 }; // what he thinks of a brush on his face
    this.ear = [{ at: 0, next: 1, to: 0 }, { at: 0, next: 2, to: 0 }];
    this.point = null; // the direction, from his nose, of what he listens to
    this.mouth = new THREE.Vector3();
    this.tuft = tuft(face.jaw2.frame); face.jaw2.add(this.tuft);
  }

  /** He says something, and his mouth says it with him. */
  say(kind, how = {}, look = 0) {
    if (this.voice && this.voice.t < this.voice.long * (this.voice.kind === 'trumpet' ? 1 : 0.8)) return; // nothing cuts the great call short, so his neck comes down with it
    const heard = this.sound.play(kind, how), long = heard?.seconds ?? { whinny: 2.2, trumpet: 3.3, nicker: 1.2, snort: 0.8, yawn: 3, sigh: 1.6, shake: 1.4 }[kind] ?? 1;
    this.voice = { kind, t: 0, long: kind === 'yawn' ? Math.max(long, 3.2) : kind === 'shake' ? Math.max(1.5, long) : long, loud: heard?.loud, level: 0, look };
    this.quiet = rand(35, 90);
    return this.voice.long;
  }

  /** The brush went over him here. */
  stroke({ part, speed, rest }) {
    if (part === 'face') { // not there: he takes his head up and away from it
      this.sour = Math.min(1, this.sour + 0.09); this.wary = 1.1;
      if (Math.abs(rest?.x ?? 0) > 0.02) this.shy = -Math.sign(rest.x);
      this.joy *= 0.85;
      return;
    }
    this.where = part; this.loved = 0.9;
    if ((part === 'neck' || part === 'throat' || part === 'mane') && rest) { this.rubs = 1.1; this.from += (clamp(rest.x / 0.07, -1, 1) - this.from) * 0.12; } // which side of his neck the hand is on
    // under the throat he stretches up further the longer it goes on; on the side of the neck only when it happens to hit the spot
    if (part === 'throat' || (part === 'neck' || part === 'mane') && this.spot) this.itch = Math.min(1, this.itch + Math.min(speed, 1.2) * (part === 'throat' ? 0.042 : 0.02));
    this.joy = Math.min(1, this.joy + Math.min(speed, 1.2) * 0.012 * (part === 'rump' ? 2 : part === 'leg' ? 0.5 : 1));
  }

  set(act) {
    if (act === this.act) return;
    if (this.act === 'graze') { this.stride.glance = 0; this.pace = 0; this.grass.lean(0, 0, 0); }
    this.act = act; this.t = 0; this.phase = 'bite'; this.beat = 0; this.chews = 0;
    if (act === 'graze') { this.dip = 1; this.strain = 0; this.side = this.turn = this.out = 0; this.bites = 0; this.torn = false; this.meals = 0; this.mouthful = Math.floor(rand(3, 7)); }
  }

  update(dt, { effort = 0, gone = false } = {}) {
    const s = this.stride, w = this.face.want, toss = s.toss, still = s.speed < 0.3;
    this.clock += dt; this.t += dt;
    const c = this.clock;
    s.chin += ((this.act === 'drink' && still ? 0.5 : this.act === 'graze' ? this.out : 0) * Math.min(1, s.bow.a * 1.3) - s.chin) * (1 - Math.exp(-dt * 2.5));
    this.loved = Math.max(0, this.loved - dt); this.joy = Math.max(0, this.joy - dt * (this.loved ? 0 : 0.06));
    const bliss = this.loved ? this.joy : this.joy * 0.6;
    for (const k in w) w[k] = 0;
    let yaw = 0, pitch = 0, roll = 0, tail = 0, up = 0;

    // breath in the nostrils, harder after a run
    w.flare = 0.12 + effort * 0.8 + (0.1 + 0.35 * effort) * Math.sin(c * (1.4 + 7 * effort));
    // eating and drinking
    this.face.chewing = 0;
    this.stepping = this.act === 'graze' && (this.pace > 0 || this.stepping && s.speed > 0.08);
    const down = s.bow.a;
    if (this.act === 'graze' && still) this.eat(dt, down, w);
    else if (this.act === 'drink' && still) this.drink(dt, down, w);
    else if (this.chews > 0) this.chew(dt, w); // the last mouthful is finished on the way
    else this.held = Math.max(0, this.held - dt * 2);
    this.tuft.scale.setScalar(Math.max(0.001, this.held)); this.tuft.visible = this.held > 0.02;

    // idle lips are never quite still
    w.lift += 0.05 * noise(c * 0.9, 1.5); w.side += 0.12 * noise(c * 0.7, 8.5);

    // blinking
    this.blink -= dt;
    if (this.blink < 0) { this.lash = 0; this.blink = Math.random() < 0.18 ? 0.35 : rand(2.2, 7); }
    this.lash += dt / 0.24;
    const lid = Math.max(bump(this.lash) * 1.25, bliss * 0.5 + 0.12 * bliss * Math.sin(c * 0.6), effort * 0.0);

    // ears turn one at a time, toward whatever is worth hearing
    for (const [i, e] of this.ear.entries()) {
      const side = i ? -1 : 1;
      e.next -= dt;
      if (e.next < 0) { e.next = rand(0.7, 4.5); e.to = this.point !== null && Math.random() < 0.8 ? clamp(near(this.point) * side, -0.3, 1.9) : Math.random() < 0.55 ? rand(-0.15, 0.25) : rand(0.5, 1.7); }
      w[i ? 'earR' : 'earL'] = still ? e.to * (1 - bliss) + 0.95 * bliss : e.to * 0.35;
      w[i ? 'pinR' : 'pinL'] = clamp((s.speed - 8) / 6, 0, 0.55) + 0.3 * bliss;
    }

    // flies: a swish of the tail, now and then a stamp of the ear
    this.fly -= dt;
    if (this.fly < 0 && s.speed < 2.5) { this.fly = rand(5, 16); this.swat = 0; this.way = Math.random() < 0.5 ? -1 : 1; if (Math.random() < 0.4) this.ear[Math.random() < 0.5 ? 0 : 1].next = 0; }
    this.swat += dt / 1.5;
    if (this.swat < 1) tail += Math.sin(this.swat * Math.PI * 3) * (1 - this.swat) * 0.95 * this.way;
    up += clamp((s.speed - 3) / 8, 0, 0.5);

    // what a brush does to him
    if (bliss > 0.02) {
      const p = this.where, itch = Math.sin(c * 15) * Math.max(0, noise(c * 0.8, 4.2) + 0.25);
      if (p === 'rump') { up += 0.5 * bliss; tail += 0.35 * bliss; w.lift += bliss * (0.5 + 0.25 * itch); w.side += bliss * 0.9 * noise(c * 1.6, 2.2); w.droop += 0.4 * bliss; pitch += 0.05 * bliss; }
      else if (p === 'back' || p === 'mane') { w.lift += bliss * (0.4 + 0.3 * itch); w.side += bliss * noise(c * 1.8, 2.2); w.droop += 0.25 * bliss; }
      else if (p === 'belly') { if (Math.sin(c * 0.9) > 0.7) tail += Math.sin(c * 7) * 0.5; w.pinL += 0.15; w.pinR += 0.15; }
      else w.droop += 0.65 * bliss;
    }

    // a brush on his face: up goes his head, turned from it, ears back and lips tight, for as long as it keeps coming
    if (!this.loved) { this.itch = Math.max(0, this.itch - dt * 0.55); if (!this.joy) this.spot = Math.random() < 0.5; }
    this.wary = Math.max(0, this.wary - dt); if (!this.wary) this.sour = Math.max(0, this.sour - dt * 0.8);
    const d = this.dodge, high = still && this.sour > 0.15 ? 0.55 + 0.45 * this.sour : 0, reach = still ? this.itch * (0.93 + 0.07 * Math.sin(c * 1.7)) : 0;
    d.vu += ((Math.max(high, reach) - d.up) * (high ? 30 : 12) - d.vu * (high ? 9.5 : 6.5)) * dt; d.up += d.vu * dt; // a neck is heavy: it swings up, a little over, and settles
    d.vs += ((high * this.shy - d.side) * 16 - d.vs * 7.5) * dt; d.side += d.vs * dt;
    this.poke += (reach - this.poke) * (1 - Math.exp(-dt * 2.5));
    const no = clamp(d.up, 0, 1) * clamp(this.sour * 3, 0, 1), ah = this.poke;
    if (no > 0.01) {
      yaw += 0.34 * d.side; roll += 0.05 * d.side; pitch -= 0.10 * no;
      w.pinL += 0.75 * no; w.pinR += 0.75 * no; w.flare += 0.35 * no; w.lift -= 0.1 * no;
      if (this.sour > 0.9 && !this.voice && Math.random() < dt * 0.35) this.say(Math.random() < 0.6 ? 'snort' : 'shake');
    }

    // scratched on one side of the neck he turns his head to the other and lifts it, so the skin lies stretched under the hand
    this.rubs = Math.max(0, this.rubs - dt); if (!this.rubs) this.from *= Math.exp(-dt * 3);
    const g = this.pull, on = still && this.rubs && !no ? 1 : 0;
    g.v += ((-this.from * on - g.a) * 11 - g.v * 6) * dt; g.a += g.v * dt; g.vu += ((on * Math.min(1, this.joy * 6) - g.up) * 11 - g.vu * 6) * dt; g.up += g.vu * dt;
    yaw += 0.62 * g.a; roll -= 0.10 * g.a; pitch -= 0.24 * g.up;

    if (ah > 0.01) { // the good spot: nose poked out and up, throat pulled long, lip long and twitching, eyes half shut
      pitch -= 0.48 * ah;
      const twitch = Math.sin(c * 21) * Math.max(0, noise(c * 1.1, 6.6) + 0.3);
      w.lift += ah * (0.55 + 0.35 * twitch); w.side += ah * 0.8 * noise(c * 1.9, 3.3); w.droop += 0.35 * ah;
    }

    // the voice, with the mouth moving as loud as it sounds
    const v = this.voice;
    let proud = 0; // how far the great call lifts his neck
    if (v) {
      v.t += dt;
      const m = MOUTH[v.kind] ?? MOUTH.nicker, k = clamp(v.t / v.long, 0, 1), body = Math.min(1, Math.sin(Math.PI * k) * 1.8);
      const loud = v.kind === 'yawn' || !v.loud ? body : clamp(v.loud(v.t) * 1.5, 0, 1);
      v.level += (loud - v.level) * (1 - Math.exp(-dt * 18));
      const l = v.level * 0.75 + body * 0.25, f = m.flutter ? Math.sin(c * 62) * m.flutter * v.level : 0;
      w.jaw = Math.max(w.jaw, m.jaw * l); w.lift += (m.lift + f * 0.5) * l; w.droop += (m.droop - f * 0.5) * l; w.flare += m.flare * l;
      if (m.shut) this.shut = body; else this.shut = 0;
      pitch -= m.up * body;
      if (v.kind === 'yawn') { w.side += Math.sin(k * 7) * 0.8 * body; }
      if (v.kind === 'shake') { const a = Math.sin(v.t * 23) * body; roll += a * 0.42; yaw += Math.sin(v.t * 23 + 0.9) * body * 0.14; w.pinL += body * 0.5; w.pinR += body * 0.5; }
      if (m.quiver) { // head up, eyes and ears on her, and the effort of it shaking through him to the end
        proud = m.rise * body;
        s.graze = 0; s.glance = v.look;
        w.earL = w.earR = -0.15; w.pinL = w.pinR = 0;
        roll += Math.sin(v.t * 31) * 0.09 * v.level * body; yaw += Math.sin(v.t * 27) * 0.03 * v.level * body;
      }
      if (v.t > v.long) { if (m.quiver) s.glance = 0; this.voice = null; this.shut = 0; }
    }
    w.blinkL = w.blinkR = clamp(Math.max(lid, this.shut ?? 0), 0, 1);

    // left to himself he speaks up now and then
    this.quiet -= dt;
    if (this.quiet < 0 && !gone && this.act === 'none' && !this.voice) {
      const r = Math.random();
      this.say(s.speed > 6 ? 'snort' : still ? (bliss > 0.2 ? 'sigh' : r < 0.26 ? 'nicker' : r < 0.46 ? 'snort' : r < 0.6 ? 'yawn' : r < 0.78 ? 'shake' : r < 0.88 ? 'sigh' : 'whinny') : r < 0.45 ? 'snort' : r < 0.72 ? 'nicker' : 'whinny');
    }
    toss.yaw = yaw; toss.pitch += (pitch - toss.pitch) * (1 - Math.exp(-dt * 6)); toss.roll = roll;
    toss.rise = Math.max(0.72 * d.up, 0.62 * g.up, proud); // his whole neck carries it up
    this.face.tail.swing = tail; this.face.tail.lift += (up - this.face.tail.lift) * (1 - Math.exp(-dt * 3));
    this.face.update(dt);
  }

  /** Lips gather, teeth nip, the head gives a small tug; then he chews with his lips parted. */
  eat(dt, down, w) {
    if (this.phase === 'bite') {
      if (down < 0.75 || this.pace) { if (this.chews > 0) this.chew(dt, w); return; }
      this.beat += dt;
      const t = this.beat, at = this.front;
      if (!this.torn && t < 1.5) this.grass.lean(at.x, at.z, clamp((t - 0.45) / 0.5, 0, 1));
      if (t < 1.1) { w.lift = 0.35 + 0.45 * Math.sin(t * 17); w.droop = 0.3 + 0.2 * Math.sin(t * 17 + 2); w.side = Math.sin(t * 6.5) * 1.1; w.jaw = 0.14 + 0.08 * Math.sin(t * 17); }
      else if (t < 1.5) {
        w.jaw = 0.02; w.lift = 0.6; w.droop = 0.4;
        if (!this.torn) { this.torn = true; this.sound.play('tear', { level: 0.9 }); this.grass.bite(at.x, at.z, 0.11, 0.45); this.grass.bite(at.x, at.z, 0.04, 0.12); this.grass.lean(0, 0, 0); } // the tips his lips gathered in come off higher up than what his teeth close on
        this.stride.toss.pitch -= dt * 0.9; this.stride.toss.roll = 0.05 * Math.sin((t - 1.1) * 16);
        this.held = 1;
      } else {
        this.torn = false; this.beat = 0;
        this.turn = this.side + rand(-0.14, 0.14); this.out = rand(0, 0.25); // a few cm over for the next one
        if (++this.bites >= this.mouthful) { this.bites = 0; this.mouthful = Math.floor(rand(3, 7)); this.phase = 'chew'; this.chews = Math.round(rand(9, 15)); }
      }
      return;
    }
    this.chew(dt, w);
    if (this.chews <= 0) { // on to fresh grass, and a step if what he can reach here is eaten
      this.phase = 'bite'; this.meals++;
      this.side = clamp(this.side + (this.side > 0 ? -1 : 1) * rand(0.25, 0.4), -0.45, 0.45); this.turn = this.side;
      if (this.grass.left(this.front.x, this.front.z, 0.08) < 0.4 && (this.meals > 1 || Math.random() < 0.4)) { this.pace = 0.25; this.walked = 0; this.meals = 0; }
    }
  }

  /** Keeps his head down with his lips in the grass tops all the while he grazes, and takes him a step on when it is time. */
  browse(dt) {
    const s = this.stride, lip = this.lip();
    if (s.bow.a > 0.7 && !this.pace && !this.stepping) {
      const off = lip.y - s.ground(lip.x, lip.z) - 0.045;
      this.dip = clamp(this.dip + clamp(off * (this.phase === 'chew' ? 0.5 : 1.6), -0.5, 0.35) * dt, 0.5, 1.2); // gently while he chews: his jaw is not his neck
    }
    s.graze = this.dip - (this.pace || this.stepping ? 0.12 : 0); s.glance = this.turn; // lips just clear of the ground as he steps
    if (this.pace && ((this.walked += s.speed * dt) > 0.22 || (this.strain = (this.strain ?? 0) + dt) > 2.5)) { this.pace = 0; this.strain = 0; } // or something is in the way
  }

  /** The lowest of his mouth in the scene, also kept in `mouth`; the tip of his upper lip goes to `front`. */
  lip() {
    const lip = this.mouth, low = this.low ??= new THREE.Vector3();
    lip.y = Infinity;
    this.lips ??= LIPS.map(([part, ...p]) => { const b = this.face[part].bone, k = this.face.skeleton; return [b, new THREE.Vector3(...p).applyMatrix4(k.boneInverses[k.bones.indexOf(b)])]; });
    for (let i = 0; i < this.lips.length; i++) {
      low.copy(this.lips[i][1]).applyMatrix4(this.lips[i][0].matrixWorld);
      if (!i) this.front.copy(low);
      if (low.y < lip.y) lip.copy(low);
    }
    return lip;
  }

  /** The lower jaw swings down and out to one side, then grinds back across: about 1.3 times a second. */
  chew(dt, w) {
    const was = this.beat;
    this.beat += dt * 1.3;
    const p = this.beat % 1, a = p * Math.PI * 2;
    w.jaw = 0.1 * (1 - Math.cos(a)); w.side = 0.95 * Math.sin(a) * (this.left ??= Math.random() < 0.5 ? 1 : -1);
    w.lift = 0.55 + 0.26 * Math.sin(a + 0.6); w.droop = 0.5 + 0.2 * Math.sin(a - 0.8);
    this.face.chewing = 1;
    this.held = Math.max(0, this.held - dt * 0.13);
    if (Math.floor(this.beat) > Math.floor(was)) { this.chews--; this.sound.play('chew', { level: 0.8 }); if (this.chews <= 0) { this.beat = 0; this.held = 0; this.left = null; } }
  }

  /** Lets his head down until only his lips are in the water that stands at height `level`, the nostrils well clear, and keeps it there. */
  sup(dt, level, wetAt) {
    const s = this.stride, lip = this.lip();
    const off = lip.y - (level - 0.014);
    this.reach = clamp((this.reach ?? 0.6) + clamp(off * 1.6, -0.5, 0.35) * dt, 0.3, 1.14);
    s.graze = this.reach;
    this.wet = Math.abs(off) < 0.035 && wetAt(lip.x, lip.z);
  }

  /** Lips nearly shut in the water, a gulp a second, ears nodding with each one. */
  drink(dt, down, w) {
    if (!this.wet) return;
    const was = this.beat;
    this.beat += dt * 1.05;
    const p = this.beat % 1, gulp = bump(p / 0.45);
    w.jaw = 0.03 + 0.07 * gulp; w.lift = -0.12 + 0.1 * gulp; w.droop = 0.12;
    this.stride.toss.pitch += gulp * dt * 0.05;
    for (const k of ['pinL', 'pinR']) w[k] += 0.4 * gulp;
    if (Math.floor(this.beat) > Math.floor(was)) { this.sound.play('sip', { level: 0.9 }); this.sip(this.mouth.x, this.mouth.z); }
  }
}

/** A mouthful of grass sticking out of his lips. */
function tuft(frame) {
  const pos = [], col = [], n = 13;
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1, r = (k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    const long = 0.045 + r(1) * 0.055, w = 0.0012 + r(3) * 0.0010, z0 = 1.375 + r(4) * 0.045, x0 = side * (0.024 + r(5) * 0.004), g = r(6);
    let last = null;
    for (let j = 0; j <= 5; j++) {
      const t = j / 5, x = x0 + side * long * (0.35 + 0.35 * r(2)) * (1 - (1 - t) ** 2), y = 1.387 - (z0 - 1.36) * 0.47 + 0.006 * t - long * 0.85 * t ** 2.2, z = z0 + (r(7) - 0.35) * long * 0.9 * t, q = w * (1 - t * 0.9), row = [[x, y, z - q], [x, y, z + q]];
      if (last) for (const v of [last[0], last[1], row[0], row[0], last[1], row[1]]) { pos.push(...v); const k = 0.6 + 0.6 * t; col.push((0.10 + 0.16 * g) * k, (0.17 + 0.08 * g) * k, 0.03 * k); }
      last = row;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const at = new THREE.Vector3(0, 1.372, 1.395);
  g.translate(-at.x, -at.y, -at.z);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.7 }));
  m.frustumCulled = false; m.receiveShadow = true;
  const holder = new THREE.Group(); // stands where his lips meet; its scale is how full his mouth is
  new THREE.Matrix4().multiplyMatrices(frame, new THREE.Matrix4().makeTranslation(at)).decompose(holder.position, holder.quaternion, holder.scale);
  holder.add(m);
  return holder;
}
