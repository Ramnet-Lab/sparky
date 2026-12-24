import * as THREE from 'three/webgpu';
import { Leap } from './leap.js';

/**
 * Moves Sparky by physics. He is a 450 kg body that only gravity and the hooves on the ground can move.
 *
 * A planted hoof is a fixed point in the world: the body travels over it, and it lifts when the leg has run out of reach.
 * A leg in the air swings to where it is needed next and is planted wherever it touches down. Every planted leg pushes on
 * the body; the pushes and his weight give the rise, fall and rocking, and with no hoof down he falls freely.
 * Changing gait only retimes legs that are in the air. Elbow, knee, stifle, hock and fetlock turn no further than a real horse's.
 */
const GAIT = [['stand', 0, 0.12], ['walk', 0.05, 2.1], ['trot', 1.8, 4.7], ['canter', 4.2, 8.4], ['gallop', 7.8, 99]]; // speeds (m/s) each gait can hold; the overlap keeps him from dithering
const GRAVITY = 9.81, FRICTION = 0.6; // hoof on turf or dirt
const STRONGEST = 3; // the most one leg can press, in body weights
const SWING = 9; // rad/s2 he can turn himself in the air by swinging neck and legs against his trunk
const STEP_TIME = 0.34; // seconds for a single unhurried step
const BELOW = [0.010, 0.085]; // how far ahead of its standing place a fore or hind hoof is when the body is over it
const LEGS = {
  LF: ['upper_armL', 'forearmL', 'forefootL', 'f_toeL', 'f_hoofL'], RF: ['upper_armR', 'forearmR', 'forefootR', 'f_toeR', 'f_hoofR'],
  LH: ['thighL', 'lower_legL', 'hind_footL', 'r_toeL', 'r_hoofL'], RH: ['thighR', 'lower_legR', 'hind_footR', 'r_toeR', 'r_hoofR'],
};
const AFT = { LF: 0, RH: 0.05, RF: 0.5, LH: 0.55 }; // going backward he steps in diagonal pairs, hind foot a moment after
const PART = (name) => {
  const id = /DEF-(shoulder|upper_arm|forearm|forefoot|f_toe|f_hoof|thigh|lower_leg|hind_foot|r_toe|r_hoof)\.?([LR])/.exec(name);
  return id ? id[2] + (/^(thigh|lower_leg|hind_foot|r_)/.test(id[1]) ? 'H' : 'F') : 'trunk';
};
const SAMPLES = 96;
const ROLL = 3; // how readily a planted hoof rolls over its toe, next to bending the leg
const LANDS = 0.008; // the rounded-off strides end this far above the ground
const PULL = 22, STRENGTH = 120; // how fast a carried-on movement dies away, and the hardest a joint can be sped up (rad/s2), for a stride of one second
const SNAP = 1200, EASE = 34, SLING = 0.06; // hardest any joint is seen to speed up (rad/s2), how fast it catches up (1/s), and how far shoulder or hip can give (m)
const depth = (o) => (o.parent ? 1 + depth(o.parent) : 0);
/** One bone's turning over a stride, evenly sampled and rounded off so no joint changes speed at once. */
function curve(clip, name) {
  const track = clip.tracks.find((t) => t.name === `${name}.quaternion`), at = track.createInterpolant(), raw = [];
  if (track.times.length < 3) return [new THREE.Quaternion().fromArray(track.values)];
  for (let i = 0; i < SAMPLES; i++) {
    const v = new THREE.Quaternion().fromArray(at.evaluate((i / SAMPLES) * clip.duration));
    if (i && v.dot(raw[i - 1]) < 0) v.set(-v.x, -v.y, -v.z, -v.w);
    raw.push(v);
  }
  return raw.map((v, i) => {
    const sum = [0, 0, 0, 0];
    for (let k = -6; k <= 6; k++) { const o = raw[(i + k + SAMPLES) % SAMPLES], w = Math.exp(-((k / 2.6) ** 2)) * Math.sign(o.dot(v) || 1); sum[0] += w * o.x; sum[1] += w * o.y; sum[2] += w * o.z; sum[3] += w * o.w; }
    return new THREE.Quaternion(...sum).normalize();
  });
}
/** Turn as a vector (axis times angle) and back. */
const log = (q, out) => { const n = Math.hypot(q.x, q.y, q.z), k = n < 1e-9 ? 2 : (2 * Math.atan2(n, Math.abs(q.w))) / n; return out.set(q.x, q.y, q.z).multiplyScalar(q.w < 0 ? -k : k); };
const exp = (v, out) => { const n = v.length(), k = n < 1e-9 ? 0.5 : Math.sin(n / 2) / n; return out.set(v.x * k, v.y * k, v.z * k, Math.cos(n / 2)); };
const RAD = Math.PI / 180, TURN = Math.PI * 2;
const { clamp, lerp } = THREE.MathUtils;
const wrap = (x) => x - Math.floor(x);
const near = (x) => x - Math.round(x);
const smooth = (x) => x * x * (3 - 2 * x);
const UP = new THREE.Vector3(0, 1, 0), LEAN = 0.62; // share of a turn's sideways push he leans into
const NECK = [['spine006', 0, 0.36, 0.3], ['neck001', 0.16, 0.4, 0.34], ['neck002', 0.18, 0.2, 0.18], ['neck003', 0.2, 0, 0.1], ['neck004', 0.2, -0.16, 0.08], ['head', 0.26, -0.35, 0]]; // how turning the head, lowering it, and the neck's own swing are shared along the neck
/**
 * How his trunk moves in each gait, on top of the rise and rocking his legs give him. From measured horses (see the numbers in research on back, neck and head motion):
 * tuck: the loin rounds as the hind legs come under him and opens as they push off (radians each way), most rounded at `gather` of the stride.
 * level: the share of his rocking that reaches the shoulders; the loin takes up the rest. sway, roll: the hips swing and dip with each hind leg.
 * brace: how firmly the neck is held (1/s) and calm: how soon it settles. nod: the walk's own nod.
 */
