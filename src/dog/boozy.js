/**
 * Boozy's mind. A toy Aussie, half Cuervo's size and in charge of him: he walks up with his chest out and Cuervo makes
 * way, gives up his bed and the water, and now and then is herded by the heels. He is his person's shadow. He asks for
 * things with a tiny stuttering peep, and called, he comes flat out and wags his whole back end.
 */
import * as THREE from 'three/webgpu';
import { Dog } from './dog.js';
import { COAT, SHORT, loadPet } from './load.js';

const { clamp, lerp } = THREE.MathUtils, R = Math.random;
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

/** A long soft coat: short on his face and the fronts of his legs, none on his nose and soles. */
const FLUFF = {
  make: SHORT.make,
  length(p, r, at) {
    const short = SHORT.length(p, r, at), h = at.bones.head;
    if (p.y > h.y + 0.055 && Math.abs(p.x) > 0.045) return 0.015 * (0.5 + 0.9 * r); // velvet and wisps on his ears
    if (p.y > h.y + 0.03 && p.z > h.z - 0.05) return short; // and on top of his skull, under the few locks there
    return p.z > h.z + 0.02 && p.y > h.y - 0.06 ? short : p.y < 0.24 ? short * 1.3 : 0; // the locks cover the rest of him
  },
};
export const loadBoozy = (how = {}) => loadPet('boozy', { coat: { ...COAT, skin: (maps, o) => COAT.skin(maps, { long: 0.006, sheen: 0.10, ...o }), eye: (e) => COAT.eye(e, { iris: 1.10, up: 0.15, hue: [0.050, 0.018, 0.007] }) }, hair: FLUFF, silk: { sheen: 0.10 }, locks: 9000, scale: 0.42, ...how });

const bark = (dog) => (dog.sound.index?.sprite?.yap ? 'yap' : 'yip');
const SOUNDS = { bark, woo: bark, whine: 'peep', grunt: 'peep', growl: 'growlet', yip: 'yip', call: () => (R() < 0.75 ? 'boozy' : 'whistle2') };

export class Boozy extends Dog {
  /** dog: what loadBoozy() gave. */
  constructor(world) { super(world, { top: 10, run: 10, sounds: SOUNDS, shadows: true, boss: true, stays: 8, beside: 1.15 }); this.taking = null; }

  /** The one he orders about, if he is near and free to be. */
  get pal() { return Dog.all.find((o) => o !== this && !o.boss && !o.called && o.doing !== 'yield' && o.speed < 3 && Math.hypot(o.place.x - this.place.x, o.place.z - this.place.z) < 14); }

  odds(pool) {
    const pal = this.pal, up = pal?.body.pose === 'stand';
    return { follow: 6, sniff: 1.2, watch: 1, beg: 0.9, zoom: 0.8 * (1 - this.puff) ** 2, bow: 0.8 * (1 - this.puff), rest: 0.2 + 2.5 * this.puff, stretch: this.puff < 0.2 ? 0.4 : 0, drink: pool ? 1 + 2 * this.puff : 0, lord: pal ? 2.2 : 0, nip: up ? 1.1 : 0 };
  }
  lasts() { return { ...super.lasts(), follow: 8 + R() * 10, beg: 5, lord: 12, nip: 9 }; }
  roam() { this.side = R() < 0.8 ? this.side : -this.side; this.begin('follow', 8 + R() * 9); }
  firsts() { return ['follow', 'scout', 'zoom', 'bow', 'beg', 'lord', 'nip', 'sniff', 'shake']; }
  choose() { if (this.her?.on && this.her.speed > 0.3) this.begin('follow', 6); else super.choose(); }
  update(dt) {
    if (!this.called && this.her?.on && this.her.speed > 0.6 && this.doing !== 'follow' && this.t > 0.8) this.begin('follow', 6);
    super.update(dt);
  }
  /** Left far behind while she walks: he comes up from behind her, not back to the horse. */
  rejoin(far) {
    const h = this.her;
    if (!h?.on) return super.rejoin(far);
    this.put(h.place.x - Math.sin(h.yaw) * 6, h.place.z - Math.cos(h.yaw) * 6, h.yaw); this.speed = 5;
  }

