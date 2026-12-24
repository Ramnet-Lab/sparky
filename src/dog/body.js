/**
 * How Cuervo moves. A paw on the ground stays exactly where it landed; the trunk rides on the push of the paws that
 * bear (gravity and the legs' forces are integrated, not drawn); every leg bends only as far as a dog's does.
 * Axes of the skeleton: x to his left, y up, z forward. All his bones rest unturned.
 *
 * Any animal with Cuervo's bone names moves by this. Lengths below are written for Cuervo and multiplied by k, how this
 * one's rest pose compares with his. A `size` other than 1 shrinks the whole animal: everything here stays in its own
 * units inside a group scaled by size, and its clock runs by 1/sqrt(size), so a small one steps and falls quicker.
 * Outside, everything is scene meters: place, headAt, noseAt, onPaw, look, nose, put, shift, and update's m/s and rad/s.
 */
import * as THREE from 'three/webgpu';

const { clamp, lerp } = THREE.MathUtils, PI = Math.PI, G = 9.81;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const frac = (x) => x - Math.floor(x), near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const soft = (x, a = 0, b = 1) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const X = V(1), Y = V(0, 1), Z = V(0, 0, 1);

/** A value that is pulled to where it should be without passing it. */
class Spring {
  constructor(v = 0) { this.v = v; this.d = 0; }
  to(target, dt, time = 0.18) { // time: about how long it takes to get there
    const w = 2 / time, x = w * dt, k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x), off = this.v - target, t = (this.d + w * off) * dt;
    this.d = (this.d - w * t) * k; this.v = target + (off + t) * k;
    return this.v;
  }
}
/** Something that hangs: carried along late by whatever it hangs from. */
class Swing {
  constructor(hz, damp) { this.w = hz * 2 * PI; this.c = 2 * damp * this.w; this.v = 0; this.d = 0; }
  step(push, dt, most) { this.d += (push - this.w * this.w * this.v - this.c * this.d) * dt; this.v += this.d * dt; if (Math.abs(this.v) > most) { this.v = clamp(this.v, -most, most); this.d *= 0.4; } return this.v; }
}

// stride time and share of it on the ground, by speed; and the order his feet come down in, as parts of a stride: [hind L, hind R, fore L, fore R]
const TEMPO = [[0.1, 0.92, 0.74], [0.6, 0.74, 0.68], [1.3, 0.58, 0.60], [2.0, 0.48, 0.48], [3.4, 0.41, 0.41], [5, 0.40, 0.33], [7, 0.37, 0.27], [10, 0.34, 0.21], [13, 0.32, 0.17]];
const ORDER = { walk: [0, 0.5, 0.22, 0.72], trot: [0, 0.5, 0.5, 0], canter: [0, 0.18, 0.46, 0.24], gallop: [0, 0.15, 0.64, 0.46] };
const table = (rows, u) => { let i = 1; while (i < rows.length - 1 && u > rows[i][0]) i++; const a = rows[i - 1], b = rows[i], k = clamp((u - a[0]) / (b[0] - a[0]), 0, 1); return a.map((v, c) => lerp(v, b[c], k)); };

/** How he holds himself. drop, back: how far his middle sinks and moves; pitch: nose down; flex: back arched; squat: hocks on the ground; front, rear: how much of his weight lies on his ribs and on his rump; fore, hind: where the paws go, [out, ahead]. */
const STAND = { drop: 0, back: 0, pitch: 0, roll: 0, flex: 0, bend: 0, squat: 0, splay: 0, elbow: 0, neck: 0, head: 0, fore: [0, 0], hind: [0, 0], air: 0, front: 0, rear: 0, time: 0.32 };
const pose = (o) => ({ ...STAND, ...o });
export const POSES = {
  stand: STAND,
  sit: pose({ drop: 0.128, back: -0.115, pitch: -0.62, flex: 0.10, squat: 1, splay: 0.42, neck: 0.30, head: 0.05, fore: [-0.012, -0.055], hind: [0.030, 0.140], rear: 1, time: 0.55 }),
  lie: pose({ drop: 0.302, back: -0.02, pitch: 0.0, flex: 0.06, squat: 1, splay: 0.16, neck: -0.06, head: 0.02, fore: [0.012, 0.215], hind: [0.036, 0.165], elbow: 0.1, front: 1, rear: 1, time: 0.75 }),
  bow: pose({ drop: 0.115, back: -0.085, pitch: 0.47, flex: -0.10, neck: -0.62, head: -0.10, fore: [0.045, 0.285], hind: [0.02, -0.045], time: 0.26 }),
  belly: pose({ drop: 0.300, back: -0.02, roll: 2.72, flex: 0.06, bend: 0.13, squat: 0, splay: 0.75, air: 1, front: 1, rear: 1, time: 0.85 }),
  paw: pose({ drop: 0.012, back: -0.075, pitch: -0.26, flex: 0.04, neck: 0.05, hind: [0.012, 0.03], time: 0.2 }),
  tug: pose({ drop: 0.055, back: -0.055, pitch: 0.10, neck: -0.05, fore: [0.022, 0.075], hind: [0.030, 0.045], time: 0.3 }), // braced: his weight behind his forefeet
  drink: pose({ drop: 0.03, back: -0.02, pitch: 0.10, fore: [0.02, 0.05], time: 0.45 }),
  tuck: pose({ drop: 0.035, back: 0, pitch: -0.05, flex: 0.13, neck: -0.12, time: 0.25 }),
  stretch: pose({ drop: 0.125, back: -0.12, pitch: 0.42, flex: -0.14, neck: -0.45, head: -0.3, fore: [0.02, 0.29], hind: [0.0, -0.05], time: 0.7 }),
};

const AFOOT = new Set(['stand', 'tuck', 'drink', 'paw', 'tug']), GRIP = 16, REACH = 0.40, TAUT = 0.045; // TAUT: a leg this much too short for its paw is stretched out; both in leg lengths.
// GRIP: m/s² his paws can push him with; REACH: how far a paw he stands on may be from its place under him, in leg lengths
const SPINE = ['pelvis', 'spine1', 'spine2', 'chest'], SWAY = [0.20, 0.11, 0.02, 0], BEAN = [0.62, 0.40, 0.10, -0.16], TWIST = [0.22, 0.30, 0.36, 0.38];
const HF = { gap: 0, z: 0 }, HB = { gap: 0, z: 0 }, HH = { gap: 0, z: 0 };
/** This build against Cuervo's: h the height of the back, leg the hind legs, len nose to tail, wide the stance, snout head to nose tip. */
const ratio = (x) => Math.round(x * 1000) / 1000; // Cuervo comes out as exactly 1
const measure = (rest) => ({ h: ratio(rest.spine2.y / 0.51), leg: ratio(rest.thighL.y / 0.47), len: ratio((rest.toesFL.z - rest.toesHL.z) / 0.578), wide: ratio(rest.toesFL.x / 0.117), snout: 1 });
const OFFSET = V(), a1 = V(), a2 = V(), a3 = V(), a4 = V(), a5 = V(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), q1 = Q(), q2 = Q(), q3 = Q(), e1 = new THREE.Euler();
/** A turn whose first axis is `a` and whose second lies toward `side`. */
const frame = (a, side, out) => { a4.copy(side).addScaledVector(a, -side.dot(a)).normalize(); a5.crossVectors(a, a4); return out.makeBasis(a, a4, a5); };

/**
 * A tail of any length: a chain of springs carried by the hips. Each link wants to lie as it did at rest, lifted when
 * he is happy; it has weight, lags behind what he does, and stays on top of the ground.
 */
