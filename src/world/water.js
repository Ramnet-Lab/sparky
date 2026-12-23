/** Ponds: still brown water that mirrors the sky, the banks and Sparky himself, with cattails in the shallows. */
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, clamp, cos, dot, exp, float, fract, length, max, mix, modelWorldMatrix, normalize, positionGeometry, positionViewDirection, positionWorld,
  pow, reflector, select, sin, smoothstep, transformNormalToView, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { edge, height, noise, pondsNear, random, shore } from './height.js';
import { gustAt, onShift, origin, ripple, share } from './space.js';
import { material as leafy, toView, vAlong, vColor, vNormal, vShade } from './grass.js';

export const UNSEEN = 2;
const SEEN = 1100, POOLS = 9, AROUND = 72, RINGS = [0, 0.3, 0.55, 0.72, 0.84, 0.92, 0.97, 1.0, 1.04];
const CLUMPS = { low: 130, medium: 240, high: 340 };
const WAVES = 14; // rings on the water at one time

export class Water {
  constructor({ scene, quality = 'medium' }) {
    this.scene = scene;
    this.quality = quality;
    this.waves = Array.from({ length: WAVES }, () => new THREE.Vector4(0, 0, -99, 0)); // scene x, z, when it began, how strong
    this.rings = uniformArray(this.waves, 'vec4');
    this.next = 0;
    this.mirror = quality === 'low' ? null : reflector({ resolutionScale: quality === 'high' ? 0.6 : 0.4, bounces: false });
    if (this.mirror) { // things on layer UNSEEN are too fine to tell apart in moving water, so they are not drawn a second time
      const base = this.mirror.reflector, get = base.getVirtualCamera.bind(base);
      base.getVirtualCamera = (camera) => { const c = get(camera); c.layers.set(0); return c; };
    }
    this.near = this.surface(this.mirror);
    this.far = this.surface(null);
    this.reeds = this.reedMaterial();
    this.clump = clumpShape();
    this.pools = Array.from({ length: POOLS }, () => this.pool());
    if (this.mirror) { this.mirror.target.rotation.x = -Math.PI / 2; scene.add(this.mirror.target); }
    this.at = new THREE.Vector2(1e9, 1e9);
    this.close = null; // the nearest pond and how far its edge is
    onShift((dx, dz) => {
      for (const p of this.pools) p.group.position.set(p.group.position.x + dx, p.group.position.y, p.group.position.z + dz);
      for (const w of this.waves) { w.x += dx; w.y += dz; }
      if (this.mirror) { this.mirror.target.position.x += dx; this.mirror.target.position.z += dz; }
    });
  }

