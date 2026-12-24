/** The grooming brush: picked up from its button, laid on his coat wherever the pointer goes, and put back again. */
import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, mix, modelWorldMatrix, mx_noise_float, positionGeometry, positionLocal, smoothstep, uv, vec2, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { onShift, share } from '../world/space.js';
import { Skin } from '../horse/skin.js';

const { clamp, lerp } = THREE.MathUtils;
const A = 0.085, B = 0.0325, L = 0.03; // half length, half width, bristle length
const NX = 9, NZ = 5, GX = 0.084, GZ = 0.033; // where the skin under it is felt for
const BRISTLES = { low: 240, medium: 330, high: 420 };
const V = () => new THREE.Vector3();
/** The outline: a full oval, a little squarer than an ellipse. */
const oval = (t, out) => { const c = Math.cos(t), s = Math.sin(t); out[0] = Math.sign(c) * Math.abs(c) ** 0.82 * A; out[1] = Math.sign(s) * Math.abs(s) ** 0.82 * B; return out; };
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; // the same brush every time

function shape(position, index, extra = {}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  for (const [name, [data, size]] of Object.entries(extra)) g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The beech back: flat underneath, rounded edges, a gentle crown. `wear` marks where hands have rubbed the lacquer off. */
function backShape() {
  // [height, how far in from the outline, wear]
  const levels = [[0, 0.003, 0.5], [0.0012, 0.0012, 0.9], [0.004, 0, 0.6], [0.010, -0.0004, 0.1], [0.015, 0, 0.3], [0.0182, 0.0014, 1], [0.0205, 0.0046, 0.45], [0.0232, 0.011, 0.05], [0.0255, 0.019, 0], [0.0268, 0.027, 0]];
  const N = 40, p = [], w = [], idx = [], o = [0, 0];
  for (const [y, inset, wear] of levels) for (let j = 0; j < N; j++) {
    oval((j / N) * Math.PI * 2, o);
    p.push(o[0] * (1 - inset / A), y, o[1] * Math.max(0.1, 1 - inset / B)); w.push(wear);
  }
  for (let i = 0; i + 1 < levels.length; i++) for (let j = 0; j < N; j++) {
    const a = i * N + j, b = i * N + ((j + 1) % N);
    idx.push(a, a + N, b, b, a + N, b + N);
  }
  const top = p.length / 3, last = (levels.length - 1) * N;
  p.push(0, 0.0272, 0); w.push(0);
  for (let j = 0; j < N; j++) idx.push(top, last + ((j + 1) % N), last + j);
  const under = p.length / 3; // its own rim, so the underside keeps a crisp edge
  for (let j = 0; j < N; j++) { p.push(p[j * 3], 0, p[j * 3 + 2]); w.push(0.3); }
  p.push(0, 0, 0); w.push(0.3);
  for (let j = 0; j < N; j++) idx.push(under + N, under + j, under + ((j + 1) % N));
  return shape(p, idx, { wear: [w, 1] });
}

/** A leather band over the short way, standing clear of the crown so a hand fits under it. */
function strapShape() {
  const half = [[B + 0.0012, 0.004], [B + 0.0022, 0.012], [B + 0.0012, 0.019], [B * 0.8, 0.0262], [B * 0.45, 0.0345], [0, 0.0378]];
  const path = new THREE.CatmullRomCurve3([...half.map(([z, y]) => new THREE.Vector3(0, y, -z)), ...half.slice(0, -1).reverse().map(([z, y]) => new THREE.Vector3(0, y, z))]);
  const N = 24, W = 0.017, T = 0.0028, p = [], idx = [], edge = [];
  const at = V(), way = V();
  // four strips (outside, inside, two edges), each with its own vertices so the corners stay sharp
  const faces = [[[-W, T], [W, T]], [[W, 0], [-W, 0]], [[W, T], [W, 0]], [[-W, 0], [-W, T]]];
  for (const [a, b] of faces) {
    const base = p.length / 3;
    for (let i = 0; i <= N; i++) {
      path.getPointAt(i / N, at); path.getTangentAt(i / N, way);
      for (const [x, t] of [a, b]) { p.push(x, at.y + way.z * t, at.z - way.y * t); edge.push(x / W, (i / N) * 30); }
    }
    for (let i = 0; i < N; i++) { const k = base + i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  return shape(p, idx, { seam: [edge, 2] });
}

/** Two small screws through the strap ends into the sides, and their slots. */
function screwShapes() {
  const heads = [], slots = [];
  for (const side of [-1, 1]) {
    heads.push(new THREE.CylinderGeometry(0.0048, 0.0058, 0.0024, 12).rotateX((side * Math.PI) / 2).translate(0, 0.0115, side * (B + 0.0056)));
    slots.push(new THREE.BoxGeometry(0.0074, 0.0012, 0.0006).rotateZ(side * 0.7).translate(0, 0.0115, side * (B + 0.0069)));
  }
  return [mergeGeometries(heads), mergeGeometries(slots)];
}

/** Bristles in rows, slightly splayed. Each is three ringed points down to a tip, so it can bend and reach for the skin. */
function bristleSet(count) {
  const rnd = seeded(7), roots = [];
  let gap = 0.0032;
  do {
    roots.length = 0;
    gap *= 1.02;
    for (let r = 0, z = -B + 0.0055; z <= B - 0.0054; z += gap * 0.9, r++) {
      const reach = (A - 0.0058) * (1 - Math.abs(z / (B - 0.0035)) ** 2.4) ** (1 / 2.4);
      for (let x = -reach + (r % 2) * gap * 0.5; x <= reach; x += gap) roots.push(x, z);
    }
  } while (roots.length / 2 > count);
  const n = roots.length / 2, pos = new Float32Array(n * 21), nor = new Float32Array(n * 21), col = new Float32Array(n * 21), lay = new Float32Array(n * 5), idx = [];
  const tone = new THREE.Color(), dark = new THREE.Color(0x7a5530), cream = new THREE.Color(0xe9d2a4), pale = new THREE.Color(0xf6e8c8);
  for (let i = 0; i < n; i++) {
    const x = roots[i * 2] + (rnd() - 0.5) * gap * 0.3, z = roots[i * 2 + 1] + (rnd() - 0.5) * gap * 0.3, o = i * 7;
    lay.set([x, z, (x / A) * 0.2 + (rnd() - 0.5) * 0.14, (z / B) * 0.24 + (rnd() - 0.5) * 0.14, 0.94 + rnd() * 0.1], i * 5); // root, splay (per bristle length), own length
    const warm = rnd();
    for (let k = 0; k < 7; k++) {
      const turn = ((k % 3) / 3) * Math.PI * 2 + i;
      if (k < 6) nor.set([Math.cos(turn), -0.15, Math.sin(turn)], (o + k) * 3); else nor.set([0, -1, 0], (o + k) * 3);
      tone.copy(cream).lerp(pale, warm);
      if (k < 3) tone.lerp(dark, 0.75); else if (k < 6) tone.lerp(dark, 0.15 + warm * 0.25);
      col.set([tone.r, tone.g, tone.b], (o + k) * 3);
    }
    for (let j = 0; j < 3; j++) {
      const m = o + 3 + j, m1 = o + 3 + ((j + 1) % 3), r = o + j, r1 = o + ((j + 1) % 3);
      idx.push(m, r, m1, m1, r, r1, o + 6, m, m1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -L / 2, 0), 0.12);
  return { g, lay, n };
}

/** Skin height (brush space, y) at x, z from the felt grid; NaN where there is none. */
function under(h, x, z) {
  const u = clamp(((x + GX) / (2 * GX)) * (NX - 1), 0, NX - 1.001), w = clamp(((z + GZ) / (2 * GZ)) * (NZ - 1), 0, NZ - 1.001);
  const i = u | 0, j = w | 0, f = u - i, k = w - j, o = j * NX + i;
  return (h[o] * (1 - f) + h[o + 1] * f) * (1 - k) + (h[o + NX] * (1 - f) + h[o + NX + 1] * f) * k;
}

/**
 * The brush itself, 17 cm long, back up (+y), bristles down, long axis x; the origin is where the bristles are set.
 * Returns { group, bristles(h, bend, touch) }: h is skin height on the felt grid (or null), bend is the tips' drag in meters.
 */
export function brushModel(quality = 'high') {
  const group = new THREE.Group();
  group.name = 'brush';
  const p = positionGeometry, wear = attribute('wear', 'float'), seam = attribute('seam', 'vec2');
  const wood = new THREE.MeshPhysicalNodeMaterial({ clearcoat: 0.7, clearcoatRoughness: 0.16 });
  const grain = mx_noise_float(vec3(p.x.mul(16), p.y.mul(230), p.z.mul(190))), ring = smoothstep(0.1, 0.45, grain.abs()).oneMinus();
  const fleck = smoothstep(0.34, 0.6, mx_noise_float(vec3(p.x.mul(330), p.y.mul(950), p.z.mul(950))));
  const rubbed = smoothstep(0.35, 0.95, wear.add(mx_noise_float(p.mul(170)).mul(0.55)));
  const beech = mix(vec3(0.46, 0.225, 0.075), vec3(0.27, 0.11, 0.032), ring.mul(0.75)).sub(fleck.mul(0.07));
  wood.colorNode = mix(beech, vec3(0.56, 0.36, 0.17), rubbed.mul(0.6));
  wood.roughnessNode = mix(float(0.3), float(0.62), rubbed);
  const leather = new THREE.MeshStandardNodeMaterial({ roughness: 0.5 });
  const stitch = smoothstep(0.03, 0.06, seam.x.abs().sub(0.72).abs()).oneMinus().mul(smoothstep(0.55, 0.65, seam.y.fract()).oneMinus());
  leather.colorNode = mix(vec3(0.045, 0.018, 0.008).mul(mx_noise_float(p.mul(520)).mul(0.5).add(1)).add(smoothstep(0.75, 1, seam.x.abs()).mul(0.035)), vec3(0.42, 0.27, 0.12), stitch);
  const brass = new THREE.MeshStandardNodeMaterial({ color: 0xd8ac55, metalness: 0.75, roughness: 0.3, emissive: 0x1a1205 });
  const slot = new THREE.MeshStandardNodeMaterial({ color: 0x241705, roughness: 0.8 });
  const hair = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide });
  const set = bristleSet(BRISTLES[quality] ?? BRISTLES.high);
  const [heads, slots] = screwShapes();
  for (const [g, m] of [[backShape(), wood], [strapShape(), leather], [heads, brass], [slots, slot], [set.g, hair]]) {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.raycast = () => {};
    group.add(mesh);
  }
  const at = set.g.getAttribute('position'), a = at.array, { lay, n } = set;
  const bristles = (h = null, bend = null, touch = 0) => {
    const bx = bend ? bend.x : 0, bz = bend ? bend.z : 0;
    for (let i = 0; i < n; i++) {
      const x = lay[i * 5], z = lay[i * 5 + 1], long = L * lay[i * 5 + 4];
      let tx = x + lay[i * 5 + 2] * L + bx, tz = z + lay[i * 5 + 3] * L + bz, ty = -long, over = 0;
      if (h && touch > 0) {
        const s = under(h, tx, tz);
        if (s === s) { // the tip rests on the skin: a longer reach over a hollow, a fold and a spread over a swell
          const y = clamp(s, -0.046, -0.008);
          over = Math.max(0, y + long) * touch;
          ty = lerp(ty, y, touch);
          tx += (bx * 40 + lay[i * 5 + 2] * 6) * over * 0.12; tz += (bz * 40 + lay[i * 5 + 3] * 6) * over * 0.12;
        }
      }
      const mx = x + (tx - x) * 0.7 - bx * 0.2 * touch, mz = z + (tz - z) * 0.7 - bz * 0.2 * touch, my = ty * 0.7 - over * 0.12;
      let o = i * 21;
      for (let k = 0; k < 6; k++, o += 3) {
        const turn = ((k % 3) / 3) * Math.PI * 2 + i, r = k < 3 ? 0.0027 : 0.0021;
        a[o] = (k < 3 ? x : mx) + Math.cos(turn) * r; a[o + 1] = k < 3 ? 0.0005 : my; a[o + 2] = (k < 3 ? z : mz) + Math.sin(turn) * r;
      }
      a[o] = tx; a[o + 1] = ty; a[o + 2] = tz;
    }
    at.needsUpdate = true;
  };
  bristles();
  return { group, bristles, count: n };
}

// ------------------------------------------------------------------ what a stroke lifts off him
const BITS = 72;
class Fluff {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(BITS * 4), 4).setUsage(THREE.DynamicDrawUsage); // x y z turn
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(BITS * 4), 4).setUsage(THREE.DynamicDrawUsage); // long, wide, opacity, is a hair
    g.setAttribute('bit', this.at); g.setAttribute('form', this.look);
    g.instanceCount = BITS;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const bit = attribute('bit', 'vec4'), form = attribute('form', 'vec4');
    const q = positionLocal.xy.mul(form.xy), c = bit.w.cos(), s = bit.w.sin();
    const bow = positionLocal.x.mul(positionLocal.x).mul(form.x).mul(0.7).mul(form.w); // a loose hair is never straight
    const off = vec2(q.x.mul(c).sub(q.y.add(bow).mul(s)), q.x.mul(s).add(q.y.add(bow).mul(c)));
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(bit.xyz, 1))).add(vec4(off, 0, 0)));
    const gold = vec3(0.72, 0.47, 0.19), dust = vec3(0.56, 0.45, 0.30);
    m.colorNode = mix(dust, gold, form.w).mul(share.sunlight.mul(1.1).add(0.3));
    const round = smoothstep(0.1, 1, uv().sub(0.5).length().mul(2)).oneMinus().mul(mx_noise_float(vec3(uv().mul(4), form.x.mul(90))).mul(0.6).add(0.8));
    const line = smoothstep(0.2, 0.5, uv().y.sub(0.5).abs()).oneMinus().mul(smoothstep(0.25, 0.5, uv().x.sub(0.5).abs()).oneMinus());
    m.opacityNode = mix(round, line, form.w).mul(form.z);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    scene.add(this.mesh);
    this.bits = Array.from({ length: BITS }, () => ({ life: 0, all: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, turn: 0, spin: 0, size: 0, hair: 0 }));
    this.next = 0;
    onShift((dx, dz) => { for (const b of this.bits) { b.x += dx; b.z += dz; } });
  }

  lift(at, out, carry, hair) {
    const b = this.bits[this.next = (this.next + 1) % BITS], r = () => Math.random() - 0.5;
    b.all = b.life = hair ? 1.1 + Math.random() * 0.9 : 0.6 + Math.random() * 0.5;
    b.x = at.x + out.x * 0.025 + r() * 0.07; b.y = at.y + out.y * 0.025 + r() * 0.05; b.z = at.z + out.z * 0.025 + r() * 0.07;
    b.vx = out.x * 0.22 + r() * 0.2 + carry.x; b.vy = out.y * 0.15 + 0.1 + r() * 0.1; b.vz = out.z * 0.22 + r() * 0.2 + carry.z;
    b.turn = Math.random() * 6.28; b.spin = r() * (hair ? 5 : 1); b.size = hair ? 0.016 + Math.random() * 0.018 : 0.03 + Math.random() * 0.035; b.hair = hair ? 1 : 0;
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    const w = share.wind.value, gust = share.gust.value, keep = Math.exp(-2.2 * dt);
    let live = false;
    for (let i = 0; i < BITS; i++) {
      const b = this.bits[i];
      if (b.life > 0) {
        b.life -= dt; live = true;
        b.vx = b.vx * keep + w.x * gust * dt * 1.1; b.vz = b.vz * keep + w.y * gust * dt * 1.1; b.vy = b.vy * keep - (b.hair ? 0.7 : 0.1) * dt;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.turn += b.spin * dt;
        if (!b.hair) b.size += dt * 0.09;
      }
      const k = Math.max(0, b.life / b.all), fade = b.hair ? Math.min(1, k * 2.5) * 0.85 : k * k * 0.2;
      this.at.setXYZW(i, b.x, b.y, b.z, b.turn);
      this.look.setXYZW(i, k ? b.size : 0, k ? (b.hair ? 0.0014 : b.size) : 0, fade, b.hair);
    }
    this.at.needsUpdate = this.look.needsUpdate = true;
    this.mesh.visible = live;
  }
}

