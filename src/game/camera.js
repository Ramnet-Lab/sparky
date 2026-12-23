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
const at = new THREE.Vector3(), eye = new THREE.Vector3(), way = new THREE.Vector3();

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
    this.blocked = null; // (x, z, heading, far) => open meters
  }

  shift(dx, dz) { this.point.x += dx; this.point.z += dz; }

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
    this.framed = f ? 2.5 : Math.max(0, (this.framed ?? 0) - dt); // out of a close picture as gently as into it
    this.fov = damp(this.fov, v.fov + (tall ? 9 : 0) + (v.follow === 1 ? 7 * fast : 0), 3, dt);
    const sin = Math.sin(stride.yaw), cos = Math.cos(stride.yaw), rise = v.follow === 3 ? stride.lift.y - stride.ref.y : 0;
    at.set(stride.place.x + sin * this.ahead, stride.place.y + this.up + rise, stride.place.z + cos * this.ahead);
    if (this.fresh) { this.point.copy(at); this.fresh = false; }
    const lag = lerp(2.4, v.follow === 3 ? 40 : 12, this.slide * this.slide); // he can surge a little ahead of the eye
    this.point.x = damp(this.point.x, at.x, lag, dt); this.point.z = damp(this.point.z, at.z, lag, dt); this.point.y = damp(this.point.y, at.y, lerp(2.4, v.follow === 3 ? 30 : 7, this.slide * this.slide), dt);
    const far = this.far * (v.follow === 3 ? 1 : this.zoom * (tall ? (v.follow === 2 ? 1.75 : f?.world || f?.now === undefined && f ? 1.35 : 1.22) : 1));
    let open = far;
    if (this.blocked && far > 1) open = Math.max(1.3, Math.min(far, this.blocked(this.point.x, this.point.z, this.yaw, far + 0.4) + 0.2));
    this.pull = damp(this.pull, open / Math.max(far, 0.01), open < far * this.pull ? 14 : 2.5, dt);
    this.place(this.point, this.yaw, this.pitch, far * this.pull, this.fov);
  }

  place(point, yaw, pitch, far, fov, drop = this.camera.aspect < 1 ? 0.1 : 0) {
    way.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    eye.copy(point).addScaledVector(way, far);
    const low = this.ground(eye.x, eye.z) + 0.38;
    if (far > 1 && eye.y < low) eye.y = low;
    const c = this.camera;
    c.position.copy(eye);
    if (far > 1) c.lookAt(point.x, point.y - drop, point.z); else { at.copy(eye).sub(way); c.lookAt(at); }
    if (Math.abs(c.fov - fov) > 0.01) { c.fov = fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }
}
