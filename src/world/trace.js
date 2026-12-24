/**
 * Traced light. Rays are followed through the real triangles of Sparky and Cuervo, posed as they are this frame, and of the barn:
 * toward the sun for his shadow, soft where it falls far from him, and out over the open side of every surface for the
 * sky that is hidden from it and the light that comes back off his coat and the barn's boards.
 * Rays run in the shaders of any WebGPU device; there is no use of ray tracing hardware, which browsers do not offer.
 */
import * as THREE from 'three/webgpu';
import { Fn, abs, clamp, dot, float, floor, fract, max, min, mix, normalize, positionWorld, screenCoordinate, select, sin, texture, textureLoad, uniform, varying, attribute, storage, int, instancedArray, instanceIndex, vertexIndex, computeSkinning, vec2, vec3, vec4, wgslFn, exp, smoothstep, length, cos, sqrt } from 'three/tsl';
import { onShift, share } from './space.js';

const W = 512, LEAF = 4;
const table = (texels) => {
  const h = Math.ceil(texels / W), t = new THREE.DataTexture(new Float32Array(W * h * 4), W, h, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
};

/** Boxes within boxes round a set of triangles, in the order a ray visits them; each knows where to skip to when missed. */
class Boxes {
  constructor(points, index) {
    const n = index.length / 3, mid = new Float32Array(n * 3), ids = new Uint32Array(n);
    for (let i = 0; i < n; i++) { ids[i] = i; for (let c = 0; c < 3; c++) mid[i * 3 + c] = (points[index[i * 3] * 3 + c] + points[index[i * 3 + 1] * 3 + c] + points[index[i * 3 + 2] * 3 + c]) / 3; }
    const nodes = [];
    const split = (lo, hi) => {
      const me = nodes.length, node = { lo, n: 0, skip: 0, kids: null };
      nodes.push(node);
      if (hi - lo <= LEAF) node.n = hi - lo;
      else {
        const a = [9e9, 9e9, 9e9], b = [-9e9, -9e9, -9e9];
        for (let i = lo; i < hi; i++) for (let c = 0; c < 3; c++) { const v = mid[ids[i] * 3 + c]; if (v < a[c]) a[c] = v; if (v > b[c]) b[c] = v; }
        const axis = [0, 1, 2].reduce((m, c) => (b[c] - a[c] > b[m] - a[m] ? c : m), 0);
        ids.subarray(lo, hi).sort((x, y) => mid[x * 3 + axis] - mid[y * 3 + axis]);
        let half = lo + Math.ceil((hi - lo) / 2);
        if (b[axis] - a[axis] > 20) { half = lo + 1; while (mid[ids[half] * 3 + axis] < (a[axis] + b[axis]) / 2) half++; } // two animals: part them first
        node.kids = [split(lo, half), split(half, hi)];
      }
      node.skip = nodes.length;
      return me;
    };
    split(0, n);
    this.nodes = nodes; this.count = nodes.length;
    this.index = new Uint32Array(n * 3);
    ids.forEach((id, i) => { for (let c = 0; c < 3; c++) this.index[i * 3 + c] = index[id * 3 + c]; });
    this.box = table(this.count * 2); this.tri = table(n * 3);
    nodes.forEach((o, i) => { this.box.image.data[i * 8 + 3] = o.skip; this.box.image.data[i * 8 + 7] = o.lo * 8 + o.n; });
    this.fit(points);
  }

  /** Refits everything to where the points are now. */
  fit(p) {
    const { index, nodes } = this, T = this.tri.image.data, B = this.box.image.data;
    for (let i = 0; i < index.length; i += 3) {
      const o = i * 4, a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
      for (let k = 0; k < 3; k++) { T[o + k] = p[a + k]; T[o + 4 + k] = p[b + k] - p[a + k]; T[o + 8 + k] = p[c + k] - p[a + k]; }
    }
    for (let i = nodes.length - 1; i >= 0; i--) {
      const o = i * 8, node = nodes[i];
      if (node.kids) { const [l, r] = node.kids; for (let k = 0; k < 3; k++) { B[o + k] = Math.min(B[l * 8 + k], B[r * 8 + k]); B[o + 4 + k] = Math.max(B[l * 8 + 4 + k], B[r * 8 + 4 + k]); } }
      else for (let k = 0; k < 3; k++) {
        let lo = 9e9, hi = -9e9;
        for (let t = node.lo * 3; t < (node.lo + node.n) * 3; t++) { const v = p[index[t] * 3 + k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        B[o + k] = lo - 1e-4; B[o + 4 + k] = hi + 1e-4;
      }
    }
    this.box.needsUpdate = this.tri.needsUpdate = true;
  }
}

/** computeSkinning reads the bare numbers of a mesh, and a small file packs them as short integers: the same mesh with plain ones. */
const plain = (mesh) => {
  const made = {}, spread = (name, size, Kind) => {
    const a = mesh.geometry.getAttribute(name), out = new Kind(a.count * size);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
    return new THREE.BufferAttribute(out, size);
  };
  for (const [name, size, Kind] of [['position', 3, Float32Array], ['skinIndex', 4, Uint32Array], ['skinWeight', 4, Float32Array]]) made[name] = spread(name, size, Kind);
  return { geometry: { getAttribute: (name) => made[name] }, skeleton: mesh.skeleton, bindMatrix: mesh.bindMatrix, bindMatrixInverse: mesh.bindMatrixInverse };
};

/** Nearest triangle along a ray: its normal turned toward the ray, and the distance, or -1. With `any`, the first one found. */
const follow = wgslFn(`
fn follow(box: texture_2d<f32>, tri: texture_2d<f32>, o: vec3f, d: vec3f, far: f32, any: f32) -> vec4f {
  let inv = 1.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));
  let end = u32(textureLoad(box, vec2u(0u, 0u), 0).w);
  var best = far;
  var n = vec3f(0.0);
  var hit = false;
  var i = 0u;
  for (var guard = 0u; guard < 3000u; guard++) {
    if (i >= end) { break; }
    let k = i * 2u;
    let a = textureLoad(box, vec2u(k & 511u, k >> 9u), 0);
    let b = textureLoad(box, vec2u((k + 1u) & 511u, (k + 1u) >> 9u), 0);
    let p = (a.xyz - o) * inv;
    let q = (b.xyz - o) * inv;
    let lo = min(p, q);
    let hi = max(p, q);
    let t0 = max(max(lo.x, lo.y), max(lo.z, 0.0));
    let t1 = min(min(hi.x, hi.y), min(hi.z, best));
    if (t0 > t1) { i = u32(a.w); continue; }
    let leaf = u32(b.w);
    let many = leaf & 7u;
    let first = leaf >> 3u;
    for (var j = 0u; j < many; j++) {
      let m = (first + j) * 3u;
      let v = textureLoad(tri, vec2u(m & 511u, m >> 9u), 0).xyz;
      let e = textureLoad(tri, vec2u((m + 1u) & 511u, (m + 1u) >> 9u), 0).xyz;
      let f = textureLoad(tri, vec2u((m + 2u) & 511u, (m + 2u) >> 9u), 0).xyz;
      let h = cross(d, f);
      let det = dot(e, h);
      if (abs(det) < 1e-9) { continue; }
      let s = (o - v) / det;
      let u = dot(s, h);
      if (u < 0.0 || u > 1.0) { continue; }
      let g = cross(s, e);
      let w = dot(d, g);
      if (w < 0.0 || u + w > 1.0) { continue; }
      let t = dot(f, g);
      if (t < 0.002 || t >= best) { continue; }
      if (det < 0.0 && t < 0.05) { continue; } // leaving the skin it started just under
      best = t; hit = true; n = cross(e, f) * sign(det);
      if (any > 0.5) { return vec4f(n, t); }
    }
    i = i + 1u;
  }
  if (!hit) { return vec4f(0.0, 1.0, 0.0, -1.0); }
  return vec4f(normalize(n), best);
}`);

const RAYS = 6, SOFT = 0.011; // rays to the sun, and how wide it is through evening haze

/** Adds what the last picture's rays found to every lit surface. */
class Bounce extends THREE.Light { constructor() { super(); this.isBounce = true; this.type = 'Bounce'; } }
class BounceNode extends THREE.AnalyticLightNode {
  static get type() { return 'BounceNode'; }
  setup(builder) {
    const { seen, was, on, part, edge } = this.light.user;
    const c = was.mul(vec4(positionWorld, 1)).toVar(), at = vec2(c.x.div(c.w).mul(0.5).add(0.5), float(0.5).sub(c.y.div(c.w).mul(0.5))).toVar();
    const inside = select(at.x.greaterThan(0.002).and(at.x.lessThan(0.998)).and(at.y.greaterThan(0.002)).and(at.y.lessThan(0.998)).and(c.w.greaterThan(0)), on, float(0));
    const got = mix(vec4(0, 0, 0, 1), seen.sample(min(at.mul(part), edge)), inside).toVar();
    builder.context.ambientOcclusion.mulAssign(got.a);
    builder.context.irradiance.addAssign(got.rgb);
  }
}

export class Traced {
  constructor({ renderer, scene, camera, horse, index, dog, sun, barn, sky }) {
    this.renderer = renderer; this.scene = scene; this.camera = camera; this.sky = sky;
    // their skins, posed here each frame
    this.herds = [];
    const small = [];
    let points = 0;
    for (const [coat, list] of [[horse.meshes.coat, index], [dog.coat, dog.index]]) {
      const g = coat.geometry, used = new Map(), P = g.getAttribute('position'), I = g.getAttribute('skinIndex'), K = g.getAttribute('skinWeight');
      for (const v of list) { if (!used.has(v)) used.set(v, used.size); small.push(points + used.get(v)); }
      const n = used.size, rest = new Float32Array(n * 3), bi = new Uint16Array(n * 4), bw = new Float32Array(n * 4);
      for (const [v, i] of used) for (let c = 0; c < 4; c++) { if (c < 3) rest[i * 3 + c] = P.getComponent(v, c); bi[i * 4 + c] = I.getComponent(v, c); bw[i * 4 + c] = K.getComponent(v, c); }
      this.herds.push({ coat, n, from: points, rest, bi, bw, mats: coat.skeleton.bones.map(() => new THREE.Matrix4()) });
      points += n;
    }
    this.now = new Float32Array(points * 3);
    this.pose();
    const apart = this.now.slice();
    for (let i = this.herds[1].from; i < points; i++) apart[i * 3] += 500; // so the first split puts each in a box of his own
    this.him = new Boxes(apart, new Uint32Array(small));
    this.him.fit(this.now);
    this.barn = barn ? this.still(barn) : null;
    this.barnAt = uniform(new THREE.Vector3()); // the barn's triangles are kept in its own place
    if (barn) this.barnAt.value.copy(barn.position);
    onShift((dx, dz) => { this.barnAt.value.x += dx; this.barnAt.value.z += dz; this.lost = true; });

    // his shadow: rays from every lit point toward the sun
    for (const m of [horse.meshes.coat, horse.meshes.hoof, dog.coat]) if (m) m.castShadow = false;
    const him = this.him, center = this.center = uniform(new THREE.Vector3()), second = this.second = uniform(new THREE.Vector3());
    const his = new Set([horse.meshes.strands, horse.meshes.hair, dog.meshes.eye, dog.meshes.collar, dog.meshes.dark, dog.meshes.metal, dog.meshes.tongue, dog.meshes.teeth, dog.meshes.mouth].filter(Boolean).map((m) => m.material));
    // on himself one ray per skin point is plenty: coat, fur and hair lie many layers deep
    const own = () => varying(Fn(() => {
      const p = positionWorld.add(share.sun.mul(0.02));
      return select(follow({ box: texture(him.box), tri: texture(him.tri), o: p, d: share.sun, far: float(4), any: float(1) }).w.greaterThan(0), float(0), float(1));
    })());
    // the sun on every point of his skin, found once a frame; coat, fur and body hairs all read it from there
    const skins = new Map(), hairs = new Map();
    this.corner = new THREE.Box2(new THREE.Vector2(), new THREE.Vector2());
    this.touches = [[horse.meshes.coat, horse.fur, horse.meshes.coatHairs], [dog.coat, dog.fur, dog.meshes.hairs]].map(([coat, fur, single]) => {
    const skin = coat.geometry.getAttribute('position').count, seen = instancedArray(skin, 'float'), whole = uniform(coat.matrixWorld), read = storage(seen.value, 'float', skin).toReadOnly();
    for (const m of [coat, ...fur]) skins.set(m.material, read);
    if (single) hairs.set(single.material, read);
    const job = Fn(() => {
      const p = whole.mul(vec4(computeSkinning(plain(coat)), 1)).xyz.add(share.sun.mul(0.02)).toVar();
      const light = float(0).toVar();
      for (const k of [-0.5, 0.5]) light.addAssign(select(follow({ box: texture(him.box), tri: texture(him.tri), o: p, d: normalize(share.sun.add(vec3(k * SOFT, k * SOFT, -k * SOFT))), far: float(4), any: float(1) }).w.greaterThan(0), float(0), float(0.5)));
      seen.element(instanceIndex).assign(light);
    })().compute(skin);
    return Object.assign(job, { seen });
    });
    const shade = Fn((_, builder) => {
      if (skins.has(builder.material)) return varying(skins.get(builder.material).element(vertexIndex));
      if (hairs.has(builder.material)) return varying(hairs.get(builder.material).element(int(attribute('tangent', 'vec4').w.add(0.5))));
      if (his.has(builder.material)) return own();
      const L = share.sun, p = positionWorld.add(L.mul(0.014)).toVar(), to = center.sub(p).toVar(), along = dot(to, L).toVar();
      const light = float(1).toVar();
      const close = length(to.sub(L.mul(max(along, 0)))).toVar(), to2 = second.sub(p).toVar(), along2 = dot(to2, L).toVar(), close2 = length(to2.sub(L.mul(max(along2, 0)))).toVar();
      const A = normalize(L.cross(vec3(0, 1, 0.01))).toVar(), B = L.cross(A).toVar();
      const spin = fract(float(52.9829189).mul(fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715))))).mul(6.2831853).toVar();
      const box = texture(him.box), tri = texture(him.tri);
      const sum = float(0).toVar();
      const ray = (i) => { const r = Math.sqrt((i + 0.5) / RAYS) * SOFT, th = spin.add(i * 2.399963); return select(follow({ box, tri, o: p, d: normalize(L.add(A.mul(cos(th).mul(r))).add(B.mul(sin(th).mul(r)))), far: float(9), any: float(1) }).w.greaterThan(0), float(1), float(0)); };
      THREE.TSL.If(close.lessThan(1.75).and(along.greaterThan(-1.75)).or(close2.lessThan(0.75).and(along2.greaterThan(-0.75))), () => {
        if (builder.material.oneRay) sum.assign(ray(2)); // a blade is thinner than the soft edge itself
        else { for (let i = 0; i < 3; i++) sum.addAssign(ray(i));
        // all three agree: well inside or outside the edge. Otherwise look closer
        THREE.TSL.If(sum.greaterThan(0.5).and(sum.lessThan(2.5)), () => { for (let i = 3; i < RAYS; i++) sum.addAssign(ray(i)); sum.divAssign(RAYS); }).Else(() => { sum.divAssign(3); }); }
        light.assign(float(1).sub(sum));
      });
      return light;
    })();
    this.csm = sun.shadow.shadowNode;
    sun.shadow.shadowNode = this.csm.mul(shade);

    this.build();
  }

  /** The barn as plain triangles. Moving doors and loose straw are left out. */
  still(group) {
    group.updateMatrixWorld(true);
    const back = group.matrixWorld.clone().invert(), pts = [], idx = [], v = new THREE.Vector3(), m = new THREE.Matrix4();
    let base = 0;
    group.traverse((o) => {
      if (!o.isMesh || !o.castShadow || /door|straw|hay|water|loose/i.test(`${o.name} ${o.parent?.name}`)) return;
      const p = o.geometry.getAttribute('position'), ix = o.geometry.index;
      m.multiplyMatrices(back, o.matrixWorld);
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); pts.push(v.x, v.y, v.z); }
      const n = ix ? ix.count : p.count;
      for (let i = 0; i < n; i += 3) {
        const t = [0, 1, 2].map((k) => (ix ? ix.getX(i + k) : i + k) + base), size = Math.max(...[0, 1, 2].map((c) => Math.max(...t.map((k) => pts[k * 3 + c])) - Math.min(...t.map((k) => pts[k * 3 + c]))));
        if (size > 0.35) idx.push(...t); // nails and splinters throw no light worth following
      }
      if (o.userData.version !== undefined) this.live = { mesh: o, base, seen: 0 }; // wood that can break
      base += p.count;
    });
    this.pts = new Float32Array(pts);
    return idx.length ? new Boxes(this.pts, new Uint32Array(idx)) : null;
  }

  pose() {
    const { now } = this;
    for (const { coat, n, from, rest, bi, bw, mats } of this.herds) {
      const { bones, boneInverses } = coat.skeleton;
      bones.forEach((b, i) => mats[i].multiplyMatrices(b.matrixWorld, boneInverses[i]));
      for (let i = 0; i < n; i++) {
        const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2], o = (from + i) * 3;
        let X = 0, Y = 0, Z = 0;
        for (let k = i * 4; k < i * 4 + 4; k++) {
          const w = bw[k];
          if (!w) continue;
          const e = mats[bi[k]].elements;
          X += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); Y += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); Z += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
        }
        now[o] = X; now[o + 1] = Y; now[o + 2] = Z;
      }
    }
  }

  build() {
    // Made once, big enough for this screen, and never made again: whatever was drawn with a buffer keeps hold of it, and
    // a frame that holds a thrown away buffer is not drawn at all. A smaller picture uses a corner of them.
    const now = this.renderer.getDrawingBufferSize(new THREE.Vector2()), sharp = this.renderer.getPixelRatio(), side = Math.max(screen.width, screen.height) * sharp;
    const room = this.room = new THREE.Vector2(Math.min(Math.max(now.x, side), 3840), Math.min(Math.max(now.y, side * 0.7), 2400)).multiplyScalar(0.5).ceil();
    const make = () => { const t = new THREE.RenderTarget(room.x, room.y, { type: THREE.HalfFloatType, depthBuffer: false }); t.texture.generateMipmaps = false; return t; };
    this.raw = make(); this.calm = make(); this.kept = make();
    this.seen = texture(this.kept.texture);
    this.part = uniform(new THREE.Vector2(1, 1)); this.edge = uniform(new THREE.Vector2(1, 1)); // how much of them is in use, and its last whole texel
    this.was = uniform(new THREE.Matrix4()); this.on = uniform(0);
    this.back = uniform(new THREE.Matrix4()); this.eye = uniform(new THREE.Vector3()); this.tick = uniform(0); this.size = uniform(new THREE.Vector2(4, 4)); this.keep = uniform(0);
    this.skylight = uniform(new THREE.Color()); this.sunlight = uniform(new THREE.Color());
    if (Bounce.registerNode) Bounce.registerNode(BounceNode); else this.renderer.library.addLight(BounceNode, Bounce);
    const light = new Bounce();
    light.user = { seen: this.seen, was: this.was, on: this.on, part: this.part, edge: this.edge };
    this.scene.add(light);
  }

  /** `depth`: the picture's depth texture node, once it exists. */
  passes(depth) {
    const { back, eye, tick, size, him, barn, barnAt, center, second } = this;
    const place = (at) => { const p = back.mul(vec4(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), depth.sample(at).r, 1)); return p.xyz.div(p.w); };
    const facing = (at, p, px) => { // the way the surface faces, from the nearer neighbor on each side
      const l = place(at.sub(vec2(px.x, 0))), r = place(at.add(vec2(px.x, 0))), u = place(at.sub(vec2(0, px.y))), d = place(at.add(vec2(0, px.y)));
      const x = select(length(p.sub(l)).lessThan(length(r.sub(p))), p.sub(l), r.sub(p)), y = select(length(p.sub(u)).lessThan(length(d.sub(p))), u.sub(p), p.sub(d));
      return normalize(x.cross(y));
    };
    const rand = (p, k) => fract(sin(dot(p.add(tick.mul(5.588238).add(k * 17.13)), vec2(12.9898, 78.233))).mul(43758.5453));
    const px = vec2(1, 1).div(size);

    const trace = new THREE.NodeMaterial();
    trace.fragmentNode = Fn(() => {
      const at = screenCoordinate.xy.div(size).toVar(), out = vec4(0, 0, 0, 1).toVar(), p = place(at).toVar(), far = length(p.sub(eye)).toVar();
      const nearHim = length(p.sub(center)).lessThan(4.6).or(length(p.sub(second)).lessThan(2.2)).toVar();
      const q = p.sub(barnAt).toVar(), nearBarn = barn ? abs(q.x).lessThan(12).and(q.z.greaterThan(-25)).and(q.z.lessThan(7)).and(q.y.lessThan(10)).toVar() : null;
      THREE.TSL.If(far.lessThan(60).and(nearBarn ? nearHim.or(nearBarn) : nearHim), () => {
        const n = facing(at, p, px).toVar(), cell = floor(at.mul(size)).toVar(), start = p.add(n.mul(float(0.012).add(far.mul(0.0012)))).toVar();
        const light = vec3(0).toVar(), shut = float(0).toVar();
        for (let k = 0; k < 2; k++) {
          const a = rand(cell, k * 2).mul(6.2831853), z = rand(cell, k * 2 + 1).mul(2).sub(1), r = sqrt(max(float(1).sub(z.mul(z)), 0));
          const d = normalize(n.mul(1.001).add(vec3(cos(a).mul(r), sin(a).mul(r), z))).toVar();
          const t = float(-1).toVar(), hn = vec3(0, 1, 0).toVar(), skin = vec3(0).toVar(), reach = float(3.4).toVar();
          THREE.TSL.If(nearHim, () => {
            const h = follow({ box: texture(him.box), tri: texture(him.tri), o: start, d, far: float(3.4), any: float(0) }).toVar();
            THREE.TSL.If(h.w.greaterThan(0), () => { t.assign(h.w); hn.assign(h.xyz); skin.assign(select(length(start.add(d.mul(h.w)).sub(second)).lessThan(0.75), vec3(0.36, 0.145, 0.045), vec3(0.50, 0.26, 0.085))); });
          });
          if (barn) THREE.TSL.If(nearBarn, () => {
            const h = follow({ box: texture(barn.box), tri: texture(barn.tri), o: start.sub(barnAt), d, far: select(t.greaterThan(0), t, float(7)), any: float(0) }).toVar();
            THREE.TSL.If(h.w.greaterThan(0), () => { t.assign(h.w); hn.assign(h.xyz); reach.assign(7); skin.assign(select(abs(q.x).lessThan(6.6).and(q.z.lessThan(0)), vec3(0.21, 0.12, 0.07), vec3(0.24, 0.07, 0.045))); });
          });
          THREE.TSL.If(t.greaterThan(0), () => {
            const lit = max(dot(hn, share.sun), 0).toVar(), spot = start.add(d.mul(t)).add(hn.mul(0.02)).toVar();
            THREE.TSL.If(lit.greaterThan(0.01), () => { // does the sun reach the place this ray met?
              lit.mulAssign(select(follow({ box: texture(him.box), tri: texture(him.tri), o: spot, d: share.sun, far: float(6), any: float(1) }).w.greaterThan(0), float(0), float(1)));
              if (barn) THREE.TSL.If(nearBarn, () => { lit.mulAssign(select(follow({ box: texture(barn.box), tri: texture(barn.tri), o: spot.sub(barnAt), d: share.sun, far: float(26), any: float(1) }).w.greaterThan(0), float(0), float(1))); });
            });
            light.addAssign(skin.mul(this.sunlight.mul(lit).add(this.skylight.mul(0.4))));
            shut.addAssign(float(1).sub(smoothstep(0.35, 1, t.div(reach)).mul(0.8)));
          });
        }
        out.assign(vec4(min(light.mul(0.5), vec3(4)), float(1).sub(shut.mul(0.5))));
      });
      return out;
    })();

    const rawAt = texture(this.raw.texture), { seen, was, keep, part, edge } = this;
    const calm = new THREE.NodeMaterial();
    calm.fragmentNode = Fn(() => {
      const at = screenCoordinate.xy.div(size).toVar(), p = place(at).toVar(), far = length(p.sub(eye)).toVar();
      const n = facing(at, p, px).toVar(), sum = vec4(0).toVar(), all = float(0).toVar(), lo = vec4(9).toVar(), hi = vec4(0).toVar();
      THREE.TSL.If(far.greaterThan(70), () => { sum.assign(vec4(0, 0, 0, 1)); all.assign(1); }).Else(() => {
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const o = at.add(px.mul(vec2(x * 2, y * 2))), v = rawAt.sample(min(o.mul(part), edge)).toVar(), away = abs(dot(place(o).sub(p), n));
          const w = exp(away.negate().div(far.mul(0.006).add(0.02))).mul(Math.exp(-(x * x + y * y) / 5)).add(1e-4);
          sum.addAssign(v.mul(w)); all.addAssign(w);
          lo.assign(min(lo, v)); hi.assign(max(hi, v));
        }
      });
      const fresh = sum.div(all).toVar(), c = was.mul(vec4(p, 1)).toVar(), old = vec2(c.x.div(c.w).mul(0.5).add(0.5), float(0.5).sub(c.y.div(c.w).mul(0.5))).toVar();
      const inside = old.x.greaterThan(0).and(old.x.lessThan(1)).and(old.y.greaterThan(0)).and(old.y.lessThan(1));
      const before = clamp(seen.sample(min(old.mul(part), edge)), mix(fresh, lo, 0.6), mix(fresh, hi, 0.6));
      return mix(fresh, before, select(inside, keep, float(0)));
    })();
    this.quads = [new THREE.QuadMesh(trace), new THREE.QuadMesh(calm)];
  }

  /** Before the picture: their triangles where they are now. */
  update() {
    const l = this.live;
    if (l && l.seen !== l.mesh.userData.version) { // a fence has broken: its triangles are gone from the rays too
      l.seen = l.mesh.userData.version; this.lost = true;
      this.pts.set(l.mesh.geometry.attributes.position.array, l.base * 3); this.barn.fit(this.pts);
    }
    this.pose();
    this.him.fit(this.now);
    for (const t of this.touches) this.renderer.compute(t);
    const B = this.him.box.image.data;
    this.him.nodes[0].kids.forEach((k, i) => (i ? this.second : this.center).value.set((B[k * 8] + B[k * 8 + 4]) / 2, (B[k * 8 + 1] + B[k * 8 + 5]) / 2, (B[k * 8 + 2] + B[k * 8 + 6]) / 2));
    const s = this.sky.sun, f = this.sky.fill;
    this.sunlight.value.copy(s.color).multiplyScalar(s.intensity);
    this.skylight.value.copy(f.color).multiplyScalar(f.intensity);
  }

  /** After the picture: follow the rays from what it shows, for the next one to use. */
  after(depth) {
    const { renderer, camera } = this;
    if (!this.quads) this.passes(depth);
    const size = this.size.value, { room } = this, x = size.x, y = size.y;
    renderer.getDrawingBufferSize(size).multiplyScalar(0.5).floor().min(room);
    if (size.x !== x || size.y !== y) {
      for (const t of [this.raw, this.calm]) { t.viewport.set(0, 0, size.x, size.y); t.scissor.set(0, 0, size.x, size.y); }
      this.part.value.copy(size).divide(room); this.edge.value.copy(size).subScalar(0.5).divide(room);
      this.corner.max.copy(size); this.lost = true;
    }
    this.back.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    this.eye.value.copy(camera.position);
    this.tick.value = (this.tick.value + 1) % 64;
    this.keep.value = this.lost ? 0 : 0.9;
    this.lost = false;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.raw); this.quads[0].render(renderer);
    renderer.setRenderTarget(this.calm); this.quads[1].render(renderer);
    renderer.setRenderTarget(old);
    renderer.copyTextureToTexture(this.calm.texture, this.kept.texture, this.corner);
    this.was.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.on.value = 1;
  }
}
