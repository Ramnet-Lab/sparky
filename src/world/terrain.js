/** The land: a quadtree of tiles around the horse, fine underfoot and doubling out to the far ridges. */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, clamp, dFdx, dFdy, float, floor, fract, length, max, mix, modelWorldMatrix, normalGeometry,
  normalize, positionGeometry, positionLocal, positionView, positionWorld, sin, smoothstep, specularColor, specularColorBlended, specularF90,
  sqrt, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { onShift, origin, pasture, share, worldXZ } from './space.js';

// quads per tile side, horizon in meters
const PRESETS = { low: { n: 32, far: 6000 }, medium: { n: 48, far: 9000 }, high: { n: 64, far: 9000 } };
const LEAF = 32, LEVELS = 9, ROOT = LEAF * 2 ** (LEVELS - 1);
const SPLIT = 1.1; // a tile splits when the horse is nearer than this many of its own widths

// average linear color of each texture, so they add detail while the palette stays ours
const MEAN = { thatch: [0.41, 0.3, 0.19], dirt: [0.29, 0.155, 0.073], rock: [0.23, 0.145, 0.08] };

/** Soil and grass have no sheen. Without this the low sun glazes every distant slope white. */
class GroundMaterial extends THREE.MeshStandardNodeMaterial {
  setupSpecular() {
    specularColor.assign(vec3(0));
    specularColorBlended.assign(vec3(0));
    specularF90.assign(0);
  }
}

export class Terrain {
  constructor({ scene, quality = 'medium' }) {
    this.scene = scene;
    this.quality = PRESETS[quality] ? quality : 'medium';
    const { n, far } = PRESETS[this.quality];
    this.n = n;
    this.far = far;
    this.roots = new Map();
    this.tiles = []; // every mesh ever made, shown or spare
    this.spare = [];
    this.buffers = []; // arrays to hand back to the workers
    this.wanted = [];
    this.arrived = [];
    this.jobs = new Map();
    this.waiting = [];
    this.focus = new THREE.Vector2(0, 0); // world meters
    this.last = new THREE.Vector2(1e9, 1e9);
    this.dirty = true;
    this.nextId = 0;
    this.eye = uniform(new THREE.Vector2());
    this.index = makeIndex(n);
    this.textures = [];
    this.loaded = [];
    this.material = this.makeMaterial();
    this.workers = [0, 1].map(() => {
      const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
      w.busy = 0;
      w.onerror = (e) => console.error('terrain worker', e.message);
      w.onmessage = (e) => this.receive(w, e.data);
      return w;
    });
    this.workers[0].postMessage({ canopy: true });
    onShift((dx, dz) => {
      for (const m of this.tiles) { m.position.x += dx; m.position.z += dz; m.updateMatrix(); m.updateMatrixWorld(); }
      this.eye.value.x += dx;
      this.eye.value.y += dz;
    });
  }

