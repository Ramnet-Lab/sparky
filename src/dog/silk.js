/** Long hair: locks grown along the body by tools/pet_hair.py. Each is a ribbon turned to the eye and split into strands, and it hangs, blows and lags behind him. */
import * as THREE from 'three/webgpu';
import { Fn, attribute, float, floor, fract, hash, max, mix, normalLocal, normalize, positionLocal, positionViewDirection, positionWorld, normalWorld, dot, smoothstep, tangentLocal, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { StrandMaterial, eyeAt, facing, hairGloss, hairShift, hairThin, modelNormalMatrixView, pixelAt } from '../horse/materials.js';

/** The first `count` locks of the file as one skinned mesh's geometry. bones: the names in the skeleton's order. */
export function silkGeometry(buffer, count, bones) {
  const [all, K, said] = new Uint32Array(buffer, 0, 3), names = new TextDecoder().decode(new Uint8Array(buffer, 12, said)).trim().split(','), to = names.map((n) => bones.indexOf(n));
  const n = Math.min(count, all); let at = 12 + said;
  const P = new Int16Array(buffer, at, all * K * 3); at += P.byteLength;
  const U = new Uint16Array(buffer, at, all * 2); at += U.byteLength;
  const N = new Int8Array(buffer, at, all * K * 3); at += N.byteLength;
  const B = new Uint8Array(buffer, at, all * K * 2); at += B.byteLength;
  const W = new Uint8Array(buffer, at, all * K);
  const m = n * K * 2, pos = new Float32Array(m * 3), nor = new Float32Array(m * 3), tan = new Float32Array(m * 4), uvs = new Float32Array(m * 2), lock = new Float32Array(m * 4), si = new Uint16Array(m * 4), sw = new Float32Array(m * 4), index = new Uint32Array(n * (K - 1) * 6);
  const p = (l, k, c) => P[(l * K + k) * 3 + c] / 20000;
  let v = 0, q = 0;
  for (let l = 0; l < n; l++) {
    let long = 0;
    const way = [0, 1, 2].map((c) => p(l, K - 1, c) - p(l, 0, c)), w = 1 / (Math.hypot(...way) || 1); // mostly the lie of the whole lock, so the shine runs along the coat and does not sparkle on every bend
    for (let k = 1; k < K; k++) long += Math.hypot(p(l, k, 0) - p(l, k - 1, 0), p(l, k, 1) - p(l, k - 1, 1), p(l, k, 2) - p(l, k - 1, 2));
    for (let k = 0; k < K; k++) {
      const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1), i = l * K + k, d = [0, 1, 2].map((c) => p(l, b, c) - p(l, a, c)), e = 1 / (Math.hypot(...d) || 1), t = d.map((x, c) => x * e * 0.3 + way[c] * w * 0.7), s = 1 / (Math.hypot(...t) || 1);
      for (const side of [-1, 1]) {
        for (let c = 0; c < 3; c++) { pos[v * 3 + c] = p(l, k, c); nor[v * 3 + c] = N[i * 3 + c] / 127; tan[v * 4 + c] = t[c] * s; }
        tan[v * 4 + 3] = 1;
        uvs[v * 2] = U[l * 2] / 65535; uvs[v * 2 + 1] = U[l * 2 + 1] / 65535;
        lock.set([k / (K - 1), side, l % 4096, long], v * 4);
        si.set([to[B[i * 2]], to[B[i * 2 + 1]], 0, 0], v * 4); sw.set([W[i] / 255, 1 - W[i] / 255, 0, 0], v * 4);
        v++;
      }
      if (k) { const e = v - 4; index.set([e, e + 1, e + 2, e + 1, e + 3, e + 2], q); q += 6; }
    }
  }
  const g = new THREE.BufferGeometry(), put = (name, a, size) => g.setAttribute(name, new THREE.BufferAttribute(a, size));
  put('position', pos, 3); put('normal', nor, 3); put('tangent', tan, 4); put('uv', uvs, 2); put('_lock', lock, 4); put('skinIndex', si, 4); put('skinWeight', sw, 4);
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

/** width: half a lock, in m of his own size. strands: how many each lock is split into. hang: how far a lock's end sinks, as a part of its length. */
export function makeSilk(maps, { tint = (c) => c, width = 0.0085, strands = 15, hang = 0.22, sheen = 0 } = {}) {
  const m = new StrandMaterial(0.24, 0.35, 0.16), lock = attribute('_lock', 'vec4'), t = lock.x, side = lock.y, id = lock.z, long = lock.w, r = hash(id.add(7)), aux = texture(maps.aux, uv());
  const sway = uniform(new THREE.Vector3()), T = varying(t), S = varying(side), R = varying(r), I = varying(id), px = varying(pixelAt(positionLocal));
  m.side = THREE.DoubleSide; m.sheen = sheen;
  const across = varying(modelNormalMatrixView(facing(positionLocal, tangentLocal)));
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)).add(across.mul(S.mul(0.30))).add(positionViewDirection.mul(0.12)));
  m.positionNode = Fn(() => {
    const n = normalize(normalLocal), pull = vec3(0, float(hang).negate(), 0).add(sway.mul(r.mul(0.5).add(0.75))).toVar();
    pull.assign(pull.sub(n.mul(dot(pull, n).min(0)))); // it can fall away from the skin or along it, never into it
    const p = positionLocal.add(pull.mul(long).mul(t.mul(t))), half = max(mix(float(width), float(width * 0.6), t).mul(r.mul(0.6).add(0.7)), pixelAt(positionLocal).mul(0.7));
    return p.add(facing(p, tangentLocal).mul(side.mul(half.mul(long.mul(16).clamp(0.45, 1)))));
  })();
  const u = S.mul(0.5).add(0.5).add(T.mul(R.sub(0.5)).mul(0.12)).mul(strands), which = floor(u), one = hash(which.add(I.mul(31)));
  const fine = smoothstep(1.2, 0.5, px.mul(strands / (width * 2))); // from far off a lock is one soft shape
  m.opacityNode = Fn(() => {
    const d = fract(u).sub(0.5).abs().mul(2), ends = one.mul(0.42).add(0.60), left = float(1).sub(T.div(ends));
    const strand = smoothstep(-0.05, 0.05, left.sub(0.02)).mul(smoothstep(0.02, -0.10, d.sub(left.mul(0.9).add(0.34)))), whole = smoothstep(1.02, 0.9, S.abs().mul(0.8).add(T.mul(T).mul(0.75)));
    return mix(whole, strand, fine).mul(smoothstep(-0.02, 0.06, T.sub(one.mul(0.14)))); // no straight edge where a lock leaves the skin
  })();
  m.alphaTest = 0.45;
  m.alphaToCoverage = true; // soft edges on every hair
  m.receivedShadowPositionNode = positionWorld.add(normalWorld.mul(0.022)); // the outer hair takes the light, not the shadow of the skin it lies on
  m.colorNode = Fn(() => {
    hairShift.assign(one.sub(0.5).mul(0.22)); hairGloss.assign(one.mul(0.35).add(0.35)); hairThin.assign(T.mul(0.8));
    const c = tint(texture(maps.color, uv()).rgb).toVar();
    const deep = smoothstep(0, 0.55, T).mul(0.42).add(0.58);
    return c.mul(deep).mul(mix(float(1), one.mul(0.30).add(0.85), fine)).mul(R.mul(0.20).add(0.90));
  })();
  m.aoNode = aux.r.mul(smoothstep(0, 0.6, T).mul(0.45).add(0.55));
  m.sway = sway;
  return m;
}

