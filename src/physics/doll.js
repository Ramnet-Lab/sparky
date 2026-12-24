/**
 * An animal as an active ragdoll: a rigid body for each part of him, shaped from his own skin, hung together at his joints.
 * His muscles pull every part toward the pose Body computed, as hard as its strength says (0 limp, 1 as the animator has it);
 * gravity and the ground always act. All in the animal's own units, see World. Each frame: body.update, doll.aim(dt), then world.step(dt) once for all, doll.take(), body.send().
 */
import * as THREE from 'three/webgpu';

const { clamp, lerp } = THREE.MathUtils, PI = Math.PI, G = 9.81;
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const a1 = V(), a2 = V(), a3 = V(), a4 = V(), a5 = V(), at0 = V(), q1 = Q(), q2 = Q(), q3 = Q();
const soft = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// name, his bones in it (the first carries the joint), the part it hangs from, group, share of his weight,
// and how far the joint turns from standing, radians: [about his side axis, about up, about ahead]; ahead is for his left side
const LEG = (s, k, x) => k ? [
  [`upper${x}${s}`, [`humerus${s}`], 'chest', 'legs', 0.035, [[-1.0, 1.2], [-0.35, 0.35], [-0.35, 0.8]]],
  [`lower${x}${s}`, [`radius${s}`], `upper${x}${s}`, 'legs', 0.022, [[-1.7, 0.45], [-0.2, 0.2], [-0.15, 0.15]]],
  [`paw${x}${s}`, [`carpus${s}`, `toesF${s}`], `lower${x}${s}`, 'legs', 0.014, [[-0.25, 2.4], [-0.15, 0.15], [-0.2, 0.2]]],
] : [
  [`upper${x}${s}`, [`thigh${s}`], 'pelvis', 'legs', 0.055, [[-1.3, 1.0], [-0.4, 0.4], [-0.35, 1.3]]],
  [`lower${x}${s}`, [`shin${s}`], `upper${x}${s}`, 'legs', 0.028, [[-0.6, 1.5], [-0.2, 0.2], [-0.15, 0.15]]],
  [`paw${x}${s}`, [`meta${s}`, `toesH${s}`], `lower${x}${s}`, 'legs', 0.016, [[-1.6, 0.7], [-0.15, 0.15], [-0.2, 0.2]]],
];
const PARTS = [
  ['pelvis', ['pelvis'], null, 'trunk', 0.17],
  ['back', ['spine1', 'spine2'], 'pelvis', 'trunk', 0.13, [[-0.35, 0.35], [-0.4, 0.4], [-0.3, 0.3]]],
  ['chest', ['chest', 'scapulaL', 'scapulaR'], 'back', 'trunk', 0.22, [[-0.35, 0.35], [-0.35, 0.35], [-0.3, 0.3]]],
  ['neck', ['neck1', 'neck2', 'neck3'], 'chest', 'neck', 0.07, [[-0.9, 1.2], [-1.1, 1.1], [-0.5, 0.5]]],
  ['head', ['head'], 'neck', 'neck', 0.075, [[-0.7, 0.9], [-0.8, 0.8], [-0.6, 0.6]]],
  ...LEG('L', 1, 'F'), ...LEG('R', 1, 'F'), ...LEG('L', 0, 'H'), ...LEG('R', 0, 'H'),
  ['tail', ['tail1', 'tail2'], 'pelvis', 'tail', 0.006, [[-0.8, 0.8], [-0.8, 0.8], [-0.4, 0.4]]],
];
const RATE = { trunk: 7, neck: 5, legs: 6, tail: 4 }; // how stiff full strength is, Hz
const HANG = new Set(['earL1', 'earL2', 'earR1', 'earR2', 'tongue1', 'tongue2', 'tongue3', 'tag']); // soft things that only hang: no shape of their own
const FACE = /^(jaw|eye|lid|flew)/;
const SPREAD = Array.from({ length: 40 }, (_, i) => { const y = 1 - (2 * i + 1) / 40, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [r * Math.cos(a), y, r * Math.sin(a)]; });
const DRIFT = 0.008, QUIET = 0.5; // meters a part may wander, and for how many seconds, before he counts as still
const PATIENCE = 6; // seconds without being asked anything after which a tremble is put to sleep whatever it does
const SLACK = 0.25; // how far past its range a joint may give, radians
const SKIN = 0.004; // shapes rest this far off what they touch, meters
const STOP = 2 * Math.PI * 4; // how stiffly a joint stops at the end of its range

