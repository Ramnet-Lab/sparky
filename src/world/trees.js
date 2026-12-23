/** The trees of the country: where each one stands, which level of detail it wears, and what he cannot walk through. */
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { bare, height, noise, normal, pond, random, shore, woods } from './height.js';
import { onShift, origin } from './space.js';
import { grow, SPECIES } from './tree-grow.js';
import { bake, makeFar, makeNear } from './tree-look.js';

const CELL = 10, SIDE = 12, TILE = CELL * SIDE, PER = SIDE * SIDE, FIELDS = 6; // a tree is: world x, y, world z, individual, turn, size
const LEVELS = {
  low: { near: 26, mid: 85, far: 450, thin: 0.45, photo: 128, nearMax: 28, midMax: 160 },
  medium: { near: 42, mid: 125, far: 700, thin: 0.2, photo: 160, nearMax: 56, midMax: 320 },
  high: { near: 52, mid: 145, far: 700, thin: 0, photo: 192, nearMax: 80, midMax: 420 },
};
const BANDS = { low: [1, 1.5], medium: [1, 1.5], high: [6, 14] }; // meters over which one kind of tree gives way to the next; short where nothing smooths the grain of the change
// multiplied over the photographs: live oak deep olive, elm and post oak warmer, cedar nearly black green
const TINTS = {
  liveoak: { leaf: [0.34, 0.39, 0.34], bark: [0.66, 0.58, 0.5] },
  cedarelm: { leaf: [0.68, 0.68, 0.46], bark: [0.7, 0.62, 0.53] },
  postoak: { leaf: [0.5, 0.54, 0.38], bark: [0.66, 0.57, 0.49] },
  redcedar: { leaf: [0.34, 0.29, 0.28], bark: [0.8, 0.52, 0.38] },
  brush: { leaf: [0.4, 0.4, 0.3], bark: [0.5, 0.42, 0.35] },
};
const GROUPS = { oak: [0, 1, 2], elm: [3, 4], cedar: [5, 6], brush: [7, 8] };
const STEEP = Math.cos((30 * Math.PI) / 180);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const key = (tx, tz) => (tx + 32768) * 65536 + (tz + 32768);

export class Trees {
  constructor({ scene, renderer, quality = 'medium' }) {
    this.scene = scene;
    this.renderer = renderer;
    this.level = LEVELS[quality] ?? LEVELS.medium;
    [this.nearBand, this.midBand] = BANDS[quality] ?? BANDS.medium;
    this.group = new THREE.Group();
    this.group.name = 'trees';
    this.tiles = new Map();
    this.free = [];
    this.queue = [];
    this.center = null;
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.look = new THREE.Vector3();
    this.was = new THREE.Vector3();
    this.hits = [];
    this.variants = [];
    this.dirty = true;
    this.ready = false;
    onShift((dx, dz) => this.shift(dx, dz));
  }

