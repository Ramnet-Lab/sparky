/** The eye that follows Sparky. Every view is an orbit about a point on him, so moving between views is one smooth move. */
import * as THREE from 'three/webgpu';

export const VIEWS = {
  chase: { name: 'Follow', yaw: Math.PI, pitch: 0.17, far: 5.3, up: 1.32, ahead: 0.35, fov: 46, follow: 1 },
  side: { name: 'Side', yaw: Math.PI * 0.56, pitch: 0.05, far: 5.6, up: 1.05, ahead: 0.35, fov: 40, follow: 2 },
  back: { name: 'Riding', yaw: Math.PI, pitch: 0.12, far: 0.02, up: 2.12, ahead: -0.12, fov: 64, follow: 3 },
  free: { name: 'Free look', yaw: Math.PI, pitch: 0.17, far: 5.8, up: 1.15, ahead: 0.2, fov: 46, follow: 0 },
};
const { clamp, lerp, damp } = THREE.MathUtils;
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const at = new THREE.Vector3(), eye = new THREE.Vector3(), way = new THREE.Vector3(), to = new THREE.Quaternion();

export class Eye {
  constructor(camera, ground) {
    this.camera = camera;
    this.ground = ground;
    this.view = 'chase';
    this.yaw = Math.PI; this.pitch = 0.17; this.far = 5.3; this.up = 1.32; this.ahead = 0.35; this.fov = 46;
    this.zoom = 1; this.pull = 1;
    this.idle = 9; // seconds since the rider last looked around
    this.point = new THREE.Vector3();
    this.settle = 1; // 0 right after a change of view, 1 when it has arrived
    this.fresh = true;
    this.frame = null; // a picture he asks for: { yaw, world, pitch, far, up, ahead, fov, follow, now }
    this.floor = 0.38; // the eye never sinks closer to the ground than this
    this.blocked = null; // (x, z, heading, far) => open meters
    this.solid = null; // (x, y, z) => is that inside a roof, a loft or a gable
  }

  shift(dx, dz) { this.point.x += dx; this.point.z += dz; this.camera.position.x += dx; this.camera.position.z += dz; if (this.from) { this.from.p.x += dx; this.from.p.z += dz; } }

  /** From where the camera is now, into whatever is placed next, over a moment. */
  ease() { const c = this.camera; this.from = { p: c.position.clone(), q: c.quaternion.clone(), fov: c.fov, t: 0, long: 0 }; }

  arrive(dt) {
    const f = this.from, c = this.camera;
    if (!f) return;
    f.long ||= clamp(f.p.distanceTo(c.position) / 8, 0.8, 2.6);
    f.t += dt;
    const t = Math.min(1, f.t / f.long), k = t * t * (3 - 2 * t);
    c.position.lerpVectors(f.p, c.position, k);
    to.copy(c.quaternion); c.quaternion.slerpQuaternions(f.q, to, k);
    c.fov = lerp(f.fov, c.fov, k);
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    if (t >= 1) this.from = null;
  }

  /** Behind `stride` again as the view has it, with nothing left over from before. */
  reset(stride) {
    const v = VIEWS[this.view];
    Object.assign(this, { yaw: stride.yaw + v.yaw, pitch: v.pitch, far: v.far, up: v.up, ahead: v.ahead, fov: v.fov, pull: 1, settle: 1, zoom: 1, idle: 9, eased: 0, framed: 0, who: stride, slide: 1, fresh: true, frame: null });
  }

  set(view) { this.view = view; this.zoom = 1; this.settle = 0; this.idle = 9; }

