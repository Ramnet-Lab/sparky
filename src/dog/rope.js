/**
 * The dogs' tug rope: three strands of cotton, a knot and a frayed tuft at each end. It is a string of weights, each held
 * to the next: it falls, lies on the ground, drags, hangs from a mouth and pulls tight between two.
 */
import * as THREE from 'three/webgpu';
import { onShift } from '../world/space.js';

const { clamp, lerp } = THREE.MathUtils, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const LONG = 0.80, N = 17, PART = LONG / (N - 1), ROUND = 0.0105, RINGS = 97, SIDES = 18, TURNS = 11;
const a = V(), b = V(), c = V(), side = V(), up = V(), way = V();

/** How thick it is at f of its length, against ROUND: a knot near each end, and the tuft beyond it. */
function thick(f) {
  const e = Math.min(f, 1 - f) * LONG, knot = Math.exp(-(((e - 0.075) / 0.017) ** 2)) * 1.35, tuft = clamp(1 - e / 0.05, 0, 1);
  return 1 + knot + tuft * 0.75;
}

export class Rope {
  constructor({ scene, ground }) {
    this.ground = ground; this.long = LONG; this.held = [null, null]; this.still = 0; this.fresh = true;
    this.at = Array.from({ length: N }, () => V()); this.was = this.at.map(() => V());
    const g = this.geometry = new THREE.BufferGeometry(), count = RINGS * SIDES, index = [], color = new Float32Array(count * 3), tint = new THREE.Color();
    // two strands of plain cotton and one dyed blue, all a little dirty: he has had it a while
    const strands = [new THREE.Color('#d8cbb0'), new THREE.Color('#cdbd9d'), new THREE.Color('#2f5f8f')];
    this.cut = new Float32Array(count); // how far out each point of the skin lies
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < SIDES; j++) {
      const f = i / (RINGS - 1), n = i * SIDES + j, angle = j / SIDES * 2 * Math.PI - f * TURNS * 2 * Math.PI, turn = ((angle / (2 * Math.PI) * 3) % 3 + 3) % 3, k = Math.floor(turn), across = turn - k;
      const round = Math.sin(across * Math.PI) ** 0.6, tuft = clamp(1 - Math.min(f, 1 - f) * LONG / 0.05, 0, 1), fray = Math.sin(j * 7.3 + i * 0.4) * 0.22 * tuft;
      this.cut[n] = ROUND * thick(f) * (0.74 + 0.32 * round + fray) * (i === 0 || i === RINGS - 1 ? 0.45 : 1);
      tint.copy(strands[k]).multiplyScalar((0.42 + 0.58 * round) * (0.86 + 0.14 * Math.sin(f * 900 + across * 9))).lerp(strands[0], tuft * 0.45);
      tint.toArray(color, n * 3);
      if (i < RINGS - 1) { const m = i * SIDES + (j + 1) % SIDES; index.push(n, m, n + SIDES, m, m + SIDES, n + SIDES); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3)); g.setIndex(index);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }));
    this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.raycast = () => {};
    scene.add(this.mesh);
    onShift((dx, dz) => { for (const p of [...this.at, ...this.was]) { p.x += dx; p.z += dz; } this.fresh = true; });
  }
  get middle() { return this.at[N >> 1]; }
  end(i) { return this.at[i ? N - 1 : 0]; }

  /** Lying loose on the ground, as it was dropped. */
  put(x, z, yaw = 0) {
    let px = x, pz = z, h = yaw;
    for (let i = 0; i < N; i++) { this.at[i].set(px, this.ground(px, pz) + ROUND, pz); this.was[i].copy(this.at[i]); h += Math.sin(i * 0.9 + yaw * 3) * 0.34; px += Math.sin(h) * PART; pz += Math.cos(h) * PART; }
    this.held = [null, null]; this.still = 0; this.fresh = true;
  }

  /** held: for each end the mouth that has it (a point), or null. balls: what it cannot go through, [{ x, y, z, r }]. */
  update(dt, balls = []) {
    const { at, was, held } = this, any = held[0] || held[1];
    if (!any && this.still > 0.6 && !this.fresh) return;
    const steps = 4, h = Math.min(dt, 0.034) / steps;
    let most = 0;
    for (let s = 0; s < steps && h > 0; s++) {
      for (let i = 0; i < N; i++) { const p = at[i], w = was[i]; a.copy(p).sub(w).multiplyScalar(0.994); w.copy(p); p.add(a); p.y -= 9.81 * h * h; }
      for (let k = 0; k < 14; k++) {
        held.forEach((m, i) => { if (m) at[i ? N - 1 : 0].lerp(m, k ? 1 : 0.5); });
        for (let i = 1; i < N; i++) this.link(i - 1, i, PART, 1);
        for (let i = 2; i < N; i++) this.link(i - 2, i, PART * 1.86, 0.35, true); // cotton does not fold sharp
      }
      for (let i = 0; i < N; i++) {
        const p = at[i], w = was[i];
        for (const o of balls) { a.set(p.x - o.x, p.y - o.y, p.z - o.z); const d = a.length(), in_ = o.r + ROUND - d; if (in_ > 0 && d > 1e-4) p.addScaledVector(a, in_ / d); }
        const floor = this.ground(p.x, p.z) + ROUND * thick(i / (N - 1));
        if (p.y < floor) { p.y = floor; w.y = floor; w.x = lerp(w.x, p.x, 0.35); w.z = lerp(w.z, p.z, 0.35); }
        most = Math.max(most, p.distanceTo(w) / h);
      }
    }
    this.still = most < 0.05 ? this.still + dt : 0;
    this.skin(); this.fresh = false;
  }
  /** Keeps two of its weights this far apart; least: only no nearer. */
  link(i, j, far, k, least = false) {
    const p = this.at[i], q = this.at[j], fi = i === 0 && this.held[0] ? 0 : 1, fj = j === N - 1 && this.held[1] ? 0 : 1, w = fi + fj;
    a.copy(q).sub(p); const d = a.length(); if (d < 1e-6 || !w || least && d > far) return;
    a.multiplyScalar((d - far) / d * k / w); if (fi) p.add(a); if (fj) q.sub(a);
  }
  skin() {
    const P = this.geometry.getAttribute('position'), M = this.geometry.getAttribute('normal'), at = this.at;
    side.set(0, 0, 0);
    for (let i = 0; i < RINGS; i++) {
      const t = i / (RINGS - 1) * (N - 1), k = Math.min(N - 2, Math.floor(t)), u = t - k, p0 = at[Math.max(0, k - 1)], p1 = at[k], p2 = at[k + 1], p3 = at[Math.min(N - 1, k + 2)];
      const u2 = u * u, u3 = u2 * u;
      b.set(0, 0, 0).addScaledVector(p0, -0.5 * u3 + u2 - 0.5 * u).addScaledVector(p1, 1.5 * u3 - 2.5 * u2 + 1).addScaledVector(p2, -1.5 * u3 + 2 * u2 + 0.5 * u).addScaledVector(p3, 0.5 * u3 - 0.5 * u2);
      way.set(0, 0, 0).addScaledVector(p0, -1.5 * u2 + 2 * u - 0.5).addScaledVector(p1, 4.5 * u2 - 5 * u).addScaledVector(p2, -4.5 * u2 + 4 * u + 0.5).addScaledVector(p3, 1.5 * u2 - u).normalize();
      if (!i) side.set(way.z, 0, -way.x).addScaledVector(way, 0); if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.addScaledVector(way, -side.dot(way)).normalize(); up.crossVectors(way, side); // carried along without twisting
      for (let j = 0; j < SIDES; j++) {
        const n = i * SIDES + j, w = j / SIDES * 2 * Math.PI, r = this.cut[n]; c.copy(side).multiplyScalar(Math.cos(w)).addScaledVector(up, Math.sin(w));
        P.setXYZ(n, b.x + c.x * r, b.y + c.y * r, b.z + c.z * r); M.setXYZ(n, c.x, c.y, c.z);
      }
    }
    P.needsUpdate = M.needsUpdate = true;
  }
}
