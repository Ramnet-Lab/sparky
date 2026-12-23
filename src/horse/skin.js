/** His skin on the CPU: the decimated triangles posed as he is now, so a ray can find a spot on him and name the same spot on the resting body. */
import * as THREE from 'three/webgpu';

const m = new THREE.Matrix4();

/** The posed skin: pose() then ray(); also gather() and drop() for many short probes round one spot. All results are reused objects. */
export class Skin {
  constructor(coat, index) {
    const g = coat.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), I = g.getAttribute('skinIndex'), K = g.getAttribute('skinWeight');
    const used = new Map(), small = new Uint32Array(index.length);
    index.forEach((v, i) => { if (!used.has(v)) used.set(v, used.size); small[i] = used.get(v); });
    const n = used.size;
    this.coat = coat; this.index = small; this.n = n;
    this.rest = new Float32Array(n * 3); this.normals = new Float32Array(n * 3); this.now = new Float32Array(n * 3); this.bi = new Uint16Array(n * 4); this.bw = new Float32Array(n * 4);
    for (const [v, i] of used) for (let c = 0; c < 4; c++) {
      if (c < 3) { this.rest[i * 3 + c] = P.getComponent(v, c); this.normals[i * 3 + c] = N.getComponent(v, c); }
      this.bi[i * 4 + c] = I.getComponent(v, c); this.bw[i * 4 + c] = K.getComponent(v, c);
    }
    this.mats = coat.skeleton.bones.map(() => new THREE.Matrix4());
    this.lo = [0, 0, 0]; this.hi = [0, 0, 0];
    this.near = new Int32Array(index.length / 3); this.nears = 0;
    /** The last ray's answer; tri, u and v let where() find the same skin again after he has moved. */
    this.hit = { point: new THREE.Vector3(), normal: new THREE.Vector3(), rest: new THREE.Vector3(), far: 0, tri: 0, u: 0, v: 0 };
    this.t = 0; this.u = 0; this.v = 0;
  }

  pose() {
    const { bones, boneInverses } = this.coat.skeleton, { rest, now, bi, bw, mats, n, lo, hi } = this;
    (this.coat.parent ?? this.coat).updateWorldMatrix(true, true); // or a galloping horse is brushed where he was a frame ago
    bones.forEach((b, i) => mats[i].multiplyMatrices(b.matrixWorld, boneInverses[i]).multiply(this.coat.bindMatrix));
    lo[0] = lo[1] = lo[2] = Infinity; hi[0] = hi[1] = hi[2] = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2];
      let X = 0, Y = 0, Z = 0;
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = bw[k];
        if (!w) continue;
        const e = mats[bi[k]].elements;
        X += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); Y += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); Z += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      now[i * 3] = X; now[i * 3 + 1] = Y; now[i * 3 + 2] = Z;
      if (X < lo[0]) lo[0] = X; if (X > hi[0]) hi[0] = X;
      if (Y < lo[1]) lo[1] = Y; if (Y > hi[1]) hi[1] = Y;
      if (Z < lo[2]) lo[2] = Z; if (Z > hi[2]) hi[2] = Z;
    }
  }

  /** Distance along the ray to triangle t, or -1; leaves its barycentrics in u and v. */
  cross(t, o, d) {
    const p = this.now, I = this.index, a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ax = p[a], ay = p[a + 1], az = p[a + 2];
    const e1x = p[b] - ax, e1y = p[b + 1] - ay, e1z = p[b + 2] - az, e2x = p[c] - ax, e2y = p[c + 1] - ay, e2z = p[c + 2] - az;
    const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-12 && det < 1e-12) return -1;
    const sx = o.x - ax, sy = o.y - ay, sz = o.z - az, u = (sx * px + sy * py + sz * pz) / det;
    if (u < -1e-5 || u > 1.00001) return -1;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d.x * qx + d.y * qy + d.z * qz) / det;
    if (v < -1e-5 || u + v > 1.00001) return -1;
    this.u = u; this.v = v;
    return (e2x * qx + e2y * qy + e2z * qz) / det;
  }

  /** origin and direction (length 1) in scene meters. Returns the nearest spot on him, or null. */
  ray(origin, direction) {
    let near = 0, far = Infinity;
    for (let c = 0; c < 3; c++) {
      const o = c === 0 ? origin.x : c === 1 ? origin.y : origin.z, d = c === 0 ? direction.x : c === 1 ? direction.y : direction.z;
      let a = (this.lo[c] - o) / d, b = (this.hi[c] - o) / d;
      if (a > b) { const s = a; a = b; b = s; }
      if (a > near) near = a;
      if (b < far) far = b;
    }
    if (near > far) return null;
    let best = Infinity, tri = -1, u = 0, v = 0;
    for (let t = 0, all = this.index.length / 3; t < all; t++) {
      const k = this.cross(t, origin, direction);
      if (k > 0 && k < best) { best = k; tri = t; u = this.u; v = this.v; }
    }
    if (tri < 0) return null;
    const h = this.hit;
    h.tri = tri; h.u = u; h.v = v; h.far = best;
    h.point.copy(direction).multiplyScalar(best).add(origin);
    this.where(tri, u, v, h.rest, this.rest);
    this.normal(tri, u, v, h.normal);
    return h;
  }

  /** The spot (tri, u, v) as it is now, or on the resting body when from = this.rest. */
  where(tri, u, v, out, from = this.now) {
    const I = this.index, a = I[tri * 3] * 3, b = I[tri * 3 + 1] * 3, c = I[tri * 3 + 2] * 3, w = 1 - u - v;
    return out.set(from[a] * w + from[b] * u + from[c] * v, from[a + 1] * w + from[b + 1] * u + from[c + 1] * v, from[a + 2] * w + from[b + 2] * u + from[c + 2] * v);
  }

  /** Outward, blended from the vertex normals and turned as each vertex is turned. */
  normal(tri, u, v, out) {
    const N = this.normals;
    let X = 0, Y = 0, Z = 0;
    for (let c = 0; c < 3; c++) {
      const i = this.index[tri * 3 + c], share = c === 0 ? 1 - u - v : c === 1 ? u : v;
      const x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2];
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = this.bw[k] * share;
        if (!w) continue;
        const e = this.mats[this.bi[k]].elements;
        X += w * (e[0] * x + e[4] * y + e[8] * z); Y += w * (e[1] * x + e[5] * y + e[9] * z); Z += w * (e[2] * x + e[6] * y + e[10] * z);
      }
    }
    return out.set(X, Y, Z).normalize();
  }

  /** Keeps the triangles within reach of a point, for drop(). */
  gather(at, reach) {
    const p = this.now, I = this.index, r2 = reach * reach;
    let n = 0;
    for (let t = 0, all = I.length / 3; t < all; t++) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      // distance to the triangle's box, so long thin triangles are never missed
      const dx = Math.max(Math.min(p[a], p[b], p[c]) - at.x, 0, at.x - Math.max(p[a], p[b], p[c]));
      const dy = Math.max(Math.min(p[a + 1], p[b + 1], p[c + 1]) - at.y, 0, at.y - Math.max(p[a + 1], p[b + 1], p[c + 1]));
      const dz = Math.max(Math.min(p[a + 2], p[b + 2], p[c + 2]) - at.z, 0, at.z - Math.max(p[a + 2], p[b + 2], p[c + 2]));
      if (dx * dx + dy * dy + dz * dz < r2) this.near[n++] = t;
    }
    this.nears = n;
  }

  /** How far along the ray the gathered skin is, or -1. */
  drop(origin, direction) {
    let best = Infinity;
    for (let i = 0; i < this.nears; i++) { const k = this.cross(this.near[i], origin, direction); if (k > 0 && k < best) best = k; }
    return best === Infinity ? -1 : best;
  }
}