class Tail {
  constructor(body, coat) {
    const names = []; for (let i = 1; body.bones[`tail${i}`]; i++) names.push(`tail${i}`);
    const at = names.map((n) => body.rest[n]), n = at.length;
    this.names = names; this.way = names.map((_, i) => (i < n - 1 ? at[i + 1].clone().sub(at[i]) : at[i].clone().sub(at[i - 1]))); // the last link is as long as the one before
    this.long = this.way.map((w) => w.length()); this.way.forEach((w) => w.normalize());
    this.now = names.map(() => V()); this.old = names.map(() => V()); this.thick = names.map(() => 0); this.turn = Q(); this.fresh = true;
    // how thick each link is, from the skin that rides on it
    const g = coat.geometry, P = g.getAttribute('position'), I = g.getAttribute('skinIndex'), W = g.getAttribute('skinWeight'), bones = coat.skeleton.bones.map((b) => b.name), round = names.map(() => []), v = V(), w = V();
    for (let i = 0; i < P.count; i++) for (let c = 0; c < 4; c++) {
      const k = names.indexOf(bones[I.getComponent(i, c)]); if (k < 0 || W.getComponent(i, c) < 0.5) continue;
      v.fromBufferAttribute(P, i).sub(at[k]); const along = clamp(v.dot(this.way[k]), 0, this.long[k]);
      round[k].push(v.addScaledVector(w.copy(this.way[k]), -along).length());
    }
    round.forEach((r, i) => { r.sort((a, b) => a - b); this.thick[i] = r.length ? r[Math.floor(r.length * 0.85)] : 0.012; });
  }
  shift(x, z) { for (const p of [...this.now, ...this.old, ...(this.base ? [this.base] : [])]) { p.x += x; p.z += z; } }
  update(body, dt, wag) {
    const { names, way, long, now, old, thick } = this, n = names.length, { q, p, off, root } = body, happy = clamp(body.wagging, 0, 1), low = body.pose === 'tuck' ? 1 : 0;
    const base = a1.copy(off.tail1).applyQuaternion(q.pelvis).add(p.pelvis).applyQuaternion(root.quaternion).add(root.position), hips = q1.copy(root.quaternion).multiply(q.pelvis);
    const fresh = body.fresh || this.fresh, steps = Math.max(1, Math.ceil(dt / 0.008)), h = dt / steps; this.fresh = false;
    // it goes where he goes, all but a little: only that little makes it trail
    const gone = a5.copy(base).sub(this.base ??= base.clone()).multiplyScalar(fresh ? 0 : 0.92); this.base.copy(base);
    for (const P of [...now, ...old]) P.add(gone);
    for (let s = 0; s < steps; s++) {
      let from = base;
      for (let i = 0; i < n; i++) {
        const P = now[i], O = old[i], u = (i + 0.5) / n;
        // where this link would lie if nothing pulled on it: held up and waved when he is glad, down when he runs flat out
        const lift = happy * (0.55 + 0.75 * u) * (1 - low) - low * 0.35, swing = wag * (0.25 + 0.55 * u);
        const want = a2.copy(way[i]).applyQuaternion(q2.setFromEuler(e1.set(lift, swing, 0, 'YXZ'))).applyQuaternion(hips);
        const goal = a3.copy(from).addScaledVector(want, long[i]);
        if (fresh) { P.copy(goal); O.copy(goal); }
        else {
          a4.copy(P).sub(O).multiplyScalar(Math.exp(-h * 9)); O.copy(P); P.add(a4); P.y -= G * h * h;
          P.lerp(goal, ease(h, lerp(40, 14, u)));
        }
        const d = a4.copy(P).sub(from).normalize(), floor = body.ground(from.x + d.x * long[i], from.z + d.z * long[i]) + Math.max(thick[i], 0.008);
        const least = (floor - from.y) / long[i];
        if (d.y < least) { // it lies along the ground, or climbs back out of it as steeply as it has to
          const y = Math.min(least, 0.95), flat = Math.hypot(d.x, d.z), k = Math.sqrt(1 - y * y);
          if (flat > 1e-5) { d.x *= k / flat; d.z *= k / flat; } else { d.x = -Math.sin(body.yaw) * k; d.z = -Math.cos(body.yaw) * k; }
          d.y = y;
        }
        P.copy(from).addScaledVector(d, long[i]);
        from = P;
      }
    }
    // into each bone's own frame
    const inv = q2.copy(root.quaternion).invert(), parent = this.turn.copy(q.pelvis);
    let from = base;
    for (let i = 0; i < n; i++) {
      const dir = a2.copy(now[i]).sub(from).applyQuaternion(inv).normalize(), was = a3.copy(way[i]).applyQuaternion(parent);
      const turned = q3.setFromUnitVectors(was, dir).multiply(parent);
      body.bones[names[i]].quaternion.copy(q1.copy(parent).invert().multiply(turned));
      parent.copy(turned); from = now[i];
    }
  }
}

class Leg {
  constructor(body, k, s) { // k: 0 hind, 1 fore; s: 1 left, -1 right
    const at = (n) => body.rest[n + (s > 0 ? 'L' : 'R')], names = k ? ['scapula', 'humerus', 'radius', 'carpus', 'toesF'] : [null, 'thigh', 'shin', 'meta', 'toesH'];
    Object.assign(this, { k, s, names: names.map((n) => n && n + (s > 0 ? 'L' : 'R')), top: at(names[1]), knee: at(names[2]), ankle: at(names[3]), toe: at(names[4]) });
    this.home = V(this.toe.x, 0, this.toe.z);
    this.at = V(); this.from = V(); this.to = V(); this.rel = V(); this.off = 0.6; this.down = true; this.p = 0; this.lift = 0; this.free = 0; this.reach = V(); this.step = null; this.pitch = 0; this.curl = 0; this.give = V(); this.pull = 0; this.paddle = 0; this.on = null; this.limp = new Swing(1.7, 0.22); this.loose = 0; this.over = 0; this.way = 0; this.lifted = 0; this.beat = 0; this.load = 0;
    this.long = this.top.distanceTo(this.knee) + (k ? this.knee.distanceTo(this.toe) : this.knee.distanceTo(this.ankle)); // straight
  }
}

export class Body {
  /** bones: his skeleton by name. ground(x, z): height in scene meters. size: how big he is shown; 1 is as modeled. */
  constructor({ root: top, rig, bones, coat, index, collar, scale = 1, name }, ground, size = scale) {
    this.other = !!name && name !== 'cuervo'; // a build the numbers below were not tuned on: a little help, see bend and feel
    const root = rig ?? top;
    this.size = size; this.pace = Math.sqrt(size);
    this.collar = collar; this.root = root; this.bones = bones; this.ground = size === 1 ? ground : (x, z) => ground(x * size, z * size) / size;
    root.rotation.order = 'YXZ';
    this.rest = {}; this.off = {}; this.q = {}; this.p = {}; this.up = {};
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert(), list = [];
    bones.pelvis.traverse((b) => { if (b.isBone) list.push(b); });
    this.list = list;
    for (const b of list) { this.rest[b.name] = V().setFromMatrixPosition(b.matrixWorld).applyMatrix4(inv); this.q[b.name] = Q(); this.p[b.name] = V(); }
    for (const b of list) if (b !== bones.pelvis) this.off[b.name] = this.rest[b.name].clone().sub(this.rest[b.parent.name]);
    this.k = measure(this.rest); this.mid = V(0, 0.46 * this.k.h, -0.06 * this.k.len); // the middle of his trunk at rest
    this.place = V(); this.yaw = 0; this.speed = 0; this.spin = 0; this.velocity = V(); this.last = V();
    this.shove = V(); this.got = 1; // shove: which way and how fast something crowds him, m/s; got: how much of what he wanted his legs could give him
    this.legs = [[0, 1], [0, -1], [1, 1], [1, -1]].map(([k, s]) => new Leg(this, k, s));
    this.phase = 0; this.order = [...ORDER.walk]; this.gait = 'stand'; this.going = false;
    this.bounce = { y: 0, v: 0, a: 0, w: 0 }; // his trunk on his legs: height and pitch, and how fast they change
    this.level = { y: 0, pitch: new Spring(), roll: new Spring(), h: new Spring() };
    this.pose = 'stand'; this.s = {}; for (const [k, v] of Object.entries(STAND)) this.s[k] = Array.isArray(v) ? [new Spring(), new Spring()] : new Spring(v);
    this.side = 1; // the side he rolls to, or strikes with
    this.lean = new Spring(); this.arc = new Spring(); this.gather = 0;
    this.gaze = { yaw: new Spring(), pitch: new Spring(), tilt: new Spring(), neck: new Spring() };
    this.look = null; this.heading = 0; this.across = 0; this.pivot = 0; this.stepping = 0; // look: a scene point; heading: how far off to the side he means to go
    this.tilt = 0; this.nose = null; // nose: height above the ground he wants it at, or null
    this.dip = 0; this.wag = 0; this.wiggle = 0; this.excite = 0; this.breath = 0; this.mouth = new Spring(); this.gape = 0; this.pant = 0; this.shake = 0; this.kick = 0; this.box = 0; this.hop = 0; this.squint = 0; this.lick = 0; this.lap = 0; this.grip = 0; // grip: his teeth are shut on something
    this.puts = 0; this.loose = false; // loose: a Doll has him, and the ground is its business
    this.clock = Math.random() * 9; this.blink = 2; this.shut = 0;
    this.hang = { earLx: new Swing(3.6, 0.28), earLz: new Swing(3.6, 0.28), earRx: new Swing(3.2, 0.26), earRz: new Swing(3.2, 0.26), flew: new Swing(5, 0.25), flewz: new Swing(5, 0.25), tongue: new Swing(2.6, 0.22), tongz: new Swing(2.6, 0.22) };
    this.headAt = V(); this.headV = V(); this.headA = V(); this.fresh = true;
    this.onPaw = null; this.wagging = 0; this.beat = 0; this.noseAt = V();
    this.eyes = { yaw: 0, pitch: 0, t: 0 };
    this.bean = 0; this.hips = new Spring(); this.wave = [0, 0, 0, 0, 0]; this.contact = { dy: 0, dp: 0, up: new Spring(), tip: new Spring(), head: 0, fall: 0 };
    this.sky = 0; this.jolt = 0; this.stretch = 0; this.away = new Spring(); this.propped = 0; this.air = new Spring(); this.proud = 0; this.air2 = new Spring();
    this.tail = bones.tail3 ? new Tail(this, coat) : null; // a nub is just wagged; a real tail is its own thing
    this.feel(coat, index);
  }