  pool() {
    const n = 1 + (RINGS.length - 1) * (AROUND + 1), g = new THREE.BufferGeometry(), index = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('depth', new THREE.BufferAttribute(new Float32Array(n), 1));
    for (let r = 0; r < RINGS.length - 1; r++) for (let a = 0; a < AROUND; a++) {
      const o = 1 + r * (AROUND + 1) + a, i = r ? o - AROUND - 1 : 0;
      if (r) index.push(i, o, o + 1, i, o + 1, i + 1); else index.push(0, o, o + 1);
    }
    g.setIndex(index);
    const face = new THREE.Mesh(g, this.far), group = new THREE.Group();
    face.receiveShadow = true;
    face.name = 'water';
    face.renderOrder = 1;
    const c = this.clump.clone(), many = CLUMPS[this.quality];
    c.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(many * 4), 4)); // place, size
    c.setAttribute('own', new THREE.InstancedBufferAttribute(new Float32Array(many * 2), 2)); // turn, kind
    const reeds = new THREE.Mesh(c, this.reeds);
    reeds.castShadow = reeds.receiveShadow = true;
    reeds.name = 'reeds';
    group.add(face, reeds);
    group.visible = false;
    this.scene.add(group);
    return { group, face, reeds, pond: null };
  }

  /** Lays a pool's water and reeds out for one pond. */
  fill(pool, p) {
    pool.pond = p;
    const { face, reeds, group } = pool, P = face.geometry.attributes.position, D = face.geometry.attributes.depth;
    group.position.set(p.x - origin.x, p.y, p.z - origin.z);
    D.setX(0, p.y - height(p.x, p.z)); P.setXYZ(0, 0, 0, 0);
    for (let r = 1; r < RINGS.length; r++) for (let a = 0; a <= AROUND; a++) {
      const [x, z] = edge(p, (a % AROUND) * Math.PI * 2 / AROUND, RINGS[r]), i = 1 + (r - 1) * (AROUND + 1) + a;
      P.setXYZ(i, x - p.x, 0, z - p.z);
      D.setX(i, p.y - height(x, z));
    }
    P.needsUpdate = D.needsUpdate = true;
    face.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), p.r * 1.5);
    // cattails stand in thick beds and leave open banks between, where stock comes down to drink
    const at = reeds.geometry.attributes.at, own = reeds.geometry.attributes.own, many = CLUMPS[this.quality];
    let n = 0;
    const R = (i, k) => random(Math.round(p.x * 7) + i, Math.round(p.z * 7), k);
    for (let i = 0; i < many * 3 && n < many; i++) {
      const a = R(i, 1) * Math.PI * 2, s = 0.86 + 0.2 * R(i, 2), bed = thick(p, a);
      if (R(i, 3) > bed) continue;
      const [x, z] = edge(p, a, s);
      at.setXYZW(n, x - p.x, height(x, z) - p.y, z - p.z, (0.72 + 0.5 * R(i, 4)) * (0.7 + 0.3 * bed));
      own.setXY(n++, R(i, 5) * 6.2832, R(i, 6));
    }
    reeds.geometry.instanceCount = n;
    at.needsUpdate = own.needsUpdate = true;
    reeds.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), p.r * 1.5 + 2);
    group.visible = true;
  }

  surface(mirror) {
    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 });
    const depth = varying(attribute('depth', 'float')), xz = positionWorld.xz.add(share.origin), t = share.time;
    const away = length(cameraPosition.sub(positionWorld));
    // the slope of the water: breeze ripples in patches, and rings from his muzzle and hooves
    const slope = Fn(() => {
      const e = 0.035, wind = share.wind;
      const h = (p) => ripple(p.mul(2.3).sub(wind.mul(t.mul(0.62)))).mul(0.55).add(ripple(p.mul(5.9).add(wind.yx.mul(t.mul(0.5)))).mul(0.3)).add(ripple(p.mul(0.55).sub(wind.mul(t.mul(0.3)))).mul(0.9));
      const o = h(xz), breeze = smoothstep(-0.25, 0.75, ripple(xz.div(7).sub(wind.mul(t.mul(0.09))))).mul(share.gust.mul(0.6).add(0.25));
      const s = vec2(h(xz.add(vec2(e, 0))).sub(o), h(xz.add(vec2(0, e))).sub(o)).div(e).mul(breeze.mul(0.017).add(0.0025)).mul(smoothstep(140, 12, away).mul(0.8).add(0.2)).toVar();
      for (let i = 0; i < WAVES; i++) {
        const w = this.rings.element(i), d = positionWorld.xz.sub(w.xy), l = max(length(d), 0.02), age = t.sub(w.z);
        const front = age.mul(0.72), k = exp(l.sub(front).mul(l.sub(front)).mul(-26).div(age.mul(0.7).add(1))).mul(exp(age.mul(-1.05))).mul(smoothstep(0, 0.12, age));
        s.addAssign(d.div(l).mul(sin(l.sub(front).mul(34)).mul(k).mul(w.w)));
      }
      return s.mul(smoothstep(0.004, 0.07, depth)); // a skin of water over mud cannot carry a wave
    })().toVar();
    const N = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const V = normalize(cameraPosition.sub(positionWorld)), nv = clamp(dot(N, V), 0.02, 1);
    const fresnel = pow(float(1).sub(nv), 5).mul(0.96).add(0.028).toVar();
    // stock-pond brown: clear over the mud at the edge, tea colored within a hand's depth
    const murk = mix(vec3(0.105, 0.078, 0.036), vec3(0.030, 0.034, 0.017), smoothstep(0.02, 0.5, depth));
    const over = smoothstep(0, 0.32, depth).mul(0.93);
    const lap = smoothstep(-0.012, 0.012, depth.add(ripple(xz.mul(1.3).add(t.mul(0.11))).mul(0.008)));
    m.opacityNode = max(over, fresnel).mul(lap);
    if (mirror) {
      mirror.uvNode = mirror.uvNode.add(vec2(slope.x, slope.y).mul(vec2(0.55, 0.9)));
      m.roughnessNode = float(1);
      m.normalNode = transformNormalToView(vec3(0, 1, 0));
      m.colorNode = murk.mul(float(1).sub(fresnel));
      // the sun itself is far brighter than the mirror can hold, so its glitter is put back by hand
      const spark = pow(clamp(dot(normalize(share.sun.add(V)), N), 0, 1), 900).mul(26).mul(smoothstep(0, 0.05, share.sun.y));
      m.emissiveNode = mirror.rgb.mul(fresnel).add(share.sunlight.mul(spark));
    } else {
      m.roughnessNode = float(0.07);
      m.normalNode = transformNormalToView(N);
      m.colorNode = murk;
    }
    return m;
  }

  reedMaterial() {
    return leafy(Fn(() => {
      const at = attribute('at', 'vec4'), own = attribute('own', 'vec2'), P = positionGeometry, leaf = attribute('leaf', 'vec4'); // side, along 0..1, lean, kind (0 blade, 1 stalk, 2 head)
      const foot = modelWorldMatrix.mul(vec4(at.xyz, 1)).xyz.toVar(), world = foot.xz.add(share.origin);
      const c = cos(own.x), s = sin(own.x), turned = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
      const p = turned(P).mul(at.w).toVar(), up = leaf.y;
      const gust = gustAt(world.add(p.xz)), shake = sin(share.time.mul(own.y.mul(2).add(2.6)).add(P.x.mul(9)).add(own.y.mul(30))).mul(0.05);
      const sway = share.wind.mul(gust.mul(0.16).add(shake)).mul(up.mul(up)).mul(select(leaf.w.greaterThan(0.5), 0.55, 1)).mul(at.w);
      p.addAssign(vec3(sway.x, dot(sway, sway).mul(-0.35), sway.y));
      const n = turned(attribute('normal', 'vec3')).toVar(), V = normalize(cameraPosition.sub(foot));
      n.assign(select(dot(n, V).lessThan(0).and(leaf.w.lessThan(0.5)), n.negate(), n));
      vNormal.assign(toView(normalize(n.add(vec3(0, 0.3, 0)))));
      vAlong.assign(toView(normalize(vec3(sway.x, 1, sway.y))));
      const own2 = fract(own.y.mul(13.7).add(leaf.z));
      const green = mix(vec3(0.050, 0.098, 0.016), vec3(0.115, 0.160, 0.034), own2), straw = vec3(0.42, 0.31, 0.13);
      const blade = mix(green, straw, smoothstep(0.62, 1.05, up.add(own2.mul(0.55)).sub(0.12))).mul(mix(0.45, 1.05, smoothstep(0, 0.4, up)));
      vColor.assign(select(leaf.w.greaterThan(1.5), mix(vec3(0.095, 0.042, 0.016), vec3(0.16, 0.078, 0.032), own2), select(leaf.w.greaterThan(0.5), mix(green, straw, 0.35), blade)));
      vShade.assign(vec3(mix(0.35, 1, smoothstep(0, 0.6, up)), select(leaf.w.greaterThan(0.5), 0, 0.75), select(leaf.w.greaterThan(0.5), 0, 0.05)));
      return at.xyz.add(p);
    })());
  }

  /** A ring spreading from a scene point. */
  drop(x, z, strength = 0.1, now = share.time.value) {
    this.waves[this.next = (this.next + 1) % WAVES].set(x, z, now, strength);
  }

  update(x, z) {
    const wx = x + origin.x, wz = z + origin.z;
    if (Math.hypot(wx - this.at.x, wz - this.at.y) > 6) {
      this.at.set(wx, wz);
      this.list = pondsNear(wx, wz, SEEN).slice(0, POOLS);
      for (const p of this.pools) if (p.pond && !this.list.includes(p.pond)) { p.pond = null; p.group.visible = false; }
    }
    const missing = this.list.find((p) => !this.pools.some((q) => q.pond === p)); // one a frame, so no frame pays for many
    if (missing) this.fill(this.pools.find((p) => !p.pond), missing);
    const first = this.list[0];
    this.close = first ? { pond: first, far: Math.max(0, Math.hypot(first.x - wx, first.z - wz) - first.r) } : null;
    const use = this.mirror && this.close?.far < 75 ? first : null;
    for (const p of this.pools) {
      const mine = p.pond && p.pond === use, m = mine ? this.near : this.far;
      if (p.face.material !== m) p.face.material = m;
      if (mine) this.mirror.target.position.copy(p.group.position), this.mirror.target.updateMatrixWorld();
    }
  }
}