const TRUNK = {
  stand: { tuck: 0, gather: 0, level: 1, sway: 0, roll: 0, brace: 13, calm: 0.8, nod: 0, reach: 0 },
  walk: { tuck: 0.012, gather: 0, level: 1, sway: 0.05, roll: 0.062, brace: 15, calm: 0.7, nod: 0.075, reach: 0.02 },
  trot: { tuck: 0.008, gather: 0, level: 1, sway: 0.028, roll: 0.036, brace: 27, calm: 0.5, nod: 0, reach: -0.03 },
  canter: { tuck: 0.065, gather: 0.94, level: 0.62, sway: 0.04, roll: 0.03, brace: 6.5, calm: 0.4, nod: 0, reach: 0.02 },
  gallop: { tuck: 0.1, gather: 0.95, level: 0.85, sway: 0.05, roll: 0.03, brace: 7.5, calm: 0.4, nod: 0, reach: 0.13 },
};
const BACK = [['spine003', 0.55], ['spine004', 0.28], ['spine005', 0.17]]; // where the back bends, loin first
const STILL = { rise: 0, pitch: 0, yaw: 0 };
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1), SIDE = new THREE.Vector3(1, 0, 0), FORE = new THREE.Vector3(0, 0, 1);
const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3(), at = new THREE.Vector3(), goal = new THREE.Vector3(), wish = new THREE.Vector3(), target = new THREE.Vector3(), miss = new THREE.Vector3(), spot = new THREE.Vector3(), turned = new THREE.Quaternion();
const q = new THREE.Quaternion(), pq = new THREE.Quaternion(), keep = new THREE.Quaternion(), roll = new THREE.Quaternion(), M = new THREE.Matrix3(), IN = new THREE.Matrix4();
const J = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());