/** The outermost of these points (flat x y z) every way round: a light hull of them. */
function outer(P) {
  const keep = new Set();
  for (const [x, y, z] of SPREAD) {
    let best = -Infinity, at = 0;
    for (let i = 0; i < P.length; i += 3) { const d = P[i] * x + P[i + 1] * y + P[i + 2] * z; if (d > best) { best = d; at = i; } }
    keep.add(at);
  }
  return new Float32Array([...keep].flatMap((i) => [P[i], P[i + 1], P[i + 2]]));
}

/** A capsule round these points: along their longest way, as thick as 4 in 5 of them. */
function capsule(P) {
  const n = P.length / 3, mid = V(), axis = V().set(0.2, 0.5, 0.8).normalize(), v = V();
  for (let i = 0; i < P.length; i += 3) mid.add(v.fromArray(P, i));
  mid.divideScalar(n);
  for (let k = 0; k < 12; k++) { const sum = V(); for (let i = 0; i < P.length; i += 3) { v.fromArray(P, i).sub(mid); sum.addScaledVector(v, v.dot(axis)); } axis.copy(sum.normalize()); }
  const off = [], along = [];
  for (let i = 0; i < P.length; i += 3) { v.fromArray(P, i).sub(mid); const t = v.dot(axis); along.push(t); off.push(v.addScaledVector(axis, -t).length()); }
  off.sort((a, b) => a - b); along.sort((a, b) => a - b);
  const r = off[Math.floor(n * 0.8)], lo = Math.min(0, along[Math.floor(n * 0.05)] + r), hi = Math.max(0, along[Math.floor(n * 0.95)] - r);
  return { r, half: (hi - lo) / 2, at: mid.clone().addScaledVector(axis, (hi + lo) / 2), turn: Q().setFromUnitVectors(V().set(0, 1, 0), axis) };
}

/** The turn q as a rotation vector. */
function log(q, out) {
  const s = q.w < 0 ? -1 : 1, n = Math.hypot(q.x, q.y, q.z), k = n > 1e-8 ? (2 * Math.atan2(n, s * q.w)) / n : 2;
  return out.set(q.x * s * k, q.y * s * k, q.z * s * k);
}

export class Doll {
  /** body: a Body. mass: kg. strength: a number for all of him, or { trunk, neck, legs, tail }. shape: 'hull' (close to the skin) or 'capsule'. skin: his coat mesh, if it cannot be told. */
  constructor(world, body, { mass = 30, strength = 1, shape = 'hull', skin = null } = {}) {
    this.world = world; this.body = body; this.shape = shape; this.skin = skin;
    this.strength = typeof strength === 'number' ? { trunk: strength, neck: strength, legs: strength, tail: strength } : { trunk: 1, neck: 1, legs: 1, tail: 1, ...strength };
    this.bear = { trunk: 1, neck: 1, legs: 1, tail: 1 }; // how much of its own weight each joint's muscle carries: at 0 the part hangs from its joint
    this.grip = 1; // how firmly the ground he chose to lie on is kept: 0 lets him end up wherever he rolls
    this.heave = 0; // how hard he throws himself over, 1 just lifts his weight over his own side
    this.on = false; this.still = true; this.calm = 0; this.rest = true; // rest: false keeps him simulated even when he lies still
    this.skip = new Set(); this.moved = 9;
    this.mix = 0; this.ramp = 0; this.way = 0; this.fade = 1; this.primed = false;
    const names = new Set(['pelvis', 'spine1', 'spine2', 'chest', 'neck1', 'neck2', 'neck3', 'head', ...body.legs.flatMap((l) => l.names.filter(Boolean))]);
    this.sent = names; // the bones body.send() writes; the rest keep their own local turns
    this.qa = {}; this.pa = {};
    for (const b of body.list) { this.qa[b.name] = Q(); this.pa[b.name] = V(); }
    this.build(mass);
    world.dolls.add(this);
  }

