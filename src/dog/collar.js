/**
 * A dog's collar: a loop of its own length lying on his neck. It weighs something, so it slides down until his neck is too thick for it:
 * to his shoulders when his head is up, to his jaw when his head is down. What is too long of it hangs away from him on the low side, and the tags swing under it.
 */
import * as THREE from 'three/webgpu';
import { mix, smoothstep, uv, vec2, vec3, mx_noise_float } from 'three/tsl';
import { at } from '../files.js';

const { clamp, lerp } = THREE.MathUtils, V = () => new THREE.Vector3(), AROUND = 48, BONES = ['chest', 'neck1', 'neck2', 'neck3', 'head', 'spine2', 'scapulaL', 'scapulaR', 'humerusL', 'humerusR'], WIDE = 3 + BONES.length, G = 9.81;
const EDGE = [[-1, 0.0002], [-0.95, 0.0024], [0, 0.0029], [0.95, 0.0024], [1, 0.0002], [0, -0.0008]]; // the strap cut across: [along the neck, off the skin]
const a = V(), b = V(), c = V(), d = V(), q = new THREE.Quaternion(), m = new THREE.Matrix4();

export async function loadCollar(name, how) { return new Collar(new Float32Array(await (await fetch(at(`models/${name}_neck.bin`))).arrayBuffer()), how); }

