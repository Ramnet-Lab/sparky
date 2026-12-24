/**
 * Cuervo's mind. A boxer: glued to his people and his horse, always a little too much, asleep a minute later.
 * He keeps near Sparky, clear of his feet; sniffs, runs mad circles, bows and barks to play, boxes with his front paws;
 * a whistle brings him at a run, and he stays to be rubbed.
 */
import { Dog } from './dog.js';

const R = Math.random;

export class Cuervo extends Dog {
  /** dog: what loadCuervo() gave. */
  constructor(world) { super(world, { tracks: true }); }

  odds(pool) { return { sniff: 3, zoom: 2.6 * (1 - this.puff) ** 2, bow: 2.2 * (1 - this.puff), watch: 1.4 + this.puff, rest: 0.4 + 4 * this.puff, box: 1.1 * (1 - this.puff), roll: 0.9, stretch: this.puff < 0.2 ? 0.7 : 0, drink: pool ? 1 + 2.5 * this.puff : 0 }; }
  lasts() { return { ...super.lasts(), box: 4.6 }; }

  firsts() { return [...super.firsts(), 'box']; }

  box(dt) { // what boxers are named for
    const s = this.stride, b = this.body;
    if (!this.part) { const x = s.place.x + Math.sin(s.yaw + this.side * 0.6) * 2.7, z = s.place.z + Math.cos(s.yaw + this.side * 0.6) * 2.7; this.goal.set(x, 0, z); if (this.go(x, z, 3.5, 0.4) < 0.5 || this.t > 4) { this.part = 1; this.t = 0; } return; }
    this.face(s.place.x, s.place.z); b.look = this.eyed.set(s.place.x + Math.sin(s.yaw), s.place.y + 1.4, s.place.z + Math.cos(s.yaw)); b.wag = 1;
    this.jab(this.t, 0.4, 3.6);
    if (this.part === 1 && this.t > 2) { this.part = 2; this.bark('woo'); }
  }
  /** One forepaw up and striking, then the other. */
  jab(t, from, to) {
    const b = this.body, on = t > from && t < to; this.want = on ? 'paw' : 'stand';
    const beat = (t - from) / 0.42, k = Math.floor(beat), left = Math.floor(k / 3) % 2 ? 1 : -1;
    if (on) b.side = left; b.box = on ? Math.max(0, Math.sin((beat - k) * Math.PI)) : 0;
    b.legs.forEach((l) => { l.pull = on && l.k && l.s === left ? 1 : 0; });
  }
}