  /** Shapes, weights and joints, measured once on his resting skin. */
  build(mass) {
    const { body } = this, rest = body.rest;
    let skin = this.skin; // the coat: the largest of the meshes that cast his shadow
    if (!skin) body.root.traverse((o) => { if (o.isSkinnedMesh && o.castShadow && !(o.geometry.getAttribute('position').count <= skin?.geometry.getAttribute('position').count)) skin = o; });
    const g = skin.geometry, P = g.getAttribute('position'), I = g.getAttribute('skinIndex'), W = g.getAttribute('skinWeight'), bone = skin.skeleton.bones.map((b) => b.name), cloud = {};
    for (let i = 0; i < P.count; i++) {
      let best = 0; for (let c = 1; c < 4; c++) if (W.getComponent(i, c) > W.getComponent(i, best)) best = c;
      let n = bone[I.getComponent(i, best)];
      if (HANG.has(n) || !rest[n]) continue;
      if (FACE.test(n)) n = 'head';
      (cloud[n] ??= []).push(P.getX(i) - rest[n].x, P.getY(i) - rest[n].y, P.getZ(i) - rest[n].z);
    }
    const share = PARTS.reduce((s, p) => s + p[4], 0), list = body.list.map((b) => b.name);
    this.parts = PARTS.filter((p) => list.includes(p[1][0])).map(([name, bones, from, group, w, limit]) => {
      const anchor = bones[0], all = [], shapes = [];
      for (const b of bones) {
        const pts = cloud[b];
        if (!pts || pts.length < 24) continue;
        for (let i = 0; i < pts.length; i += 3) all.push(pts[i] + rest[b].x - rest[anchor].x, pts[i + 1] + rest[b].y - rest[anchor].y, pts[i + 2] + rest[b].z - rest[anchor].z);
        shapes.push({ bone: b, ...(this.shape === 'capsule' ? capsule(pts) : { hull: outer(pts), at: V(), turn: Q() }), posed: V(), aimed: Q() });
      }
      const box = new THREE.Box3().setFromArray(all.length ? all : [-0.02, -0.02, -0.02, 0.02, 0.02, 0.02]), com = box.getCenter(V()), e = box.getSize(V()).multiplyScalar(0.5), m = (mass * w) / share;
      const least = 0.003, I = V().set(m * Math.max(least, (e.y * e.y + e.z * e.z) / 5), m * Math.max(least, (e.x * e.x + e.z * e.z) / 5), m * Math.max(least, (e.x * e.x + e.y * e.y) / 5));
      return { name, bones, anchor, group, limit, m, com, I, shapes, all, from, side: name.endsWith('R') ? -1 : 1, lo: V(), hi: V(),
        x: V(), r: Q(), mark: V(), markR: Q(), v: V(), w: V(), want: V(), wantR: Q(), a1: V(), body: null, joint: null, colliders: [] };
    });
    this.at = this.parts.map((p) => p.x); this.mass = mass;
    this.breadth = Math.max(...this.parts.filter((p) => p.group === 'trunk').map((p) => new THREE.Box3().setFromArray(p.all).max.x)); // half his width
    this.was = this.parts.map(() => ({ x: V(), r: Q() }));
    for (const p of this.parts) p.up = this.parts.findIndex((o) => o.name === p.from);
    // what each joint carries, for how hard its muscle must work
    for (const p of this.parts) p.one = Math.cbrt(p.I.x * p.I.y * p.I.z);
    for (const p of this.parts) {
      let sum = 0;
      for (const o of this.parts) { let k = o; while (k && k !== p) k = this.parts[k.up]; if (k) sum += o.one + o.m * a1.copy(rest[o.anchor]).add(o.com).distanceToSquared(rest[p.anchor]); }
      // two bodies free on their joint: what it takes to change how they turn against each other, and no muscle acts as if for much more
      p.pair = p.up < 0 ? p.one : 1 / (1 / p.one + 1 / this.parts[p.up].one);
      p.carry = Math.min(Math.sqrt(p.one * sum), 2.5 * p.pair);
    }
    // parts that are joined, or two joints apart, or lie in each other as he stands, never push each other
    const boxes = this.parts.map((p) => new THREE.Box3().setFromArray(p.all.length ? p.all : [0, 0, 0]).translate(rest[p.anchor]).expandByScalar(-0.008));
    const kin = (i, j) => { const u = this.parts[i].up, w = this.parts[j].up; return u === j || w === i || (u >= 0 && u === w) || (u >= 0 && this.parts[u].up === j) || (w >= 0 && this.parts[w].up === i); };
    this.apart = [];
    for (let i = 0; i < this.parts.length; i++) for (let j = 0; j < this.parts.length; j++) if (i !== j && (kin(i, j) || boxes[i].intersectsBox(boxes[j]))) this.apart.push(i * 32 + j);
    this.names = this.parts.map((p) => p.name);
    this.partOf = {};
    for (const p of this.parts) for (const b of p.bones) this.partOf[b] = p;
  }

  set(group, value) { if (typeof group === 'number') for (const k in this.strength) this.strength[k] = group; else this.strength[group] = value; this.stir(); }