/** How thick the cattails stand around a pond in one direction, 0 to 1. Some of the bank is always open. */
export const thick = (p, a) => { const v = noise(Math.sin(a) * 1.25 + p.k * 3.1, Math.cos(a) * 1.25 - p.k * 1.7); return Math.min(1, Math.max(0, (v - 0.02) / 0.3)); };

/** One clump: long arching leaves, and a few stalks with their brown heads. */
function clumpShape() {
  const pos = [], nor = [], leaf = [], index = [], r = (i, k) => random(i, 91, k);
  const push = (p, n, l) => { pos.push(...p); nor.push(...n); leaf.push(...l); return pos.length / 3 - 1; };
  for (let b = 0; b < 11; b++) {
    const a = b * 2.4 + r(b, 1), out = 0.02 + 0.13 * r(b, 2), tall = 1.15 + 0.75 * r(b, 3), lean = 0.10 + 0.5 * r(b, 4) ** 2, face = a + 1.2 * (r(b, 5) - 0.5), w = 0.008 + 0.004 * r(b, 6);
    const dx = Math.sin(a), dz = Math.cos(a), sx = Math.cos(face), sz = -Math.sin(face);
    let last = null;
    for (let i = 0; i <= 5; i++) {
      const t = i / 5, bend = lean * t * t * tall, y = tall * t * (1 - 0.22 * lean * t * t), half = w * (i === 5 ? 0.05 : 1 - 0.55 * t ** 3);
      const c = [dx * (out + bend), y, dz * (out + bend)], n = [Math.sin(face) * 0.9, 0.3, Math.cos(face) * 0.9];
      const u = push([c[0] - sx * half, c[1], c[2] - sz * half], n, [-1, t, r(b, 7), 0]), v = push([c[0] + sx * half, c[1], c[2] + sz * half], n, [1, t, r(b, 7), 0]);
      if (last) index.push(last[0], last[1], u, last[1], v, u);
      last = [u, v];
    }
  }
  const tube = (x, z, dx, dz, y0, y1, rad, kind, k, sides) => {
    const levels = kind === 2 ? [[0, 0.55], [0.06, 1], [0.92, 1], [1, 0.5]] : [[0, 1], [1, 0.8]];
    let last = null;
    for (const [t, f] of levels) {
      const y = y0 + (y1 - y0) * t, ring = [];
      for (let s = 0; s < sides; s++) { const a = (s / sides) * Math.PI * 2, nx = Math.sin(a), nz = Math.cos(a); ring.push(push([x + dx * y * y + nx * rad * f, y, z + dz * y * y + nz * rad * f], [nx, 0, nz], [0, y / 1.9, k, kind])); }
      if (last) for (let s = 0; s < sides; s++) { const n = (s + 1) % sides; index.push(last[s], last[n], ring[s], last[n], ring[n], ring[s]); }
      last = ring;
    }
  };
  for (let b = 0; b < 3; b++) {
    const a = b * 2.1 + 0.6, x = Math.sin(a) * 0.05, z = Math.cos(a) * 0.05, tall = 1.45 + 0.3 * r(b, 21), dx = Math.sin(a) * 0.03, dz = Math.cos(a) * 0.03;
    tube(x, z, dx, dz, 0, tall + 0.1, 0.0035, 1, r(b, 22), 3);
    tube(x, z, dx, dz, tall - 0.2, tall, 0.0125, 2, r(b, 23), 6);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('leaf', new THREE.Float32BufferAttribute(leaf, 4));
  g.setIndex(index);
  return g;
}