export class Stride {
  constructor(horse, data, ground = () => 0) {
    this.settle = horse.settle; this.face = horse.face;
    const { limits, body, ...gaits } = data;
    this.root = horse.root;
    this.ground = ground;
    this.gaits = gaits;
    this.gyration = body.gyration;
    this.tendon = body.tendon;
    this.com = new THREE.Vector3(...body.com);
    this.gait = 'stand';
    this.blend = { stand: 1 }; // how much each gait shapes the legs right now
    this.phase = 0; // where he is in his rhythm; it calls for the next step but never moves a planted hoof
    this.speed = 0; // always counted up from nothing; way says whether it takes him forward (1) or backward (-1)
    this.way = 1;
    this.drag = 0; // what the water he stands in takes off him, m/s2 for each (m/s)2
    this.velocity = new THREE.Vector3();
    this.facing = new THREE.Quaternion();
    this.place = new THREE.Vector3(); // the point on the ground under him
    this.lift = { y: 0, v: 0 }; // height of his center of mass, moved only by forces
    this.rock = { a: 0, v: 0 }; // nose up or down, moved only by forces
    this.ref = { y: 0, a: 0 };
    this.yaw = 0; // the way he faces, and how fast he turns (left is positive)
    this.turning = 0;
    this.tilt = 0; // the slope he stands on, nose up positive
    this.bank = 0;
    this.snug = 0; // he leans on whoever stands beside him
    this.gaze = { yaw: 0, v: 0 }; // his head turned from straight ahead
    this.bow = { a: 0, v: 0 }; // his head let down to the grass, 0 to 1
    this.glance = 0; // where the rider or his own interest asks him to look
    this.graze = 0;
    this.chin = 0; // his nose held out ahead of him, as when he drinks (radians)
    this.toss = { yaw: 0, pitch: 0, roll: 0, rise: 0 }; // quick moves of the head on top of all that
    this.onHoof = null; // called with each hoof that lands
    this.carry = { a: 0, v: 0, poll: 0, pv: 0, lift: 0, rock: 0 }; // his neck swinging against his trunk, and his head against his neck
    this.back = { loin: horse.bones['DEF-spine001'], at: new THREE.Vector3(), own: new THREE.Quaternion(), parts: BACK.map(([n, k]) => ({ bone: horse.bones[`DEF-${n}`], k, own: new THREE.Quaternion() })) };
    this.neck = NECK.map(([n, turn, dip, swing]) => ({ bone: horse.bones[`DEF-${n}`], turn, dip, swing, own: new THREE.Quaternion() }));
    for (const n of this.neck) n.own.copy(n.bone.quaternion);
    this.back.own.copy(this.back.loin.quaternion); this.back.at.copy(this.back.loin.position);
    for (const n of this.back.parts) n.own.copy(n.bone.quaternion);
    this.airborne = false;
    this.setoff = null; // the moment before the first step
    this.mixer = new THREE.AnimationMixer(horse.root);
    this.actions = {}; // the trunk of every gait; legs are posed on their own
    for (const [n] of GAIT) {
      const clip = horse.clips[n], act = this.mixer.clipAction(new THREE.AnimationClip(`${n}-trunk`, clip.duration, clip.tracks.filter((t) => PART(t.name) === 'trunk')));
      act.play();
      act.timeScale = 0;
      this.actions[n] = act;
    }
    const hoof = horse.meshes.hoof.geometry.getAttribute('position'), sk = horse.meshes.hoof.skeleton;
    this.legs = Object.entries(LEGS).map(([name, bones]) => {
      const left = name[0] === 'L', fore = name[1] === 'F', tip = new THREE.Vector3(0, 0, -9), k = fore ? 0 : 1;
      let x0 = 9, x1 = -9, z0 = 9;
      for (let i = 0; i < hoof.count; i++) {
        const x = hoof.getX(i), z = hoof.getZ(i);
        if (x > 0 !== left || z > 0 !== fore || hoof.getY(i) > 0.012) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); tip.z = Math.max(tip.z, z); z0 = Math.min(z0, z);
      }
      tip.set((x0 + x1) / 2, 0, tip.z - 0.012);
      const chain = bones.map((n) => horse.bones[`DEF-${n}`]);
      // how far each joint may turn from the standing pose about his left-right axis
      const flip = ([lo, hi]) => [-hi * RAD, -lo * RAD];
      const range = fore ? [null, flip(limits.elbow), limits.knee.map((v) => v * RAD), flip(limits.fetlock[k])]
        : [null, flip(limits.stifle), flip(limits.hock), flip(limits.fetlock[k])];
      // "straight down" of the standing pose, in each bone's own space
      const local = chain.slice(0, 4).map((bone) => new THREE.Vector3(0, -1, 0).transformDirection(sk.boneInverses[sk.bones.indexOf(bone)]));
      const parts = horse.clips.stand.tracks.filter((t) => PART(t.name) === (left ? 'L' : 'R') + name[1] && t.name.endsWith('.quaternion')).map((t) => horse.root.getObjectByName(t.name.slice(0, -11)));
      parts.sort((m, n) => depth(m) - depth(n));
      const inHoof = sk.boneInverses[sk.bones.indexOf(chain[4])];
      return {
        name, k, chain, parts, range, curve: Object.fromEntries(GAIT.map(([n]) => [n, parts.map((b) => curve(horse.clips[n], b.name))])),
        shown: parts.map(() => new THREE.Quaternion()), aim: parts.map(() => new THREE.Quaternion()), spin: parts.map(() => new THREE.Vector3()), going: parts.map(() => new THREE.Vector3()), off: parts.map(() => new THREE.Vector3()), drift: parts.map(() => new THREE.Vector3()), rate: parts.map(() => new THREE.Vector3()), lag: parts.map(() => new THREE.Vector3()), top: chain[0].position.clone(), gives: 0, switched: false, ready: false, local, home: tip.z, length: tip.z - z0, wide: tip.x, back: new THREE.Vector3(tip.x, 0, z0).applyMatrix4(inHoof), toe: tip.clone().applyMatrix4(inHoof),
        down: true, fresh: true, s: 0.5, t: 0, start: 0, up: 0, waits: false, tip: 0, gap: new THREE.Vector3(), wait: 0, load: 0, want: 0, missed: 0, yaw: 0, from: 0, was: 0,
        at: new THREE.Vector3(tip.x, 0, tip.z),
      };
    });
    this.side2 = X; this.facing2 = Z;
    this.leap = new Leap(this); // up on his hind legs, and over fences
  }

  /** Mean of a gait property over the current blend; standing borrows from the walk. */
  mean(pick) {
    let sum = 0;
    for (const [n, w] of Object.entries(this.blend)) sum += w * pick(this.gaits[n === 'stand' ? 'walk' : n]);
    return sum;
  }

  sample(list, phase) {
    const x = wrap(phase) * list.length, i = Math.floor(x), f = x - i;
    return list[i % list.length] * (1 - f) + list[(i + 1) % list.length] * f;
  }

  /** Distance of a planted hoof ahead of his middle. */
  ahead(leg) { return (leg.at.x - this.place.x) * Z.x + (leg.at.z - this.place.z) * Z.z; }

  /** The scene has slid under him by this much. */
  shift(dx, dz) {
    this.place.x += dx; this.place.z += dz;
    for (const leg of this.legs) for (const p of [leg.at, leg.leap?.from, leg.leap?.home]) if (p) { p.x += dx; p.z += dz; }
  }

  /** Puts him square on a new spot, standing. */
  put(x, z, yaw) {
    this.place.set(x, this.ground(x, z), z);
    this.leap.done(); this.lift.y = this.lift.v = this.rock.a = this.rock.v = 0;
    this.yaw = yaw; this.turning = this.speed = 0; this.way = 1;
    for (const leg of this.legs) { leg.fresh = leg.down = true; leg.ready = false; leg.yaw = leg.from = leg.was = yaw; }
  }

  /** `wanted`: speed in m/s, below nothing to back up. `course`: the heading he is asked for (radians), or nothing to hold straight on. */
  update(dt, wanted, course = null) {
    if (!(dt > 0)) return;
    const way = wanted < 0 ? -1 : 1;
    if (this.way !== way && (wanted || this.way < 0)) { // he comes to a halt and stands square before he goes the other way
      if (this.speed === 0 && this.gait === 'stand' && (this.blend.stand ?? 0) > 0.999 && !this.setoff && !this.leap.on && this.legs.every((l) => l.down)) { this.way = way; for (const l of this.legs) l.s = this.along(l); }
      wanted = 0;
    }
    wanted = Math.abs(wanted);
    this.steer(dt, course);
    const parts = Math.max(1, Math.ceil(dt * 110));
    for (let i = 0; i < parts; i++) {
      if (!this.leap.on || !this.leap.step(dt / parts, wanted)) {
        this.choose(dt / parts, wanted);
        this.footing(dt / parts);
        this.push(dt / parts, wanted);
      }
      this.swingNeck(dt / parts);
    }
    this.solid?.(); // trees and walls
    this.pose(dt);
  }

  /** Turns him. Feet on the ground do the turning, so he cannot turn faster than they can push him sideways, nor at all in the air. */
  steer(dt, course) {
    const off = course === null ? 0 : Math.atan2(Math.sin(course - this.yaw), Math.cos(course - this.yaw)), v = this.speed;
    const most = Math.min(0.35 + 0.7 * v, 1.7, 5.2 / Math.max(v, 0.5)); // rad/s
    const grip = this.airborne || this.leap.kind === 'rear' ? 0 : 1, wish = course === null ? 0 : clamp(off * 2.4, -most, most);
    this.turning += clamp((wish - this.turning) * 6, -5, 5) * grip * dt;
    this.yaw += this.turning * dt;
    this.facing.setFromAxisAngle(UP, this.yaw);
    X.set(1, 0, 0).applyQuaternion(this.facing);
    Z.set(0, 0, 1).applyQuaternion(this.facing);
    // the land under his fore and hind feet carries him; he leans into a turn as any runner must
    const { x, z } = this.place, f = this.ground(x + Z.x * 0.55, z + Z.z * 0.55), h = this.ground(x - Z.x * 0.55, z - Z.z * 0.55);
    this.place.y = (f + h) / 2;
    this.tilt = Math.atan2(f - h, 1.1);
    this.bank += (-Math.atan(this.turning * v / GRAVITY) * LEAN + this.snug - this.bank) * (1 - Math.exp(-6 * dt));
    // the head goes first: he looks where he is about to be
    const look = clamp(off * 0.75 + this.turning * 0.4 + this.glance, -1.05, 1.05);
    const spring = (o, key, to, k) => { o.v += ((to - o[key]) * k * k - 2 * k * o.v) * dt; o[key] += o.v * dt; };
    spring(this.gaze, 'yaw', look, 7);
    spring(this.bow, 'a', v < 0.4 ? this.graze : 0, 3.2);
  }

  /** One number of the trunk's motion, mixed over the gaits he is between. */
  trunk(key) { let sum = 0; for (const [n, w] of Object.entries(this.blend)) sum += w * TRUNK[n][key]; return sum; }

  /**
   * His neck is a heavy beam hung from the withers on an elastic ligament, and his head hangs from its end the same way.
   * When the withers are thrown up or the trunk tips, the neck lags, then follows; at a trot he holds it still.
   */
  swingNeck(dt) {
    const c = this.carry, up = (this.lift.v - c.lift) / dt, tip = (this.rock.v - c.rock) / dt; // the withers' lift and the trunk's tipping, sped up
    c.lift = this.lift.v; c.rock = this.rock.v;
    const w = this.trunk('brace'), z = this.trunk('calm'), push = clamp(-0.3 * up - 0.95 * tip, -45, 45);
    c.v += (push - w * w * c.a - 2 * z * w * c.v) * dt;
    c.a = clamp(c.a + c.v * dt, -0.3, 0.3);
    const h = w * 1.35; // the head is lighter and quicker, and keeps his face to the way ahead
    c.pv += ((-0.9 * c.a - c.poll) * h * h - 1.1 * h * c.pv) * dt;
    c.poll += c.pv * dt;
  }

  /** Bends his back: the loin rounds and opens, the hips swing, and the shoulders ride steadier than the croup. */
  flex() {
    const { loin, parts } = this.back, hold = parts.at(-1).bone, p = this.phase;
    let tuck = this.leap.on ? this.leap.round : 0, level = 0, sway = 0, roll_ = 0;
    for (const [n, w] of Object.entries(this.blend)) {
      const t = TRUNK[n]; level += w * t.level;
      if (n === 'stand') continue;
      const g = this.gaits[n].strike, two = n === 'walk' || n === 'trot', left = n === 'walk' || n === 'trot' ? g.LH : g.LH / 2 + 0.25, size = w * Math.min(1, this.scale + 0.15);
      tuck += size * t.tuck * Math.cos(TURN * (two ? 2 : 1) * (p - t.gather));
      sway -= size * t.sway * Math.cos(TURN * (p - left)); // the hip whose leg reaches forward goes with it
      roll_ += size * t.roll * Math.cos(TURN * (p - left - 0.3)); // and the hip whose leg swings drops
    }
    const front = (1 - level) * this.rock.a; // what the shoulders are spared of his rocking, nose down positive
    keep.setFromAxisAngle(X, -tuck).multiply(q.setFromAxisAngle(UP, sway)).multiply(roll.setFromAxisAngle(Z, roll_)); // the hips, seen from the world
    hold.getWorldPosition(a);
    loin.parent.getWorldQuaternion(pq);
    loin.quaternion.premultiply(q.copy(pq).invert().multiply(keep).multiply(pq));
    // each joint of the back gives some of it back, so past the last one only the steadier shoulders are left
    keep.setFromAxisAngle(X, tuck + front).multiply(q.setFromAxisAngle(UP, -sway)).multiply(roll.setFromAxisAngle(Z, -roll_));
    for (const { bone, k } of parts) {
      bone.parent.getWorldQuaternion(pq);
      bone.quaternion.premultiply(q.copy(pq).invert().multiply(turned.identity().slerp(keep, k)).multiply(pq));
    }
    loin.updateMatrixWorld(true);
    hold.getWorldPosition(b);
    loin.position.add(a.sub(b).applyQuaternion(loin.parent.getWorldQuaternion(pq).invert()));
    loin.updateMatrixWorld(true);
  }

  /** Turns neck and head on top of whatever the gait does with them. */
  bearing() {
    const c = this.carry, free = 1 - Math.min(1, this.bow.a), nod = -this.trunk('nod') * Math.cos(2 * TURN * (this.phase - 0.29)) * Math.min(1, this.scale);
    const lift = (c.a + nod) * free, reach = this.trunk('reach') * free, own = this.leap.on ? this.leap.neck() : STILL; // up is positive
    for (const n of this.neck) {
      const { bone } = n;
      n.own.copy(bone.quaternion);
      bone.parent.getWorldQuaternion(pq);
      a.copy(UP).applyQuaternion(this.root.quaternion);
      q.setFromAxisAngle(a, (this.gaze.yaw + this.toss.yaw + own.yaw) * n.turn).multiply(roll.setFromAxisAngle(Z, this.toss.roll * n.turn));
      keep.setFromAxisAngle(X, (this.bow.a * 2.05 - this.toss.rise - own.rise) * n.dip + (this.toss.pitch + own.pitch) * n.turn - (n.dip === -0.35 ? this.chin + c.poll * free + nod * -0.35 + reach * 0.9 : n.swing * lift - n.swing * reach));
      bone.quaternion.premultiply(q.multiply(keep).multiply(pq).premultiply(pq.invert()));
    }
  }

  /** Picks the gait for his speed. The change itself is spread over about one stride. */
  choose(dt, wanted) {
    const i = GAIT.findIndex(([n]) => n === this.gait), [, lo, hi] = GAIT[i];
    if (this.gait === 'stand' && wanted > 0.15) {
      this.gait = 'walk';
      if (this.blend.stand > 0.9) { // from a halt he leans, then a forefoot leads, the opposite hind follows, then the other two
        const lead = this.legs.filter((l) => !l.k).sort((l, m) => this.way * (this.ahead(l) - this.ahead(m)))[0], g = this.gaits.walk;
        this.phase = this.way > 0 ? wrap(g.strike[lead.name] + g.duty[0] - 0.02) : wrap(AFT[lead.name] + 0.02);
        this.setoff = { lead, lean: 0 };
        for (const l of this.legs) l.waits = l !== lead; // the others stand until their own turn comes round
      }
    } else if (this.gait !== 'stand' && this.speed > hi) this.gait = GAIT[i + 1][0];
    else if (i > 0 && this.speed < lo && (this.gait !== 'walk' || wanted < 0.15)) this.gait = GAIT[i - 1][0];
    this.mix(dt);
  }

  mix(dt) {
    const rate = dt / (this.gait === 'stand' ? 0.35 : 0.9 * this.gaits[this.gait].T);
    let rest = 0;
    for (const n of Object.keys(this.blend)) {
      if (n === this.gait) continue;
      this.blend[n] -= rate;
      if (this.blend[n] <= 0) delete this.blend[n]; else rest += this.blend[n];
    }
    this.blend[this.gait] = 1 - rest;
  }

  /** Lifts hooves whose leg has run out of reach and moves the ones in the air along. Planted legs are led by distance alone. */
  footing(dt) {
    const full = this.mean((g) => g.speed * g.T), easy = this.mean((g) => g.speed), still = this.gait === 'stand';
    this.scale = clamp((Math.max(this.speed, 0.02) / easy) ** 0.8, 0.3, 1.06); // shorter steps when slow, longer when fast
    this.stride = full * this.scale;
    const linger = clamp((easy / Math.max(this.speed, 0.1)) ** 0.45, 0.92, 1.45); // and hooves stay down longer in a slow trot or canter
    this.phase = wrap(this.phase + (this.way * this.speed * dt) / this.stride);
    const go = this.gaits[still ? 'walk' : this.gait];
    for (const leg of this.legs) {
      leg.duty = Math.min(0.68, this.mean((g) => g.duty[leg.k]) * linger);
      leg.sweep = full * leg.duty; // how far the body passes over this hoof in a full step
      leg.front = this.mean((g) => g.front[leg.k]);
      leg.due = this.way > 0 ? wrap(this.phase - go.strike[leg.name]) : wrap(leg.duty - this.phase + AFT[leg.name]); // where the rhythm wants this leg
      leg.air = this.speed < 0.3 ? STEP_TIME : Math.min(0.6, ((1 - leg.duty) * this.stride) / this.speed);
      if (leg.due < leg.duty) leg.waits = false;
      if (leg.down) leg.s = this.along(leg);
    }
    // seconds until he would sink below his stride with nothing under him
    const high = Math.max(0, this.lift.y - this.ref.y + 0.02), fall = Math.max(0, (this.lift.v + Math.sqrt(Math.max(0, this.lift.v ** 2 + 2 * GRAVITY * high))) / GRAVITY);
    const low = this.ref.y - this.lift.y, tilt = Math.abs(this.rock.a - this.ref.a);
    this.falling = (this.airborne && this.lift.v < 0 && low > 0.015) || (low > 0.05 && this.lift.v < 0.1) || tilt > 0.17; // losing his balance, he throws the free legs down
    const left = (l) => (Math.max(0, 1 - l.s) * l.sweep * this.scale) / Math.max(this.speed, 0.2); // how long a planted leg can still carry him
    const soon = (l) => Math.max(0, 1 - l.t) * l.air;
    if (this.setoff) {
      const { lead } = this.setoff;
      this.setoff.lean += dt;
      if (still) this.setoff = null;
      else if (this.setoff.lean > 0.16) { if (lead.down) this.raise(lead); this.setoff = null; }
    }
    for (const leg of this.legs) {
      if (!leg.down) continue;
      const others = this.legs.filter((l) => l !== leg && l.down), ahead = this.ahead(leg);
      const next = Math.min(...this.legs.filter((l) => !l.down).map(soon), leg.air);
      const safe = others.some((l) => left(l) > 0.03) || fall > next * 0.6; // someone else has him, or he is springing to the next hoof
      const called = !leg.waits && leg.due > leg.duty + 0.05 && leg.due < 0.92 && leg.s > 0.45 && Math.abs(this.rock.a - this.ref.a) < 0.09 && others.length >= (leg.duty > 0.5 && this.way > 0 ? 3 : 2);
      // walking, he keeps one fore and one hind hoof down
      const twisted = Math.abs(near((leg.yaw - this.yaw) / TURN) * TURN) > 0.16 + 0.05 * leg.k; // turning on the spot, he picks his feet up one by one
      const square = still && this.speed < 0.25 && (Math.abs(ahead - leg.home) > 0.05 || twisted || Math.abs((leg.at.x - this.place.x) * X.x + (leg.at.z - this.place.z) * X.z - leg.wide) > 0.045) && others.length === 3;
      if (square || (!still && ((leg.s >= (this.gait === 'walk' && this.legs.some((l) => l.k === leg.k && !l.down) ? 1.25 : 1) && safe) || called)) || (still && leg.s > 1.2 && safe)) this.raise(leg);
    }
    // whoever carries him now, someone must be down before that ends
    const held = this.legs.filter((l) => l.down), swinging = this.legs.filter((l) => !l.down);
    const hold = Math.max(0.02, (held.length ? Math.max(...held.map(left)) : 0) + fall);
    const first = swinging.reduce((m, l) => (!m || soon(l) < soon(m) ? l : m), null);
    for (const leg of swinging) {
      leg.up += dt;
      const lag = still ? 0 : near(leg.due - leg.duty - leg.t * (1 - leg.duty)); // the rhythm hurries or slows a leg in the air
      let pace = clamp(1 + 2.2 * lag, 0.72, 1.5);
      if (leg === first) pace = Math.max(pace, Math.min(3, soon(leg) / hold));
      if (this.falling) pace = Math.max(pace, 2.5);
      leg.t = Math.min(1 + (0.6 * leg.duty) / (1 - leg.duty), leg.t + (dt / leg.air) * pace); // past 1 it keeps reaching down until it meets the ground
      leg.wait = leg.t >= 1 || (this.falling && leg.t > 0.4) ? leg.wait + dt : 0;
    }
  }

  /** How far the body has passed over a planted hoof: 0 where it should land, 1 where it should lift. */
  passed(leg) { return leg.front - (this.ahead(leg) - leg.home - BELOW[leg.k]) / (leg.sweep * this.scale); }

  /** How much of its time on the ground a planted hoof has spent: the same, or going backward, the other way about. */
  along(leg) { const s = this.passed(leg); return this.way > 0 ? s : 1 - s; }

  raise(leg) {
    leg.down = false;
    leg.switched = true;
    leg.from = leg.yaw;
    leg.wait = leg.load = leg.up = 0;
    leg.t = leg.start = (clamp(leg.s - 1, 0, 0.15) * leg.duty) / (1 - leg.duty); // a leg held past its time is already on its way
  }

  /** The balanced stride he aims for at this moment of it: height, nose up, and how fast each changes. */
  wave() {
    const rate = (this.way * this.speed) / (this.stride || 1), h = 1 / 48;
    let y = 0, vy = 0, ay = 0, n = 0, vn = 0, an = 0;
    for (const [name, k] of Object.entries(this.blend)) {
      if (name === 'stand') continue;
      const g = this.gaits[name], p = this.phase;
      const y0 = this.sample(g.rise, p - h), y1 = this.sample(g.rise, p), y2 = this.sample(g.rise, p + h);
      const a0 = this.sample(g.rock, p - h), a1 = this.sample(g.rock, p), a2 = this.sample(g.rock, p + h);
      y += k * y1; vy += (k * (y2 - y0) * rate) / (2 * h); ay += (k * (y2 - 2 * y1 + y0) * rate * rate) / (h * h);
      n += k * a1; vn += (k * (a2 - a0) * rate) / (2 * h); an += (k * (a2 - 2 * a1 + a0) * rate * rate) / (h * h);
    }
    this.ref.y = y; this.ref.a = n;
    return [y, vy, ay, n, vn, an];
  }

  /** Newton's second law for his height, his rocking and his speed. Forces are in body weights. */
  push(dt, wanted) {
    const inertia = this.gyration ** 2 / GRAVITY, wave = this.wave(), [, vy, ay, , vn, an] = wave, y = wave[0] + this.leap.ask.y, n = wave[3] + this.leap.ask.a;
    const held = this.legs.filter((l) => l.down), still = this.blend.stand ?? 0;
    this.airborne = !held.length;
    // what his weight, and staying upright, ask of the legs that are on the ground
    const needUp = Math.max(0, 1 + (ay - (this.lift.y - y) * 150 - (this.lift.v - vy) * 20) / GRAVITY);
    const needTurn = (an - (this.rock.a - n) * 130 - (this.rock.v - vn) * 19) * inertia;
    let sum = 0, up = 0, turn = 0;
    for (const leg of held) { // each leg's natural share follows its own push, soft at landing and at lift-off
      const s = clamp(leg.s, 0, 1), moving = this.mean((g) => g.size[leg.k] * Math.max(0, Math.sin(Math.PI * s) + g.hump * Math.sin(3 * Math.PI * s)));
      leg.want = Math.max(0.03, lerp(moving, leg.k ? 0.21 : 0.29, still));
      leg.arm = this.ahead(leg) - this.com.z;
      sum += leg.want;
    }
    // the pushes closest to those shares that hold his weight and keep him level. Legs only push, never pull, and what leaning can correct is left to it
    for (const leg of held) { leg.share = (leg.want * needUp) / Math.max(sum, 0.35); leg.load = clamp(leg.share, 0, STRONGEST); up += leg.load; turn += leg.load * leg.arm; }
    const slack = 0.7 * this.grip(needUp), level = 2 + 14 * Math.min(0.5, Math.abs(this.rock.a - n)), own = 0.03;
    for (let it = 0; it < 24; it++) for (const leg of held) {
      const over = turn - needTurn, tip = Math.sign(over) * Math.max(0, Math.abs(over) - slack), k = own / leg.want;
      const step = -((up - needUp) + level * tip * leg.arm + k * (leg.load - leg.share)) / (1 + level * leg.arm * leg.arm + k);
      const next = clamp(leg.load + step, 0, STRONGEST), by = next - leg.load;
      leg.load = next; up += by; turn += by * leg.arm;
    }
    this.lift.v += GRAVITY * (up - 1) * dt;
    this.lift.y += this.lift.v * dt;
    // each push leans with its leg toward his middle, which cancels most of the tipping it would cause upright
    this.rock.v += (held.length ? this.lean(needTurn, turn, up) / inertia : clamp(needTurn / inertia, -SWING, SWING)) * dt;
    this.rock.a += this.rock.v * dt;
    // he can only speed up or brake through hooves that grip
    const pull = Math.min((0.9 + 0.35 * this.speed) * Math.min(1, up), FRICTION * GRAVITY * up);
    this.speed = Math.max(0, this.speed + clamp((wanted - this.speed) * 2.5, -pull, this.setoff ? Math.min(pull, 0.25) : pull) * dt);
    if (this.drag > 0) this.speed -= Math.min(this.drag * this.speed * this.speed, 6) * dt; // water pushes back with the square of his speed
    if (!wanted && this.speed < 0.03) this.speed = 0;
    this.velocity.copy(Z).multiplyScalar(this.way * this.speed);
    this.place.addScaledVector(this.velocity, dt);
  }

  /** Turning force left after the pushes lean, as far as the hooves grip, and after he swings his neck and free legs. */
  lean(need, turn, up) {
    const most = this.grip(up);
    return turn + clamp(need - turn, -most, most);
  }

  grip(up) { return FRICTION * 0.5 * up * this.com.y + (SWING * this.gyration ** 2) / GRAVITY; }

  pose(dt) {
    for (const act of Object.values(this.actions)) act.setEffectiveWeight(0);
    for (const [n, k] of Object.entries(this.blend)) {
      const act = this.actions[n];
      act.setEffectiveWeight(k);
      act.time = n === 'stand' ? 0 : wrap(this.phase) * act.getClip().duration;
    }
    for (const n of this.neck) n.bone.quaternion.copy(n.own);
    this.back.loin.quaternion.copy(this.back.own); this.back.loin.position.copy(this.back.at);
    for (const n of this.back.parts) n.bone.quaternion.copy(n.own);
    for (const leg of this.legs) leg.chain[0].position.copy(leg.top);
    this.face?.clear();
    this.mixer.update(0);
    // the poses already hold the balanced stride, so only the difference is added, about his center of mass
    // the whole of him lies along the slope, and leans about the ground beneath him
    keep.copy(this.facing).multiply(q.setFromAxisAngle(FORE, this.bank)).multiply(q.setFromAxisAngle(SIDE, -this.tilt));
    this.root.quaternion.copy(keep).multiply(q.setFromAxisAngle(SIDE, -(this.rock.a - this.ref.a)));
    b.copy(this.com).applyQuaternion(this.root.quaternion);
    this.root.position.copy(this.com).applyQuaternion(keep).sub(b).add(this.place);
    this.root.position.y += this.lift.y - this.ref.y;
    this.root.updateMatrixWorld(true);
    this.flex();
    this.bearing();
    this.root.updateMatrixWorld(true);
    for (const leg of this.legs) { if (leg.down) leg.s = leg.leap ? 0.5 : this.along(leg); this.swing(leg, dt); } // where the body is now, after this step's push
    this.settle();
  }

  /** Puts a leg where the stride wants it, `s` along the ground or `t` through the air, already fitted to the real ground. */
  aim(leg, s, t) {
    if (leg.leap) { this.leap.aim(leg); goal.copy(leg.at); return; }
    let ends = LANDS; // how high the hoof would be left at the end of its swing
    const mixed = Math.min(1, 4 * (1 - Math.max(...Object.values(this.blend))));
    if (!leg.down && t > 0.6 && mixed) { this.shape(leg, s, 1); ends += mixed * (this.balanced(leg, goal).y - this.place.y - LANDS); } // two gaits at once can leave it anywhere
    this.shape(leg, s, t);
    if (leg.fresh) { this.toe(leg, leg.at); leg.at.y = this.ground(leg.at.x, leg.at.z); leg.fresh = false; }
    if (leg.down) { this.stand(leg); return; }
    const still = this.blend.stand ?? 0, short = leg.sweep * (this.way > 0 ? leg.front : leg.front - 1) * (1 - this.scale) * (1 - still), off = this.rock.a - this.ref.a; // a slower step also lands less far ahead
    this.balanced(leg, goal);
    const half = (leg.duty * this.stride) / Math.max(this.speed, 0.3) / 2, comes = clamp(this.turning * half, -0.35, 0.35); // where that hip or shoulder will be, midway through the step
    goal.addScaledVector(X, comes * (leg.home + this.way * this.speed * half * 0.5) * smooth(Math.min(1, t)));
    goal.addScaledVector(Z, -short * smooth(Math.min(1, t))).addScaledVector(leg.gap, 1 - smooth(Math.min(1, t / 0.75)));
    const air = Math.sin(Math.PI * Math.min(1, t)), least = (this.falling && t > 0.4 ? 0 : 0.03) * (1 + still) * air, floor = this.ground(goal.x, goal.z);
    const high = goal.y - this.place.y - ends * smooth(clamp((t - 0.6) / 0.4, 0, 1)) - Math.min(0.7, leg.wait * 1.2);
    goal.y = floor + (high + least + Math.hypot(high - least, 0.012 * air)) / 2; // clears the ground by a little at least
    if (t >= 1) goal.y = floor + Math.max(high * Math.max(0, 1 - (t - 1) / 0.1), -0.002);
    this.toe(leg, b);
    const slope = Math.atan2(this.ground(b.x + Z.x * 0.1, b.z + Z.z * 0.1) - this.ground(b.x, b.z), 0.1);
    this.spin(leg.chain[4], X, off + this.tilt - slope);
    this.reach(leg, d.subVectors(goal, this.toe(leg, at)));
  }

  /** Where the toe would be if he were in perfect balance. The hoof's path belongs to the ground, not to the bobbing body. */
  balanced(leg, out) { return this.toe(leg, out).applyMatrix4(IN.copy(this.root.matrixWorld).invert()).applyQuaternion(this.facing).add(this.place); }

  /** Turns a leg's joints to their place in the stride. */
  shape(leg, s, t) {
    if (this.way < 0) { s = 1 - s; t = Math.max(0, 1 - t); } // backward is the same step the other way about
    leg.parts.forEach((bone, i) => {
      const out = bone.quaternion.set(0, 0, 0, 0);
      for (const [n, k] of Object.entries(this.blend)) {
        const list = leg.curve[n][i];
        let x = 0;
        if (n !== 'stand') {
          const G = this.gaits[n], own = G.duty[leg.k], along = clamp(G.front[leg.k] + ((s - leg.front) * this.scale * leg.sweep) / (G.speed * G.T * own), 0, 1.15); // same distance from hoof to body
          const hangs = !leg.down && t > 1 && /toe|hoof/.test(bone.name); // a foot still in the air carries nothing, however late it is
          x = wrap(G.strike[leg.name] + (leg.down ? along * own : own + (hangs ? 1 : t) * (1 - own)));
        }
        const f = x * list.length, a0 = list[Math.floor(f) % list.length], b0 = list[(Math.floor(f) + 1) % list.length];
        q.slerpQuaternions(a0, b0, f - Math.floor(f));
        const w = out.dot(q) < 0 ? -k : k;
        out.set(out.x + w * q.x, out.y + w * q.y, out.z + w * q.z, out.w + w * q.w);
      }
      out.normalize();
    });
    leg.parts[0].updateMatrixWorld(true);
    // a planted hoof stays pointing where it was put while he turns over it; in the air it swings round to lead the turn
    const lead = clamp((this.turning * leg.duty * this.stride) / Math.max(this.speed, 0.3) / 2, -0.3, 0.3);
    const twist = clamp(leg.down ? near((leg.yaw - this.yaw) / TURN) * TURN : lerp(near((leg.from - this.yaw) / TURN) * TURN, lead, smooth(clamp(t, 0, 1))), -0.6, 0.6);
    leg.was = this.yaw + twist;
    if (Math.abs(twist) > 1e-5) this.spin(leg.chain[0], UP, twist);
  }

  /**
   * Moves a leg. Joints have momentum: when a leg changes job, landing or lifting off, or is asked to turn harder than
   * muscle can, whatever its joints were doing carries on and dies away. The ground has the last word.
   */
  swing(leg, dt) {
    const T = this.mean((g) => g.T), haste = !leg.down && (this.falling || leg.t > 1.04) ? 2 : 1, pull = clamp(PULL / T, 18, 44) * haste, ease = Math.exp(-pull * dt), P = leg.parts, strong = (STRENGTH / T ** 2) * dt * haste ** 2; // catching himself, he throws the leg down as hard as he can
    const switched = leg.switched && leg.ready;
    if (switched) { // how the part of the stride it now follows was moving a moment ago
      if (!leg.down && !leg.leap) { leg.gap.set(0, 0, 0); this.aim(leg, leg.s, leg.start); leg.gap.copy(leg.at).sub(goal).addScaledVector(Z, this.way * this.speed * leg.up); leg.gap.y = 0; } // how far from the stride's own lift-off spot it left the ground
      this.aim(leg, leg.s - (this.speed * dt) / (leg.sweep * this.scale), leg.t - dt / leg.air);
      P.forEach((bone, i) => leg.aim[i].copy(bone.quaternion));
    }
    leg.switched = false;
    leg.tip *= Math.exp(-40 * dt);
    this.aim(leg, leg.s, leg.t);
    P.forEach((bone, i) => {
      const now = bone.quaternion, was = leg.aim[i], off = leg.off[i], drift = leg.drift[i], going = leg.going[i];
      if (!leg.ready) was.copy(now);
      log(pq.copy(was).invert().multiply(now), a).divideScalar(dt); // speed of the pose he aims for
      if (switched) { log(pq.copy(was).invert().multiply(leg.shown[i]), off); drift.subVectors(leg.spin[i], a); }
      else if (leg.ready) { d.subVectors(going, a); const n = d.length(); if (n > strong) drift.addScaledVector(d, 1 - strong / n); }
      going.copy(a);
      was.copy(now);
      d.copy(drift).addScaledVector(off, pull);
      off.addScaledVector(d, dt).multiplyScalar(ease);
      drift.addScaledVector(d, -pull * dt).multiplyScalar(ease);
      now.multiply(exp(off, q)).normalize();
    });
    P[0].updateMatrixWorld(true);
    for (let i = 1; i < 4; i++) { const t = this.bend(leg, i), over = clamp(t, ...leg.range[i]) - t; if (over) this.spin(leg.chain[i], X, over); } // momentum stops where the joint does
    if (leg.down) this.stand(leg);
    this.plant(leg);
    P.forEach((bone, i) => {
      log(pq.copy(leg.shown[i]).invert().multiply(bone.quaternion), leg.spin[i]).divideScalar(dt);
      if (!leg.ready) leg.spin[i].set(0, 0, 0);
      leg.shown[i].copy(bone.quaternion);
    });
    this.give(leg, dt);
    leg.ready = true;
  }

  /**
   * Flesh between the bones and the eye. A hoof meeting the ground, or a leg run out straight, can ask a joint for a turn no
   * muscle could make in that instant. The joint then takes its time, and the body's sling gives by the few millimeters that
   * are missing, as his shoulder blades do on his ribs, so the hoof still stands exactly where it stood.
   */
  give(leg, dt) {
    const P = leg.parts, hoof = leg.chain[4], most = SNAP * dt, fade = Math.exp(-EASE * dt);
    this.toe(leg, spot);
    hoof.getWorldQuaternion(turned);
    const worst = leg.ready ? Math.max(...P.map((_, i) => leg.spin[i].distanceTo(leg.rate[i]))) : 0, share = worst > most ? most / worst : 1; // all joints of a leg wait together, so the hoof hardly strays
    P.forEach((bone, i) => {
      const rate = leg.rate[i], lag = leg.lag[i];
      if (!leg.ready) { rate.set(0, 0, 0); lag.set(0, 0, 0); return; }
      rate.lerp(leg.spin[i], share);
      lag.addScaledVector(a.subVectors(leg.spin[i], rate), -dt).multiplyScalar(fade).clampLength(0, 0.35);
      if (bone !== hoof || !leg.down) bone.quaternion.multiply(exp(lag, q)).normalize();
    });
    P[0].updateMatrixWorld(true);
    if (leg.down) {
      hoof.parent.getWorldQuaternion(pq);
      hoof.quaternion.copy(pq.invert().multiply(turned));
      hoof.updateMatrixWorld(true);
    }
    this.toe(leg, b);
    if (!leg.down) spot.copy(b).setY(b.y + Math.max(0, this.ground(b.x, b.z) - Math.min(b.y, this.heel(leg, e).y)));
    d.subVectors(spot, b);
    const far = d.length();
    leg.gives = far;
    if (far > SLING) { this.reach(leg, d.multiplyScalar(1 - SLING / far)); d.subVectors(spot, this.toe(leg, b)); }
    if (d.lengthSq() > 1e-10) {
      const top = leg.chain[0];
      e.setFromMatrixPosition(top.matrixWorld).add(d);
      top.position.copy(top.parent.worldToLocal(e));
      top.updateMatrixWorld(true);
    }
  }

  toe(leg, out) { return out.copy(leg.toe).applyMatrix4(leg.chain[4].matrixWorld); }

  heel(leg, out) { return out.copy(leg.back).applyMatrix4(leg.chain[4].matrixWorld); }

  /** Holds a planted hoof on its spot. The heel comes up as the leg runs out of length, so the knee never has to give. */
  stand(leg) {
    goal.copy(leg.at);
    goal.y += leg.tip;
    const s = this.way > 0 ? leg.s : 1 - leg.s, roll = ROLL * smooth(clamp((s - 0.55) / 0.3, 0, 1)) * (1 - 0.9 * smooth(clamp((s - 0.86) / 0.14, 0, 1))); // it rolls most in the last third, then the whole leg folds away
    for (let k = 0; k < 2; k++) {
      const under = this.ground(b.x, b.z) - this.heel(leg, e).y; // the heel meets the ground too, and the hoof tips flat
      if (under > 0.0003) this.spin(leg.chain[4], X, Math.asin(Math.min(0.9, under / leg.length)));
      this.reach(leg, d.subVectors(goal, this.toe(leg, b)), roll);
    }
    leg.missed = this.toe(leg, b).distanceTo(goal);
  }

  /** Keeps a passing hoof clear of the ground, and turns it into a fixed spot when it touches down. */
  plant(leg) {
    if (leg.leap) { if (!leg.down) this.leap.meet(leg); return; }
    if (leg.down) {
      if (leg.missed > 0.004) this.raise(leg); // out of reach: it lifts, it never drags
      return;
    }
    this.toe(leg, b);
    for (let k = 0; k < 3; k++) {
      const deep = this.ground(b.x, b.z) - Math.min(b.y, this.heel(leg, e).y);
      if (deep < 0.0005) break;
      if (leg.t < 0.5) { // just off the ground he folds the knee or hock to clear it; shoulder and hip keep their swing
        const back = Math.max(0.06, Math.abs(b.sub(e.setFromMatrixPosition(leg.chain[2].matrixWorld)).dot(Z)));
        this.spin(leg.chain[2], X, (leg.k ? -1 : 1) * Math.min(0.12, deep / back));
      } else this.reach(leg, d.set(0, deep, 0));
      this.toe(leg, b);
    }
    const floor = this.ground(b.x, b.z), high = Math.min(b.y, this.heel(leg, e).y) - floor;
    const caught = this.falling && leg.t > 0.3 && high < 0.02 && Math.abs(this.bend(leg, 2)) < 0.7; // falling, any leg straight enough to hold him does
    if (leg.up > 0.07 && (caught || (high < 0.004 && (leg.t >= 1 || leg.t > 0.8 || (this.falling && leg.t > 0.4))))) {
      leg.at.set(b.x, floor, b.z);
      leg.tip = Math.max(0, b.y - floor); // heel first: the toe follows it down
      leg.down = leg.switched = true;
      leg.yaw = leg.was;
      leg.s = this.along(leg);
      this.onHoof?.(leg);
    }
  }

  /** Angle of a joint from the standing pose, about his left-right axis. */
  bend(leg, i) {
    const angle = (k) => { e.copy(leg.local[k]).transformDirection(leg.chain[k].matrixWorld); return Math.atan2(-e.dot(Z), -e.y); };
    const t = angle(i) - angle(i - 1);
    return Math.atan2(Math.sin(t), Math.cos(t));
  }

  spin(bone, axis, angle) {
    bone.parent.getWorldQuaternion(pq);
    bone.quaternion.premultiply(q.setFromAxisAngle(axis, angle).multiply(pq).premultiply(pq.invert()));
    bone.updateMatrixWorld(true);
  }

  /**
   * Bends shoulder or hip, elbow or stifle, and knee or hock so the toe moves by `delta` while the hoof keeps its angle to
   * the ground, or rolls over its toe as willingly as `roll` says. A joint at its limit stays there and the others take over.
   */
  reach(leg, delta, roll = 0) {
    const [j0, j1, j2, pastern, hoof] = leg.chain, axes = [[j0, X], [j1, X], [j2, X], [j0, Z], [hoof, X]], locked = [0, 0, 0, 0, 0], count = roll ? 5 : 4;
    hoof.getWorldQuaternion(keep);
    this.toe(leg, target).add(delta);
    for (let it = 0; it < 24; it++) {
      this.toe(leg, at);
      miss.subVectors(target, at);
      if (miss.lengthSq() < 1e-8) break;
      miss.clampLength(0, 0.09);
      const joint = wish.setFromMatrixPosition(hoof.matrixWorld);
      for (let i = 0; i < 4; i++) J[i].crossVectors(axes[i][1], a.subVectors(joint, e.setFromMatrixPosition(axes[i][0].matrixWorld)));
      J[4].crossVectors(X, a.subVectors(at, joint)).multiplyScalar(roll);
      if (roll) locked[4] = this.heel(leg, e).y <= this.ground(e.x, e.z) + 2e-4 ? -1 : 0; // a flat hoof cannot tip further back
      const free = [true, true, true, true, !!roll];
      let turn;
      for (let pass = 0; pass < 4; pass++) {
        const m = [4e-4, 0, 0, 0, 4e-4, 0, 0, 0, 4e-4];
        for (let i = 0; i < count; i++) {
          if (!free[i]) continue;
          const c = [J[i].x, J[i].y, J[i].z];
          for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) m[r * 3 + s] += c[r] * c[s];
        }
        d.copy(miss).applyMatrix3(M.set(...m).invert());
        turn = J.map((v, i) => (free[i] ? v.dot(d) * (i === 4 ? roll : 1) : 0));
        let changed = false;
        for (const i of [1, 2, 4]) if (free[i] && locked[i] * turn[i] > 0) { free[i] = false; changed = true; }
        if (!changed) break;
      }
      const most = Math.max(...turn.map(Math.abs)), ease = most > 0.3 ? 0.3 / most : 1;
      for (let i = 0; i < 4; i++) if (turn[i]) this.spin(axes[i][0], axes[i][1], turn[i] * ease);
      if (turn[4]) keep.premultiply(q.setFromAxisAngle(X, turn[4] * ease));
      for (let i = 1; i < 4; i++) {
        const [lo, hi] = leg.range[i], t = this.bend(leg, i), over = t > hi ? hi - t : t < lo ? lo - t : 0;
        if (over) this.spin(leg.chain[i], X, over);
        locked[i] = i === 3 ? 0 : t >= hi - 1e-4 ? 1 : t <= lo + 1e-4 ? -1 : 0;
      }
      pastern.getWorldQuaternion(pq);
      hoof.quaternion.copy(pq.invert().multiply(keep));
      hoof.updateMatrixWorld(true);
    }
  }
}