  /** Call after Body.update: takes down where his animator wants every part. */
  aim(dt) {
    this.dt = dt /= this.body.pace;
    const { body, qa, pa } = this, place = a5.copy(body.place).divideScalar(body.size), yaw = q3.setFromAxisAngle(a4.set(0, 1, 0), body.yaw);
    for (const b of body.list) {
      const n = b.name, up = b.parent.name;
      if (this.sent.has(n)) { qa[n].copy(body.q[n]); pa[n].copy(body.p[n]); }
      else { qa[n].copy(qa[up]).multiply(b.quaternion); pa[n].copy(body.off[n]).applyQuaternion(qa[up]).add(pa[up]); }
    }
    let moved = 0;
    for (const p of this.parts) {
      const n = p.anchor, x = a1.copy(pa[n]).applyQuaternion(yaw).add(place), r = q1.copy(yaw).multiply(qa[n]);
      const step = x.distanceTo(p.want);
      if (this.primed && dt > 0 && step < 0.5) {
        p.v.copy(x).sub(p.want).divideScalar(dt).clampLength(0, 8);
        log(q2.copy(p.wantR).invert().premultiply(r), p.w).divideScalar(dt).clampLength(0, 20);
        moved = Math.max(moved, step, p.wantR.angleTo(r) * 0.15);
      } else { p.v.set(0, 0, 0); p.w.set(0, 0, 0); }
      p.want.copy(x); p.wantR.copy(r);
    }
    this.primed = true; this.moved = moved / Math.max(dt, 1e-3);
    if (this.moved > 0.02) this.stir();
    if (this.on) { this.pose(); this.stops(); }
  }

  /** Shapes and joint places follow the bones inside a part as the animator bends them. */
  pose() {
    const { qa, pa, world: { R } } = this;
    for (const p of this.parts) {
      const inv = q1.copy(qa[p.anchor]).invert();
      for (let i = 0; i < p.shapes.length; i++) {
        const s = p.shapes[i];
        const at = a1.copy(s.at).applyQuaternion(qa[s.bone]).add(pa[s.bone]).sub(pa[p.anchor]).applyQuaternion(inv), turn = q2.copy(inv).multiply(qa[s.bone]).multiply(s.turn);
        if (p.colliders[i] && at.distanceToSquared(s.posed) < 4e-6 && turn.angleTo(s.aimed) < 0.03) continue;
        s.posed.copy(at); s.aimed.copy(turn);
        if (p.colliders[i]) { p.colliders[i].setTranslationWrtParent(at); p.colliders[i].setRotationWrtParent(turn); }
      }
      if (p.up >= 0) {
        const u = this.parts[p.up];
        a1.copy(pa[p.anchor]).sub(pa[u.anchor]).applyQuaternion(q2.copy(qa[u.anchor]).invert());
        if (p.joint && a1.distanceToSquared(p.a1) > 1e-6) p.joint.setAnchor1(a1);
        p.a1.copy(a1);
      }
    }
  }

  /** Past the soft stop each joint has a solid one, held by the solver: no weight bends him further than this. */
  stops() {
    for (const p of this.parts) {
      if (!p.joint) continue;
      const wish = log(q1.copy(this.parts[p.up].wantR).invert().multiply(p.wantR), a2), set = p.stops ??= [9, 9, 9, 9, 9, 9];
      for (let c = 0; c < 3; c++) {
        const sign = c === 2 ? p.side : 1, range = p.limit[c], w = wish[AXES[c]];
        const lo = Math.min(sign > 0 ? range[0] : -range[1], w) - SLACK, hi = Math.max(sign > 0 ? range[1] : -range[0], w) + SLACK;
        if (Math.abs(lo - set[c * 2]) < 0.02 && Math.abs(hi - set[c * 2 + 1]) < 0.02) continue;
        set[c * 2] = lo; set[c * 2 + 1] = hi;
        p.joint.rawSet.jointSetLimits(p.joint.handle, this.world.R.JointAxis.AngX + c, lo, hi); // the package only offers this on hinges
      }
    }
  }

