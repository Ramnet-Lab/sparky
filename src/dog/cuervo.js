/**
 * Cuervo's mind. A boxer: glued to his people and his horse, always a little too much, asleep a minute later.
 * He keeps near Sparky, clear of his feet; sniffs, runs mad circles, bows and barks to play, lays a paw on Sparky's leg to be noticed;
 * a whistle brings him at a run, and he stays to be rubbed.
 */
import * as THREE from 'three/webgpu';
import { Dog } from './dog.js';

const R = Math.random;
const elbow = new THREE.Vector3(), knee = new THREE.Vector3();

export class Cuervo extends Dog {
  /** dog: what loadCuervo() gave. */
  constructor(world) { super(world, { tracks: true }); }

  odds(pool) { return { sniff: 3, zoom: 2.6 * (1 - this.puff) ** 2, bow: 2.2 * (1 - this.puff), watch: 1.4 + this.puff, rest: 0.4 + 4 * this.puff, knock: 1.3, stretch: this.puff < 0.2 ? 0.7 : 0, drink: pool ? 1 + 2.5 * this.puff : 0 }; }
  lasts() { return { ...super.lasts(), knock: 20 }; }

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
}