/** The hair's own weight: a soft spring that is left behind when he starts, stops, drops and shakes. Values are parts of a lock's length. */
export class Sway {
  constructor(material) { this.u = material.sway.value; this.at = new THREE.Vector3(); this.v = new THREE.Vector3(); this.x = new THREE.Vector3(); this.w = new THREE.Vector3(); this.a = new THREE.Vector3(); this.on = false; }
  /** where: a point on his trunk, in the world. yaw: his heading, because the hair is drawn in his own space. size: how big he is shown. wind: m/s, in the world. */
  update(dt, where, yaw, size = 1, wind = null) {
    if (dt <= 0) return;
    const v = this.a.copy(where).sub(this.at).divideScalar(dt); this.at.copy(where);
    if (!this.on || v.lengthSq() > 900) { this.on = true; this.w.set(0, 0, 0); return; }
    // air moving past him, and the push of each change of speed
    const air = this.pull ??= new THREE.Vector3(); air.copy(v).multiplyScalar(-1); if (wind) air.add(wind);
    const speed = air.length(), k = 170, c = 15; air.multiplyScalar(0.045 / (1 + speed * 0.09));
    this.w.lerp(v, 1); const n = Math.min(4, Math.ceil(dt / 0.008)), h = dt / n;
    this.last ??= v.clone(); const push = this.kick ??= new THREE.Vector3(); push.copy(this.last).sub(v).multiplyScalar(0.55 / size ** 0.5); this.last.copy(v);
    this.v.add(push.clampLength(0, 2.5));
    for (let i = 0; i < n; i++) { this.v.addScaledVector(air, k * h).addScaledVector(this.x, -k * h).multiplyScalar(Math.exp(-c * h)); this.x.addScaledVector(this.v, h); }
    this.x.clampLength(0, 0.55);
    const s = Math.sin(yaw), q = Math.cos(yaw);
    this.u.set(this.x.x * q - this.x.z * s, this.x.y, this.x.x * s + this.x.z * q);
  }
}