/** Which part of him a spot on the resting body belongs to (meters, y up, +z to his head; withers at y 1.47). */
export function partOf({ x, y, z }) {
  if (z > 0.98 && z < 1.17 && y > 1.2 && y < 1.46 - (z - 0.98) * 0.35) return 'throat'; // between the jawbones, where it itches
  if (z > 1.02 && y > 1.22) return 'face';
  if (z > 0.42 && z <= 1.05) { // the crest runs from the withers up to the poll; the mane lies along it
    const crest = z < 0.7 ? 1.47 + (z - 0.42) * 0.57 : 1.63 + (z - 0.7) * 0.4;
    if (y > crest - 0.09 && Math.abs(x) < 0.16) return 'mane';
  }
  if (y < 0.8 || (y < 0.95 && (z > 0.36 || z < -0.42))) return 'leg';
  if (z < -0.42) return 'rump';
  if (z > 0.62 && y > 1.2) return z > 0.78 && y < 1.41 + (z - 0.78) * 0.12 ? 'throat' : 'neck';
  if (z > 0.3) return y > 1.38 ? 'back' : 'shoulder';
  if (y > 1.25) return 'back';
  return y < 0.93 ? 'belly' : 'side';
}

/** Where the eyes are, tied to the head: [[bone name, place on the resting body, how far the lids reach], ...]. */
export const eyesOf = (skeleton, list) => list.map(([name, at, r]) => {
  const i = skeleton.bones.findIndex((b) => b.name === name);
  return { bone: skeleton.bones[i], at: new THREE.Vector3(...at).applyMatrix4(skeleton.boneInverses[i]), r };
});