  /** Points of his skin that can meet the ground, about 3 cm apart, with the bones that carry them. */
  feel(coat, index) {
    const g = coat.geometry, P = g.getAttribute('position'), I = g.getAttribute('skinIndex'), W = g.getAttribute('skinWeight'), names = coat.skeleton.bones.map((b) => b.name), seen = new Set();
    this.touch = { front: [], rear: [], head: [], earL: [], earR: [] };
    const trunk = { pelvis: 'rear', spine1: 'rear', spine2: 'front', chest: 'front', scapulaL: 'front', scapulaR: 'front', neck1: 'front', thighL: 'rear', thighR: 'rear', neck2: 'head', neck3: 'head', head: 'head', jaw: 'head', flewL: 'head', flewR: 'head' };
    for (const i of index) {
      const v = V().fromBufferAttribute(P, i), key = [v.x, v.y, v.z].map((c) => Math.round(c / 0.03)).join(); if (seen.has(key)) continue;
      let best = 0; for (let c = 1; c < 4; c++) if (W.getComponent(i, c) > W.getComponent(i, best)) best = c;
      const top = names[I.getComponent(i, best)];
      if (top.startsWith('ear')) {
        seen.add(key);
        if (this.other) this.touch.head.push([{ q: this.q.head, p: this.p.head, w: 1, at: v.clone().sub(this.rest.head) }]); // stiff little ears hold his head up off the ground
        this.touch[top.slice(0, 4)].push(v.sub(this.rest[top.slice(0, 4) + '1'])); continue;
      }
      const where = trunk[top]; if (!where) continue;
      seen.add(key);
      const on = {}; let sum = 0;
      for (let c = 0; c < 4; c++) { const n = names[I.getComponent(i, c)], w = W.getComponent(i, c), b = n.startsWith('scapula') ? 'chest' : /^(thigh|neck|head|spine|chest|pelvis)/.test(n) ? n : where === 'head' && trunk[n] ? 'head' : null; if (b && w > 0.02) { on[b] = (on[b] ?? 0) + w; sum += w; } }
      if (sum) this.touch[where].push(Object.entries(on).map(([b, w]) => ({ q: this.q[b], p: this.p[b], w: w / sum, at: v.clone().sub(this.rest[b]) })));
    }
    // how far his nose tip is ahead of his head bone
    let tip = -9;
    for (let i = 0; i < P.count; i++) {
      let best = 0; for (let c = 1; c < 4; c++) if (W.getComponent(i, c) > W.getComponent(i, best)) best = c;
      const n = names[I.getComponent(i, best)]; if ((n === 'head' || n.startsWith('flew')) && Math.abs(P.getX(i)) < 0.012) tip = Math.max(tip, P.getZ(i));
    }
    if (tip > -9) this.k.snout = ratio((tip - this.rest.head.z) / 0.196);
    this.heel = this.other ? Math.max(0.034 * this.k.leg, this.thick(P, I, W, names, 'metaL', 'toesHL') + 0.036 * this.k.leg) : 0.034;
    this.knuckle = this.other ? this.thick(P, I, W, names, 'carpusL', 'toesFL') + 0.014 * this.k.leg : 0; // and under his wrists
  }
  /** How thick he is under a joint: along the first part of the bone that runs from it to `to`. */
  thick(P, I, W, names, from, to) {
    const a = this.rest[from], way = this.rest[to].clone().sub(a), long = way.length(), r = [], v = V(); way.divideScalar(long);
    for (let i = 0; i < P.count; i++) for (let c = 0; c < 4; c++) {
      if (names[I.getComponent(i, c)] !== from || W.getComponent(i, c) < 0.5) continue;
      v.fromBufferAttribute(P, i).sub(a); const along = v.dot(way); if (along < long * 0.4) r.push(v.addScaledVector(way, -along).length());
    }
    r.sort((x, y) => x - y);
    return r[Math.floor(r.length * 0.95)] ?? 0;
  }
  /** How far the lowest of these points is above the ground (below it: less than nothing), in his own frame. */
  lowest(points, out) {
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw); out.gap = 9;
    for (const on of points) {
      let x = 0, y = 0, z = 0; for (const b of on) { a5.copy(b.at).applyQuaternion(b.q).add(b.p); x += a5.x * b.w; y += a5.y * b.w; z += a5.z * b.w; }
      if (y - out.gap > 0.12 * this.k.h) continue;
      const gap = y + this.place.y - this.ground(this.place.x + sin * z + cos * x, this.place.z + cos * z - sin * x);
      if (gap < out.gap) { out.gap = gap; out.x = x; out.y = y; out.z = z; }
    }
    return out;
  }

  shift(dx, dz) {
    const x = dx / this.size, z = dz / this.size;
    this.collar?.shift(x, z); this.place.x += dx; this.place.z += dz; this.last.x += x; this.last.z += z; this.headAt.x += dx; this.headAt.z += dz;
    for (const l of this.legs) for (const p of [l.at, l.from, l.to]) { p.x += x; p.z += z; }
    this.tail?.shift(x, z);
  }
  /** What is kept in scene meters between updates, to his own units (k = 1 / size) and back (k = size). */
  units(k) { if (this.size !== 1) for (const p of [this.place, this.headAt, this.noseAt]) p.multiplyScalar(k); }

  put(x, z, yaw) {
    this.puts++;
    x /= this.size; z /= this.size; this.units(1 / this.size);
    this.place.set(x, this.ground(x, z), z); this.last.copy(this.place); this.yaw = yaw; this.speed = this.spin = this.across = 0; this.velocity.set(0, 0, 0); this.shove.set(0, 0, 0); this.fresh = true;
    this.bounce = { y: 0, v: 0, a: 0, w: 0 }; this.going = false;
    for (const l of this.legs) { this.home(l, l.at); l.from.copy(l.at); l.to.copy(l.at); l.down = true; l.step = null; l.lift = 0; }
    this.level.h.v = this.height();
    this.units(this.size);
  }

  /** Where a paw belongs under him now, his own units, `ahead` seconds from now. */
  home(l, out, ahead = 0) {
    const s = this.s[l.k ? 'fore' : 'hind'], yaw = this.yaw + this.spin * ahead, sin = Math.sin(yaw), cos = Math.cos(yaw);
    const tight = soft(this.speed, 1, 6) * 0.42, K = this.k; // at speed his feet fall nearer the line he runs on
    let x = (l.home.x + s[0].v * l.s) * (1 - tight), z = l.home.z + s[1].v + (this.speed > 0.3 ? (l.k ? -0.035 : 0.055) * K.len * soft(this.speed, 0.3, 2) : 0);
    if (!l.k && this.hips.v) { const h = this.hips.v * 0.72, pin = 0.10 * K.len, zz = z + pin, sh = Math.sin(h), ch = Math.cos(h); [x, z] = [x * ch + zz * sh, zz * ch - x * sh - pin]; } // his hind feet go where his hips go
    const turn = this.arc.v * (l.k ? 1.15 : -0.8), st = Math.sin(turn), ct = Math.cos(turn); [x, z] = [x * ct + z * st, z * ct - x * st]; // a paw belongs under the end of him that carries it, and that end is turned with his back
    x += Math.sin(this.lean.v) * 0.46 * K.h; // leaning into a turn, he runs with his feet out to the side of him
    if (l.k) z += (l.s * this.spin < 0 ? 0.055 : -0.03) * K.len * this.pivot; // coming round, the outer paw crosses in front of the inner
    out.set(this.place.x + this.velocity.x * ahead + sin * z + cos * x, 0, this.place.z + this.velocity.z * ahead + cos * z - sin * x);
    out.y = this.ground(out.x, out.z);
    return out;
  }
  height() { const s = Math.sin(this.yaw) * 0.27 * this.k.len, c = Math.cos(this.yaw) * 0.27 * this.k.len, { x, z } = this.place; return (this.ground(x + s, z + c) + this.ground(x - s, z - c)) / 2; }

  /** On his feet, so that they can take him somewhere. */
  get afoot() { const S = this.s; return AFOOT.has(this.pose) && S.drop.v < 0.06 * this.k.h && S.air.v < 0.05; }

  /**
   * His legs carry him; nothing else does. speed, spin and shove are only what he would like. He gets there by pushing on
   * the paws that are down: none down, and he flies on as he was going; down, and he goes no farther than those legs reach until one of them is set forward.
   */
  carry(dt, speed, spin) {
    const legs = this.legs, K = this.k, able = this.afoot, bears = legs.filter((l) => l.down && !l.free), v = this.velocity;
    if (!able) speed = spin = 0;
    if (bears.length) this.spin = spin;
    // he comes round his haunches: slow, his hind feet mark time and his shoulders are carried round them
    const yaw = near(this.yaw + this.spin * dt), sin = Math.sin(yaw), cos = Math.cos(yaw), side = spin * K.len * lerp(0.20, 0.07, soft(speed, 0.2, 2));
    a1.set(sin * speed + cos * side, 0, cos * speed - sin * side); if (able) a1.add(this.shove);
    a1.sub(v).clampLength(0, bears.length ? GRIP * dt : 0); v.add(a1);
    // how far he can go on these paws
    const x0 = this.place.x, z0 = this.place.z, y0 = this.yaw, far = REACH * K.leg, run = this.going && this.stepping > 1.45, before = bears.map((l) => { this.home(l, a2); return Math.hypot(a2.x - l.at.x, a2.z - l.at.z); });
    const go = (f) => { this.place.x = x0 + v.x * dt * f; this.place.z = z0 + v.z * dt * f; this.yaw = near(y0 + this.spin * dt * f); };
    let f = 1, up = legs.length - bears.length; go(1);
    const after = bears.map((l) => { this.home(l, a2); return Math.hypot(a2.x - l.at.x, a2.z - l.at.z); });
    bears.map((l, i) => i).sort((a, b) => after[b] - after[a]).forEach((i) => {
      if (after[i] <= before[i] || after[i] <= far && !(bears[i].short > TAUT && after[i] > 0.12 * K.leg)) return;
      if (this.going && (run || up < 2)) { this.lift(bears[i]); up++; } // its time is up: he steps
      else f = Math.min(f, after[i] > far ? clamp((far - before[i]) / (after[i] - before[i]), 0, 1) : 0);
    });
    if (f < 1) { go(f); v.multiplyScalar(f); this.spin *= f; }
    this.got = able ? f : 0;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw); this.speed = v.x * s + v.z * c; this.across = v.x * c - v.z * s;
    this.pivot = soft(Math.abs(this.spin), 0.4, 1.8) * (1 - soft(this.speed, 0.5, 1.6));
    this.stepping = Math.hypot(this.speed, this.across, this.spin * 0.55 * K.len * (1 - soft(this.speed, 1, 3))); // how fast his forefeet have to travel
  }
  /** A paw leaves the ground in the middle of a stride. */
  lift(l) { l.down = false; l.p = Math.max(l.p, 0.02); l.off = l.p = Math.min(l.p, 0.8); l.from.copy(l.at); l.lift = 0; l.step = null; this.local(l.at, l.rel); }

  /** speed: m/s ahead; spin: rad/s to his left. What he wants, see carry(). */
  update(dt, speed, spin) {
    dt /= this.pace; speed /= this.pace; spin *= this.pace;
    this.units(1 / this.size);
    this.clock += dt; this.shove.divideScalar(this.pace);
    this.carry(dt, speed, spin); this.shove.set(0, 0, 0);
    const P = POSES[this.pose], S = this.s, K = this.k;
    for (const k of Object.keys(STAND)) if (k !== 'time') { if (Array.isArray(P[k])) { S[k][0].to(P[k][0] * K.wide, dt, P.time * 0.5); S[k][1].to(P[k][1] * K.len, dt, P.time * 0.5); } else S[k].to(k === 'roll' || k === 'bend' ? P[k] * this.side : k === 'drop' ? P[k] * K.h : k === 'back' ? P[k] * K.len : P[k], dt, P.time); }
    S.air.v = soft(Math.abs(S.roll.v), 0.12, 0.95); // his legs come off the ground as he goes over, and find it again as he comes back
    this.walk(dt);
    this.trunk(dt);
    this.face(dt);
    this.collar?.update(dt, this);
    this.fresh = false;
    this.send();
    this.units(this.size);
  }

  // ---------------------------------------------------------------- where the paws go
  walk(dt) {
    const u = this.stepping, legs = this.legs, still = Math.hypot(this.speed, this.across) < 0.10 && Math.abs(this.spin) < 0.35 && (this.pose !== 'tuck' || this.speed < 0.3);
    if (still && this.going && legs.every((l) => l.down || l.free)) this.going = false;
    if (!still && !this.going && this.s.air.v < 0.1) { this.going = true; this.start(); legs.forEach((l, i) => { l.step = null; l.p = l.down ? Math.min(frac(this.phase + this.order[i]), i === this.sets ? 1 : 0.55) : 0.7; }); }
    this.gait = !this.going ? 'stand' : u < 1.45 ? 'walk' : u < 3.6 ? 'trot' : u < 5.8 ? 'canter' : 'gallop';
    let [, T, D] = table(TEMPO, Math.max(u, 0.1));
    this.T = T; this.D = D;
    const leg = this.k.leg, spans = [0.56, 0.46].map((m) => Math.min(D, m * leg / Math.max(u * T, 0.01))); // no more ground than his legs can span
    const F = [0, 0, 0, 0];
    if (this.going) {
      this.phase = frac(this.phase + dt / T);
      const want = ORDER[this.gait];
      if (want) for (let i = 0; i < 4; i++) { const off = near((want[i] - this.order[i]) * 2 * PI) / (2 * PI); this.order[i] = frac(this.order[i] + clamp(off, -dt * 1.1, dt * 1.1)); }
    }
    legs.forEach((l, i) => {
      const D = spans[l.k], free = this.s.air.v > 0.02 || l.pull > 0.02 || l.paddle > 0.02;
      if (free) { if (!l.free) { l.free = 1; l.from.copy(l.at); l.down = false; l.step = null; } return; }
      if (l.free) { l.free = 0; l.down = false; l.step = { t: 0.35, long: 0.2 }; l.from.copy(l.at); } // back down to the ground
      if (this.going && !l.step) {
        const wish = near((frac(this.phase + this.order[i]) - l.p) * 2 * PI) / (2 * PI); // out of time: he makes it up while the paw is in the air
        l.p += dt / T * (l.down ? 1 : 1 + clamp(wish * 5, -0.5, 0.9));
        if (l.down) {
          this.home(l, a1);
          const far = Math.hypot(a1.x - l.at.x, a1.z - l.at.z);
          // once he has stopped no paw sets out again
          if (!still && (l.p >= D || far > 0.36 * leg)) { l.p = Math.max(l.p, D); this.lift(l); }
          else F[i] = Math.sin(PI * clamp(l.p / D, 0, 1)) * (PI / 2) / D;
        }
        if (!l.down) {
          const w = clamp((l.p - l.off) / (1 - l.off), 0, 1);
          this.swing(l, w, (1 - l.off) * T, D * T / 2, clamp(0.045 + u * 0.018, 0.05, 0.14) * leg);
          if (w >= 1) this.land(l);
        }
      } else if (l.step) {
        l.step.t += dt / l.step.long;
        this.home(l, l.to, u > 0.12 ? 0.05 : 0.15 * soft(Math.abs(this.spin), 0.6, 2.5)); // spinning, he steps ahead of the turn
        this.fly(l, Math.min(1, l.step.t), 0.05 * leg);
        if (l.step.t >= 1) { l.step = null; this.land(l); if (this.going) l.p = 0; }
      } else if (!l.down) { // he stopped with this paw in the air
        l.step = { t: 0.5, long: 0.22 }; l.from.copy(l.at); l.lift = 0;
      }
    });
    // walking, one paw is always on its way: with all four down, the one that trails most goes now
    if (this.going && !still && u > 0.15 && legs.every((l) => l.down)) { const l = legs.reduce((a, b) => (b.p > a.p ? b : a)); if (l.p > 0.25) this.lift(l); }
    if (!this.going) this.shuffle();
    this.push(F, dt);
  }

  /** He sets off: the paw that is farthest behind goes first, and at once. */
  start() {
    let first = 0, most = -1; const [, , D] = table(TEMPO, Math.max(this.stepping, 0.1));
    this.legs.forEach((l, i) => { if (!l.down || l.free) return; this.home(l, a1, 0.25); const off = Math.hypot(a1.x - l.at.x, a1.z - l.at.z); if (off > most) { most = off; first = i; } });
    this.phase = frac(D + 0.01 - this.order[first]); this.sets = first;
  }

  /** A scene point as he sees it: x to his left, z ahead. */
  local(at, out) { const s = Math.sin(this.yaw), c = Math.cos(this.yaw), dx = at.x - this.place.x, dz = at.z - this.place.z; return out.set(dx * c - dz * s, 0, dx * s + dz * c); }

  /** A paw swung forward at a run. He carries it, so its way is drawn from where he is: it leaves with the ground, is caught up, and meets the ground already moving back with it. */
  swing(l, w, long, half, high) {
    const u = this.speed, r = this.spin, y = this.across, s = Math.sin(this.yaw), c = Math.cos(this.yaw), e = w * w * (3 - 2 * w), tau = Math.min(0.028, 0.085 * this.k.leg / Math.max(this.stepping, 0.1), long * 0.2);
    this.home(l, l.to); this.local(l.to, a1); // where that paw belongs, half a stance before
    const zz = a1.z + u * half, tx = a1.x + r * half * zz + y * half, tz = zz - r * half * a1.x, o = tau * (1 - Math.exp(-w * long / tau)) * (1 - e), i = -tau * (1 - Math.exp(-(1 - w) * long / tau)) * e;
    const f = l.rel, x = lerp(f.x, tx, e) - (r * f.z + y) * o - (r * tz + y) * i, z = lerp(f.z, tz, e) + (r * f.x - u) * o + (r * tx - u) * i + (l.k && l.s * r < 0 ? 0.075 * this.k.len * this.pivot * Math.sin(PI * w) : 0); // and swings round the leg he stands on, not through it
    l.lift = high * Math.sin(PI * Math.pow(w, 0.8)) ** 1.15;
    l.at.set(this.place.x + s * z + c * x, 0, this.place.z + c * z - s * x); l.at.y = this.ground(l.at.x, l.at.z) + l.lift;
    l.to.copy(l.at); l.air = Math.sin(PI * Math.min(1, w * 1.02));
  }

  fly(l, w, high) {
    const e = w * w * w * (10 - 15 * w + 6 * w * w);
    l.lift = high * Math.sin(PI * Math.pow(w, 0.8)) ** 1.15;
    l.at.lerpVectors(l.from, l.to, e); l.at.y = lerp(l.from.y, l.to.y, e) + Math.max(0, l.lift);
    l.air = Math.sin(PI * Math.min(1, w * 1.02));
  }
  land(l) {
    l.down = true; l.p = 0; l.lift = 0; l.air = 0; l.at.copy(l.to); l.at.y = this.ground(l.at.x, l.at.z);
    this.onPaw?.(this.size === 1 ? l : { k: l.k, s: l.s, at: l.at.clone().multiplyScalar(this.size) }, this.speed * this.pace);
  }

  /** Standing, sitting or turning on the spot: a paw that is no longer under him takes a step. */
  shuffle() {
    const legs = this.legs, up = legs.filter((l) => l.step).length;
    if (up >= (Math.abs(this.spin) > 1.2 ? 2 : 1)) return;
    let worst = null, most = 1;
    for (const l of legs) if (l.down && !l.step && !l.free) { this.home(l, a1, 0.08); const off = Math.hypot(a1.x - l.at.x, a1.z - l.at.z) / ((l.k ? 0.030 : 0.034) * this.k.leg); if (off > most) { most = off; worst = l; } }
    if (worst) { worst.step = { t: 0, long: lerp(0.24, 0.13, soft(Math.abs(this.spin), 0.5, 4)) }; worst.from.copy(worst.at); worst.down = false; }
  }

  /** Gravity against the push of the paws that bear: his trunk rises, falls and rocks by that and nothing else. */
  push(F, dt) {
    const b = this.bounce, n = Math.max(1, Math.ceil(dt / 0.006)), h = dt / n, moving = soft(this.speed, 0.15, 1), share = [0.2, 0.2, 0.3, 0.3];
    let up = 0, turn = 0;
    if (this.going) { up = -G; for (let i = 0; i < 4; i++) { const f = F[i] * share[i] * G; up += f; turn -= f * (i > 1 ? 0.20 : -0.30) / 0.085 / this.k.len; } }
    for (let i = 0; i < n; i++) { // a soft pull to his standing height keeps the sum of small errors from carrying him off
      b.v += (up * moving - 34 * b.y - 5.2 * b.v) * h; b.y += b.v * h;
      b.w += (turn * moving * 0.62 - 42 * b.a - 6.5 * b.w) * h; b.a += b.w * h;
    }
    b.y = clamp(b.y, -0.075 * this.k.leg, 0.10 * this.k.leg); b.a = clamp(b.a, -0.24, 0.24);
  }

  // ---------------------------------------------------------------- the trunk
  trunk(dt) {
    const S = this.s, b = this.bounce, u = this.speed, { x, z } = this.place, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), L = this.level;
    const { h: tall, len, wide: broad } = this.k, fz = 0.22 * len, hz = 0.33 * len, sx = 0.12 * broad, MID = this.mid;
    const hf = this.ground(x + sin * fz, z + cos * fz), hh = this.ground(x - sin * hz, z - cos * hz), hl = this.ground(x + cos * sx, z - sin * sx), hr = this.ground(x - cos * sx, z + sin * sx);
    const slope = L.pitch.to(-Math.atan((hf - hh) / (0.55 * len)), dt, 0.16), across = L.roll.to(Math.atan((hl - hr) / (0.24 * broad)) * 0.35, dt, 0.2);
    this.place.y = L.h.to((hf + hh) / 2, dt, this.fresh ? 1e-4 : 0.10);
    const lean = this.lean.to(clamp(-Math.atan(u * this.spin / G) * 0.68, -0.44, 0.44), dt, 0.16);
    // his back folds and opens with his gallop: folded while the hind feet swing under him, long while they push
    const run = soft(u, 3.2, 8), swing = Math.cos(2 * PI * (this.phase + this.order[0] + 0.12)) * run;
    this.gather += (swing - this.gather) * ease(dt, 30);
    const wig = Math.sin(this.beat) * Math.max(this.wiggle, 0.22 * this.wagging), turned = soft(Math.abs(S.roll.v), 0.5, 1.6), bean = this.hips.to(this.bean * (1 - turned), dt, 0.34), flex = S.flex.v + this.gather * 0.155 + 0.035 * run, bend = S.bend.v + this.arc.to(clamp(this.spin / Math.max(u, 0.9) * 0.13 + this.heading * 0.10, -0.27, 0.27), dt, 0.15) + wig * 0.20 * turned + (this.going && u < 3 ? Math.sin(2 * PI * this.phase) * 0.028 : 0);
    const roll = S.roll.v + lean + across, r = Math.abs(S.roll.v);
    // a shake starts at his nose and runs down his back: each part follows the one before it
    for (let i = 0; i < 5; i++) this.wave[i] += ((i ? this.wave[i - 1] : this.shake) - this.wave[i]) * ease(dt, 22);
    const twist = (i) => Math.sin(this.clock * 2 * PI * 4.6 - i * 0.55) * this.wave[Math.min(i, 4)];
    this.breath += dt * (this.pant > 0.3 ? 4.4 : 0.42 + this.excite * 0.6);
    // lying on his side or back, he rests on whichever part of him is lowest
    const wide = 0.115 * broad, deep = 0.165 * tall, low = r > 0.02 ? Math.hypot(deep * Math.cos(r), wide * Math.sin(r)) : 0, rolled = soft(r, 0.15, 1);
    const drop = lerp(S.drop.v, MID.y - low - 0.006 * tall, rolled), low2 = Math.min(this.dip, 1.75) / 1.75;
    const up = MID.y - drop + b.y - (u > 0.3 ? 0.036 * tall * soft(u, 0.3, 7) : 0) + this.hop - low2 * 0.035 * tall + this.propped, tip = slope + S.pitch.v + b.a + low2 * 0.20; // he gives at the shoulders to get his nose down
    const T = q1, { q, p, rest } = this, K = this.contact;
    const place = (dy, dp) => {
      a1.set(wig * 0.018 * len * turned, up + dy, MID.z + S.back.v); T.setFromEuler(e1.set(tip + dp, 0, roll, 'YXZ'));
      for (let i = 0; i < 4; i++) { // his shoulders stay over his front feet; it is his hips that swing, and at his gladdest he folds up sideways like a bean
        const k = i - 1.5; q[SPINE[i]].copy(T).multiply(q2.setFromEuler(e1.set(flex * k, bend * k + SWAY[i] * wig * (1 - turned) + BEAN[i] * bean, twist(3 - i) * TWIST[i] + (i ? 0 : wig * 0.07), 'YXZ')));
      }
      // hang the chain on his middle, so that bending it moves both ends and not the middle
      a2.copy(rest.spine2).sub(MID).applyQuaternion(T).add(a1); p.spine2.copy(a2);
      p.spine1.copy(a2).sub(a3.copy(this.off.spine2).applyQuaternion(q.spine1));
      p.pelvis.copy(p.spine1).sub(a3.copy(this.off.spine1).applyQuaternion(q.pelvis));
      p.chest.copy(a2).add(a3.copy(this.off.chest).applyQuaternion(q.spine2));
    };
    K.dp *= 1 - (1 - S.front.v) * ease(dt, 12); // with his ribs off the ground nothing tips him
    if (this.other) { const free = (1 - Math.max(S.front.v, S.rear.v)) * ease(dt, 9); K.dy -= K.dy * free; K.dp -= K.dp * free; } // what lifted him lets him down again
    place(K.dy, K.dp); for (const l of this.legs) this.bend(l, dt);
    // the ground is solid: what lies on it lies on it, and no part of his trunk goes into it
    const front = S.front.v, rear = S.rear.v;
    if (front > 0.01 || rear > 0.01 || S.drop.v > 0.05 || this.other) for (let i = 0; i < 6; i++) {
      const F = this.lowest(this.touch.front, HF), B = this.lowest(this.touch.rear, HB);
      F.gap -= this.propped; // resting on its head, its chest stays up that much
      for (const l of this.legs) if (!l.free) { const g = p[l.names[4]].y + this.place.y - l.at.y - l.toe.y, on = l.k ? F : B; if (g < Math.min(on.gap, -0.002)) { on.gap = g; on.z = p[l.names[1]].z; } } // folded as far as it goes, a leg he stands on holds him up
      const f = F.gap < 0 ? -F.gap : -F.gap * front, h = B.gap < 0 ? -B.gap : -B.gap * rear;
      let dy, dp = 0;
      if (front > 0.01 && Math.abs(F.z - B.z) > 0.12 * len) { dp = clamp(-(f - h) / (F.z - B.z), -0.2, 0.2); dy = h + dp * (B.z - MID.z - S.back.v); } else dy = Math.abs(f) > Math.abs(h) && F.gap < 0 ? f : h;
      const less = i > 1 ? 0.6 : 1; // two places that take turns at being the lowest are met halfway
      K.dy += dy * less; K.dp = clamp(K.dp + dp * less, -0.7, 0.7); place(K.dy, K.dp); for (const l of this.legs) this.bend(l, 0);
      if (Math.abs(dy) + Math.abs(dp) < 1e-4) break;
    } else { K.dy -= K.dy * ease(dt, 9); K.dp -= K.dp * ease(dt, 9); }
    // he has weight: what holds him up moves him, it does not flick him
    const y = K.up.to(K.dy, dt, this.fresh ? 1e-4 : 0.09), tilt = K.tip.to(K.dp, dt, this.fresh ? 1e-4 : 0.13), sunk = K.dy - y - 0.012; if (sunk > 0) K.up.v += sunk;
    if (Math.abs(K.up.v - K.dy) + Math.abs(tilt - K.dp) > 1e-5) { place(K.up.v, tilt); for (const l of this.legs) this.bend(l, 0); }
    this.root.position.copy(this.place); this.root.rotation.set(0, this.yaw, 0);
  }

  // ---------------------------------------------------------------- one leg
  bend(l, dt) {
    const { q, p, rest, off, s: S } = this, [blade, upper, lower, foot, toes] = l.names, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), run = soft(this.speed, 1.2, 7);
    const swing = l.down || l.free ? 0 : l.air ?? 0;
    l.curl += ((l.free ? 0.55 : swing) - l.curl) * ease(dt, 26);
    // the paw in his own frame
    const dx = l.at.x - this.place.x, dz = l.at.z - this.place.z, T = a1.set(dx * cos - dz * sin, l.at.y - this.place.y, dx * sin + dz * cos);
    const base = l.k ? q.chest : q.pelvis, hold = l.k ? 'chest' : 'pelvis';
    if (l.free) { // a paw in the air is carried by him: folded on his chest, striking out, or kicking
      const pull = Math.max(l.pull, 0), on = l.k ? l.s === this.side : 0;
      if (l.k) l.reach.set(l.top.x * 0.8, l.top.y - 0.17 + 0.16 * this.box * on, l.top.z + 0.15 + 0.17 * this.box * on);
      if (!l.k || this.s.air.v > 0.02 || !pull) { this.home(l, a2); l.reach.copy(this.local(a2, a3)); l.reach.y = a2.y - this.place.y; a2.copy(l.reach); } else // the paw it goes back to when he lets it down
      if (l.on) { a2.copy(l.on).divideScalar(this.size); this.local(a2, a3); a2.set(a3.x, a2.y - this.place.y, a3.z); } // laid on something: that spot, wherever he moves
      else a2.copy(l.reach).sub(rest[hold]).applyQuaternion(base).add(p[hold]);
      const k = Math.max(this.s.air.v, pull, l.paddle);
      if (l.held === undefined || !l.held) { l.held = V().copy(T); }
      l.held.lerp(a2, ease(dt, 6 + 16 * k)); T.copy(l.held);
      T.y = Math.max(T.y, this.ground(l.at.x, l.at.z) - this.place.y);
      l.at.set(this.place.x + T.x * cos + T.z * sin, this.place.y + T.y, this.place.z - T.x * sin + T.z * cos);
    } else l.held = null;
    const flat = l.free ? 0 : 1, toe = a2.set(T.x, T.y + l.toe.y, T.z);
    let top;
    if (l.k) { // the shoulder blade slides and turns with the leg: a third of his stride is made there
      const angle = Math.atan2(toe.z - (p.chest.z + 0.10 * this.k.len), 0.42 * this.k.leg), turn = clamp(-angle * 0.42 - (l.free ? 0.1 : 0), -0.42, 0.30);
      q[blade].copy(base).multiply(q2.setFromAxisAngle(X, turn));
      p[blade].copy(off[blade]).applyQuaternion(base).add(p.chest);
      top = p[upper].copy(off[upper]).applyQuaternion(q[blade]).add(p[blade]);
    } else top = p[upper].copy(off[upper]).applyQuaternion(base).add(p.pelvis);
    if (l.k) {
      // fold at the wrist while the paw is in the air; a little past straight while it bears
      const back = clamp((top.z - toe.z) / (0.3 * this.k.leg), -0.3, 1), fold = l.curl * lerp(0.75, 1.35, run) + S.elbow.v * 0 - (l.down ? 0.10 * soft(back, -0.3, 0.6) : 0);
      this.wrist = fold;
      const cannon = a3.copy(off[toes]).applyQuaternion(q2.setFromAxisAngle(X, fold)).add(off[foot]); // elbow to toes, the forearm unturned
      this.two(l, base, top, toe, off[lower], cannon, l.splayed ?? 0, q[upper], q[lower]);
      p[lower].copy(off[lower]).applyQuaternion(q[upper]).add(top);
      p[foot].copy(off[foot]).applyQuaternion(q[lower]).add(p[lower]);
      q[foot].copy(q[lower]).multiply(q3.setFromAxisAngle(X, fold));
      p[toes].copy(off[toes]).applyQuaternion(q[foot]).add(p[foot]);
      // thick wrists: lying along the ground, the forearm comes to the paw from a little higher
      const low = () => this.ground(l.at.x, l.at.z) - this.place.y + this.knuckle - p[foot].y;
      if (this.knuckle && l.down && low() > 0.002) {
        const solve = (f) => {
          cannon.copy(off[toes]).applyQuaternion(q2.setFromAxisAngle(X, f)).add(off[foot]);
          this.two(l, base, top, toe, off[lower], cannon, l.splayed ?? 0, q[upper], q[lower]);
          p[lower].copy(off[lower]).applyQuaternion(q[upper]).add(top);
          p[foot].copy(off[foot]).applyQuaternion(q[lower]).add(p[lower]);
          q[foot].copy(q[lower]).multiply(q3.setFromAxisAngle(X, f));
          p[toes].copy(off[toes]).applyQuaternion(q[foot]).add(p[foot]);
          return low();
        };
        let best = fold, least = low();
        for (const d of [0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1]) { const short = solve(fold + d); if (short < least - 0.001 && p[toes].distanceTo(toe) < 0.01) { least = short; best = fold + d; if (least <= 0) break; } }
        solve(best);
      }
    } else {
      // the hock: how the long foot stands. Flat under him when he sits; heel up behind when he pushes off; tucked in the air
      const back = (top.z - toe.z) / (0.35 * this.k.leg), stand = clamp(back * 0.62, -0.30, 0.62) + l.curl * lerp(0.30, 0.62, run) - (l.free ? 0.2 : 0);
      let tip = lerp(stand, -1.20, S.squat.v);
      const span = off[lower].length() + off[foot].length();
      const far = (t) => { q[foot].setFromAxisAngle(X, t); if (l.free) q[foot].premultiply(base); return p[foot].copy(toe).sub(a3.copy(off[toes]).applyQuaternion(q[foot])).distanceTo(top) - span * 0.985; };
      if (far(tip) > 0) { // too far to reach: the heel comes up, just as far as it must
        a4.copy(top).sub(toe); if (l.free) a4.applyQuaternion(q3.copy(base).invert());
        let lo = tip, hi = Math.atan2(a4.z, a4.y) - Math.atan2(-off[toes].z, -off[toes].y); // at most until it points at his hip
        if (far(hi) < 0) for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (far(m) > 0) lo = m; else hi = m; }
        tip = hi; far(tip);
      }
      p[foot].y = Math.max(p[foot].y, this.ground(l.at.x, l.at.z) - this.place.y + this.heel);
      this.two(l, base, top, p[foot], off[lower], off[foot], S.splay.v * l.s, q[upper], q[lower]);
      p[lower].copy(off[lower]).applyQuaternion(q[upper]).add(top);
      p[foot].copy(off[foot]).applyQuaternion(q[lower]).add(p[lower]);
      a3.copy(toe).sub(p[foot]); // the foot spans hock to toes, whatever was left over
      q3.setFromUnitVectors(a4.copy(off[toes]).normalize(), a3.normalize());
      q[foot].copy(q3);
      p[toes].copy(off[toes]).applyQuaternion(q[foot]).add(p[foot]);
    }
    this.slide(l, toe, dt);
    // toes flat on the ground while they bear, trailing in the air
    const loose = Math.max(this.s.air.v, l.paddle);
    const room = p[toes].y + this.place.y - this.ground(l.at.x, l.at.z) - l.toe.y; // his toes trail no lower than the ground lets them
    q2.setFromAxisAngle(X, this.level.pitch.v * flat + Math.min(l.curl * (l.k ? 0.9 : 0.75), Math.asin(clamp((room - 0.004) / (0.11 * this.k.leg), 0, 0.99))));
    if (l.free) q[toes].copy(q[foot]).multiply(q3.setFromAxisAngle(X, 0.25));
    else { // at the end of the push only the tips of his toes still touch
      const up = l.down ? clamp((p[toes].y - toe.y) / (0.085 * this.k.leg), 0, 0.85) : 0; l.roll = lerp(l.roll ?? 0, toe.z < top.z ? Math.asin(up) : 0, ease(dt, 60));
      q[toes].copy(q2).multiply(q3.setFromAxisAngle(X, l.roll));
    }
    if (l.free && loose > 0) this.hangs(l, base, dt, loose); else if (dt) l.over *= Math.exp(-dt * 9);
  }

  /** At full stretch a leg may come up a little short of its paw: the shoulder or hip slides that last bit, so the paw stays put. How short it was tells carry() that this leg has no more to give. */
  slide(l, toe, dt) {
    const [blade, upper, lower, foot, toes] = l.names, { p } = this, g = l.give;
    l.short = l.down && !l.free ? toe.distanceTo(p[toes]) / this.k.leg : 0;
    if (l.down && !l.free) g.copy(toe).sub(p[toes]).clampLength(0, 0.07 * this.k.leg);
    else g.multiplyScalar(Math.exp(-dt * 30));
    for (const n of [blade, upper, lower, foot, toes]) if (n) p[n].add(g);
  }

  /** A leg that nothing bears on, as it hangs from him by its own weight: elbow folded, wrist gone limp so the paw droops from it; thighs fallen open, knee and hock half bent. Or that hind leg, beating the air. */
  hangs(l, base, dt, k) {
    const { q, p, off } = this, [blade, upper, lower, foot, toes] = l.names, s = l.s, own = l.s === this.side ? 1 : 0, wig = this.wiggle;
    const sway = Math.sin(this.clock * 1.3 + s * 1.1 + l.k * 2) * 0.05 + Math.sin(this.beat - 0.5 + s * 0.4 + l.k) * wig * 0.10;
    if (dt) l.limp.step(-(this.clock ? (sway - (l.swayed ?? sway)) / dt : 0) * 9, Math.min(dt, 0.02), 0.5); l.swayed = sway; // the paw is late to every move the leg makes
    const beat = l.k ? 0 : Math.max(this.kick * own * this.s.air.v, l.paddle), w = Math.sin(this.clock * 2 * PI * 5.4), turns = (this._turns ??= [Q(), Q(), Q(), Q(), Q()]), limp = l.limp.v;
    const joint = (i, x, z = 0) => turns[i].setFromEuler(e1.set(x, 0, z, 'ZYX'));
    if (l.k) { joint(0, -0.12); joint(1, 0.40 + sway, s * 0.10); joint(2, -1.24 + (s > 0 ? 0.20 : -0.04) - sway * 0.6); joint(3, 2.38 + limp + sway); joint(4, 0.55 + limp * 0.4); }
    else {
      const up = l.paddle * (1 - this.s.air.v); // sitting, the hip is already folded
      joint(1, lerp(-0.95, -0.42, up) + sway - beat * (0.16 + 0.24 * w), s * (lerp(0.36, 0.34, up) - beat * 0.10 + (s > 0 ? 0.08 : -0.04)));
      joint(2, lerp(0.78, 0.30, up) + limp * 0.5 + beat * (0.10 - 0.34 * Math.sin(this.clock * 2 * PI * 5.4 - 0.7))); joint(3, -0.42 + limp * 0.5 + beat * 0.28 * Math.sin(this.clock * 2 * PI * 5.4 - 1.3)); joint(4, 0.34 + limp * 0.4);
    }
    const from = l.k ? q3.copy(base).multiply(turns[0]) : q3.copy(base);
    if (l.k) { q[blade].slerp(from, k); p[blade].copy(off[blade]).applyQuaternion(base).add(p.chest); p[upper].copy(off[upper]).applyQuaternion(q[blade]).add(p[blade]); }
    const h = (this._h ??= Q()).copy(base).multiply(turns[1]); q[upper].slerp(h, k);
    h.multiply(turns[2]); q[lower].slerp(h, k); h.multiply(turns[3]); q[foot].slerp(h, k); h.multiply(turns[4]); q[toes].slerp(h, k);
    const chain = () => { p[lower].copy(off[lower]).applyQuaternion(q[upper]).add(p[upper]); p[foot].copy(off[foot]).applyQuaternion(q[lower]).add(p[lower]); p[toes].copy(off[toes]).applyQuaternion(q[foot]).add(p[foot]); };
    chain();
    // the ground pushes a leg he is lying on up against him
    const ahead = a4.set(0, 0, 1).applyQuaternion(base), sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const kept = (this._kept ??= [Q(), Q(), Q(), Q()]), parts = [upper, lower, foot, toes], h0 = this.k.h; parts.forEach((n, i) => kept[i].copy(q[n]));
    /** Lays the leg over by f, and says how far its lowest part then is from the ground. */
    const over = (f) => {
      q2.setFromAxisAngle(ahead, f); parts.forEach((n, i) => q[n].copy(q2).multiply(kept[i])); chain();
      const tip = (this._tip ??= V()).set(0, -0.012 * h0, 0.075 * h0).applyQuaternion(q[toes]).add(p[toes]);
      let gap = 9;
      for (const [at, thick] of [[p[lower], 0.042], [p[foot], 0.034], [p[toes], 0.028], [tip, 0.012]]) gap = Math.min(gap, at.y + this.place.y - this.ground(this.place.x + sin * at.z + cos * at.x, this.place.z + cos * at.z - sin * at.x) - thick * h0);
      return gap;
    };
    if (this.loose) l.over = 0;
    else if (dt) {
      let f = l.over; const g = over(f);
      if (g < -0.001) { // the way that frees it soonest, and then that way until it is free
        const a = over(f + 0.06), b = over(f - 0.06), way = Math.abs(a - b) > 0.003 || !l.way ? (a > b ? 1 : -1) : l.way; l.way = way;
        let lo = f, best = Math.max(a, b), top = f + way * 0.06;
        for (let i = 0; i < 12 && best < 0; i++) { lo = top; const s = over(top + way * 0.09); if (s < best) break; best = s; top += way * 0.09; }
        f = top; if (best >= 0) for (let i = 0; i < 4; i++) { const m = (lo + f) / 2; if (over(m) < 0) lo = m; else f = m; }
      } else { const back = f * Math.exp(-dt * 7); if (over(back) >= 0) f = back; }
      l.over += (f - l.over) * ease(dt, 24);
    }
    over(l.over);
    const T = p[toes], t = a5.copy(l.toe).setX(0).setZ(0); // where the paw is now, for when it comes down
    l.at.set(this.place.x + T.x * cos + T.z * sin, this.place.y + T.y - t.y, this.place.z - T.x * sin + T.z * cos);
  }

  /** Two bones from `from` that must end at `to`; u and v are the bones unturned. They turn no more than they have to about their own length. */
  two(l, base, from, to, u, v, splay, qu, qv) {
    const A = u.length(), B = v.length(), way = (this._w ??= V()).copy(to).sub(from);
    const full = (A + B) * 0.9985, soften = full * 0.035, near0 = full - soften; let D = Math.max(way.length(), Math.abs(A - B) + 0.004); way.normalize();
    if (D > near0) D = near0 + soften * (1 - Math.exp((near0 - D) / soften)); // the last bit of straightening comes slowly, as it does in a joint
    const cosA = clamp((A * A + D * D - B * B) / (2 * A * D), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    // the same triangle unturned
    const w0 = (this._w0 ??= V()).copy(u).add(v), side0 = (this._s0 ??= V()); w0.normalize();
    const e0 = (this._e0 ??= V()).copy(u).addScaledVector(w0, -u.dot(w0)).normalize();
    // carry the way his knee points from rest to now
    const side = (this._s ??= V()).copy(X).applyQuaternion(base);
    frame(w0, X, m1); frame(way, side, m2); m2.multiply(m1.transpose());
    const e = (this._e ??= V()).copy(e0).applyMatrix4(m2);
    if (splay) e.applyAxisAngle(way, splay * (way.y < 0 ? 1 : -1));
    const n0 = side0.crossVectors(w0, e0), n = (this._n ??= V()).crossVectors(way, e);
    const du = (this._du ??= V()).copy(way).multiplyScalar(cosA).addScaledVector(e, sinA);
    frame(this._a ??= V(), n0, m1); // (keeps the scratch vectors alive)
    this._a.copy(u).normalize(); frame(this._a, n0, m1); frame(du, n, m2); qu.setFromRotationMatrix(m2.multiply(m1.transpose()));
    const dv = (this._dv ??= V()).copy(way).multiplyScalar(D).addScaledVector(du, -A).normalize();
    this._a.copy(v).normalize(); frame(this._a, n0, m1); frame(dv, n, m2); qv.setFromRotationMatrix(m2.multiply(m1.transpose()));
  }

  // ---------------------------------------------------------------- neck, face, and all that hangs
  face(dt) {
    const { q, p, off, rest, s: S, gaze: g, hang: H } = this, u = this.speed, belly = soft(Math.abs(S.roll.v), 0.5, 1.6);
    // where he looks, from between his shoulders
    let yaw = clamp(this.spin * 0.12 + this.heading * 0.7, -0.9, 0.9), pitch = 0.04 + 0.10 * soft(u, 2, 8);
    if (this.look && !belly) {
      const it = this.size === 1 ? this.look : OFFSET.copy(this.look).divideScalar(this.size);
      const dx = it.x - this.place.x, dz = it.z - this.place.z, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), x = dx * cos - dz * sin, z = dx * sin + dz * cos - 0.3 * this.k.len;
      yaw = clamp(Math.atan2(x, z), -1.45, 1.45); pitch = clamp(-Math.atan2(it.y - this.place.y - (p.head.y || 0.78 * this.k.h), Math.hypot(x, z)), -0.75, 0.7);
    }
    const away = this.away.to(this.stretch, dt, 0.32), turnOff = Math.min(1, Math.abs(away)); yaw = lerp(yaw, away * 0.95, turnOff); pitch = lerp(pitch, -0.12, turnOff); // he draws his neck out long for the hand: his face goes the other way
    const quick = this.shake > 0.05 ? 0.1 : 0.26;
    const gy = g.yaw.to(yaw, dt, quick), gp = g.pitch.to(pitch, dt, quick), tilt = g.tilt.to(this.tilt, dt, 0.28);
    if (this.nose !== null) this.dip = clamp(this.dip + clamp((this.noseAt.y - (this.place.y + this.nose / this.size)) * 5.5, -1.6, 2.6) * dt, 0, 2.1); else this.dip = Math.max(0, this.dip - dt * (0.4 + this.dip * 4));
    const dip = this.dip, down = Math.min(dip, 1.75), run = soft(u, 2.5, 8);
    const nod = this.going ? Math.sin(4 * PI * this.phase + 0.6) * 0.03 * soft(u, 0.3, 1) * (1 - run) + this.gather * 0.05 : 0;
    const proud = this.air2.to(this.proud, dt, 0.35); // chest out and head high (1), or head hung (-1)
    e1.set(S.pitch.v * 0.35 + S.neck.v + 0.62 * run + down * 1.22 + nod + gp * 0.35 + this.bounce.a * 0.5 - proud * (proud > 0 ? 0.24 : 0.62) + this.jolt * 0.45, gy * 0.55, 0, 'YXZ'); q1.setFromEuler(e1); // the neck
    e1.set(S.head.v + gp + this.level.pitch.v * 0.4 + dip * 0.62 + nod * 0.5 + proud * (proud > 0 ? 0.12 : -0.12) + this.jolt * 0.75, gy, tilt + Math.sin(this.clock * 2 * PI * 4.6 + 0.9) * this.shake * 0.62, 'YXZ'); q2.setFromEuler(e1); // the head
    const sky = this.air.to(this.sky, dt, 0.35); if (sky > 0.001) { q1.multiply(q3.setFromAxisAngle(X, -0.38 * sky)); q2.multiply(q3.setFromAxisAngle(X, -0.95 * sky + 0.06 * Math.sin(this.clock * 5) * sky)); } // chin to the sky
    if (belly) { q1.slerp(q3.copy(q.chest).multiply(this.b1 ??= Q().setFromEuler(new THREE.Euler(-0.30, 0.10, 0))), belly); q2.slerp(q3.copy(q.chest).multiply(this.b2 ??= Q().setFromEuler(new THREE.Euler(-0.42, 0.16, -0.10))), belly); }
    const chain = () => {
      q.neck1.copy(q.chest).slerp(q1, 0.45 + 0.27 * down / 1.75); q.neck2.copy(q.chest).slerp(q1, 0.9); q.neck3.copy(q1).slerp(q2, 0.45); q.head.copy(q2);
      p.neck1.copy(off.neck1).applyQuaternion(q.chest).add(p.chest);
      for (const [n, m] of [['neck2', 'neck1'], ['neck3', 'neck2'], ['head', 'neck3']]) p[n].copy(off[n]).applyQuaternion(q[m]).add(p[m]);
    };
    chain();
    // his head lies on the ground when he is on his back, and never goes into it
    const K = this.contact, side = (this._side ??= V()).copy(X).applyQuaternion(q.chest);
    if (belly || p.head.y < 0.40 * this.k.h || K.head) {
      const n1 = (this._n1 ??= Q()).copy(q1), n2 = (this._n2 ??= Q()).copy(q2), most = this.other ? 1.7 : 1.1;
      const at = (t) => { q3.setFromAxisAngle(side, t); q1.copy(q3).multiply(n1); q2.copy(q3).multiply(n2); chain(); return this.lowest(this.touch.head, HH).gap; };
      // it has weight and a neck that holds it: it sinks until something bears it, and is pushed off whatever it would sink into
      const g = at(K.head), e = K.head > 0 ? -0.04 : 0.04, slope = (at(K.head + e) - g) / e, L2 = Math.max(slope * slope, 0.012), w = g < 0 ? 30 : 13 * belly, own = 8 * (1 - belly);
      K.fall = (K.fall - (clamp(g, -0.05, 0.05) * slope / L2 * w * w + K.head * own * own) * dt) / (1 + 2 * Math.max(w, own, 8) * dt);
      if (this.fresh) K.fall = 0;
      K.head = clamp(K.head + K.fall * dt, -most, most);
      if (!belly && Math.abs(K.head) < 0.002 && g > 0) K.head = K.fall = 0;
      at(K.head);
    }
    if (this.other) { // on its back its neck may not be able to hold a big head clear: then it rests on it
      const sunk = belly > 0.5 ? -this.lowest(this.touch.head, HH).gap : -1;
      this.propped = sunk > 0.002 ? Math.min(0.09, this.propped + (sunk - 0.001) * ease(dt, 6)) : this.propped * Math.exp(-dt * (belly > 0.5 ? 0.05 : 6));
    }
    this.noseAt.set(0, -0.005, 0.195).multiplyScalar(this.k.snout).applyQuaternion(q.head).add(p.head).applyQuaternion(this.root.quaternion).add(this.root.position);

    // what his head does to his ears, lips, tongue and tags
    a1.copy(p.head).applyQuaternion(this.root.quaternion).add(this.root.position);
    if (this.fresh) { this.headAt.copy(a1); this.headV.set(0, 0, 0); this.headA.set(0, 0, 0); }
    a2.copy(a1).sub(this.headAt).divideScalar(Math.max(dt, 1e-3)); a3.copy(a2).sub(this.headV).divideScalar(Math.max(dt, 1e-3)); if (a3.length() > 90) a3.setLength(90);
    this.headA.lerp(a3, ease(dt, 30)); this.headAt.copy(a1); this.headV.copy(a2);
    q3.copy(this.root.quaternion).multiply(q.head).invert(); const A = a3.copy(this.headA).setY(this.headA.y + G).applyQuaternion(q3), W = a4.copy(this.headV).applyQuaternion(q3); A.y -= G; // they feel his head move, and which way is down; his own wind presses the ears back
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n, whirl = Math.cos(this.clock * 2 * PI * 4.6) * this.shake * 190, wind = -W.z * Math.abs(W.z) * 1.1;
    for (let i = 0; i < n; i++) {
      H.earLx.step(-A.z * 9 - A.y * 4 + wind * 2, h, 0.85); H.earRx.step(-A.z * 8 - A.y * 5 + wind * 1.7, h, 0.8); H.earLz.step(A.x * 9 + whirl * 2.4, h, 0.8); H.earRz.step(A.x * 9 + whirl * 2.4, h, 0.8);
      H.flew.step(-A.y * 14 + wind * 1.2, h, 0.30); H.flewz.step(A.x * 9 + whirl * 1.5, h, 0.35); H.tongue.step(-A.y * 7, h, 0.5); H.tongz.step(A.x * 10 + whirl, h, 0.6);
    }
    const set = (name, x, y, z) => this.bones[name].quaternion.setFromEuler(e1.set(x, y, z));
    const hark = this.hark ?? 0, soften = this.squint * 0.35; // ears up when he listens, back when he is rubbed
    for (const [n, x1, z1, x2, z2] of [['earL', H.earLx.v * 0.6 - soften + hark * 0.12, H.earLz.v * 0.5 - soften * 0.5, H.earLx.v * 0.9 - soften, H.earLz.v * 0.8], ['earR', H.earRx.v * 0.6 - soften + hark * 0.10, H.earRz.v * 0.5 + soften * 0.5, H.earRx.v * 0.9 - soften, H.earRz.v * 0.8]]) {
      const F = (this.fold ??= {})[n] ??= { x: 0, z: 0 }; // an ear that meets the ground folds along it
      if (p.head.y < 0.35 * this.k.h) {
        const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), h = p.head, floor = this.ground(this.place.x + sin * h.z + cos * h.x, this.place.z + cos * h.z - sin * h.x);
        const gap = (x, z) => { let low = 9; q2.setFromEuler(e1.set(x1 + x, 0, z1 + z)); for (const at of this.touch[n]) { a5.copy(at).applyQuaternion(q2).add(off[n + '1']).applyQuaternion(q.head).add(p.head); low = Math.min(low, a5.y + this.place.y - floor - 0.004); } return low; };
        for (let i = 0; i < 6; i++) { const g0 = gap(F.x, F.z); if (g0 >= 0) break; const gx = (gap(F.x + 0.1, F.z) - g0) * 10, gz = (gap(F.x, F.z + 0.1) - g0) * 10, m = gx * gx + gz * gz; if (m < 1e-6) break; const k = Math.min(-g0 / m, 0.5 / Math.sqrt(m)); F.x = clamp(F.x + gx * k, -1.5, 1.5); F.z = clamp(F.z + gz * k, -1.5, 1.5); }
      }
      F.x -= F.x * ease(dt, 4); F.z -= F.z * ease(dt, 4);
      set(n + '1', x1 + F.x, 0, z1 + F.z); set(n + '2', x2 + F.x * 0.4, 0, z2 + F.z * 0.4);
    }
    set('flewL', H.flew.v * 0.3, 0, H.flew.v * 0.7 + H.flewz.v); set('flewR', H.flew.v * 0.3, 0, -H.flew.v * 0.7 + H.flewz.v);

    // mouth and tongue: small quick breaths when he pants
    const puff = Math.sin(this.breath * 2 * PI), open = this.mouth.to(this.grip ? 0.16 : clamp(Math.max(this.gape, this.pant * (0.62 + 0.10 * puff), this.lick * 0.35, this.lap * 0.3), 0, 1), dt, 0.07);
    set('jaw', open * 0.44, 0, 0);
    const out = this.grip ? 0 : clamp(this.pant * 0.95 + this.lick, 0, 1), lolls = soft(open, 0.25, 0.7) * out, T = this.bones;
    set('tongue1', -0.05 * open + lolls * 0.10, 0, 0); set('tongue2', lolls * 0.42 + H.tongue.v * lolls * 0.4 - this.lap * 0.5, 0.10 * lolls + H.tongz.v * lolls * 0.4, 0); set('tongue3', lolls * 0.85 + H.tongue.v * lolls * 0.7 - this.lap * 0.9, 0.14 * lolls + H.tongz.v * lolls * 0.6, 0);
    const reach = 1 + lolls * 0.95 + this.lap * 0.6 * open; const t2 = this.off.tongue2, t3 = this.off.tongue3; T.tongue2.position.set(0, t2.y, t2.z * reach); T.tongue3.position.set(0, t3.y, t3.z * reach); T.tongue1.scale.set(1 + lolls * 0.35, 1, 1);

    // eyes: they lead the head, and dart
    const E = this.eyes; E.t -= dt;
    if (E.t < 0) { E.t = 0.5 + Math.random() * 2.2; E.dy = (Math.random() - 0.5) * 0.18; E.dp = (Math.random() - 0.6) * 0.10; }
    E.yaw += (clamp((yaw - gy) * 0.8, -0.42, 0.42) + (E.dy ?? 0) - E.yaw) * ease(dt, 28); E.pitch += (clamp((pitch - gp) * 0.7, -0.25, 0.25) + (E.dp ?? 0) - E.pitch) * ease(dt, 28);
    for (const s of ['L', 'R']) set(`eye${s}`, E.pitch, E.yaw, 0);
    this.blink -= dt; if (this.blink < 0) { this.blink = 1.8 + Math.random() * 4.5; this.shut = 1; }
    this.shut = Math.max(0, this.shut - dt / 0.17);
    const lid = Math.max(Math.sin(this.shut * PI) ** 0.7, this.squint * 0.62, this.shake > 0.2 ? 0.9 : 0, this.other ? 0.10 : 0.13); // a boxer's lids hang a little even when he is wide awake
    for (const s of ['L', 'R']) { set(`lidU${s}`, lid * 0.62 + E.pitch * 0.5, 0, 0); set(`lidD${s}`, -lid * 0.22 + E.pitch * 0.2, 0, 0); }

    // the nub: it goes when he is glad, and all of him goes with it when he is very glad
    const fast = 2 * PI * lerp(2.6, 4.2, clamp(this.wag, 0, 1)); this.beat += fast * dt;
    this.wagging += (this.wag - this.wagging) * ease(dt, 5);
    const wag = Math.sin(this.beat - 1.1) * this.wagging;
    if (this.tail) this.tail.update(this, dt, wag); else { set('tail1', this.wagging * 0.25, wag * 0.62, 0); set('tail2', 0, wag * 0.35, 0); }
  }

  /** Turns into each bone's own frame. */
  send() {
    const { bones, q, p } = this, done = this._done ??= new Set(['pelvis', 'spine1', 'spine2', 'chest', 'neck1', 'neck2', 'neck3', 'head', ...this.legs.flatMap((l) => l.names.filter(Boolean))]);
    for (const b of this.list) if (done.has(b.name)) { if (b === bones.pelvis) { b.position.copy(p.pelvis); b.quaternion.copy(q.pelvis); } else b.quaternion.copy(q1.copy(q[b.parent.name]).invert().multiply(q[b.name])); }
    for (const l of this.legs) { const b = bones[l.names[l.k ? 0 : 1]]; b.position.copy(p[b.name]).sub(p[b.parent.name]).applyQuaternion(q1.copy(q[b.parent.name]).invert()); }
    this.root.updateMatrixWorld(true);
  }
}