  /** Chest out, straight up to him. His bed or his water, if he has one, is now Boozy's. */
  lord(dt) {
    const b = this.body, o = this.to;
    if (!o) return;
    b.proud = 1; b.wag = 0.2; b.look = this.eyed.set(o.place.x, o.place.y + 0.6 * o.tall, o.place.z);
    const sin = Math.sin(o.body.yaw), cos = Math.cos(o.body.yaw), x = o.place.x + sin * 0.75, z = o.place.z + cos * 0.75;
    if (!this.part) {
      this.goal.set(x, 0, z);
      const d = Math.hypot(o.place.x - this.place.x, o.place.z - this.place.z);
      if (this.go(x, z, 1.5, 0.15) > 0.25 && d > 0.8) return;
      this.part = 1; this.t = 0;
      this.taking = o.doing === 'drink' && o.part === 2 ? { drink: o.pool } : o.doing === 'rest' && o.body.pose === 'lie' ? { bed: o.place.clone() } : null;
      this.utter('growl', { level: 0.6 }); o.give(this);
      return;
    }
    this.face(o.place.x, o.place.z);
    const took = this.taking;
    if (took?.drink && this.t > 1) { this.pool = took.drink; this.begin('drink', 26); this.taking = null; }
    else if (took?.bed && this.t > 2.6) { this.goal.copy(took.bed); this.begin('rest', 12 + R() * 8); this.part = 1; this.taking = null; }
    else if (!took && this.t > 2.5) this.t = this.long + 1;
  }
  /** Round him and in at his heels, the way he would move a flock. */
  nip(dt) {
    const o = this.to, p = this.place, b = this.body;
    if (!o) { this.t = 99; return; }
    b.look = this.eyed.set(o.place.x, o.place.y + 0.4 * o.tall, o.place.z); b.wag = 0.7;
    const sin = Math.sin(o.body.yaw), cos = Math.cos(o.body.yaw);
    if (this.part === 0) { // round him, low and quick
      const a = Math.atan2(p.x - o.place.x, p.z - o.place.z) + this.side * 0.8, x = o.place.x + Math.sin(a) * 1.25, z = o.place.z + Math.cos(a) * 1.25;
      this.goal.set(x, 0, z); this.go(x, z, 3.2, 0.1); this.wish = 2.8; b.nose = 0.12;
      if (this.t > 2.6) { this.part = 1; this.utter('yip'); }
    } else if (this.part === 1) { // in at the heels
      const x = o.place.x - sin * 0.6, z = o.place.z - cos * 0.6;
      this.goal.set(x, 0, z); b.nose = 0.08;
      if (this.go(x, z, 3.5, 0.05) < 0.22 || this.t > 5.5) { this.part = 2; this.utter(R() < 0.5 ? 'growl' : 'yip'); o.give(this, true); this.since = this.t; }
    } else { b.nose = null; b.proud = 1; this.face(o.place.x, o.place.z); if (this.t - this.since > 1.6) this.t = this.long + 1; }
  }
  begin(doing, long) {
    if (doing === 'lord' || doing === 'nip') this.to = this.pal;
    super.begin(doing, long);
  }

  /** Look at me. */
  beg(dt) {
    const h = this.her, s = this.stride, c = this.camera.position, at = h?.on ? h.place : s.place, b = this.body;
    if (!this.part) { const a = Math.atan2(c.x - at.x, c.z - at.z) + this.side * 0.5, far = h?.on ? 1 : 2.1; this.goal.set(at.x + Math.sin(a) * far, 0, at.z + Math.cos(a) * far); this.part = 1; this.peeped = 0.6; }
    b.look = this.eyed.set(c.x, c.y - 0.2, c.z); b.wag = 0.9;
    if (this.go(this.goal.x, this.goal.z, 2, 0.3) < 0.4 || this.t > 3) {
      this.face(c.x, c.z); this.want = 'sit';
      this.peeped -= dt; if (this.peeped < 0) { this.peeped = 0.9 + R() * 1.3; this.utter('whine', { level: 0.6 }); }
    }
  }

  hail() { this.utter('whine', { level: 0.7 }); if (this.far > 14) this.bark(); }
  arrive() { super.arrive(); this.utter('whine', { level: 0.7 }); }
  /** A hand on his rump and his whole back end goes; anywhere else he only leans into it. */
  rubbed(dt, spot) {
    const b = this.body;
    if (spot === 'rump') { b.wiggle = lerp(b.wiggle, 1, ease(dt, 14)); b.wag = 1; b.bean = clamp(Math.sin(this.t * 8) * 1.4, -1, 1) * 0.8; }
    else if (spot) b.wiggle = lerp(b.wiggle, 0.2, ease(dt, 6));
  }
}