// ------------------------------------------------------------------ in the hand
const combAt = V(), combV = V(), restN = V(), o = V(), dir = V(), X = V(), Y = V(), Z = V(), move = V(), was = V(), probe = V(), down = V(), spot = V(), aim = V(), loose = V(), lid = V(), away = V();
const basis = new THREE.Matrix4(), turn = new THREE.Quaternion(), face = new THREE.Quaternion();
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

/**
 * The brush in the game. take() picks it up with a pointer, drop() sends it home; onStroke gets { rest, point, speed, part, along, hair }
 * (reused, copy to keep). along: -1 against the lie .. 1 with it. sides: seconds of stroking on his left (+x resting) and right.
 */
export class Brush {
  constructor({ scene, camera, horse, index, button, quality = 'high' }) {
    this.camera = camera; this.button = button;
    this.skin = new Skin(horse.meshes.coat, index);
    /** Who can be brushed: { skin, sim (hair, his only), place(), open() }. The game adds the dogs. */
    this.animals = [{ skin: this.skin, sim: horse.sim, place: () => share.horse.value, open: () => true }];
    this.animal = this.animals[0];
    this.nap = horse.nap; this.sim = horse.sim;
    this.sides = { L: 0, R: 0 };
    this.hairSpot = { point: V(), normal: V(), rest: V(), far: 0, tri: -1, u: 0, v: 0 };
    this.off = new THREE.Vector3(0, 1, 0); this.rim = 0; // which way the nearest eye is, and how near
    this.hair = null; this.along = 0; // the lock under it, and how the last stroke went
    this.anchor = V(); this.anchored = false; this.px = 0; this.py = 0; this.movedAt = -1;
    this.was = V(); this.wasHair = false;
    this.model = brushModel(quality);
    this.model.group.visible = false;
    scene.add(this.model.group);
    this.fluff = new Fluff(scene);
    this.blot = this.shade();
    this.onStroke = null;
    this.state = 'home'; // home, drag (on a held pointer), kept (in hand), back (flying home)
    this.owner = null; this.kind = 'mouse'; this.x = 0; this.y = 0; this.x0 = 0; this.y0 = 0; this.far = 0; this.overUI = false;
    this.pos = V(); this.quat = new THREE.Quaternion(); this.size = 1; this.from = V(); this.flight = 0;
    this.heights = new Float32Array(NX * NZ); this.bend = { x: 0, z: 0 }; this.vel = V(); this.long = V(); this.skinQ = new THREE.Quaternion(); this.skinAt = V(); this.slope = [0, 0];
    this.touch = 0; this.offset = 0.028; this.last = { tri: -1, u: 0, v: 0 }; this.clock = 0; this.sent = 0; this.bits = 0;
    this.speed = 0; this.part = null; this.found = null; // what it is on right now
    this.stroke = { rest: V(), point: V(), speed: 0, part: 'side', along: 0, hair: false };
    button.style.touchAction = 'none';
    onShift((dx, dz) => { for (const v of [this.pos, this.from, this.skinAt]) { v.x += dx; v.z += dz; } });
    this.listen();
  }