export class Collar {
  /** long: the loop in meters. wide: half the strap. lift: how deep the fur is under it. thick: the strap itself. tags(add): what hangs from it. */
  constructor(neck, { long, wide = 0.0105, lift = 0.0035, thick = 0.0029, color, tags, bob = 0.03 }) {
    Object.assign(this, { neck, long, wide, lift, thick, bob }); this.rings = neck.length / WIDE / AROUND;
    this.skin = new Float32Array(this.rings * AROUND * 3); this.mid = Array.from({ length: this.rings }, V); this.girth = new Float32Array(this.rings);
    this.at = 2; this.v = 0; this.line = Array.from({ length: AROUND }, V); this.out = Array.from({ length: AROUND }, V); this.along = Array.from({ length: AROUND }, V); this.sag = 0;
    this.group = new THREE.Group();
    const n = EDGE.length, g = this.geometry = new THREE.BufferGeometry(), index = [], map = [];
    for (let i = 0; i <= AROUND; i++) for (let k = 0; k <= n; k++) map.push(i / AROUND, (EDGE[k % n][0] + 1) / 2);
    for (let i = 0; i < AROUND; i++) for (let k = 0; k < n; k++) { const s = i * (n + 1) + k, t = s + n + 1; index.push(s, t, s + 1, s + 1, t, t + 1); }
    for (const at of ['position', 'normal']) g.setAttribute(at, new THREE.BufferAttribute(new Float32Array(map.length / 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(map), 2)); g.setIndex(index);
    const strap = new THREE.MeshStandardNodeMaterial({ roughness: 0.62 }), hole = vec2(uv().x.sub(0.115).mul(long / 0.024), uv().y.sub(0.5).mul(wide * 2 / 0.024)), cell = vec2(hole.x.fract().sub(0.5), hole.y).mul(0.024).length(), punched = smoothstep(0, 0.001, hole.x).mul(smoothstep(5.001, 5, hole.x)); // a row of punched holes with metal lips
    const weave = mx_noise_float(vec3(uv().x.mul(long * 900), uv().y.mul(18), 1)).mul(0.28).add(1), lip = smoothstep(0.0026, 0.0021, cell).mul(punched), dark = smoothstep(0.0015, 0.0011, cell).mul(punched), stitch = smoothstep(0.045, 0.03, uv().y.sub(0.5).abs().sub(0.40).abs()).mul(0.18);
    strap.colorNode = mix(mix(vec3(...color).mul(weave).mul(stitch.oneMinus()), vec3(0.62, 0.63, 0.64), lip), vec3(0.01), dark); strap.metalnessNode = lip.sub(dark).clamp(0, 1).mul(0.9); strap.roughnessNode = mix(0.62, 0.3, lip);
    this.band = this.add(this.group, g, strap); this.band.castShadow = true;
    const metal = this.metal = new THREE.MeshStandardNodeMaterial({ color: 0xc9ccd0, roughness: 0.28, metalness: 0.9 });
    // the buckle, on his right
    this.buckle = new THREE.Group(); this.group.add(this.buckle);
    const frame = new THREE.Shape([[-0.0135, -0.0125], [0.0135, -0.0125], [0.0135, 0.0125], [-0.0135, 0.0125]].map((p) => new THREE.Vector2(...p).multiplyScalar(wide / 0.0105))); frame.holes.push(new THREE.Path([[-0.0105, -0.0098], [-0.0105, 0.0098], [0.0105, 0.0098], [0.0105, -0.0098]].map((p) => new THREE.Vector2(...p).multiplyScalar(wide / 0.0105))));
    this.add(this.buckle, new THREE.ExtrudeGeometry(frame, { depth: 0.0012, bevelSize: 0.0006, bevelThickness: 0.0006, bevelSegments: 2 }), metal); this.add(this.buckle, new THREE.CylinderGeometry(0.0009, 0.0009, 0.024 * wide / 0.0105, 8).rotateZ(Math.PI / 2).translate(0, 0, 0.0016), metal);
    this.tag = new THREE.Group(); this.group.add(this.tag); this.ball = V(); this.old = V(); this.fresh = true;
    this.add(this.tag, new THREE.TorusGeometry(0.0065, 0.0011, 8, 24).rotateY(Math.PI / 2).translate(0, -0.0065, 0), metal);
    tags((geometry, material) => this.add(this.tag, geometry, material), metal);
  }
  add(to, geometry, material) { const o = new THREE.Mesh(geometry, material); o.frustumCulled = false; o.receiveShadow = true; if (!material.isMeshStandardMaterial) material.reflectivity = 0; to.add(o); return o; }

  shift(dx, dz) { this.ball.x += dx; this.ball.z += dz; this.old.x += dx; this.old.z += dz; }

  /** Lays it on the neck as he holds it now. */
  update(dt, body) {
    const { neck, skin, rings: R, mid, girth, line, out, along } = this, on = BONES.map((n) => [body.q[n], body.p[n], body.rest[n]]);
    if (body.fresh) this.fresh = true;
    for (let i = 0, k = 0, w = 0; i < R; i++) {
      const M = mid[i].set(0, 0, 0); let L = 0;
      for (let j = 0; j < AROUND; j++, k += 3, w += WIDE) {
        a.set(0, 0, 0);
        for (let h = 0; h < BONES.length; h++) { const f = neck[w + 3 + h]; if (f > 0.004) a.addScaledVector(b.set(neck[w], neck[w + 1], neck[w + 2]).sub(on[h][2]).applyQuaternion(on[h][0]).add(on[h][1]), f); }
        skin[k] = a.x; skin[k + 1] = a.y; skin[k + 2] = a.z; M.add(a);
        if (j) L += Math.hypot(a.x - skin[k - 3], a.y - skin[k - 2], a.z - skin[k - 1]);
      }
      const s = k - AROUND * 3; girth[i] = L + Math.hypot(skin[s] - skin[k - 3], skin[s + 1] - skin[k - 2], skin[s + 2] - skin[k - 1]) + this.lift * 6.28; M.divideScalar(AROUND);
    }
    // it slides where its weight takes it, against the rub of his fur, as far as his neck lets it through
    let i = Math.min(R - 2, Math.floor(this.at)), f = this.at - i;
    c.copy(mid[i + 1]).sub(mid[i]); const step = c.length(); c.divideScalar(step);
    const pull = -G * c.y, grip = 0.30 * G * Math.sqrt(Math.max(0, 1 - c.y * c.y)) + 0.4, move = Math.max(0, dt) * (Math.abs(this.v) > 1e-4 ? pull - Math.sign(this.v) * grip - this.v * 6 : Math.sign(pull) * Math.max(0, Math.abs(pull) - grip));
    this.v = Math.abs(this.v) > 1e-4 && Math.sign(this.v + move) !== Math.sign(this.v) && Math.abs(pull) < grip ? 0 : clamp(this.v + move, -0.9, 0.9);
    let next = clamp(this.at + this.v * dt / step, 0, R - 1.001);
    const tight = (x) => { const k = Math.min(R - 2, Math.floor(x)); return lerp(girth[k], girth[k + 1], x - k) > this.long - 0.004; };
    if (tight(next)) { this.v = 0; const low = girth.indexOf(Math.min(...girth)); next = this.at; for (let k = 0; k < 24 && tight(next); k++) next += Math.sign(low - next) * 0.12; }
    this.at = next; i = Math.min(R - 2, Math.floor(this.at)); f = this.at - i;
    // the loop: on his skin, and away from it on the side that is down by as much as it is too long
    c.copy(mid[i + 1]).sub(mid[i]).normalize(); const M = b.copy(mid[i]).lerp(mid[i + 1], f), low = d.set(0, -1, 0).addScaledVector(c, c.y); low.z += 0.12; low.addScaledVector(c, -low.dot(c)); if (low.lengthSq() > 1e-6) low.normalize();
    const lay = (sag) => { let L = 0; for (let j = 0; j < AROUND; j++) { const k = (i * AROUND + j) * 3, n = k + AROUND * 3, p = line[j].set(lerp(skin[k], skin[n], f), lerp(skin[k + 1], skin[n + 1], f), lerp(skin[k + 2], skin[n + 2], f)), o = out[j].copy(p).sub(M); o.addScaledVector(c, -o.dot(c)).normalize(); const w = 0.5 + 0.5 * o.dot(low); p.addScaledVector(o, this.lift).addScaledVector(low, sag * w * w * (3 - 2 * w)); if (j) L += p.distanceTo(line[j - 1]); } return L + line[0].distanceTo(line[AROUND - 1]); };
    const L0 = lay(0), L1 = lay(0.02); this.sag = clamp(0.02 * (this.long - L0) / Math.max(1e-4, L1 - L0), 0, 0.045); lay(this.sag);
    for (let j = 0; j < AROUND; j++) {
      // both its edges lie on him: across a hollow it spans, against his chest it tips out
      const o = out[j], p = line[j], edge = (side) => { let r = -9, ax = 0, r0 = 0; for (let k = 0; k < R; k++) { const n = (k * AROUND + j) * 3; a.set(skin[n], skin[n + 1], skin[n + 2]).sub(M); const x = a.dot(c), y = a.dot(o); if (k && (ax - side) * (x - side) <= 0) r = Math.max(r, lerp(r0, y, (side - ax) / (x - ax || 1))); else if (!k && x > side) r = y; ax = x; r0 = y; } return r; };
      const rise = a.copy(p).sub(M).dot(o), sideways = a.dot(c), lo = edge(sideways - this.wide) + this.lift, hi = edge(sideways + this.wide) + this.lift, L = lo > -1 ? Math.max(lo, rise - this.wide) : rise, H = hi > -1 ? Math.max(hi, rise - this.wide) : rise;
      const hang = Math.min(1, Math.max(0, rise - Math.max(L, H)) / 0.004), up = Math.max(0, (L + H) / 2 - rise); p.addScaledVector(o, up);
      along[j].copy(c).multiplyScalar(this.wide * 2).addScaledVector(o, (H - L) * (1 - hang)).normalize();
    }
    this.stiff(); this.strap(); this.hang(dt, body, i, f);
  }

  /** A strap this thick does not follow every fold: it spans the hollows and rests on what stands out. */
  stiff() {
    const { line, out, along } = this, n = AROUND, was = (this._r ??= new Float32Array(n)), r = (this._s ??= new Float32Array(n)); was.fill(0); r.fill(0);
    for (let pass = 0; pass < 10; pass++) {
      for (let j = 0; j < n; j++) was[j] = Math.max(0, a.copy(line[(j + 1) % n]).addScaledVector(out[(j + 1) % n], r[(j + 1) % n]).add(b.copy(line[(j + n - 1) % n]).addScaledVector(out[(j + n - 1) % n], r[(j + n - 1) % n])).multiplyScalar(0.5).sub(line[j]).dot(out[j]) - 0.0004);
      for (let j = 0; j < n; j++) r[j] = Math.min(0.006, was[j]);
      for (let j = 0, first = d.copy(along[0]), last = b.copy(along[n - 1]); j < n; j++) { const mine = c.copy(along[j]), next = j < n - 1 ? along[j + 1] : first; along[j].multiplyScalar(2).add(last).add(next).normalize(); last.copy(mine); }
    }
    for (let j = 0; j < n; j++) line[j].addScaledVector(out[j], r[j]);
  }

  /** The way round, across and out of the strap at a part of its length. */
  spot(u, pos, turn) {
    const x = ((u % 1) + 1) % 1 * AROUND, j = Math.floor(x) % AROUND, n = (j + 1) % AROUND, f = x - Math.floor(x), { line, along } = this;
    pos.copy(line[j]).lerp(line[n], f); const t = a.copy(line[n]).sub(line[j]).normalize(), y = b.copy(along[j]).lerp(along[n], f); y.addScaledVector(t, -y.dot(t)).normalize();
    return turn.setFromRotationMatrix(m.makeBasis(t, y, c.crossVectors(t, y)));
  }
  strap() {
    const { line, along, geometry: g, wide } = this, P = g.attributes.position, N = g.attributes.normal, n = EDGE.length;
    for (let i = 0; i <= AROUND; i++) {
      const j = i % AROUND, t = a.copy(line[(j + 1) % AROUND]).sub(line[(j + AROUND - 1) % AROUND]).normalize(), y = b.copy(along[j]); y.addScaledVector(t, -y.dot(t)).normalize(); const z = c.crossVectors(t, y);
      for (let k = 0; k <= n; k++) { const [s, e0] = EDGE[k % n], h = e0 * this.thick / 0.0029, v = i * (n + 1) + k, e = k % n === 5 ? -1 : Math.abs(s) > 0.97 ? 0.2 : 1; P.setXYZ(v, line[j].x + y.x * s * wide + z.x * h, line[j].y + y.y * s * wide + z.y * h, line[j].z + y.z * s * wide + z.z * h); const r = Math.abs(s) > 0.9 ? Math.sign(s) * 0.7 : 0; d.set(0, 0, 0).addScaledVector(z, e).addScaledVector(y, r).normalize(); N.setXYZ(v, d.x, d.y, d.z); }
    }
    P.needsUpdate = N.needsUpdate = true;
    this.spot(-0.235, this.buckle.position, this.buckle.quaternion); this.buckle.position.addScaledVector(c.set(0, 0, 1).applyQuaternion(this.buckle.quaternion), this.thick - 0.0029);
  }
  /** The tags: a weight on a short link under the strap, which can lie against his throat and not go into it. */
  hang(dt, body, i, f) {
    const { tag, ball, old, bob, skin } = this, root = body.root, from = this.spot(0, tag.position, q) && a.set(0, -this.wide * 0.9, this.thick).applyQuaternion(q).add(tag.position), pin = (this._pin ??= V()).copy(from), z = (this._z ??= V()).set(0, 0, 1).applyQuaternion(q), rest = (this._rest ??= V()).set(0, 0, 0), y = (this._y ??= V());
    tag.position.copy(pin); root.updateMatrix();
    const world = (this._w ??= V()).copy(pin).applyQuaternion(root.quaternion).add(root.position);
    if (this.fresh) { ball.copy(world); ball.y -= bob; old.copy(ball); this.fresh = false; }
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n, base = (this._was ??= V().copy(world)); if (base.distanceTo(world) > 1) base.copy(world);
    const back = (this._back ??= new THREE.Quaternion()).copy(root.quaternion).invert();
    for (let s = 1; s <= n; s++) {
      const hook = d.copy(base).lerp(world, s / n), vx = (ball.x - old.x) * 0.992, vy = (ball.y - old.y) * 0.992, vz = (ball.z - old.z) * 0.992; old.copy(ball);
      ball.x += vx; ball.y += vy - G * h * h; ball.z += vz;
      for (let r = 0; r < 2; r++) {
        ball.sub(hook).setLength(bob).add(hook);
        // the skin behind it
        b.copy(ball).sub(root.position).applyQuaternion(back); let near = 9;
        for (let k = Math.max(0, i - 1); k <= Math.min(this.rings - 1, i + 1); k++) for (let j = -7; j <= 7; j++) { const g = (k * AROUND + (j + AROUND) % AROUND) * 3, e = (b.x - skin[g]) ** 2 + (b.y - skin[g + 1]) ** 2 + (b.z - skin[g + 2]) ** 2; if (e < near) { near = e; rest.set(skin[g], skin[g + 1], skin[g + 2]); c.copy(this.out[(j + AROUND) % AROUND]); } }
        const deep = c.dot(b.sub(rest)) - 0.006; if (deep < 0) ball.addScaledVector(b.copy(c).applyQuaternion(root.quaternion), -deep);
      }
    }
    base.copy(world);
    y.copy(world).sub(ball).applyQuaternion(back).normalize(); z.addScaledVector(y, -z.dot(y)).normalize(); // it hangs from the link and lies flat to him
    tag.quaternion.setFromRotationMatrix(m.makeBasis(a.crossVectors(y, z), y, z));
  }
}

/** A flat tag of a shape, hung `down` meters under the strap. */
export const plate = (points, thick, down, x = 0, z = 0) => new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v))), { depth: thick, bevelSize: 0.0004, bevelThickness: 0.0003, bevelSegments: 1 }).translate(x, -down, z);
export const oval = (rx, ry, n = 28) => Array.from({ length: n }, (_, i) => [rx * Math.cos(i / n * 2 * Math.PI), ry * Math.sin(i / n * 2 * Math.PI)]);