  async load() {
    const L = this.level, base = import.meta.env.BASE_URL + 'world/trees/', loader = new THREE.TextureLoader();
    const [leaves, bark] = await Promise.all(['leaves.webp', 'bark.webp'].map((f) => loader.loadAsync(base + f)));
    for (const t of [leaves, bark]) { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4; }
    bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
    this.maps = { leaves, bark };

    const materials = [];
    for (let i = 0; i < SPECIES.length; i++) {
      const s = SPECIES[i], built = grow(s, L.thin), raw = TINTS[s.name];
      const tint = { leaf: new THREE.Color(...raw.leaf), bark: new THREE.Color(...raw.bark) };
      const v = { spec: s, tint, half: 0, top: 0, bottom: 0 };
      // the photograph has to hold the whole tree from every side
      const p = built.near.position;
      for (let k = 0; k < p.length; k += 3) { v.half = Math.max(v.half, Math.hypot(p[k], p[k + 2])); v.top = Math.max(v.top, p[k + 1]); }
      v.bottom = -0.1;
      v.geometry = geometry(built.near);
      v.near = this.instanced(built.near, L.nearMax, tint);
      v.mid = this.instanced(built.mid, L.midMax, tint);
      v.triangles = [built.near.index.length / 3, built.mid.index.length / 3];
      this.variants.push(v);
      materials.push(v.near, v.mid);
      await new Promise((ok) => setTimeout(ok, 0));
    }

    await this.renderer.init?.();
    this.sheets = await bake(this.renderer, this.variants, this.maps, L.photo);

    // every tile has its own run of far cards, so recycling one tile touches only its run
    const span = L.far + TILE * 1.6;
    this.slots = Math.ceil((Math.PI * span * span) / (TILE * TILE)) + 8;
    const count = this.slots * PER;
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage);
    for (let i = this.slots - 1; i >= 0; i--) this.free.push({ tx: 0, tz: 0, slot: i, n: 0, data: new Float64Array(PER * FIELDS) });
    this.range = { mid: uniform(L.mid), band: uniform(this.midBand), far: uniform(L.far) };
    const card = new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0);
    this.far = new THREE.InstancedMesh(card, makeFar(this.sheets, this.variants, this.at, this.info, this.range), count);
    this.far.frustumCulled = false;
    this.far.count = 0;
    this.group.add(this.far);
    this.scene.add(this.group);
    this.ready = true;
    this.warm = 3;
    this.populate(origin.x, origin.z);
  }

  /** One instanced mesh for one individual at one level of detail. */
  instanced(built, max, tint) {
    const g = geometry(built);
    const cut = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.InstancedMesh(g, makeNear(this.maps, tint, cut), max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    // one instance stays until the first frame so the shader is compiled during loading
    mesh.count = 1;
    mesh.userData = { cut, max };
    this.group.add(mesh);
    return mesh;
  }

  /** Grows every tile in reach at once; only for loading. */
  populate(wx, wz) {
    this.want(wx, wz);
    while (this.queue.length) this.nextTile();
    this.dirty = true;
  }

  /** Frees tiles left far behind and lines up the missing ones, nearest first. */
  want(wx, wz) {
    const cx = Math.floor(wx / TILE), cz = Math.floor(wz / TILE);
    this.center = key(cx, cz);
    const reach = this.level.far + TILE * 0.75, drop = this.level.far + TILE * 1.5, n = Math.ceil(reach / TILE);
    for (const [k, t] of this.tiles) {
      if (Math.hypot((t.tx + 0.5) * TILE - wx, (t.tz + 0.5) * TILE - wz) <= drop) continue;
      this.tiles.delete(k);
      this.clear(t);
      this.free.push(t);
    }
    this.queue.length = 0;
    for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
      const tx = cx + dx, tz = cz + dz, d = Math.hypot((tx + 0.5) * TILE - wx, (tz + 0.5) * TILE - wz);
      if (d <= reach && !this.tiles.has(key(tx, tz))) this.queue.push({ tx, tz, d });
    }
    this.queue.sort((a, b) => b.d - a.d); // taken from the end
  }

  clear(t) {
    this.at.array.fill(0, t.slot * PER * 4, (t.slot + 1) * PER * 4);
    this.at.addUpdateRange(t.slot * PER * 4, PER * 4);
    this.at.needsUpdate = true;
    t.n = 0;
  }

  /** Plants the next tile in line. */
  nextTile() {
    const q = this.queue.pop(), t = this.free.pop();
    if (!q || !t) return;
    t.tx = q.tx; t.tz = q.tz; t.n = 0;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) this.plant(t, q.tx * SIDE + i, q.tz * SIDE + j);
    this.tiles.set(key(t.tx, t.tz), t);
    this.cards(t);
  }

  /** What grows in one cell, if anything. The same cell always answers the same. */
  plant(t, i, j) {
    const x = (i + 0.12 + 0.76 * random(i, j, 1)) * CELL, z = (j + 0.12 + 0.76 * random(i, j, 2)) * CELL;
    const barn = Math.hypot(x, z - 10);
    if (barn < 34 || bare(x, z) > 0.02 || (z > 0 && z < 260 && Math.abs(x - 9 * Math.sin(z / 55)) < 8)) return;
    const wet = pond(x, z);
    if (wet && shore(wet, x, z) < 1.45) return;
    const w = woods(x, z), r = random(i, j, 3), pick = random(i, j, 4);
    let kind = null, size = 0.74 + 0.44 * random(i, j, 5);
    if (r < smooth(0.04, 0.75, w) * 0.78) {
      const patch = noise(x / 130 + 5.2, z / 130 - 9.1) + (random(i, j, 6) - 0.5) * 0.55;
      kind = patch < -0.22 ? GROUPS.cedar : patch > 0.24 ? GROUPS.elm : GROUPS.oak;
      if (kind !== GROUPS.cedar) size = 0.9 + 0.28 * random(i, j, 5); // tall enough to stand under
    } else if (r > 0.995 && barn > 48) { // the lone oaks of open pasture, grown full
      kind = GROUPS.oak; size = 0.95 + 0.3 * random(i, j, 5);
    } else if (r > 0.99 - 0.22 * Math.min(1, w * 5)) {
      kind = GROUPS.brush;
    }
    if (!kind || normal(x, z, 1)[1] < STEEP) return;
    const v = kind[Math.floor(pick * kind.length)], reach = this.variants[v].spec.trunk * size * 1.8;
    const y = Math.min(height(x, z), height(x + reach, z), height(x - reach, z), height(x, z + reach), height(x, z - reach)) - 0.06 * size;
    const d = t.data, o = t.n++ * FIELDS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = v; d[o + 4] = random(i, j, 7) * Math.PI * 2; d[o + 5] = size;
  }

  cards(t) {
    const A = this.at.array, B = this.info.array, d = t.data, first = t.slot * PER;
    A.fill(0, first * 4, (first + PER) * 4);
    for (let i = 0; i < t.n; i++) {
      const o = i * FIELDS, k = first + i;
      A[k * 4] = d[o] - origin.x; A[k * 4 + 1] = d[o + 1]; A[k * 4 + 2] = d[o + 2] - origin.z; A[k * 4 + 3] = d[o + 5];
      B[k * 2] = d[o + 3]; B[k * 2 + 1] = d[o + 4];
    }
    this.at.addUpdateRange(first * 4, PER * 4);
    this.info.addUpdateRange(first * 2, PER * 2);
    this.at.needsUpdate = this.info.needsUpdate = true;
    this.far.count = Math.max(this.far.count, first + PER);
  }

  shift(dx, dz) {
    if (!this.ready) return;
    const A = this.at.array;
    for (let i = 0, n = this.far.count * 4; i < n; i += 4) if (A[i + 3] > 0) { A[i] += dx; A[i + 2] += dz; }
    this.at.clearUpdateRanges();
    this.at.needsUpdate = true;
    this.last.x = 1e9;
    this.dirty = true;
  }

  /** x, z: the horse in scene meters. The camera decides the levels of detail. */
  update(x, z, camera) {
    if (!this.ready) return;
    const e = camera.matrixWorld.elements, px = e[12], py = e[13], pz = e[14];
    const wx = px + origin.x, wz = pz + origin.z;
    if (this.center !== key(Math.floor(wx / TILE), Math.floor(wz / TILE))) this.want(wx, wz);
    if (this.queue.length) { this.nextTile(); this.dirty = true; }
    this.look.set(-e[8], 0, -e[10]).normalize();
    const moved = Math.abs(px - this.last.x) + Math.abs(pz - this.last.z) + Math.abs(py - this.last.y);
    if (this.warm) {
      // for the first frames every mesh draws, if only one buried tree, so no shader is built mid ride
      this.warm--;
      this.assign(px, pz);
      for (const v of this.variants) for (const m of [v.near, v.mid]) if (!m.count) { this.put(m, px, -500, pz, 0, 1, 0, 1.01); m.visible = true; m.instanceMatrix.needsUpdate = m.userData.cut.needsUpdate = true; }
      this.dirty = true;
    } else if (this.dirty || moved > 0.6 || this.look.dot(this.was) < 0.996) {
      this.last.set(px, py, pz);
      this.was.copy(this.look);
      this.assign(px, pz);
      this.dirty = false;
    }
  }

  /** Puts each tree within mesh range into the near or middle mesh of its kind, with its share of the screen pattern. */
  assign(px, pz) {
    const L = this.level, V = this.variants, fx = this.look.x, fz = this.look.z;
    for (let i = 0; i < V.length; i++) { V[i].near.count = 0; V[i].mid.count = 0; }
    const x0 = Math.floor((px + origin.x - L.mid) / TILE), x1 = Math.floor((px + origin.x + L.mid) / TILE);
    const z0 = Math.floor((pz + origin.z - L.mid) / TILE), z1 = Math.floor((pz + origin.z + L.mid) / TILE);
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) {
      const t = this.tiles.get(key(tx, tz));
      if (!t) continue;
      const d = t.data;
      for (let i = 0; i < t.n; i++) {
        const o = i * FIELDS, x = d[o] - origin.x, z = d[o + 2] - origin.z, dx = x - px, dz = z - pz, far = Math.sqrt(dx * dx + dz * dz);
        if (far >= L.mid) continue;
        // well behind the eye only the close ones stay, for their shadows
        if (far > 45 && dx * fx + dz * fz < -12) continue;
        const v = V[d[o + 3]], toMid = smooth(L.near - this.nearBand, L.near, far), toFar = smooth(L.mid - this.midBand, L.mid, far);
        if (toMid < 1) this.put(v.near, x, d[o + 1], z, d[o + 4], d[o + 5], toMid, 1.01);
        if (toMid > 0) this.put(v.mid, x, d[o + 1], z, d[o + 4], d[o + 5], toFar, toMid < 1 ? toMid : 1.01);
      }
    }
    for (let i = 0; i < V.length; i++) for (let k = 0; k < 2; k++) {
      const m = k ? V[i].mid : V[i].near;
      m.visible = m.count > 0;
      if (!m.visible) continue;
      m.instanceMatrix.clearUpdateRanges(); m.userData.cut.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16); m.userData.cut.addUpdateRange(0, m.count * 2);
      m.instanceMatrix.needsUpdate = m.userData.cut.needsUpdate = true;
    }
  }

  put(mesh, x, y, z, turn, size, lo, hi) {
    const n = mesh.count;
    if (n >= mesh.userData.max) return;
    const m = mesh.instanceMatrix.array, o = n * 16, c = Math.cos(turn) * size, s = Math.sin(turn) * size;
    m[o] = c; m[o + 1] = 0; m[o + 2] = -s; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = size; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = s; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    mesh.userData.cut.array[n * 2] = lo;
    mesh.userData.cut.array[n * 2 + 1] = hi;
    mesh.count = n + 1;
  }

  /** Trunk circles within r of a scene point. The array and its entries are reused, so copy what must last. */
  blockers(x, z, r, out) {
    let n = 0;
    const wx = x + origin.x, wz = z + origin.z, pad = r + 2;
    for (let tz = Math.floor((wz - pad) / TILE); tz <= Math.floor((wz + pad) / TILE); tz++) for (let tx = Math.floor((wx - pad) / TILE); tx <= Math.floor((wx + pad) / TILE); tx++) {
      const t = this.tiles.get(key(tx, tz));
      if (!t) continue;
      const d = t.data;
      for (let i = 0; i < t.n; i++) {
        const o = i * FIELDS, trunk = this.variants[d[o + 3]].spec.block * d[o + 5];
        if (!trunk) continue;
        const dx = d[o] - wx, dz = d[o + 2] - wz, reach = r + trunk;
        if (dx * dx + dz * dz > reach * reach) continue;
        const hit = (this.hits[n] ??= { x: 0, z: 0, r: 0 });
        hit.x = d[o] - origin.x; hit.z = d[o + 2] - origin.z; hit.r = trunk;
        out[n++] = hit;
      }
    }
    out.length = n;
    return out;
  }

  /** How much of the ground around a scene point lies in the shade of crowns, 0 to 1. `sun` points at the sun. */
  shade(x, y, z, sun) {
    const pad = Math.min(40, 11 / Math.max(0.1, sun.y)), wx = x + origin.x, wz = z + origin.z;
    let dark = 0; // one bit for each of five spots: under him and 2.5 m to each side
    for (let tz = Math.floor((wz - pad) / TILE); tz <= Math.floor((wz + pad) / TILE); tz++) for (let tx = Math.floor((wx - pad) / TILE); tx <= Math.floor((wx + pad) / TILE); tx++) {
      const t = this.tiles.get(key(tx, tz));
      if (!t) continue;
      const d = t.data;
      for (let i = 0; i < t.n; i++) {
        const o = i * FIELDS, { height: tall, rx, ry = tall * 0.5, cy = tall * 0.5 } = this.variants[d[o + 3]].spec, size = d[o + 5];
        if (tall < 3) continue;
        const a = rx * size, b = ry * size, ux = sun.x / a, uy = sun.y / b, uz = sun.z / a, uu = ux * ux + uy * uy + uz * uz;
        for (let k = 0; k < 5; k++) { // does the line to the sun cross this crown?
          const px = (wx + (k === 1 ? 2.5 : k === 2 ? -2.5 : 0) - d[o]) / a, pz = (wz + (k === 3 ? 2.5 : k === 4 ? -2.5 : 0) - d[o + 2]) / a, py = (y + 1 - d[o + 1] - cy * size) / b;
          const along = Math.max(0, -(px * ux + py * uy + pz * uz) / uu), qx = px + ux * along, qy = py + uy * along, qz = pz + uz * along;
          if (qx * qx + qy * qy + qz * qz < 0.9) dark |= 1 << k;
        }
      }
    }
    let n = 0;
    for (; dark; dark &= dark - 1) n++;
    return n / 5;
  }

  dispose() {
    this.ready = false;
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); o.dispose?.(); } });
    for (const v of this.variants) v.geometry.dispose();
    this.sheets?.color.dispose(); this.sheets?.normals.dispose();
    this.maps?.leaves.dispose(); this.maps?.bark.dispose();
    this.tiles.clear();
    this.variants.length = this.queue.length = this.free.length = 0;
  }
}

function geometry(b) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2));
  g.setAttribute('a', new THREE.BufferAttribute(b.a, 4));
  g.setIndex(new THREE.BufferAttribute(b.index, 1));
  return g;
}