  /** A soft dark patch that follows the skin under it, since the sun's own shadow is too coarse for a thing this small. */
  shade() {
    const g = new THREE.BufferGeometry(), p = new Float32Array(NX * NZ * 3), a = new Float32Array(NX * NZ), idx = [];
    for (let j = 0; j + 1 < NZ; j++) for (let i = 0; i + 1 < NX; i++) { const k = j * NX + i; idx.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('dark', new THREE.BufferAttribute(a, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: 0x120a04, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    m.opacityNode = attribute('dark', 'float');
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.raycast = () => {};
    this.model.group.add(mesh);
    return mesh;
  }

  resetSides() { this.sides.L = this.sides.R = 0; }

  /** Smooths away a share of what has been brushed, 0..1. */
  settle(amount) { this.nap.settle(amount); this.sim.settle(amount); }

  /**
   * What the line of sight meets, of every animal within reach: skin, or his hair in front of it or beside him (the hanging tail).
   * Sets this.animal and this.skin to the nearest one, and this.hair to the lock the bristles are in, if any.
   * What it is already on holds it a little: a stroke goes on through the gaps in his tail and does not hop to whoever stands behind.
   */
  meet() {
    let best = null, who = null, held = null, near = Infinity;
    const on = this.touch > 0.3;
    for (const a of this.animals) {
      if (!a.open()) continue;
      a.skin.pose();
      let hit = a.skin.ray(o, dir), hair = null;
      if (a.sim) {
        const stay = on && this.wasHair && a === this.animal, lock = a.sim.under(o, dir, stay ? 0.13 : 0.045);
        if (lock && (!hit || lock.far < hit.far - (stay ? 0.02 : 0.06))) {
          const h = this.hairSpot;
          h.far = lock.far; h.point.copy(dir).multiplyScalar(lock.far).add(o); h.normal.copy(dir).negate();
          h.rest.copy(lock.chain.bind[lock.i]);
          hit = h; hair = lock;
        } else hair = hit && a.sim.at(hit.point, 0.07);
      }
      const far = hit ? hit.far - (on && a === this.animal ? 0.12 : 0) : Infinity;
      if (far < near) { near = far; best = hit; who = a; held = hair; }
    }
    if (who) this.turnTo(who);
    this.hair = held;
    return best;
  }

  turnTo(animal) {
    if (animal === this.animal) return;
    this.animal = animal; this.skin = animal.skin;
    this.last.tri = -1; this.anchored = this.wasHair = false; // it stays in touch: it is only somebody else now
  }

  get held() { return this.state === 'drag' || this.state === 'kept'; }

  /** Set by the game: whether he stands close enough and still enough, and what to say when he does not. */
  allowed() { return true; }
  refuse() {}

  listen() {
    const b = this.button;
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (this.state === 'kept') return this.drop();
      if (!this.allowed()) return;
      this.kind = e.pointerType;
      this.take(e.pointerId, e.clientX, e.clientY);
    });
    b.addEventListener('click', (e) => { // only the keyboard: pointers are handled above
      if (e.detail) return;
      if (this.held) return this.drop();
      if (!this.allowed()) return this.refuse();
      this.kind = 'mouse';
      this.take(null, innerWidth / 2, innerHeight / 2);
      this.state = 'kept';
    });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('pointerdown', (e) => {
      if (this.state !== 'kept' || e.button !== 0 || e.target.tagName !== 'CANVAS') return;
      if (e.pointerType === 'mouse') { this.kind = 'mouse'; this.x = e.clientX; this.y = e.clientY; this.overUI = false; }
      if (this.owner !== null || this.yields?.(e) || !this.over(e.clientX, e.clientY)) return; // off him, the view turns as always
      e.stopPropagation(); e.preventDefault();
      this.owner = e.pointerId; this.kind = e.pointerType; this.x = e.clientX; this.y = e.clientY;
      try { e.target.setPointerCapture(e.pointerId); } catch { /* the pointer has already gone */ }
    }, true);
    addEventListener('pointermove', (e) => {
      if (!this.held) return;
      if (e.pointerId === this.owner) {
        e.stopPropagation();
        this.far = Math.max(this.far, Math.hypot(e.clientX - this.x0, e.clientY - this.y0));
      } else if (this.state !== 'kept' || e.pointerType !== 'mouse' || this.owner !== null) return;
      this.x = e.clientX; this.y = e.clientY; this.kind = e.pointerType;
      this.overUI = this.owner === null && e.target.tagName !== 'CANVAS';
    }, true);
    const up = (e) => {
      if (this.owner === null || e.pointerId !== this.owner) return;
      this.owner = null;
      if (this.state !== 'drag') return;
      if (e.type !== 'pointerup') return this.drop();
      if (this.far < 8) { // a tap, however slow: it stays in hand
        this.state = 'kept';
        if (this.kind !== 'mouse') { // no cursor to sit under, so it waits a little way in from the button
          const r = this.button.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const dx = innerWidth / 2 - cx, dy = innerHeight / 2 - cy, l = Math.hypot(dx, dy) || 1;
          this.x = cx + (dx / l) * 110; this.y = cy + (dy / l) * 110;
        }
      } else this.drop();
    };
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
    addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || !this.held || document.querySelector('dialog[open]')) return;
      e.preventDefault(); e.stopImmediatePropagation(); // or the same press would open the settings
      this.drop();
    }, true);
    addEventListener('blur', () => { if (this.state === 'drag') this.drop(); else this.owner = null; });
    document.documentElement.addEventListener('mouseleave', () => { if (this.state === 'kept') this.overUI = true; });
  }

  /** Sets o and dir to the line of sight through a point of the window. */
  sight(x, y) {
    const c = this.camera;
    c.updateMatrixWorld();
    o.setFromMatrixPosition(c.matrixWorld);
    dir.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5).unproject(c).sub(o).normalize();
  }

  over(x, y) {
    this.sight(x, y);
    return this.meet() !== null;
  }

  /** How far from the eye it is held when it is on nobody: at the near side of the one it was last on, so slipping off an edge does not send it flying. */
  reach() { return clamp(this.camera.position.distanceTo(this.animal.place()) - 0.9, 0.45, 4); }

  take(pointerId, x, y) {
    this.state = 'drag';
    this.owner = pointerId;
    const eye = this.camera.position, open = this.animals.filter((a) => a.open());
    if (open.length) this.turnTo(open.reduce((a, b) => (eye.distanceTo(b.place()) < eye.distanceTo(a.place()) ? b : a)));
    this.x = this.x0 = x; this.y = this.y0 = y; this.far = 0; this.overUI = false;
    this.touch = 0; this.last.tri = -1; this.anchored = this.wasHair = false; this.movedAt = -1; this.px = x; this.py = y; this.vel.set(0, 0, 0); this.long.set(0, 0, 0); this.slope[0] = this.slope[1] = 0; this.bend.x = this.bend.z = 0;
    this.sight(x, y);
    this.deep = Math.min(1.1, this.reach()); this.slip = 0;
    this.pos.copy(dir).multiplyScalar(this.deep).add(o);
    this.quat.copy(this.facing());
    this.size = 0.4;
    this.model.group.visible = true;
    this.button.classList.add('out');
    if (pointerId !== null) try { this.button.setPointerCapture(pointerId); } catch { /* not a live pointer */ }
  }

  drop() {
    if (!this.held) return;
    this.state = 'back';
    this.owner = null; this.flight = 0; this.part = this.found = null; this.speed = 0;
    this.from.copy(this.pos);
  }

  /** Back toward the eye and tipped, so strap, side and bristles all show. */
  facing() {
    const e = this.camera.matrixWorld.elements;
    Y.set(e[8] * 0.62 + e[4] * 0.78, e[9] * 0.62 + e[5] * 0.78, e[10] * 0.62 + e[6] * 0.78).normalize();
    X.set(e[0] * 0.92 + e[4] * 0.3 - e[8] * 0.25, e[1] * 0.92 + e[5] * 0.3 - e[9] * 0.25, e[2] * 0.92 + e[6] * 0.3 - e[10] * 0.25);
    X.addScaledVector(Y, -X.dot(Y)).normalize();
    return face.setFromRotationMatrix(basis.makeBasis(X, Y, Z.crossVectors(X, Y)));
  }

  /**
   * Keeps it off his eyes. The oval has to clear the lids whichever way it is turned, so near an eye the spot slides along the skin,
   * away from the eye, until it does, and the long side turns to go round. animal.eyes: [{ bone, at (in the bone's space), r }].
   */
  spare(hit) {
    this.rim = 0;
    for (const e of this.animal.eyes ?? []) {
      lid.copy(e.at).applyMatrix4(e.bone.matrixWorld);
      away.subVectors(hit.point, lid);
      const n = hit.normal, deep = away.dot(n);
      if (Math.abs(deep) > 0.09 || away.lengthSq() > 0.0625) continue;
      away.addScaledVector(n, -deep);
      const far = away.length();
      if (far > 1e-4) away.multiplyScalar(1 / far); else away.copy(this.off);
      const c = this.long.lengthSq() ? Math.min(1, Math.abs(away.dot(this.long))) : 1, clear = e.r + this.size * Math.hypot(A * c, B * Math.sqrt(1 - c * c));
      this.rim = Math.max(this.rim, 1 - clamp((far - e.r - B) / A, 0, 1)); this.off.copy(away);
      if (far >= clear) continue;
      lid.addScaledVector(away, clear).addScaledVector(n, deep + 0.12);
      const on = this.skin.ray(lid, away.copy(n).negate());
      if (!on || on.far > 0.3) return null; // nothing of him there: it comes off instead
      this.hair = this.animal.sim?.at(on.point, 0.07) ?? null;
      hit = on;
    }
    return hit;
  }

  /** Lays it on the spot the ray found: turns it to the surface and across the stroke, and feels the skin under it. */
  lie(dt, hit) {
    const skin = this.skin, fresh = this.touch < 0.05;
    const lock = this.hair;
    this.part = !this.animal.sim ? 'coat' : !lock ? partOf(hit.rest) : lock.chain.kind === 'mane' ? 'mane' : lock.chain.kind === 'fore' ? 'face' : 'rump';
    // how far the skin has slid under the bristles since the last frame, whether he moved or the pointer did
    move.set(0, 0, 0);
    if (hit.tri >= 0 && this.last.tri >= 0) move.subVectors(hit.point, skin.where(this.last.tri, this.last.u, this.last.v, was));
    else if (hit.tri < 0 && this.wasHair) move.subVectors(hit.point, this.was);
    this.was.copy(hit.point); this.wasHair = hit.tri < 0;
    if (move.lengthSq() > 0.0625) move.set(0, 0, 0); // a jump from one part of him to another is not a stroke
    this.last.tri = hit.tri; this.last.u = hit.u; this.last.v = hit.v;
    this.vel.lerp(move.multiplyScalar(1 / Math.max(dt, 0.001)), ease(dt, 14));
    this.speed = this.vel.length();

    Y.copy(hit.normal);
    if (!fresh) { // lean with the lie of the whole patch, not just the spot in the middle
      aim.set(0, 1, 0).applyQuaternion(this.skinQ);
      X.set(1, 0, 0).applyQuaternion(this.skinQ); Z.set(0, 0, 1).applyQuaternion(this.skinQ);
      aim.addScaledVector(X, -this.slope[0]).addScaledVector(Z, -this.slope[1]).normalize();
      Y.add(aim.multiplyScalar(1.5)).normalize();
    }
    // the long axis lies across the stroke; with no stroke yet, as if brushing toward his tail
    Z.copy(this.vel).addScaledVector(Y, -this.vel.dot(Y));
    if (Z.lengthSq() > 0.0036) X.crossVectors(Y, Z).normalize();
    else if (this.long.lengthSq()) X.copy(this.long).addScaledVector(Y, -this.long.dot(Y)).normalize();
    else X.crossVectors(Y, Z.set(share.ahead.value.x, 0, share.ahead.value.y)).normalize();
    if (X.lengthSq() < 0.5) X.crossVectors(Y, Z.set(0, 1, 0)).normalize();
    if (this.rim > 0) { // round an eye, never across it
      was.crossVectors(Y, this.off).normalize(); if (was.dot(X) < 0) was.negate();
      X.lerp(was, this.rim).normalize();
    }
    if (X.dot(this.long) < 0) X.negate(); // either end will do, so keep the one it had
    this.long.copy(X);
    Z.crossVectors(X, Y);
    turn.setFromRotationMatrix(basis.makeBasis(X, Y, Z));
    if (fresh) this.skinQ.copy(turn); else this.skinQ.slerp(turn, ease(dt, 16));

    X.set(1, 0, 0).applyQuaternion(this.skinQ); Y.set(0, 1, 0).applyQuaternion(this.skinQ); Z.set(0, 0, 1).applyQuaternion(this.skinQ);
    const s = this.size, h = this.heights;
    skin.gather(hit.point, 0.16 * s);
    down.copy(Y).negate();
    let sum = 0, n = 0, top = -1, mid = -1, xs = 0, xx = 0, zs = 0, zz = 0;
    for (let j = 0, k = 0; j < NZ; j++) for (let i = 0; i < NX; i++, k++) {
      const x = (i / (NX - 1)) * 2 * GX - GX, z = (j / (NZ - 1)) * 2 * GZ - GZ;
      probe.copy(hit.point).addScaledVector(X, x * s).addScaledVector(Z, z * s).addScaledVector(Y, 0.1);
      const t = skin.drop(probe, down), y = t < 0 ? NaN : (0.1 - t) / s; // above the plane through the spot
      h[k] = y;
      if (y !== y || y < -0.05) continue;
      sum += y; n++; top = Math.max(top, y);
      if (i > 1 && i < NX - 2) mid = Math.max(mid, y);
      xs += x * y; xx += x * x; zs += z * y; zz += z * z;
    }
    this.slope[0] = xx ? clamp(xs / xx, -0.6, 0.6) : 0; this.slope[1] = zz ? clamp(zs / zz, -0.6, 0.6) : 0;
    const want = clamp(Math.max((n ? sum / n : 0) + L * 0.92, mid + L * 0.62, top + 0.006), 0.014, 0.055) + (this.part === 'mane' ? 0.016 : 0); // on the mane it rides the hair
    this.offset = fresh ? want : lerp(this.offset, want, ease(dt, 20));
    this.offset = Math.max(this.offset, top + 0.004);
    this.skinAt.copy(hit.point).addScaledVector(Y, this.offset * s);
  }

  /** `stride`: his Stride, for the way he is going. Call after he and the eye have moved. */
  update(dt, stride) {
    this.clock += dt;
    this.nap.update(dt);
    this.fluff.update(dt);
    if (this.state === 'home' || !(dt > 0)) return;
    const g = this.model.group, cam = this.camera;
    if (this.state === 'back') return this.fly(dt);

    this.sight(this.x, this.y);
        const onPage = !this.overUI && this.x >= 0 && this.y >= 0 && this.x <= innerWidth && this.y <= innerHeight;
    let hit = null;
    if (onPage) hit = this.meet();
    if (hit) hit = this.spare(hit);
    this.found = hit;
    if (hit) this.offAt = this.clock; // off him, it stays as deep as it was for a moment, then drifts to an easy distance
    const before = this.deep, far = hit ? hit.far : before + (this.reach() - before) * ease(dt, this.clock - (this.offAt ?? -9) < 0.8 ? 0 : 1.6);
    // from one thing to another at a different depth (tail to rump, him to the dog) it travels; it is never suddenly there
    if (Math.abs(far - before) > 0.045) this.slip += before - far;
    this.slip -= clamp(this.slip * ease(dt, this.slip > 0 ? 16 : 9), -2.2 * dt, 3 * dt); if (Math.abs(this.slip) < 1e-4) this.slip = 0;
    this.deep = far;
    this.size = lerp(this.size, hit ? clamp(far / 3.5, 1, 1.5) : 1, ease(dt, 14)); // a shade bigger far off, or it is lost on him
    if (hit) this.lie(dt, hit);
    else { this.last.tri = -1; this.wasHair = false; this.hair = null; this.speed = 0; this.part = null; this.vel.multiplyScalar(Math.exp(-dt * 10)); }
    this.touch += ((hit ? 1 : 0) - this.touch) * ease(dt, hit ? 22 : 12);
    if (this.touch < 0.01) this.touch = 0;

    const k = this.touch;
    face.copy(this.facing());
    g.quaternion.copy(face).slerp(this.skinQ, k);
    loose.copy(dir).multiplyScalar(far).add(o);
    if (k > 0) g.position.copy(loose).lerp(this.skinAt, k); else g.position.copy(loose);
    g.position.addScaledVector(dir, this.slip);
    this.pos.copy(g.position); this.quat.copy(g.quaternion);
    g.scale.setScalar(this.size);

    // tips drag behind the stroke
    X.set(1, 0, 0).applyQuaternion(g.quaternion); Z.set(0, 0, 1).applyQuaternion(g.quaternion);
    this.bend.x = lerp(this.bend.x, clamp(-this.vel.dot(X) * 0.022, -0.012, 0.012) * k, ease(dt, 18));
    this.bend.z = lerp(this.bend.z, clamp(-this.vel.dot(Z) * 0.022, -0.012, 0.012) * k, ease(dt, 18));
    this.bristles(k);

    const live = this.kind === 'mouse' || this.owner !== null; // a lifted finger rests it, it does not brush
    if (Math.abs(this.x - this.px) + Math.abs(this.y - this.py) > 0.5) { this.movedAt = this.clock; this.px = this.x; this.py = this.y; }
    // only the pointer's own travel brushes him: walking or breathing under a resting brush does not
    const brushing = !!hit && live && k > 0.6 && this.clock - this.movedAt < 0.12;
    this.groom(dt, brushing ? hit : null);
    if (hit && live && k > 0.6 && this.speed > 0.08 && this.clock - this.sent >= 0.05) {
      this.sent = this.clock;
      const out = this.stroke;
      out.animal = this.animal;
      out.rest.copy(hit.rest); out.point.copy(hit.point); out.speed = this.speed; out.part = this.part; out.along = this.along; out.hair = !!this.hair;
      const carry = stride.velocity;
      this.fluff.lift(hit.point, hit.normal, carry, false);
      if (this.animal.sim && ++this.bits % 3) this.fluff.lift(hit.point, hit.normal, carry, true); // the loose gold hairs are his
      this.onStroke?.(out);
    }
  }

  /** Lays the nap of the coat the way of the stroke, combs any hair in the bristles, and counts which side got it. */
  groom(dt, hit) {
    if (!hit || !this.animal.sim) { this.anchored = false; return; } // the lie of the coat and the two sides are Sparky's
    const lock = this.hair;
    if (this.speed > 0.08) {
      if (hit.rest.x > 0.03) this.sides.L += dt; else if (hit.rest.x < -0.03) this.sides.R += dt;
    }
    if (lock) {
      combV.copy(this.vel).addScaledVector(hit.normal, -this.vel.dot(hit.normal));
      this.sim.comb(combAt.copy(hit.point).addScaledVector(hit.normal, hit.tri < 0 ? 0 : 0.015), combV, this.long, A * 0.8 * this.size);
      const c = lock.chain, i = lock.i;
      combAt.subVectors(c.p[i], c.p[i - 1]);
      const l = combAt.length() * combV.length();
      if (l > 1e-6) this.along = clamp(combAt.dot(combV) / l, -1, 1);
    }
    if (hit.tri < 0) { this.anchored = false; return; }
    if (!this.anchored || this.anchor.distanceToSquared(hit.rest) > 0.04) { this.anchor.copy(hit.rest); this.anchored = true; return; }
    if (this.anchor.distanceToSquared(hit.rest) < 0.000064) return;
    this.skin.where(hit.tri, hit.u, hit.v, restN, this.skin.normals).normalize();
    const along = this.nap.paint(this.anchor, hit.rest, restN, B * 1.15 * this.size, A * 0.8 * this.size);
    if (!lock) this.along = clamp(along, -1, 1);
    this.anchor.copy(hit.rest);
  }

  /** Bristles and the soft shadow, from the felt skin brought down to where the brush now sits. */
  bristles(k) {
    const h = this.heights, g = this.blot.geometry, p = g.getAttribute('position'), a = g.getAttribute('dark');
    const lift = this.part === 'mane' ? 0.014 : 0;
    this.blot.visible = k > 0.02 && !!this.found; // off him there is nothing for it to lie on
    if (k > 0 && this.found) for (let i = 0; i < h.length; i++) h[i] += lift - this.offset;
    this.model.bristles(k > 0 ? h : null, this.bend, k);
    if (!this.blot.visible || !this.found) return;
    for (let j = 0, i = 0; j < NZ; j++) for (let c = 0; c < NX; c++, i++) {
      const u = (c / (NX - 1)) * 2 - 1, w = (j / (NZ - 1)) * 2 - 1, y = h[i], there = y === y && y > -0.075;
      p.setXYZ(i, u * GX * 1.2, there ? Math.min(y + 0.01, -0.004) : -L, w * GZ * 1.5); // on top of the short fur, or it is lost in it
      a.setX(i, there ? 0.72 * k * (1 - u ** 4) * (1 - w * w) : 0);
    }
    p.needsUpdate = a.needsUpdate = true;
  }

  /** A quick soft flight back to the button. */
  fly(dt) {
    const g = this.model.group, r = this.button.getBoundingClientRect();
    this.flight = Math.min(1, this.flight + dt / 0.32);
    const t = this.flight, k = t * t * (3 - 2 * t), far = this.reach();
    this.sight(r.left + r.width / 2, r.top + r.height / 2);
    spot.copy(dir).multiplyScalar(far).add(o);
    g.position.copy(this.from).lerp(spot, k);
    const e = this.camera.matrixWorld.elements, arc = Math.sin(t * Math.PI) * 0.06;
    g.position.x += e[4] * arc; g.position.y += e[5] * arc; g.position.z += e[6] * arc;
    g.quaternion.copy(this.quat).slerp(this.facing(), Math.min(1, k * 1.6));
    const perMeter = innerHeight / (2 * far * Math.tan((this.camera.fov * Math.PI) / 360)); // pixels, to land at the size of its picture
    g.scale.setScalar(lerp(this.size, Math.min(1, (r.width * 0.75) / (2 * A * perMeter)), k));
    this.pos.copy(g.position);
    this.touch = Math.max(0, this.touch - dt * 9);
    this.bend.x *= 0.8; this.bend.z *= 0.8;
    this.blot.visible = false;
    this.model.bristles();
    if (t >= 1) {
      this.state = 'home';
      g.visible = false;
      this.button.classList.remove('out');
    }
  }
}
