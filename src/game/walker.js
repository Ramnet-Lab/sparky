/** Her own two feet, for Free look: walking, looking about, crouching to the dog. She is solid, and so is everything she meets. */
import { MathUtils, Vector3 } from 'three/webgpu';
import { water } from '../world/height.js';
import { origin, onShift } from '../world/space.js';
import { Path } from './path.js';

const { clamp, damp } = MathUtils;
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const EYE = 1.62, CROUCH = 0.95, WALK = 1.5, JOG = 4;
const R = 0.25;      // half her width
const DEEP = 0.5;    // as far into a pond as she goes, meters of water
const DOG = [[-0.27, 0.16], [0, 0.18], [0.27, 0.16]]; // along the dog from his middle, and how thick
const LOW = -70 * Math.PI / 180, HIGH = 60 * Math.PI / 180;

/** A dog as circles on the ground: x, z, radius, three times over. */
export function dogCircles(dog, out = []) {
  const { yaw } = dog.body, p = dog.place;
  (dog.sizes ?? DOG).forEach(([a, r], i) => { out[i * 3] = p.x + Math.sin(yaw) * a; out[i * 3 + 1] = p.z + Math.cos(yaw) * a; out[i * 3 + 2] = r; });
  return out;
}

export class Walker {
  /** `herd`: where the horses are (its ghost is Sparky). `pups`: () => the dogs. */
  constructor({ ground, blockers, trees, herd, pups }) {
    this.ground = ground; this.herd = herd; this.pups = pups;
    this.path = new Path(blockers, trees, R);
    this.on = false;
    this.place = new Vector3(); // her feet
    this.yaw = 0; this.pitch = 0; this.speed = 0; this.vx = 0; this.vz = 0; this.fall = 0;
    this.level = 0; // her feet as the eye feels them, smoothed
    this.low = 0; // 0 standing, 1 crouched
    this.still = 0; // seconds since she last moved or looked about
    this.stepped = 0; this.moving = []; this.dogs = [];
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    onShift((dx, dz) => { this.place.x += dx; this.place.z += dz; });
  }

  /** Meters from her middle to the nearest side of an animal given as circles. */
  gap(c) {
    let best = Infinity;
    for (let i = 0; i < c.length; i += 3) if (c[i + 2] > 0) best = Math.min(best, Math.hypot(this.place.x - c[i], this.place.z - c[i + 1]) - c[i + 2]);
    return best;
  }

  /** What stands within `far` of a spot: walls and trunks in the path, animals in `moving`. */
  around(x, z, far) {
    this.path.around(x, z, far);
    const m = this.moving, add = (c) => { for (let i = 0; i < c.length; i += 3) if (c[i + 2] > 0 && Math.hypot(c[i] - x, c[i + 1] - z) < far + 1) m.push(c[i], c[i + 1], c[i + 2]); };
    m.length = 0;
    add(this.herd.ghost.c);
    if (this.herd.placed) for (const h of this.herd.horses) if (Math.hypot(h.x - x, h.z - z) < far + 4) add(h.c);
    this.pups().forEach((d, i) => add(dogCircles(d, (this.dogs[i] ??= []))));
  }