  /** `look`: radians asked for. `held`: a finger or the mouse button is still down, so the eye stays where it was put. */
  update(dt, stride, look, zoom, held = false) {
    if (this.who !== stride) { this.slide = this.who ? 0 : 1; this.who = stride; } // from one animal to the other in one smooth move
    this.slide = Math.min(1, this.slide + dt / 1.7);
    const f = this.frame, v = f ? { ...VIEWS[this.view], ...f } : VIEWS[this.view], tall = this.camera.aspect < 1, fast = clamp(stride.speed / 12, 0, 1);
    this.settle = Math.min(1, this.settle + dt / 1.1);
    const k = lerp(2.5, 9, this.settle);
    this.zoom = clamp(this.zoom * zoom, 0.42, 3.2);
    if (held || Math.abs(look.x) + Math.abs(look.y) > 1e-4) this.idle = 0; else this.idle += dt;
    this.yaw -= look.x; this.pitch += look.y;
    if (f) {
      this.eased = Math.min(1, (this.eased ?? 0) + dt / 2.5);
      if (f.yaw !== undefined && (f.now || this.idle > 4)) { const r = (f.now ? 3.2 : 1.0) * this.eased; this.yaw += near((f.world ? 0 : stride.yaw) + f.yaw - this.yaw) * (1 - Math.exp(-r * dt)); this.pitch = damp(this.pitch, f.pitch, r, dt); }
    } else if ((this.eased = 0) || (v.follow && this.settle < 1)) { this.yaw += near(stride.yaw + v.yaw - this.yaw) * (1 - Math.exp(-4 * dt)); this.pitch = damp(this.pitch, v.pitch, 4, dt); }
    else if (v.follow && this.idle > 1.1 && (stride.speed > 0.4 || v.follow === 3)) { // it drifts back behind him once he moves on
      const ease = Math.min(1, (this.idle - 1.1) / 1.2) * (v.follow === 3 ? 7 : 1.1 + 0.9 * fast);
      this.yaw += near(stride.yaw + v.yaw - this.yaw) * (1 - Math.exp(-ease * dt));
      this.pitch = damp(this.pitch, v.pitch, ease * 0.7, dt);
    }
    this.pitch = clamp(this.pitch, v.follow === 3 ? -0.7 : -0.22, 1.25);
    for (const n of ['far', 'up', 'ahead']) this[n] = damp(this[n], v[n], f || this.framed > 0 ? 2.4 : k * 0.6, dt);
    this.floor = damp(this.floor, f?.low ?? 0.38, 2.4, dt); // nearer the ground for a small dog
    this.framed = f ? 2.5 : Math.max(0, (this.framed ?? 0) - dt); // out of a close picture as gently as into it
    this.fov = damp(this.fov, v.fov + (tall ? 9 : 0) + (v.follow === 1 ? 7 * fast : 0), 3, dt);
    const sin = Math.sin(stride.yaw), cos = Math.cos(stride.yaw), seat = v.follow === 3, up = stride.leap?.on, rise = seat || up ? (stride.lift.y - stride.ref.y) * (seat ? 1 : 0.5) : 0;
    const lean = up ? stride.rock.a - stride.ref.a : 0, back = seat ? 0.6 * Math.sin(lean) : 0; // she goes with him: back, and looking up with his head
    at.set(stride.place.x + sin * (this.ahead - back), stride.place.y + this.up + rise + (seat ? 0.18 * Math.abs(Math.sin(lean)) : 0.35 * Math.max(0, Math.sin(lean))), stride.place.z + cos * (this.ahead - back));
    if (this.fresh) { this.point.copy(at); this.fresh = false; }
    const lag = lerp(2.4, v.follow === 3 ? 40 : 12, this.slide * this.slide); // he can surge a little ahead of the eye
    this.point.x = damp(this.point.x, at.x, lag, dt); this.point.z = damp(this.point.z, at.z, lag, dt); this.point.y = damp(this.point.y, at.y, lerp(2.4, v.follow === 3 ? 30 : 7, this.slide * this.slide), dt);
    const far = this.far * (v.follow === 3 ? 1 : this.zoom * (tall ? (v.follow === 2 ? 1.75 : f?.world || f?.now === undefined && f ? 1.35 : 1.22) : 1));
    let open = far, over = far; const level = Math.max(0.05, Math.cos(this.pitch)); // looked down on, a wall beside him is not in the way
    if (this.blocked && far > 1) open = Math.max(Math.min(1.3, far), Math.min(far, (this.blocked(this.point.x, this.point.z, this.yaw, far * level + 0.4) + 0.2) / level));
    this.pull = damp(this.pull, open / Math.max(far, 0.01), open < far * this.pull ? 14 : 2.5, dt);
    if (this.solid && far > 1) { // but a roof is never seen through, not for one frame
      const p = this.point, s = this.pitch, dx = Math.sin(this.yaw) * Math.cos(s), dy = Math.sin(s), dz = Math.cos(this.yaw) * Math.cos(s), step = 0.1;
      for (let t = step; t <= far * this.pull + step; t += step) if (this.solid(p.x + dx * t, p.y + dy * t, p.z + dz * t)) { over = Math.max(0.1, t - step); break; }
      this.pull = Math.min(this.pull, over / far);
    }
    this.close = damp(this.close ?? 0, over < far ? clamp(1 - over / 4.5, 0, 1) * clamp(this.pitch, 0, 1) : 0, 4, dt); // close above him, the eye opens wider
    this.place(this.point, this.yaw, this.pitch - (seat ? 0.5 * lean : 0), far * this.pull, this.fov + 26 * this.close);
    this.arrive(dt);
  }

  place(point, yaw, pitch, far, fov, drop = this.camera.aspect < 1 ? 0.1 : 0) {
    way.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    eye.copy(point).addScaledVector(way, far);
    const low = this.ground(eye.x, eye.z) + this.floor;
    if (far > 1 && eye.y < low) eye.y = low;
    const c = this.camera;
    c.position.copy(eye);
    if (far > 1) c.lookAt(point.x, point.y - drop, point.z); else { at.copy(eye).sub(way); c.lookAt(at); }
    if (Math.abs(c.fov - fov) > 0.01) { c.fov = fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }
}
