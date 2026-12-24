/** The split rail fences. Every panel is its own thing: ride into one and its rails snap, pop out or hang, and they lie where they fall until the page is loaded again. All coordinates are world meters. */
import * as THREE from 'three/webgpu';
import { height } from './height.js';
import { origin } from './space.js';

const G = 9.81, H = 1 / 120; // gravity, and the longest step the loose wood takes
const HORSE = 450, WOOD = 600; // kg, and kg/m3 of seasoned rail
const HEIGHTS = [0.42, 0.8, 1.17];
const SIDES = 5, TEETH = 2 * SIDES, VERTS = 3 * (TEETH + 1) + 2 * (TEETH + 2), INDICES = 2 * TEETH * 6 + 2 * TEETH * 3, SLOTS = 1024, CHIPS = 128; // a loose length has a point midway along each flat, to splinter
const PALE = [2.3, 1.95, 1.38], RAIL = [0.98, 0.93, 0.86], POST = [1.02, 0.95, 0.86];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), rand = (a, b) => a + (b - a) * Math.random(), clamp = THREE.MathUtils.clamp;
// scratch, so that a frame makes nothing new
const dirty = (attr, from, count) => {
  const span = (attr.userData ??= { start: 0, count: 0 });
  if (!attr.updateRanges.length) { span.start = from; span.count = count; attr.updateRanges.push(span); }
  else { const end = Math.max(span.start + span.count, from + count); span.start = Math.min(span.start, from); span.count = end - span.start; }
  attr.needsUpdate = true;
};
const A = V(), P = V(), R = V(), W = V(), T = V(), N = V(), K = V(), J = V(), Q = new THREE.Quaternion(), M = new THREE.Matrix4(), ONE = V(1, 1, 1);

export class Fence {
  /** kit: the barn's own tube, line and fixed random sequence, so the fence looks as it always has. */
  constructor(blockers, kit) {
    this.blockers = blockers; this.kit = kit;
    this.panels = []; this.posts = []; this.pieces = []; this.chips = []; this.later = [];
    this.clock = 0; this.version = 0; this.at = [V(), V(), V(), V()]; this.said = 0; this.quiet = -9;
  }

  /** One post, a little out of true. */
  post(pile, x, z, high, r) {
    const { tube, rnd } = this.kit, y = height(x, z), lean = V(rnd(-0.035, 0.035), 0, rnd(-0.035, 0.035)), v0 = pile.p.length / 3;
    const top = V(x, y + high + rnd(-0.06, 0.05), z);
    tube(pile, [V(x, y - 0.15, z), V(x, y + high * 0.5, z).addScaledVector(lean, 0.5), top.add(lean)], (t) => r * (1.12 - 0.22 * t), 6, { rough: 0.3, cap: true, tint: POST });
    return { x, z, y, r, high: top.y - y, top, v0, v1: pile.p.length / 3, whole: true, panels: [] };
  }

