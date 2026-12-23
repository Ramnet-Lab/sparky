import * as THREE from 'three/webgpu';

/** Small seeded generator, so he looks the same on every device. */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Splits every lock of mane, forelock and tail into single hairs that share the lock's bones. */
export function strandGeometry(hair, amount = 1) {
  const R = random(1420), P = hair.getAttribute('position'), N = hair.getAttribute('normal'), H = hair.getAttribute('_hair');
  const SI = hair.getAttribute('skinIndex'), SW = hair.getAttribute('skinWeight');
  const locks = [];
  for (let i = 0; i < P.count; i += 2) {
    if (i === 0 || H.getY(i) < H.getY(i - 2)) locks.push([]);
    locks.at(-1).push(i);
  }
  const pos = [], nor = [], tan = [], dat = [], si = [], sw = [], idx = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), c = [], S = 12;
  for (const rows of locks) {
    const z = P.getZ(rows[0]), tail = z < -0.3, front = z > 1.05 && Math.abs(P.getX(rows[0])) < 0.05 && rows.length < 13;
    const count = Math.round((tail ? 20 : front ? 15 : 11) * amount);
    const tufts = [R() - 0.5, R() - 0.5, R() - 0.5];
    for (let k = 0; k < count; k++) {
      const e = R() - 0.5, to = tufts[(R() * 3) | 0], lift = (R() - 0.25) * 0.007, bright = R(), reach = tail ? 0.62 + 0.38 * Math.sqrt(R()) : 0.42 + 0.58 * Math.sqrt(R()), wob = R() * 6.3, amp = (0.002 + 0.006 * R()) * (tail && k % 7 === 0 ? 3 : 1);
      c.length = 0;
      const base = pos.length / 3;
      for (let s = 0; s <= S; s++) {
        const t = (s / S) * reach, r = Math.min(t * (rows.length - 1), rows.length - 1.001), i = r | 0, f = r - i;
        const l0 = rows[i], l1 = rows[i + 1];
        const x = THREE.MathUtils.lerp(e * 1.25, to, 0.65 * t * t) + 0.5;
        a.fromBufferAttribute(P, l0).lerp(b.fromBufferAttribute(P, l0 + 1), x);
        b.fromBufferAttribute(P, l1).lerp(new THREE.Vector3().fromBufferAttribute(P, l1 + 1), x);
        a.lerp(b, f);
        n.fromBufferAttribute(N, l0).lerp(b.fromBufferAttribute(N, l0 + 1), x).normalize();
        a.addScaledVector(n, Math.max(lift, 0.0005) * Math.min(1, t * 6));
        a.z += Math.sin(t * 9 + wob) * amp * t; a.x += Math.cos(t * 7 + wob) * amp * t * 0.4;
        c.push(a.clone());
        const src = f < 0.5 ? l0 : l1;
        for (const side of [-1, 1]) {
          pos.push(a.x, a.y, a.z); nor.push(n.x, n.y, n.z);
          dat.push(H.getX(l0), t, side, bright);
          si.push(SI.getX(src), SI.getY(src), SI.getZ(src), SI.getW(src)); sw.push(SW.getX(src), SW.getY(src), SW.getZ(src), SW.getW(src));
        }
        if (s < S) { const q = base + s * 2; idx.push(q, q + 1, q + 3, q, q + 3, q + 2); }
      }
      for (let s = 0; s <= S; s++) {
        a.subVectors(c[Math.min(s + 1, S)], c[Math.max(s - 1, 0)]).normalize();
        tan.push(a.x, a.y, a.z, 1 - s / S, a.x, a.y, a.z, 1 - s / S);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  const put = (name, arr, size, T = Float32Array) => g.setAttribute(name, new THREE.BufferAttribute(new T(arr), size));
  put('position', pos, 3); put('normal', nor, 3); put('tangent', tan, 4); put('_strand', dat, 4); put('skinIndex', si, 4, Uint16Array); put('skinWeight', sw, 4);
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return g;
}

/** Hair length in meters at a point of the resting body: short on the face, tufted behind the fetlocks. */
function coatLength(x, y, z, ny, nz) {
  let l = 0.0105;
  const face = THREE.MathUtils.smoothstep(z, 1.0, 1.16) * THREE.MathUtils.smoothstep(y, 1.15, 1.3);
  l = THREE.MathUtils.lerp(l, 0.0062, face);
  const down = ((z - 1.13) * 0.36 + (1.72 - y) * 0.30) / 0.2196;             // 0 at the poll, 1 at the nose
  l *= 1 - 0.72 * face * THREE.MathUtils.smoothstep(down, 0.80, 0.95);
  l *= 1 - 0.65 * THREE.MathUtils.smoothstep(0.055 - Math.hypot(Math.abs(x) - 0.10, z - 1.24, y - 1.612), 0, 0.02);
  if (ny < -0.4 && y > 0.6) l *= 1.35;                                        // jaw and belly
  if (y < 0.55) l = 0.0075;
  if (y < 0.225 && y > 0.09 && nz < -0.35) l = 0.0075 + 0.021 * Math.exp(-(((y - 0.165) / 0.028) ** 2)) * -nz;
  if (y < 0.085) l = 0.0100;
  return l;
}

/** Short hairs scattered evenly over the coat, laid along the direction his hair grows. */
export function coatHairGeometry(coat, count) {
  const R = random(77), P = coat.getAttribute('position'), N = coat.getAttribute('normal'), F = coat.getAttribute('_flow'), U = coat.getAttribute('uv');
  const SI = coat.getAttribute('skinIndex'), SW = coat.getAttribute('skinWeight'), I = coat.index;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), tris = I.count / 3, sum = new Float32Array(tris);
  let total = 0;
  for (let t = 0; t < tris; t++) {
    A.fromBufferAttribute(P, I.getX(t * 3)); B.fromBufferAttribute(P, I.getX(t * 3 + 1)).sub(A); C.fromBufferAttribute(P, I.getX(t * 3 + 2)).sub(A);
    const dense = A.z > 1.05 && A.y > 1.2 ? 5 : A.y < 0.55 ? 2.4 : 1;       // finer coverage where the hair is short
    total += B.cross(C).length() * dense;
    sum[t] = total;
  }
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), tan = new Float32Array(count * 4), uv = new Float32Array(count * 2);
  const si = new Uint16Array(count * 4), sw = new Float32Array(count * 4), dat = new Float32Array(count * 2);
  const v = new THREE.Vector3(), n = new THREE.Vector3(), f = new THREE.Vector3(), q = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    let lo = 0, hi = tris - 1;
    const pick = R() * total;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sum[mid] < pick) lo = mid + 1; else hi = mid; }
    const id = [I.getX(lo * 3), I.getX(lo * 3 + 1), I.getX(lo * 3 + 2)];
    let a = R(), b = R();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    const w = [1 - a - b, a, b];
    v.set(0, 0, 0); n.set(0, 0, 0); f.set(0, 0, 0);
    let ux = 0, uy = 0, big = 0;
    for (let c = 0; c < 3; c++) {
      v.addScaledVector(q.fromBufferAttribute(P, id[c]), w[c]); n.addScaledVector(q.fromBufferAttribute(N, id[c]), w[c]); f.addScaledVector(q.fromBufferAttribute(F, id[c]), w[c]);
      ux += U.getX(id[c]) * w[c]; uy += U.getY(id[c]) * w[c];
      if (w[c] > w[big]) big = c;
    }
    n.normalize();
    q.crossVectors(n, f).normalize();
    f.addScaledVector(q, (R() - 0.5) * 0.5).normalize();                      // no two hairs lie quite alike
    pos.set([v.x, v.y, v.z], k * 3); nor.set([n.x, n.y, n.z], k * 3); uv.set([ux, uy], k * 2);
    const s = id[big];
    tan.set([f.x, f.y, f.z, s], k * 4); // and the skin point it grows by
    si.set([SI.getX(s), SI.getY(s), SI.getZ(s), SI.getW(s)], k * 4); sw.set([SW.getX(s), SW.getY(s), SW.getZ(s), SW.getW(s)], k * 4);
    dat.set([coatLength(v.x, v.y, v.z, n.y, n.z) * (0.7 + 0.6 * R()), R()], k * 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.instanceCount = count;
  g.setIndex([0, 1, 2]);
  g.setAttribute('_corner', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, 1, 0]), 2));
  const put = (name, arr, size) => g.setAttribute(name, new THREE.InstancedBufferAttribute(arr, size));
  put('position', pos, 3); put('normal', nor, 3); put('tangent', tan, 4); put('uv', uv, 2); put('skinIndex', si, 4); put('skinWeight', sw, 4); put('_coat', dat, 2);
  return g;
}