  load(name, color) {
    let done;
    this.loaded.push(new Promise((ok, fail) => { done = [ok, fail]; }));
    const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}world/terrain/${name}.webp`, done[0], undefined, done[1]);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = this.quality === 'low' ? 2 : 8;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(t);
    return t;
  }

  makeMaterial() {
    const low = this.quality === 'low';
    const thatch = this.load('thatch', true), dirt = this.load('dirt', true), rock = this.load('rock', true);
    const thatchN = low ? null : this.load('thatch_n'), dirtN = low ? null : this.load('dirt_n');
    const canopy = new THREE.DataTexture(new Uint8Array(256 * 256 * 4), 256, 256);
    canopy.wrapS = canopy.wrapT = THREE.RepeatWrapping;
    canopy.magFilter = THREE.LinearFilter;
    canopy.minFilter = THREE.LinearMipmapLinearFilter;
    canopy.generateMipmaps = true;
    this.canopy = canopy;
    this.textures.push(canopy);
    this.loaded.push(new Promise((ok) => { this.canopyReady = ok; }));

    const m = new GroundMaterial({ roughness: 1, metalness: 0 });

    // Vertex: slide toward the coarser tile's shape before swapping to it, so detail never pops.
    const morph = attribute('morph', 'vec4'), soil2 = attribute('soil', 'vec2');
    const at = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz;
    const slide = clamp(length(at.sub(this.eye)).div(morph.w).sub(0.72).div(0.28), 0, 1);
    m.positionNode = positionLocal.add(vec3(0, morph.x.mul(slide), 0));
    const coarse = vec3(morph.y, sqrt(max(float(1).sub(morph.y.mul(morph.y)).sub(morph.z.mul(morph.z)), 0)), morph.z);
    const N = normalize(varying(mix(normalGeometry, coarse, slide)));
    const soil = varying(mix(soil2.x, soil2.y, slide));
    const wood = varying(attribute('wood', 'float'));

    const xz = worldXZ(), dist = length(positionView);
    const noise = (scale, turn = 0) => texture(canopy, xz.div(scale).add(turn));
    const big = noise(1370, 0.37).a, mid = noise(190).a, small = noise(23, 0.61).a;

    // Two shifted copies of a texture, swapped about by slow noise, so no repeat can be found.
    const pick = noise(31, 0.13).a.mul(7);
    const offset = (i) => sin(vec2(3, 7).mul(i)).mul(4.1);
    const oa = offset(floor(pick)), ob = offset(floor(pick).add(1)), swap = smoothstep(0.25, 0.75, fract(pick));
    const untiled = (map, size) => {
      const uv = xz.div(size), gx = dFdx(uv), gy = dFdy(uv);
      return mix(texture(map, uv.add(oa)).grad(gx, gy), texture(map, uv.add(ob)).grad(gx, gy), swap);
    };

    const near = smoothstep(125, 22, dist); // 1 where blades and pebbles can be told apart
    const thatchTex = untiled(thatch, 2.2).rgb.div(vec3(...MEAN.thatch));
    const dirtTex = untiled(dirt, 2.7).rgb.div(vec3(...MEAN.dirt));

    // Pasture: dark litter under the standing grass, turning into the grass's own color with distance.
    const field = pasture(xz);
    // dead straw shows as pale flecks in the dark litter
    const straw = smoothstep(1.12, 1.55, thatchTex.g);
    const under = mix(field.mul(0.68), vec3(0.092, 0.070, 0.030), smoothstep(0.35, 0.75, small).mul(0.5).add(0.08))
      .mul(thatchTex.mul(thatchTex).mul(0.6).add(0.35)).add(vec3(0.085, 0.062, 0.022).mul(straw));
    const clumps = small.sub(0.5).mul(0.45).add(noise(6.7).a.sub(0.5).mul(0.3).mul(smoothstep(260, 60, dist))).add(mid.sub(0.5).mul(0.5)).add(1);
    const dry = mix(vec3(1), vec3(1.35, 1.12, 0.80), smoothstep(0.55, 0.85, big));
    // darker weed and brush patches, so a meadow never reads as smooth paint
    const weeds = smoothstep(0.62, 0.85, noise(19, 0.83).a).mul(smoothstep(0.35, 0.65, mid));
    const meadow = field.mul(clumps).mul(dry).mul(mix(vec3(1), vec3(0.55, 0.66, 0.50), weeds)).mul(mix(vec3(1), thatchTex.mul(0.5).add(0.5), smoothstep(220, 60, dist)));
    // standing grass is paler than the pasture color under it, straw most of all; match it where the blades stop
    const gold = clamp(field.r.sub(0.105).div(0.195), 0, 1);
    const tips = mix(vec3(1.2, 1.2, 1.1), vec3(1.72, 1.6, 1.3), gold);
    const carried = mix(tips, vec3(1.1), smoothstep(400, 2000, dist));
    let col = mix(meadow.mul(carried), under.mul(mid.mul(0.35).add(0.82)), near);

    // Far trees: a crown map thinned by woods(), with scattered singles where it is nearly open.
    const crownA = noise(230), crownB = noise(157, 0.29);
    const crown = max(crownA.r, crownB.r.mul(0.9));
    const thick = wood.add(mid.sub(0.5).mul(0.8)).add(small.sub(0.5).mul(0.55));
    const distant = smoothstep(130, 330, dist);
    // thick woods close over; thinner ground keeps only the biggest crowns, so groves fray into single trees
    const stand = smoothstep(0.05, 0.62, thick).add(smoothstep(0.66, 0.86, mid).mul(smoothstep(0.45, 0.7, small)).mul(0.5));
    const soft = smoothstep(300, 2500, dist).mul(0.25).add(0.1);
    const cover = smoothstep(soft.negate(), soft, crown.mul(0.9).add(stand).sub(0.98)).mul(distant);
    const leaves = mix(vec3(0.014, 0.026, 0.007), vec3(0.070, 0.078, 0.016), smoothstep(0.3, 0.75, small.add(big).mul(0.5))).mul(crown.mul(1.3).add(0.3));
    // the low sun lights one side of each crown and throws long shade from it
    const toSun = normalize(share.sun.xz);
    const facing = crownA.gb.sub(0.5).add(crownB.gb.sub(0.5)).dot(toSun).mul(-1.6).add(1).clamp(0.45, 1.9);
    const shadeAt = (d) => {
      const p = toSun.mul(d);
      const c = max(texture(canopy, xz.add(p).div(230)).r, texture(canopy, xz.add(p).div(157).add(0.29)).r.mul(0.9));
      return smoothstep(-0.1, 0.12, c.mul(0.9).add(stand).sub(0.98));
    };
    const cast = max(shadeAt(7), shadeAt(15).mul(0.8)).mul(distant).mul(float(1).sub(cover));
    col = col.mul(mix(vec3(1), vec3(0.42, 0.45, 0.52), cast));
    // stands of different height and kind, which still shows where single crowns have blurred away
    const patchy = noise(173, 0.67).a.sub(0.5).mul(1.1).add(noise(520, 0.21).a.sub(0.5).mul(0.6)).add(1);
    col = mix(col, leaves.mul(facing).mul(patchy), cover);
    // under the near trees: shade-killed grass and leaf litter
    col = col.mul(mix(vec3(1), vec3(0.62, 0.58, 0.55), smoothstep(0.2, 0.7, wood).mul(float(1).sub(distant))));

    // Barn yard and track: pale packed dirt with small stones, ragged where grass creeps in.
    const wet = smoothstep(1.05, 1.75, soil.add(small.sub(0.5).mul(0.3)));
    const worn = clamp(soil, 0, 1).add(noise(9, 0.71).a.sub(0.5).mul(0.55)).add(thatchTex.g.sub(1).mul(0.16));
    // the track keeps a grassy crown between two ruts; same bend as bare() in height.js
    const bend = sin(xz.y.div(55)).mul(9).mul(smoothstep(20, 90, xz.y));
    const hump = smoothstep(0.55, 0.15, abs(xz.x.sub(bend)).add(small.sub(0.5).mul(0.5))).mul(smoothstep(16, 30, xz.y));
    const bareness = smoothstep(0.22, 0.6, worn).mul(float(1).sub(hump.mul(0.75)));
    const dust = mix(vec3(0.245, 0.165, 0.092), vec3(0.355, 0.255, 0.148), smoothstep(0.25, 0.75, mid.add(small).mul(0.5)));
    // trampled: darker churned patches between hard pale crust
    const churn = smoothstep(0.38, 0.68, noise(11, 0.19).a.add(noise(2.9, 0.47).a.sub(0.5).mul(0.6)));
    col = mix(col, dust.mul(max(dirtTex.mul(1.35).sub(0.35), vec3(0.25))).mul(mix(1, 0.72, churn)), bareness);
    col = mix(col, vec3(0.062, 0.043, 0.026).mul(dirtTex.mul(0.7).add(0.3)), wet); // dark mud where the pond laps

    // Rock only where the far ridges are steepest.
    const steep = float(1).sub(N.y).add(mid.sub(0.5).mul(0.07)).add(small.sub(0.5).mul(0.03));
    const rocky = smoothstep(0.105, 0.150, steep).mul(smoothstep(700, 1500, length(xz)));
    const side = vec2(xz.x.mul(abs(N.z)).add(xz.y.mul(abs(N.x))), positionWorld.y.mul(2.5)).div(46);
    const stone = mix(texture(rock, xz.div(53)).rgb, texture(rock, side).rgb, 0.6).div(vec3(...MEAN.rock));
    // limestone ledges: pale beds and shadowed breaks that follow the contour
    const bed = positionWorld.y.div(7).add(mid.mul(2.5)).add(small);
    const ledge = smoothstep(0.55, 0.95, fract(bed)).mul(smoothstep(0.35, 0.6, noise(83, 0.4).a));
    const limestone = mix(vec3(0.175, 0.128, 0.076), vec3(0.265, 0.205, 0.125), smoothstep(0.3, 0.7, small)).mul(max(stone.mul(1.3).sub(0.3), vec3(0.3))).mul(float(1).sub(ledge.mul(0.55)));
    col = mix(col, limestone, rocky.mul(float(1).sub(cover.mul(0.85))));
    m.colorNode = vec4(col, 1);

    // Normal: texture bumps up close, crown domes far off, and grass leaning into the low sun.
    let bumps = vec2(0, 0);
    if (!low) {
      const t = untiled(thatchN, 2.2).xy.mul(2).sub(1), d = untiled(dirtN, 2.7).xy.mul(2).sub(1);
      // hoof marks and ruts in the worn ground
      const pocks = noise(3.7, 0.31).gb.sub(0.5).mul(-0.9).mul(churn);
      bumps = mix(t.mul(1.3), d.mul(1.8).add(pocks), bareness).mul(smoothstep(70, 8, dist));
    }
    const domes = crownA.gb.sub(0.5).add(crownB.gb.sub(0.5)).mul(cover).mul(-1.15);
    const lumps = noise(47, 0.5).gb.sub(0.5).mul(-0.35).mul(smoothstep(30, 120, dist)).mul(float(1).sub(cover));
    // blades stand upright, so a low sun lights a meadow more than it would bare flat ground
    const lean = normalize(share.sun.xz).mul(0.34).mul(float(1).sub(near.mul(0.35))).mul(float(1).sub(bareness)).mul(float(1).sub(rocky));
    const tilt = bumps.add(domes).add(lumps).add(lean);
    const world = normalize(N.add(vec3(tilt.x, 0, tilt.y)));
    m.normalNode = normalize(cameraViewMatrix.mul(vec4(world, 0)).xyz);
    return m;
  }

  /** Resolves when everything around that scene point has its mesh. */
  ready(x, z) {
    this.focus.set(x + origin.x, z + origin.z);
    this.eye.value.set(x, z);
    const built = new Promise((ok) => this.waiting.push(ok));
    this.select();
    this.pump();
    this.settle();
    return Promise.all([built, ...this.loaded]).then(() => {});
  }

  update(x, z) {
    this.eye.value.set(x, z);
    this.focus.set(x + origin.x, z + origin.z);
    // one upload a frame, so no frame pays for many tiles
    if (this.arrived.length) this.install(this.arrived.shift());
    if (this.dirty || this.focus.distanceToSquared(this.last) > 1) this.select();
    this.pump();
  }

  /** Chooses which tiles to show. A tile stays until all that replaces it is ready. */
  select() {
    this.dirty = false;
    this.last.copy(this.focus);
    this.wanted.length = 0;
    for (const m of this.tiles) m.visible = false;
    const { x, y } = this.focus, f = this.far;
    const x0 = Math.floor((x - f) / ROOT), x1 = Math.floor((x + f) / ROOT), z0 = Math.floor((y - f) / ROOT), z1 = Math.floor((y + f) / ROOT);
    for (const [key, r] of this.roots) {
      if (r.x / ROOT >= x0 && r.x / ROOT <= x1 && r.z / ROOT >= z0 && r.z / ROOT <= z1) continue;
      r.dead = true;
      this.release(r);
      this.roots.delete(key);
    }
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const key = i * 100003 + j;
      let r = this.roots.get(key);
      if (!r) this.roots.set(key, (r = node(i * ROOT, j * ROOT, ROOT, LEVELS - 1)));
      this.visit(r);
    }
    this.wanted.sort(byUrgency);
  }

  distance(t) {
    const { x, y } = this.focus;
    return Math.hypot(Math.max(t.x - x, 0, x - t.x - t.size), Math.max(t.z - y, 0, y - t.z - t.size));
  }

  covered(t) {
    return !!t.mesh || this.distance(t) > this.far || (!!t.kids && t.kids.every((k) => this.covered(k)));
  }

  request(t, d) {
    if (t.mesh || t.job) return;
    t.urgency = d / t.size;
    this.wanted.push(t);
  }

  visit(t) {
    const d = this.distance(t);
    if (d > this.far) return this.release(t);
    const reach = SPLIT * t.size, split = t.level > 0 && d < reach;
    // children are built a little early
    const soon = t.level > 0 && d < reach * 1.15;
    if (soon) {
      t.kids ??= [0, 1, 2, 3].map((i) => node(t.x + (i & 1) * t.size / 2, t.z + (i >> 1) * t.size / 2, t.size / 2, t.level - 1));
      for (const k of t.kids) { const dk = this.distance(k); if (dk <= this.far && !this.covered(k)) this.request(k, dk); }
    }
    const whole = !!t.kids && t.kids.every((k) => this.covered(k));
    if (split) {
      if (whole) {
        for (const k of t.kids) this.visit(k);
        // hold the parent only near the edge, where it is about to be needed again
        if (d < reach * 0.8) this.drop(t); else this.request(t, d);
      } else if (t.mesh) t.mesh.visible = true;
      else { this.request(t, d); if (t.kids) for (const k of t.kids) this.visit(k); }
      return;
    }
    if (t.mesh) {
      t.mesh.visible = true;
      if (t.kids && !soon) { for (const k of t.kids) this.release(k); t.kids = null; }
      return;
    }
    this.request(t, d);
    if (whole) for (const k of t.kids) this.visit(k);
  }

  drop(t) {
    if (!t.mesh) return;
    t.mesh.visible = false;
    this.spare.push(t.mesh);
    t.mesh = null;
  }

  /** Gives back a node's mesh and forgets everything below it. */
  release(t) {
    this.drop(t);
    if (!t.kids) return;
    for (const k of t.kids) { k.dead = true; this.release(k); }
    t.kids = null;
  }

  pump() {
    let next = 0;
    for (const w of this.workers) {
      while (w.busy < 2 && next < this.wanted.length) {
        const t = this.wanted[next++];
        if (t.mesh || t.job || t.dead) continue;
        const id = ++this.nextId, buffers = this.buffers.pop();
        t.job = id;
        this.jobs.set(id, t);
        w.busy++;
        w.postMessage({ id, x: t.x, z: t.z, size: t.size, n: this.n, buffers }, buffers ? Object.values(buffers).map((a) => a.buffer) : []);
      }
    }
    if (next) this.wanted.splice(0, next);
  }

  receive(worker, data) {
    if (data.map) {
      this.canopy.image.data = data.map;
      this.canopy.needsUpdate = true;
      this.canopyReady();
      return;
    }
    worker.busy--;
    this.arrived.push(data);
    if (this.waiting.length) {
      while (this.arrived.length) this.install(this.arrived.shift());
      this.select();
    }
    this.pump();
    this.settle();
  }

  settle() {
    if (!this.waiting.length || this.jobs.size || this.wanted.length || this.arrived.length) return;
    for (const ok of this.waiting.splice(0)) ok();
  }

  install({ id, buffers, lo, hi }) {
    const t = this.jobs.get(id);
    this.jobs.delete(id);
    this.buffers.push(buffers);
    if (!t) return;
    t.job = 0;
    if (t.dead) return;
    const mesh = this.spare.pop() ?? this.makeTile(), g = mesh.geometry;
    for (const name in buffers) {
      const a = g.attributes[name];
      a.array.set(buffers[name]);
      a.needsUpdate = true;
    }
    // the last entry of each morph is the distance at which it has fully become its parent
    const end = t.level < LEVELS - 1 ? 2 * SPLIT * t.size : 1e9, M = g.attributes.morph.array;
    for (let i = 3; i < M.length; i += 4) M[i] = end;
    const half = t.size / 2;
    g.boundingBox.min.set(0, lo, 0);
    g.boundingBox.max.set(t.size, hi, t.size);
    g.boundingSphere.center.set(half, (lo + hi) / 2, half);
    g.boundingSphere.radius = Math.hypot(half, (hi - lo) / 2, half);
    mesh.position.set(t.x - origin.x, 0, t.z - origin.z);
    mesh.updateMatrix();
    mesh.updateMatrixWorld();
    mesh.visible = false;
    t.mesh = mesh;
    this.dirty = true;
  }

  makeTile() {
    const count = (this.n + 1) * (this.n + 1) + 4 * (this.n + 1), g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['morph', 4], ['soil', 2], ['wood', 1]]) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size));
    }
    g.setIndex(this.index);
    g.boundingBox = new THREE.Box3();
    g.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.name = 'terrain';
    this.tiles.push(mesh);
    this.scene.add(mesh);
    return mesh;
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    for (const m of this.tiles) { this.scene.remove(m); m.geometry.dispose(); }
    for (const t of this.textures) t.dispose();
    this.material.dispose();
    this.tiles.length = this.spare.length = this.wanted.length = this.arrived.length = 0;
    this.roots.clear();
    this.jobs.clear();
  }
}

const node = (x, z, size, level) => ({ x, z, size, level, kids: null, mesh: null, job: 0, urgency: 0, dead: false });
const byUrgency = (a, b) => a.urgency - b.urgency || b.size - a.size;

/** One triangle list serves every tile: the grid, then a skirt along each edge. */
function makeIndex(n) {
  const row = n + 1, out = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * row + i, b = a + row, c = b + 1, d = a + 1;
    out.push(a, b, c, a, c, d);
  }
  for (let e = 0; e < 4; e++) for (let t = 0; t < n; t++) {
    const top = (k) => (e === 0 ? k : e === 1 ? n * row + k : e === 2 ? k * row : k * row + n);
    const a = top(t), b = top(t + 1), c = row * row + e * row + t, d = c + 1;
    if (e === 1 || e === 2) out.push(a, c, b, b, c, d); else out.push(a, b, c, b, d, c);
  }
  return new THREE.BufferAttribute(new Uint16Array(out), 1);
}