  /** A split rail fence through the given corners, following the land. */
  run(pile, corners, spacing = 2.4) {
    const { tube, line, rnd } = this.kit;
    let last = null;
    for (let s = 1; s < corners.length; s++) {
      const [ax, az] = corners[s - 1], [bx, bz] = corners[s], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / spacing));
      for (let k = 0; k <= n; k++) {
        const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n;
        if (k || s === 1) { last = this.post(pile, x, z, 1.35, 0.085); this.posts.push(last); }
        if (k === n) break;
        const x2 = ax + (bx - ax) * (k + 1) / n, z2 = az + (bz - az) * (k + 1) / n;
        const panel = { a: [x, z], b: [x2, z2], rails: [], posts: [last, null], boxes: [], down: false, pushed: 0, last: -9, bent: 0, nx: 0, nz: 0 };
        for (const h of HEIGHTS) {
          const a = V(x, height(x, z) + h + rnd(-0.04, 0.04), z), b = V(x2, height(x2, z2) + h + rnd(-0.04, 0.04), z2);
          a.lerp(b, -0.035); b.lerp(a, -0.035);
          const r = rnd(0.04, 0.058), v0 = pile.p.length / 3;
          tube(pile, line(a, b, 2, 0.028), () => r * rnd(0.85, 1.12), SIDES, { rough: 0.35, tint: RAIL });
          panel.rails.push({ a, b, r, h, v0, v1: pile.p.length / 3, whole: true, tough: rand(330, 560) });
        }
        // boxes stay axis aligned: one covers a straight panel, a slanted one takes short steps
        const steps = ax === bx || az === bz ? 1 : Math.ceil(Math.hypot(x2 - x, z2 - z) / 0.7);
        for (let i = 0; i < steps; i++) {
          const box = { x: x + (x2 - x) * (i + 0.5) / steps, z: z + (z2 - z) * (i + 0.5) / steps, hx: Math.abs(x2 - x) / steps / 2 + 0.09, hz: Math.abs(z2 - z) / steps / 2 + 0.09, rail: panel };
          panel.boxes.push(box); this.blockers.push(box);
        }
        this.panels.push(panel);
        last.panels.push(panel); // its far post is the next one made
      }
    }
  }

  /** The one mesh of standing wood, one of loose wood and one of splinters. */
  build(pile, material) {
    for (const p of this.panels) { // the far post of each panel
      const post = this.posts.find((o) => o.x === p.b[0] && o.z === p.b[1]);
      p.posts[1] = post; post.panels.push(p);
    }
    const mesh = this.mesh = new THREE.Mesh(pile.build(), material);
    mesh.name = 'fence'; mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.version = 0;
    this.rest = mesh.geometry.attributes.position.array.slice();

    const g = new THREE.BufferGeometry(), n = SLOTS * VERTS;
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['tint', 4], ['paint', 4]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage));
    const index = new Uint32Array(SLOTS * INDICES);
    for (let s = 0, o = 0; s < SLOTS; s++) {
      const b = s * VERTS, ring = TEETH + 1;
      for (let k = 0; k < 2; k++) for (let i = 0; i < TEETH; i++) {
        const a = b + k * ring + i;
        for (const v of [a, a + ring + 1, a + 1, a, a + ring, a + ring + 1]) index[o++] = v;
      }
      for (const [end, flip] of [[0, true], [1, false]]) {
        const c = b + 3 * ring + end * (TEETH + 2);
        for (let i = 0; i < TEETH; i++) for (const v of flip ? [c, c + 1 + i, c + 2 + i] : [c, c + 2 + i, c + 1 + i]) index[o++] = v;
      }
    }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setDrawRange(0, INDICES); // one empty slot drawn from the start, so the first break does not stutter
    const loose = this.loose = new THREE.Mesh(g, material);
    loose.name = 'loose'; loose.castShadow = loose.receiveShadow = true; loose.frustumCulled = false;
    this.local = []; // each slot's shape about its own middle

    const chip = new THREE.ConeGeometry(0.009, 1, 3), m = new THREE.MeshStandardNodeMaterial({ color: 0xd9b27a, roughness: 0.85 });
    this.splinters = new THREE.InstancedMesh(chip, m, CHIPS);
    this.splinters.frustumCulled = false; this.splinters.receiveShadow = true;
    M.makeScale(0, 0, 0);
    for (let i = 0; i < CHIPS; i++) { this.splinters.setMatrixAt(i, M); this.chips.push({ on: false, at: V(), v: V(), q: new THREE.Quaternion(), spin: V(), len: 0 }); }
    this.chip = 0;
    return [mesh, loose, this.splinters];
  }

  /** Dust and sound come from the game. Returns what the horse's path calls when he meets a rail. */
  arm(dust, sound) {
    this.dust = dust; this.sound = sound;
    return (box, stride, point, clear) => {
      const lost = this.hit(box.rail, { x: point.x + origin.x, z: point.z + origin.z, vx: Math.sin(stride.yaw) * stride.speed, vz: Math.cos(stride.yaw) * stride.speed, mass: HORSE, height: clear });
      stride.speed = Math.max(0, stride.speed - lost);
      return box.rail.down;
    };
  }

  // ---------------------------------------------------------------- the blow
  /** A body at (x, z) moving at (vx, vz) touches a panel; `height` is how far it is clear of the ground. Returns the speed it loses, m/s. */
  hit(panel, { x, z, vx, vz, mass = HORSE, height: clear = 0 }) {
    if (panel.down) return 0;
    if (panel.post) return clear >= 0.35 ? 0 : this.stake(panel, x, z, vx, vz);
    const [ax, az] = panel.a, dx = panel.b[0] - ax, dz = panel.b[1] - az, long = Math.hypot(dx, dz), u = clamp(((x - ax) * dx + (z - az) * dz) / long / long, 0.02, 0.98);
    let nx = -dz / long, nz = dx / long, into = vx * nx + vz * nz;
    if (into < 0) { nx = -nx; nz = -nz; into = -into; }
    const speed = Math.hypot(vx, vz), rails = panel.rails.filter((r) => r.whole && r.h > clear);
    if (!rails.length) return 0;
    const blow = { u, vx, vz, x: ax + dx * u, z: az + dz * u };
    if (clear >= 0.35) { // hooves or belly clip what they do not clear
      for (const r of rails) this.pop(panel, r, blow);
      this.crack(blow, 0.55); this.settle(panel);
      return speed - Math.sqrt(Math.max(0, speed * speed - (300 * rails.length) / mass));
    }
    // bending work to snap each rail: more for a thick or long one, and more near a post than mid span
    const need = rails.reduce((s, r) => s + r.tough * (r.r / 0.049) * (long / 2.4) * (1 + 0.4 * (2 * u - 1) ** 2), 0), have = 0.5 * mass * into * into;
    if (have < need) { if (into > speed * 0.4) this.lean(panel, nx, nz, blow); return 0; }
    let spent = need;
    for (const r of rails) {
      spent += 0.5 * WOOD * Math.PI * r.r * r.r * long * speed * speed; // the wood has to be got moving too
      this.snap(panel, r, blow);
    }
    // a post taken head on goes too
    const end = u * long < 0.34 ? 0 : (1 - u) * long < 0.34 ? 1 : -1;
    if (end >= 0 && panel.posts[end].whole) {
      const left = have - spent, post = panel.posts[end];
      if (left > 1700) { this.fell(post, blow); spent += 1500; } else if (left > 500) { this.tilt(post, vx / speed, vz / speed, blow); spent += 500; }
    }
    this.crack(blow, clamp(0.7 + speed * 0.05, 0.7, 1.2)); this.settle(panel);
    return speed - Math.sqrt(Math.max(0, speed * speed - (2 * spent) / mass));
  }

  /** Too slow to break it: the rails creak and give, and if he keeps on they come out of their posts one after another. */
  lean(panel, nx, nz, blow) {
    const gap = this.clock - panel.last;
    panel.last = this.clock; panel.nx = nx; panel.nz = nz;
    if (gap > 0.35) { panel.pushed = 0; this.say('creak', blow.x, height(blow.x, blow.z) + 0.9, blow.z, 0.8); return; }
    const was = panel.pushed;
    panel.pushed += gap;
    if (was < 0.35 && panel.pushed >= 0.35) this.say('creak', blow.x, height(blow.x, blow.z) + 1, blow.z, 1);
    if (was < 0.7 && panel.pushed >= 0.7) {
      const rails = panel.rails.filter((r) => r.whole).reverse(), shove = { u: blow.u, x: blow.x, z: blow.z, vx: nx * 1.3, vz: nz * 1.3 };
      rails.forEach((rail, i) => this.later.push({ t: this.clock + i * 0.16, panel, rail, blow: shove }));
    }
  }

  /** Bows the rails of a panel that is being leaned on. */
  bend(panel, k) {
    const attr = this.mesh.geometry.attributes.position, p = attr.array, o = this.rest;
    for (const r of panel.rails) if (r.whole) {
      const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, l2 = dx * dx + dz * dz;
      for (let i = r.v0 * 3; i < r.v1 * 3; i += 3) {
        const s = Math.sin(Math.PI * clamp(((o[i] - r.a.x) * dx + (o[i + 2] - r.a.z) * dz) / l2, 0, 1)) * k * r.h * 0.085;
        p[i] = o[i] + panel.nx * s; p[i + 2] = o[i + 2] + panel.nz * s;
      }
      dirty(attr, r.v0 * 3, (r.v1 - r.v0) * 3);
    }
    panel.bent = k;
  }

  /** Takes a rail or post out of the standing wood by drawing it all to one point. */
  hide(part) {
    const attr = this.mesh.geometry.attributes.position, p = attr.array, i0 = part.v0 * 3;
    for (let i = i0; i < part.v1 * 3; i += 3) { p[i] = p[i0]; p[i + 1] = p[i0 + 1]; p[i + 2] = p[i0 + 2]; }
    dirty(attr, i0, part.v1 * 3 - i0);
    part.whole = false;
    this.mesh.userData.version++;
  }

  /** A panel with no rail left stops being in anyone's way. */
  settle(panel) {
    if (panel.down || panel.rails.some((r) => r.whole)) return;
    panel.down = true;
    for (const b of panel.boxes) this.drop(b);
    for (const post of panel.posts) if (post.whole && !post.box && post.panels.every((p) => p.down)) { // left standing alone, it is still solid
      post.box = { x: post.x, z: post.z, hx: 0.09, hz: 0.09, rail: { post, down: false } };
      this.blockers.push(post.box);
    }
  }

  drop(box) { const i = this.blockers.indexOf(box); if (i >= 0) this.blockers.splice(i, 1); }

  /** A lone post: a walk stops at it, anything faster takes it over. */
  stake(stake, x, z, vx, vz) {
    const speed = Math.hypot(vx, vz), into = ((stake.post.x - x) * vx + (stake.post.z - z) * vz) / (Math.hypot(stake.post.x - x, stake.post.z - z) || 1), have = 0.5 * HORSE * Math.max(0, into) ** 2;
    if (have < 900) return 0;
    const blow = { u: 0.5, x, z, vx, vz }, took = have > 2600 ? 1500 : 500;
    if (have > 2600) this.fell(stake.post, blow); else this.tilt(stake.post, vx / speed, vz / speed, blow);
    this.crack(blow, 0.9);
    return speed - Math.sqrt(Math.max(0, speed * speed - (2 * took) / HORSE));
  }

  /** The rail breaks where it was struck, or one end just jumps out of its post. */
  snap(panel, rail, blow) {
    const { a, b, r } = rail, u = clamp(blow.u + rand(-0.09, 0.09), 0.16, 0.84);
    this.hide(rail);
    const whole = Math.random() < 0.22;
    if (whole) { // held at the far post, swinging
      const keep = u < 0.5 ? 1 : 0;
      if (panel.posts[keep].whole) { this.hang(keep ? b : a, keep ? a : b, r, RAIL, blow, false); return; }
    }
    const mid = V().lerpVectors(a, b, u);
    for (const [from, to, post] of [[a, mid, panel.posts[0]], [b, mid, panel.posts[1]]]) {
      if (post.whole && Math.random() < 0.3) this.hang(from, to, r, RAIL, blow, true);
      else this.fling(from, to, r, RAIL, blow, false, true);
    }
    this.burst(mid, blow, 9);
  }

  /** Knocked clean out of both posts in one piece. */
  pop(panel, rail, blow) {
    this.hide(rail);
    this.fling(rail.a, rail.b, rail.r, RAIL, blow, false, false, 0.55);
    this.settle(panel);
  }

  /** A post snaps just above the ground; whatever rails it held lose that end. */
  fell(post, blow) {
    this.unstake(post);
    this.hide(post);
    const cut = V(post.x, post.y + 0.14, post.z), foot = V(post.x, post.y - 0.08, post.z);
    this.piece(foot, cut, post.r * 1.08, POST, false, true); // the stump
    this.fling(cut, post.top, post.r * 0.94, POST, blow, true, false, 0.5);
    this.burst(cut, blow, 14);
    this.loosen(post, blow);
  }

  /** Or it is only shoved over in the ground. */
  tilt(post, dx, dz, blow) {
    this.unstake(post);
    this.later.push({ t: this.clock, post, dx, dz, k: 0, to: rand(0.45, 0.8) });
    post.whole = false;
    this.loosen(post, blow);
  }

  unstake(post) {
    if (!post.box) return;
    post.box.rail.down = true;
    this.drop(post.box);
  }

  loosen(post, blow) {
    for (const o of this.posts) if (o !== post && o.whole && Math.abs(o.x - post.x) < 0.05 && Math.abs(o.z - post.z) < 0.05) { this.unstake(o); this.hide(o); this.loosen(o, blow); }
    for (const panel of post.panels) {
      const end = panel.posts[0] === post ? 0 : 1, other = panel.posts[1 - end];
      for (const rail of panel.rails) if (rail.whole) {
        this.hide(rail);
        const from = end ? rail.a : rail.b, to = end ? rail.b : rail.a, soft = { u: 0.9, x: blow.x, z: blow.z, vx: blow.vx * 0.15, vz: blow.vz * 0.15 };
        if (other.whole) this.hang(from, to, rail.r, RAIL, soft, false); else this.fling(from, to, rail.r, RAIL, soft, false, false, 0.3);
      }
      this.settle(panel);
    }
  }

  // ---------------------------------------------------------------- loose wood
  /** A new loose length from a to b, with splintered ends where told. */
  piece(a, b, r, tint, jagA, jagB) {
    if (this.pieces.length >= SLOTS) return null;
    const slot = this.pieces.length, len = Math.max(0.1, a.distanceTo(b)), m = WOOD * Math.PI * r * r * len;
    const p = { slot, len, r, m, ip: m * (len * len / 12 + r * r / 4), ia: m * r * r / 2, at: V().addVectors(a, b).multiplyScalar(0.5), v: V(), L: V(), q: new THREE.Quaternion().setFromUnitVectors(UP, V().subVectors(b, a).normalize()), pin: null, w: V(), awake: false, calm: 0, age: 0, E: 0, nudged: -9 };
    const local = new Float32Array(VERTS * 6), g = this.loose.geometry, uvs = g.attributes.uv, tints = g.attributes.tint, paint = g.attributes.paint;
    const ou = Math.random(), ov = Math.random(), id = Math.random(), rough = Array.from({ length: SIDES }, () => 1 + rand(-0.17, 0.17));
    const jag = [jagA, jagB].map((j) => Array.from({ length: TEETH }, (_, i) => (j ? (i % 2 ? rand(-0.06, 0.01) : rand(0.03, 0.14)) : 0))); // long slivers and short, along the grain
    let n = 0;
    const vert = (x, y, z, nx, ny, nz, u, v, c) => {
      local.set([x, y, z, nx, ny, nz], n * 6);
      const i = slot * VERTS + n++;
      uvs.setXY(i, u, v); tints.setXYZW(i, c[0], c[1], c[2], 0.92); paint.setXYZW(i, 0, 0, 0, id);
    };
    const ring = (k, s) => {
      const i = s % TEETH, side = i >> 1, next = (side + (i & 1)) % SIDES, a = (side / SIDES) * Math.PI * 2, b = (next / SIDES) * Math.PI * 2;
      const c = (Math.cos(a) + Math.cos(b)) / 2, sn = (Math.sin(a) + Math.sin(b)) / 2, wide = r * (rough[side] + rough[next]) / 2;
      return { x: c * wide, y: -len / 2 + (len * k) / 2 + (k === 0 ? -jag[0][i] : k === 2 ? jag[1][i] : 0), z: sn * wide, c, sn };
    };
    for (let k = 0; k < 3; k++) for (let s = 0; s <= TEETH; s++) { const q = ring(k, s); vert(q.x, q.y, q.z, q.c, 0, q.sn, (s / TEETH) * r * 10 + ou, (len * k) / 2 * 0.8 + ov, tint); }
    for (const [k, way, j] of [[0, -1, jagA], [2, 1, jagB]]) {
      const tone = j ? PALE : tint.map((x) => x * 0.7);
      vert(0, way * (len / 2 - (j ? 0.03 : 0)), 0, 0, way, 0, ou, ov, tone);
      for (let s = 0; s <= TEETH; s++) { const q = ring(k, s); vert(q.x, q.y, q.z, j ? q.c * 0.7 : 0, way * (j ? 0.7 : 1), j ? q.sn * 0.7 : 0, ou + q.x * 2, ov + q.z * 2, tone); }
    }
    for (const attr of [uvs, tints, paint]) attr.needsUpdate = true;
    this.local[slot] = local;
    this.pieces.push(p);
    g.setDrawRange(0, this.pieces.length * INDICES);
    this.draw(p);
    return p;
  }

  /** Sends the length from a to b flying. a is the end at its post. */
  fling(a, b, r, tint, blow, jagA, jagB, share = 0.8) {
    const p = this.piece(a, b, r, tint, jagA, jagB);
    if (!p) return;
    const push = rand(share * 0.75, share * 1.15), speed = Math.hypot(blow.vx, blow.vz);
    p.v.set(blow.vx * push + rand(-0.5, 0.5), rand(0.5, 1.4) + Math.min(speed, 8) * 0.16, blow.vz * push + rand(-0.5, 0.5));
    // spin from where it was struck, off its middle
    W.set(blow.x, p.at.y, blow.z).sub(p.at);
    if (W.lengthSq() < 0.01) W.subVectors(b, a).multiplyScalar(0.3);
    T.set(blow.vx, rand(-0.6, 0.6), blow.vz);
    W.cross(T).multiplyScalar(0.9 / Math.max(0.35, p.len * p.len / 4)).clampLength(0, 11);
    W.x += rand(-1.5, 1.5); W.y += rand(-1.5, 1.5); W.z += rand(-1.5, 1.5);
    p.L.copy(W).multiplyScalar(p.ip);
    this.wake(p);
  }

  /** Held at end a, free to swing. */
  hang(a, b, r, tint, blow, jag) {
    const p = this.piece(a, b, r, tint, false, jag);
    if (!p) return;
    p.pin = a.clone();
    A.subVectors(b, a).normalize();
    p.w.crossVectors(A, T.set(blow.vx, rand(-0.5, 0.5), blow.vz)).multiplyScalar(0.55 / p.len).clampLength(0, 6);
    this.wake(p);
  }

  wake(p) { p.awake = true; p.calm = p.age = 0; p.E = this.energy(p); }

  /** Joules: of motion and of height. */
  energy(p) {
    if (p.pin) return 0.5 * (p.m * p.len * p.len / 3) * p.w.lengthSq() + p.m * G * p.at.y;
    A.set(0, 1, 0).applyQuaternion(p.q);
    const la = p.L.dot(A);
    return 0.5 * p.m * p.v.lengthSq() + 0.5 * (p.L.lengthSq() / p.ip + la * la * (1 / p.ia - 1 / p.ip)) + p.m * G * p.at.y;
  }

  /** How far the lowest drawn point of a piece is over the ground: below zero it is sunk in. */
  clearance(p) {
    const local = this.local[p.slot];
    let low = 9;
    for (let i = 0; i < local.length; i += 6) { P.set(local[i], local[i + 1], local[i + 2]).applyQuaternion(p.q).add(p.at); low = Math.min(low, P.y - height(P.x, P.z)); }
    return low;
  }

  swing(p, h) {
    A.set(0, 1, 0).applyQuaternion(p.q);
    // gravity about the pin, and the drag of a splintered socket
    p.w.addScaledVector(T.crossVectors(A, N.set(0, -G, 0)), h * 1.5 / p.len).multiplyScalar(1 - 1.4 * h);
    const rate = p.w.length();
    if (rate > 1e-5) p.q.premultiply(Q.setFromAxisAngle(K.copy(p.w).divideScalar(rate), rate * h));
    A.set(0, 1, 0).applyQuaternion(p.q);
    P.copy(p.pin).addScaledVector(A, p.len);
    const low = height(P.x, P.z) + p.r;
    let touch = false;
    if (P.y < low) { // the free end comes to rest on the ground
      touch = true;
      const rise = clamp((low - p.pin.y) / p.len, -1, 1), flat = Math.hypot(A.x, A.z) || 1e-4, k = Math.sqrt(1 - rise * rise) / flat;
      K.set(A.x * k, rise, A.z * k);
      p.q.premultiply(Q.setFromUnitVectors(A, K));
      A.copy(K);
      T.crossVectors(p.w, A); // the way the end is moving
      if (T.y < 0) p.w.multiplyScalar(0.3);
    }
    p.at.copy(p.pin).addScaledVector(A, p.len / 2);
    const E = this.energy(p);
    if (E > p.E) { const pe = p.m * G * p.at.y, ke = E - pe; p.w.multiplyScalar(ke > 0 ? Math.sqrt(Math.max(0, p.E - pe) / ke) : 0); }
    p.E = Math.min(p.E, this.energy(p));
    p.calm = p.w.lengthSq() < (touch ? 0.3 : 0.01) ? p.calm + h : 0;
    if (p.calm > 0.4) { p.awake = false; p.w.set(0, 0, 0); }
  }

  /** Impulse response of the inertia: out = I^-1 x, for a rod lying along A. */
  turn(p, x, out) { const a = x.dot(A) * (1 / p.ia - 1 / p.ip); return out.copy(x).multiplyScalar(1 / p.ip).addScaledVector(A, a); }

  /** A blow at point R along N, felt by speed and spin. */
  impulse(p, n, j) {
    p.v.addScaledVector(n, j / p.m);
    p.L.addScaledVector(T.crossVectors(R, n), j);
  }

  give(p, n) { T.crossVectors(R, n); this.turn(p, T, J); return 1 / p.m + J.cross(R).dot(n); }

  step(p, h) {
    p.v.y -= G * h;
    p.at.addScaledVector(p.v, h);
    // a rod turns about its own momentum, and about its length
    A.set(0, 1, 0).applyQuaternion(p.q);
    const l = p.L.length();
    if (l > 1e-7) {
      const spin = p.L.dot(A) * (1 / p.ia - 1 / p.ip);
      p.q.premultiply(Q.setFromAxisAngle(K.copy(p.L).divideScalar(l), (l / p.ip) * h));
      A.set(0, 1, 0).applyQuaternion(p.q);
      p.q.premultiply(Q.setFromAxisAngle(A, spin * h)).normalize();
      A.set(0, 1, 0).applyQuaternion(p.q);
    }
    let lift = 0, touch = false;
    for (let k = -1; k <= 1; k++) {
      R.copy(A).multiplyScalar((k * p.len) / 2); R.y -= p.r;
      P.copy(p.at).add(R);
      const sunk = height(P.x, P.z) - P.y;
      if (sunk < -0.002) continue;
      touch = true; lift = Math.max(lift, sunk);
      this.turn(p, p.L, W);
      const vy = T.crossVectors(W, R).add(p.v).y;
      if (vy >= 0) continue;
      const j = (-(vy < -1.2 ? 1.28 : 1) * vy) / this.give(p, UP);
      this.impulse(p, UP, j);
      this.turn(p, p.L, W);
      N.crossVectors(W, R).add(p.v); N.y = 0;
      const slide = N.length();
      if (slide > 1e-4) { N.divideScalar(-slide); this.impulse(p, N, Math.min(slide / this.give(p, N), 0.65 * j)); }
    }
    if (lift > 0) p.at.y += lift;
    if (touch) { const k = 1 - 2.5 * h; p.L.multiplyScalar(k); p.v.x *= k; p.v.z *= k; } // splinters and grass stop it rolling
    // lifting it out of the ground must not give it anything for free
    const E = this.energy(p);
    if (E > p.E) {
      const pe = p.m * G * p.at.y, ke = E - pe;
      if (p.E > pe && ke > 0) { const f = Math.sqrt((p.E - pe) / ke); p.v.multiplyScalar(f); p.L.multiplyScalar(f); }
      else { p.v.y = Math.min(p.v.y, 0); p.L.multiplyScalar(0.5); } // no room left: it may only fall
    }
    p.E = Math.min(p.E, this.energy(p));
    this.turn(p, p.L, W);
    p.age += h;
    p.calm = touch && p.v.lengthSq() < 0.02 && W.lengthSq() < 0.5 ? p.calm + h : 0;
    if (p.calm > 0.3 || p.age > 10 && touch) {
      const gap = this.clearance(p);
      if (gap > -0.003 || gap < -0.008) p.at.y -= gap + 0.003; // and now it lies still, bedded in by a hair
      p.awake = false; p.v.set(0, 0, 0); p.L.set(0, 0, 0); p.E = this.energy(p);
    }
  }

  /** Puts a piece's shape where it now is. */
  draw(p) {
    const g = this.loose.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array, local = this.local[p.slot];
    M.compose(p.at, p.q, ONE);
    const e = M.elements;
    for (let i = 0, o = p.slot * VERTS * 3; i < VERTS * 6; i += 6, o += 3) {
      const x = local[i], y = local[i + 1], z = local[i + 2], a = local[i + 3], b = local[i + 4], c = local[i + 5];
      pos[o] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      nor[o] = e[0] * a + e[4] * b + e[8] * c; nor[o + 1] = e[1] * a + e[5] * b + e[9] * c; nor[o + 2] = e[2] * a + e[6] * b + e[10] * c;
    }
    dirty(g.attributes.position, p.slot * VERTS * 3, VERTS * 3); dirty(g.attributes.normal, p.slot * VERTS * 3, VERTS * 3);
  }

  /** His hooves and chest push about whatever lies or hangs in their way. */
  nudge(stride) {
    const hx = stride.place.x + origin.x, hz = stride.place.z + origin.z;
    if (stride.speed < 0.25) return;
    const sx = Math.sin(stride.yaw), sz = Math.cos(stride.yaw);
    for (const p of this.pieces) {
      if (Math.abs(p.at.x - hx) > 2.6 || Math.abs(p.at.z - hz) > 2.6 || this.clock - p.nudged < 0.6 || p.age < 0.8 && p.awake) continue;
      A.set(0, 1, 0).applyQuaternion(p.q);
      for (let i = 0; i < 5; i++) { // four hooves, then his chest
        const leg = stride.legs[i], x = i < 4 ? leg.at.x + origin.x : hx + sx * 0.9, z = i < 4 ? leg.at.z + origin.z : hz + sz * 0.9, y = i < 4 ? leg.at.y + 0.08 : stride.place.y + 0.95;
        const s = clamp((x - p.at.x) * A.x + (y - p.at.y) * A.y + (z - p.at.z) * A.z, -p.len / 2, p.len / 2);
        P.copy(p.at).addScaledVector(A, s);
        if (Math.hypot(P.x - x, P.z - z) > p.r + (i < 4 ? 0.2 : 0.34) || Math.abs(P.y - y) > (i < 4 ? 0.16 : 0.4)) continue;
        const v = stride.speed;
        p.nudged = this.clock;
        if (p.pin) p.w.crossVectors(A, T.set(sx * v, 0.3, sz * v)).multiplyScalar(0.7 / p.len).clampLength(0, 5);
        else {
          p.v.set(sx * v * 0.45 + rand(-0.2, 0.2), 0.25 + v * 0.07, sz * v * 0.45 + rand(-0.2, 0.2));
          p.L.crossVectors(R.copy(A).multiplyScalar(s), T.set(sx * v, 0, sz * v)).multiplyScalar(p.m * 0.3);
        }
        this.wake(p);
        break;
      }
    }
  }

  // ---------------------------------------------------------------- splinters, dust, noise
  burst(at, blow, n) {
    for (let i = 0; i < n; i++) {
      const c = this.chips[this.chip = (this.chip + 1) % CHIPS];
      c.on = true; c.len = rand(0.03, 0.14);
      c.at.set(at.x + rand(-0.06, 0.06), at.y + rand(-0.05, 0.05), at.z + rand(-0.06, 0.06));
      c.v.set(blow.vx * rand(0.2, 0.9) + rand(-1.4, 1.4), rand(0, 2.6), blow.vz * rand(0.2, 0.9) + rand(-1.4, 1.4));
      c.spin.set(rand(-14, 14), rand(-14, 14), rand(-14, 14));
      c.q.setFromAxisAngle(T.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), rand(0, 6));
    }
  }

  chipsStep(dt) {
    let any = false;
    for (let i = 0; i < CHIPS; i++) {
      const c = this.chips[i];
      if (!c.on) continue;
      any = true;
      c.v.y -= G * dt; c.v.multiplyScalar(1 - 1.2 * dt); c.at.addScaledVector(c.v, dt);
      const rate = c.spin.length(), low = height(c.at.x, c.at.z) + 0.008;
      c.q.premultiply(Q.setFromAxisAngle(K.copy(c.spin).divideScalar(rate || 1), rate * dt));
      if (c.at.y < low && c.v.y < 0) { // lies flat where it lands
        c.at.y = low; c.on = false;
        A.set(0, 1, 0).applyQuaternion(c.q);
        c.q.premultiply(Q.setFromUnitVectors(A, K.set(A.x, 0, A.z).normalize()));
      }
      this.splinters.setMatrixAt(i, M.compose(c.at, c.q, T.set(1, c.len, 1)));
    }
    if (any) this.splinters.instanceMatrix.needsUpdate = true;
  }

  say(name, x, y, z, level) {
    this.sound?.play(name, { at: this.at[this.said = (this.said + 1) % 4].set(x - origin.x, y, z - origin.z), level });
  }

  crack(blow, level) {
    const y = height(blow.x, blow.z), speed = Math.hypot(blow.vx, blow.vz) || 1;
    if (this.clock - this.quiet > 0.08) this.say('crack', blow.x, y + 0.8, blow.z, level); // two panels at once are one noise
    this.quiet = this.clock;
    P.set(blow.x - origin.x, y + 0.5, blow.z - origin.z);
    for (let i = 0; i < 2; i++) this.dust?.kick(P, 3 + i * 3, 1, { x: -blow.vx / speed * 2, z: -blow.vz / speed * 2 });
  }

  // ---------------------------------------------------------------- every frame
  update(dt, stride) {
    if (dt <= 0) return;
    this.clock += dt;
    for (let i = this.later.length - 1; i >= 0; i--) {
      const l = this.later[i];
      if (l.post) { // going over
        l.k = Math.min(1, l.k + dt / 0.45);
        this.over(l.post, l.dx, l.dz, l.to * l.k * l.k);
        if (l.k === 1) { this.later.splice(i, 1); this.mesh.userData.version++; }
      } else if (this.clock >= l.t) {
        this.later.splice(i, 1);
        if (l.rail.whole) { this.pop(l.panel, l.rail, l.blow); this.crack(l.blow, 0.5); }
      }
    }
    for (const panel of this.panels) if (panel.pushed > 0 || panel.bent) {
      const on = this.clock - panel.last < 0.12;
      const k = on ? Math.min(1, panel.pushed / 0.7 + 0.25) : Math.max(0, panel.bent - dt * 4);
      if (!on && this.clock - panel.last > 0.35) panel.pushed = 0;
      if (k !== panel.bent && !panel.down) this.bend(panel, k); else if (panel.down) panel.bent = panel.pushed = 0;
    }
    this.nudge(stride);
    const n = Math.ceil(dt / H - 1e-6), h = dt / n;
    for (const p of this.pieces) if (p.awake) {
      for (let i = 0; i < n && p.awake; i++) p.pin ? this.swing(p, h) : this.step(p, h);
      this.draw(p);
    }
    this.chipsStep(Math.min(dt, 0.05));
  }

  /** Stands a post over at an angle, turning about its foot. */
  over(post, dx, dz, angle) {
    const attr = this.mesh.geometry.attributes.position, p = attr.array, o = this.rest;
    Q.setFromAxisAngle(K.set(dz, 0, -dx).normalize(), angle);
    for (let i = post.v0 * 3; i < post.v1 * 3; i += 3) {
      T.set(o[i] - post.x, o[i + 1] - post.y, o[i + 2] - post.z).applyQuaternion(Q);
      p[i] = post.x + T.x; p[i + 1] = post.y + T.y; p[i + 2] = post.z + T.z;
    }
    dirty(attr, post.v0 * 3, (post.v1 - post.v0) * 3);
  }
}