  /** Pushes a point out of whatever it overlaps, sliding it along. Animals move it at most `give` at a time; walls and trunks win. Returns how deep it still is in those. */
  push(p, give = Infinity) {
    let deep = 0;
    const round = (cx, cz, r, most) => {
      const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz), into = r + R - d;
      if (into <= 0) return 0;
      const l = Math.min(into, most);
      p.x += d > 1e-5 ? (dx / d) * l : l; p.z += d > 1e-5 ? (dz / d) * l : 0;
      return into;
    };
    for (let k = 0; k < 6; k++) {
      deep = 0;
      const m = this.moving;
      for (let i = 0; i < m.length; i += 3) round(m[i], m[i + 1], m[i + 2], give);
      for (const t of this.path.trunks) deep = Math.max(deep, round(t.x, t.z, t.r, Infinity));
      for (const b of this.path.close) {
        const ox = p.x - b.x, oz = p.z - b.z, ex = b.hx - Math.abs(ox), ez = b.hz - Math.abs(oz);
        if (ex > 0 && ez > 0) { // in the middle of it: out by the nearest face
          if (ex < ez) p.x = b.x + (ox < 0 ? -1 : 1) * (b.hx + R); else p.z = b.z + (oz < 0 ? -1 : 1) * (b.hz + R);
          deep = Math.max(deep, R + Math.min(ex, ez));
        } else deep = Math.max(deep, round(b.x + clamp(ox, -b.hx, b.hx), b.z + clamp(oz, -b.hz, b.hz), 0, Infinity));
      }
      if (deep < 0.001) break;
    }
    return deep;
  }

  wet(x, z) { return water(x + origin.x, z + origin.z); }

  clear(x, z) {
    const p = { x, z };
    return this.wet(x, z) <= DEEP && this.push(p) < 0.001 && Math.hypot(p.x - x, p.z - z) < 0.001;
  }

  /** Steps down from where the camera is, looking the same way, onto the nearest free ground. */
  enter(camera) {
    const c = camera.position, e = camera.matrixWorld.elements;
    this.yaw = Math.atan2(-e[8], -e[10]); this.pitch = clamp(Math.asin(clamp(-e[9], -1, 1)), -0.3, 0.2);
    this.around(c.x, c.z, 14);
    let x = c.x, z = c.z;
    search: for (let r = 0; r < 12; r += 0.3) for (let i = 0; i < (r ? 24 : 1); i++) {
      const a = this.yaw + Math.PI + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12, tx = c.x + Math.sin(a) * r, tz = c.z + Math.cos(a) * r;
      if (this.clear(tx, tz)) { x = tx; z = tz; break search; }
    }
    this.place.set(x, this.ground(x, z), z);
    this.level = this.place.y; this.speed = this.vx = this.vz = this.fall = this.low = this.still = 0;
    this.on = true;
  }

  leave() { this.on = false; this.speed = this.vx = this.vz = 0; }

  /** Radians asked for by mouse, thumb or stick. */
  look(look) {
    if (Math.abs(look.x) + Math.abs(look.y) < 1e-4) return;
    this.yaw = near(this.yaw - look.x); this.pitch = clamp(this.pitch - look.y, LOW, HIGH);
    this.still = 0;
  }

  /** One step of walking, from the same wishes that steer him. */
  move(dt, input) {
    if (!(dt > 0)) return;
    const p = this.place, k = input.size, h = input.held;
    const keys = !input.thumb && (h.has('up') || h.has('down') || h.has('left') || h.has('right'));
    const jog = keys ? h.has('run') : k > 0.97;
    let top = !k ? 0 : jog ? JOG : keys ? WALK : WALK * clamp(k / 0.7, 0.3, 1);
    if (input.y < -0.5) top *= 0.75; // backwards is slower
    top /= 1 + 2.2 * Math.max(0, this.wet(p.x, p.z)); // wading
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const dx = (sin * input.y - cos * input.x) * top - this.vx, dz = (cos * input.y + sin * input.x) * top - this.vz;
    const d = Math.hypot(dx, dz), most = (top > this.speed ? 5.5 : 9) * dt, f = d > most ? most / d : 1;
    this.vx += dx * f; this.vz += dz * f;
    const fromX = p.x, fromZ = p.z, far = Math.hypot(this.vx, this.vz) * dt, parts = Math.max(1, Math.ceil(far / 0.08));
    this.around(p.x, p.z, 3);
    for (let n = 0; n < parts; n++) {
      const x = p.x, z = p.z;
      p.x += (this.vx * dt) / parts; p.z += (this.vz * dt) / parts;
      const deep = this.push(p, far / parts + 1.5 * dt / parts);
      const wet = this.wet(p.x, p.z);
      if (deep > 0.02) { p.x = x; p.z = z; } // wedged: she does not go in
      else if (wet > DEEP && wet > this.wet(x, z)) { // too deep: along the shelf if there is a way, else no farther
        if (this.wet(p.x, z) <= DEEP) p.z = z; else if (this.wet(x, p.z) <= DEEP) p.x = x; else { p.x = x; p.z = z; }
      }
    }
    const gone = Math.hypot(p.x - fromX, p.z - fromZ);
    this.speed = gone / dt;
    if (this.speed < Math.hypot(this.vx, this.vz) - 0.05) { this.vx = (p.x - fromX) / dt; this.vz = (p.z - fromZ) / dt; } // what she bumped into takes that part of her pace
    this.stepped += gone;
    this.still = k || this.speed > 0.1 ? 0 : this.still + dt;
    const floor = this.ground(p.x, p.z);
    if (p.y > floor + 0.04) { this.fall -= 9.81 * dt; p.y = Math.max(floor, p.y + this.fall * dt); } else { p.y = floor; this.fall = 0; }
  }

  /** Places the eye. `friend`: a dog who is here with her, or null: she crouches to him while she stands still and looks his way. */
  see(dt, eye, friend) {
    const c = eye.camera, p = this.place;
    let down = false;
    if (friend && this.still > 1.2) {
      const q = friend.place, far = Math.hypot(q.x - p.x, q.z - p.z), off = near(Math.atan2(q.x - p.x, q.z - p.z) - this.yaw);
      down = far < 2.4 && (this.low > 0.3 || Math.abs(off) < 0.8);
      if (down && dt > 0) {
        this.yaw = near(this.yaw + off * (1 - Math.exp(-dt * 2)));
        this.pitch = damp(this.pitch, Math.atan2(q.y + 0.45 - p.y - CROUCH, Math.max(0.6, far)), 2, dt);
      }
    }
    this.low = damp(this.low, down ? 1 : 0, down ? 2.5 : 6, dt);
    this.level = damp(this.level, p.y, 12, dt);
    const bob = this.calm.matches ? 0 : (Math.abs(Math.sin((this.stepped / 0.75) * Math.PI)) - 0.64) * Math.min(0.03, this.speed * 0.011);
    const y = this.level + EYE + (CROUCH - EYE) * this.low + bob;
    c.position.set(p.x, y, p.z);
    c.lookAt(p.x + Math.sin(this.yaw) * Math.cos(this.pitch), y + Math.sin(this.pitch), p.z + Math.cos(this.yaw) * Math.cos(this.pitch));
    const fov = c.aspect < 1 ? 72 : 56;
    if (Math.abs(c.fov - fov) > 0.01) { c.fov = fov; c.updateProjectionMatrix(); }
    eye.arrive(dt);
    c.updateMatrixWorld();
  }
}