  /** Lets go of him: from the pose and speed he has now, easing into his strengths over `blend` seconds. */
  wake(blend = 0.3) {
    if (this.on) { // if he was easing back to the animator, he is let go again from where he is shown, not all at once
      if (this.way > 0) { if (blend > 0) this.way = -1 / blend; else { this.way = 0; this.fade = 1; } }
      this.stir(); return;
    }
    if (!this.primed) this.aim(0);
    const { world: W } = this, { R, world } = W;
    this.on = true; this.ramp = blend > 0 ? 0 : 1; this.blend = blend; this.way = 0; this.fade = 1; this.calm = 0; this.still = false; this.idle = 0; this.heavy = false;
    this.pose();
    this.collar = this.body.collar; this.body.collar = null; // while he is loose it is laid on the pose physics gives, in take()
    this.parts.forEach((p, i) => {
      const com = a1.copy(p.com).applyQuaternion(p.wantR), v = a2.crossVectors(p.w, com).add(p.v);
      p.body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.want.x, p.want.y, p.want.z).setRotation(p.wantR)
        .setLinvel(v.x, v.y, v.z).setAngvel(p.w).setAngularDamping(p.group === 'legs' ? 4 : 1).setAdditionalMassProperties(p.m, p.com, p.I, { x: 0, y: 0, z: 0, w: 1 }));
      p.colliders = p.shapes.map((s) => {
        const d = s.hull ? R.ColliderDesc.convexHull(s.hull) : R.ColliderDesc.capsule(s.half, s.r);
        const c = world.createCollider(d.setDensity(0).setFriction(0.9).setContactSkin(SKIN).setTranslation(s.posed.x, s.posed.y, s.posed.z).setRotation(s.aimed).setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS), p.body);
        W.owner.set(c.handle, { doll: this, part: i });
        return c;
      });
      p.x.copy(p.want); p.r.copy(p.wantR); this.was[i].x.copy(p.x); this.was[i].r.copy(p.r);
    });
    for (const p of this.parts) if (p.up >= 0) {
      p.joint = world.createImpulseJoint(R.JointData.spherical(p.a1, { x: 0, y: 0, z: 0 }), this.parts[p.up].body, p.body, true);
      p.joint.setContactsEnabled(false);
      p.stops = null;
    }
    this.stops();
    this.skip = new Set(this.apart);
    // and whatever this pose already folds into each other
    for (let i = 0; i < this.parts.length; i++) for (let j = i + 1; j < this.parts.length; j++) {
      if (this.skip.has(i * 32 + j)) continue;
      if (this.parts[i].colliders.some((c) => this.parts[j].colliders.some((o) => c.intersectsShape(o.shape, o.translation(), o.rotation())))) this.skip.add(i * 32 + j).add(j * 32 + i);
    }
    W.awake.add(this);
  }

  /** Back to the animator over `blend` seconds. */
  sleep(blend = 0.4) {
    if (!this.on) return;
    if (blend <= 0) { this.end(); return; }
    this.way = 1 / blend; this.stir();
  }

  end() {
    const { world: W } = this;
    for (const p of this.parts) {
      if (!p.body) continue;
      for (const c of p.colliders) W.owner.delete(c.handle);
      W.world.removeRigidBody(p.body); // takes its shapes and joints with it
      p.body = p.joint = null; p.colliders.length = 0;
    }
    this.body.collar = this.collar ?? this.body.collar;
    this.on = false; W.awake.delete(this);
    for (const o of W.awake) if (o.at[0].distanceTo(this.at[0]) < 1.5) o.stir(); // whoever lay on him has to fall
  }

  /** A shove: part by name, impulse in newton seconds, world axes. */
  push(part, impulse) {
    if (!this.on) return;
    const p = this.parts[this.names.indexOf(part)] ?? this.parts[2];
    this.stir(); p.body.applyImpulse(impulse, true);
  }

  stir() {
    this.calm = 0; this.idle = 0;
    if (this.heavy) this.damp(false);
    if (!this.still) return;
    this.still = false;
    for (const p of this.parts ?? []) p.body?.wakeUp();
  }

  get quiet() { return this.rest && (this.calm > QUIET || this.idle > PATIENCE); }

  /** The middle of him, scene meters: where to put the animal when he gets up. */
  get middle() { return at0.copy(this.parts[0].x).multiplyScalar(this.body.size); }

  /** How far his ribs have gone over: 0 on his chest, pi on his back. */
  get tipped() { return Math.acos(clamp(a1.set(0, 1, 0).applyQuaternion(this.parts[2].r).y, -1, 1)); }

  begin(h) {
    this.ramp = this.blend > 0 ? Math.min(1, this.ramp + h / this.blend) : 1;
    if (this.way) { // above 0 he is going back, below 0 he is being let go again
      this.fade = clamp(this.fade - h * this.way, 0, 1);
      if (!this.fade) { this.end(); return; }
      if (this.fade === 1 && this.way < 0) this.way = 0;
    }
    for (let i = 0; i < this.parts.length; i++) { this.was[i].x.copy(this.parts[i].x); this.was[i].r.copy(this.parts[i].r); }
    if (this.still && this.parts.some((p) => !p.body.isSleeping())) this.stir(); // something ran into him
  }

  /** One half step of effort. */
  muscles(h) {
    if (!this.on || this.still) return;
    const back = Math.max(soft(1 - this.fade), 1 - soft(this.ramp)); // how much the animator still has him
    for (const p of this.parts) {
      const b = p.body;
      p.now = lerp(this.strength[p.group], 1, back); (p.turn ??= Q()).copy(b.rotation()); p.spin = b.angvel();
      p.dw ??= V(); p.dw.set(0, 0, 0);
    }
    this.weigh();
    const over = this.turning();
    for (const p of this.parts) {
      const s = p.now, w = 2 * PI * RATE[p.group] * s;
      if (p.up >= 0) {
        const u = this.parts[p.up], parent = q1.copy(u.turn), away = q2.copy(parent).invert();
        const rel = q3.copy(away).multiply(p.turn), goal = q2.copy(u.wantR).invert().multiply(p.wantR);
        const bend = log(rel, a1), wish = log(goal, a2);
        const err = log(goal.multiply(rel.invert()), a3); // in the parent's frame
        const spin = a4.copy(p.spin).add(p.dw).sub(u.spin).sub(u.dw).applyQuaternion(away.copy(parent).invert());
        const target = V3.copy(p.w).sub(u.w).applyQuaternion(away);
        const k = h / (1 + 2 * w * h + w * w * h * h), kl = h / (1 + 2 * STOP * h + STOP * STOP * h * h);
        // muscle, then a little friction in every joint, then its stops
        const push = V4.copy(err).multiplyScalar(w * w * k).addScaledVector(target.sub(spin), 2 * w * k).multiplyScalar(p.carry);
        push.addScaledVector(spin, -Math.min(1, 6 * h) * p.pair);
        for (let c = 0; c < 3; c++) { // the joint stops where a dog's does, unless his own pose goes further
          const ax = AXES[c], sign = c === 2 ? p.side : 1, range = p.limit[c];
          const lo = Math.min(sign > 0 ? range[0] : -range[1], wish[ax]) - 0.05, hi = Math.max(sign > 0 ? range[1] : -range[0], wish[ax]) + 0.05;
          const over = bend[ax] > hi ? bend[ax] - hi : bend[ax] < lo ? bend[ax] - lo : 0;
          if (over) push[ax] -= p.pair * kl * (STOP * STOP * over + 2 * STOP * spin[ax]); // a soft, dead stop: nothing to ring
        }
        push.applyQuaternion(parent);
        if (p.pull) push.addScaledVector(p.pull, h * this.bear[p.group]); // and what the part weighs, which a muscle holds without being out of place first
        p.body.applyTorqueImpulse(push, true);
        u.body.applyTorqueImpulse(push.negate(), true);
        // what this joint has already done this half step, for the joints below it
        p.dw.addScaledVector(push, -1 / p.one); u.dw.addScaledVector(push, 1 / u.one);
      }
      // what holds him up against his own weight
      const hold = s * s * s;
      if (p.group === 'trunk' && s > 0) { // and a hand on his trunk, toward where the animator has it
        const at = p.body.worldCom(), v = p.body.linvel(), wa = 2 * PI * 4 * s, k = h / (1 + 2 * wa * h + wa * wa * h * h);
        const goal = a1.copy(p.com).applyQuaternion(p.wantR).add(p.want), dv = a2.copy(goal).sub(at).multiplyScalar(wa * wa * k).addScaledVector(a3.crossVectors(p.w, goal.sub(p.want)).add(p.v).sub(v), 2 * wa * k);
        dv.clampLength(0, 12 * s * h * this.grip); dv.y += G * h * hold;
        p.body.applyImpulse(dv.multiplyScalar(p.m), true);
        const err = log(q1.copy(p.turn).invert().premultiply(p.wantR), a3), dw = err.multiplyScalar(wa * wa * k).addScaledVector(a4.copy(p.w).sub(p.spin), 2 * wa * k).clampLength(0, 30 * s * h);
        p.body.applyTorqueImpulse(dw.multiplyScalar(p.one), true);
        if (over) p.body.applyTorqueImpulse(a3.copy(this.spine).multiplyScalar((over * h * p.m) / this.trunk), true);
      } else if (hold > 0) p.body.applyImpulse(a1.set(0, p.m * G * h * hold, 0), true);
    }
  }

  /** The turn each joint needs to hold up all that hangs beyond it. */
  weigh() {
    const { parts } = this;
    for (const p of parts) { const c = p.body.worldCom(), m = p.m * (1 - p.now ** 3); (p.mid ??= V()).set(c.x * m, 0, c.z * m); p.load = m; } // less what muscles() lifts outright
    for (let i = parts.length - 1; i > 0; i--) {
      const p = parts[i], u = parts[p.up], x = p.body.translation();
      (p.pull ??= V()).set(-(p.mid.z - x.z * p.load), 0, p.mid.x - x.x * p.load).multiplyScalar(G); // (middle - joint) x up, times weight
      u.mid.add(p.mid); u.load += p.load;
    }
  }

  /** Going over from chest to back or home again: the torque round his spine, never much more than it takes to lift him over his side. */
  turning() {
    if (!(this.heave > 0)) return 0;
    const { parts } = this, spine = (this.spine ??= V()).copy(parts[2].x).sub(parts[0].x).setY(0).normalize(); // toward his head
    let err = 0, spin = 0; this.trunk = 0;
    for (const p of parts) if (p.group === 'trunk') {
      const tip = (q) => { const up = a1.set(0, 1, 0).applyQuaternion(q), side = a2.set(spine.z, 0, -spine.x); return Math.atan2(-up.dot(side), up.y); }; // 0 on his chest, pi on his back
      let d = tip(p.wantR) - tip(p.turn);
      while (d > PI) d -= 2 * PI; while (d < -PI) d += 2 * PI;
      err += d * p.m; spin += (p.spin.x * spine.x + p.spin.z * spine.z) * p.m; this.trunk += p.m;
    }
    err /= this.trunk; spin /= this.trunk;
    const most = this.heave * this.mass * G * this.breadth, rate = clamp(err * 5, -5, 5); // radians a second he means to turn at
    return clamp((rate - spin) * most * 0.5, -most, most);
  }

  /** After a step: where every part got to, and whether he has gone anywhere lately. */
  read(h) {
    if (!this.on) return;
    for (const p of this.parts) {
      const b = p.body, x = b.translation(), r = b.rotation(), v = b.linvel(), w = b.angvel();
      if (!Number.isFinite(x.x + x.y + x.z + r.w)) { this.end(); this.failed = true; return; }
      const speed = Math.hypot(v.x, v.y, v.z), spin = Math.hypot(w.x, w.y, w.z);
      if (speed > 9) b.setLinvel({ x: (v.x * 9) / speed, y: (v.y * 9) / speed, z: (v.z * 9) / speed }, true);
      if (spin > 30) b.setAngvel({ x: (w.x * 30) / spin, y: (w.y * 30) / spin, z: (w.z * 30) / spin }, true);
      p.x.copy(x); p.r.copy(r);
    }
    if (this.still) return;
    // asked for nothing for a while, his muscles stop answering every little thing
    const v = this.parts[0].body.linvel(), traveling = Math.hypot(v.x, v.y, v.z) > 0.5; // falling or sliding: never braked or frozen on the way
    const asked = traveling || this.moved > 0.02 || this.way || this.ramp < 1;
    this.idle = asked ? 0 : this.idle + h;
    this.damp(this.idle > 2.5);
    // asked for nothing new, and every part within a finger of where it was half a second ago: a tremble that goes nowhere counts as still
    if (asked || this.parts.some((p) => p.x.distanceToSquared(p.mark) > DRIFT * DRIFT || (p.group !== 'tail' && p.r.angleTo(p.markR) > 0.12))) {
      this.calm = 0;
      for (const p of this.parts) { p.mark.copy(p.x); p.markR.copy(p.r); }
    } else this.calm += h;
  }

  damp(heavy) {
    if (heavy === this.heavy) return;
    this.heavy = heavy;
    for (const p of this.parts) { p.body?.setLinearDamping(heavy ? 4 : 0); p.body?.setAngularDamping(heavy ? 10 : p.group === 'legs' ? 4 : 1); }
  }

  /** Lying still, he sleeps until something moves him. */
  doze() { this.still = true; for (const p of this.parts) p.body.sleep(); }

  /** Writes where the parts are into body.q and body.p; body.send() then moves the bones. */
  take() {
    if (!this.on) return;
    const { body, qa } = this, { q, p, off } = body, place = a5.copy(body.place).divideScalar(body.size), alpha = this.still ? 1 : this.world.alpha, k = this.way ? soft(this.fade) : 1;
    const back = q3.setFromAxisAngle(a4.set(0, 1, 0), -body.yaw);
    this.parts.forEach((part, i) => {
      const was = this.was[i];
      part.local ??= Q();
      part.local.copy(back).multiply(q1.copy(was.r).slerp(part.r, alpha)).normalize();
      if (i === 0) p.pelvis.lerp(a1.copy(was.x).lerp(part.x, alpha).sub(place).applyQuaternion(back), k);
    });
    for (const b of body.list) {
      const n = b.name, part = this.partOf[n];
      if (part) q[n].copy(qa[n]).slerp(q1.copy(part.local).multiply(q2.copy(qa[part.anchor]).invert()).multiply(qa[n]), k);
      else q[n].copy(q[b.parent.name]).multiply(b.quaternion);
      if (n !== 'pelvis') p[n].copy(off[n]).applyQuaternion(q[b.parent.name]).add(p[b.parent.name]);
      if (part && !this.sent.has(n)) b.quaternion.copy(q1.copy(q[b.parent.name]).invert().multiply(q[n]));
    }
    if (k < 1) this.feet();
    body.units(1 / body.size);
    this.ears();
    this.collar?.update(this.dt, body);
    body.units(body.size);
  }

  /** Halfway between how he lay and how he will stand, a paw may point through the ground: the leg folds until it does not. */
  feet() {
    const { body } = this, { q, p, off } = body, place = a5.copy(body.place).divideScalar(body.size), sin = Math.sin(body.yaw), cos = Math.cos(body.yaw);
    for (const l of body.legs) {
      const chain = l.names.slice(l.k ? 0 : 1).filter(Boolean), last = chain.at(-1), part = this.partOf[last], swing = chain.slice(l.k ? 1 : 0, -2); // the joints that lift it: shoulder and elbow, or hip and knee
      for (let i = 0; i < 6; i++) {
        let deep = 0.001;
        for (const s of part.shapes) for (let j = 0, P = s.hull ?? []; j < P.length; j += 3) {
          a1.set(P[j], P[j + 1], P[j + 2]).applyQuaternion(q[s.bone]).add(p[s.bone]);
          deep = Math.max(deep, this.world.ground(place.x + sin * a1.z + cos * a1.x, place.z + cos * a1.z - sin * a1.x) - place.y - a1.y);
        }
        if (deep <= 0.001) break;
        const goal = V4.copy(p[last]); goal.y += deep;
        for (const n of [...swing].reverse()) {
          q1.setFromUnitVectors(a1.copy(p[last]).sub(p[n]).normalize(), a2.copy(goal).sub(p[n]).normalize());
          for (let c = chain.indexOf(n); c < chain.length; c++) {
            const b = chain[c]; q[b].premultiply(q1);
            if (b !== n) p[b].copy(off[b]).applyQuaternion(q[chain[c - 1]]).add(p[chain[c - 1]]);
          }
        }
      }
    }
  }

  /** His ears are the animator's, and it folded them for a head that may now be elsewhere: lift any that reach into the ground. */
  ears() {
    const { body } = this, { q, p, off } = body, sin = Math.sin(body.yaw), cos = Math.cos(body.yaw), { x, z } = body.place;
    if (!body.touch || p.head.y + body.place.y - this.world.ground(x + sin * p.head.z + cos * p.head.x, z + cos * p.head.z - sin * p.head.x) > 0.3) return;
    for (const n of ['earL', 'earR']) {
      const ear = body.bones[n + '1'], root = a4.copy(off[n + '1']).applyQuaternion(q.head).add(p.head);
      for (let i = 0; i < 6; i++) {
        let deep = 0.001; const at = V3;
        for (const point of body.touch[n]) {
          a1.copy(point).applyQuaternion(ear.quaternion).add(off[n + '1']).applyQuaternion(q.head).add(p.head);
          const g = a1.y + body.place.y - this.world.ground(x + sin * a1.z + cos * a1.x, z + cos * a1.z - sin * a1.x) - 0.004;
          if (g < -deep) { deep = -g; at.copy(a1).sub(root); }
        }
        const reach = Math.hypot(at.x, at.z);
        if (deep <= 0.001 || reach < 0.008) break;
        // turn about the level line across the ear, its tip going up, told in the head's frame
        const axis = a2.set(-at.z, 0, at.x).divideScalar(reach).applyQuaternion(q1.copy(q.head).invert());
        ear.quaternion.premultiply(q2.setFromAxisAngle(axis, Math.min(0.8, deep / reach)));
      }
    }
  }

  shift(dx, dz) {
    if (this.on) this.collar?.shift(dx, dz);
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      for (const v of [p.x, p.want, this.was[i].x]) { v.x += dx; v.z += dz; }
      if (p.body) { const t = p.body.translation(); p.body.setTranslation({ x: t.x + dx, y: t.y, z: t.z + dz }, !this.still); }
    }
  }
}

const AXES = ['x', 'y', 'z'], V3 = V(), V4 = V();
