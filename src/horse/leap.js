/**
 * Up on his hind legs, and over a fence. Both are worked out from the pushes his hooves can really give:
 * while hooves stand they stay where they stand and may only push (never harder than hooves grip), and with none down his middle flies a free arc.
 *
 * Rearing he is a weight balanced on a stick. His forelegs throw him back and up, his hind hooves stay put, and he hangs there because his middle
 * is almost over them; it is always a little ahead, so he comes down again. The whole path is solved from its top outward, once, as he starts.
 * Jumping, the forehand lifts, both hind feet land close under him, push together and leave; the rest is gravity until a forefoot meets the ground.
 */
import * as THREE from 'three/webgpu';

const G = 9.81, STEP = 1 / 240;
const HIP = { y: 1.175, z: -0.44 }; // the hip joints of the standing horse
const { clamp, lerp } = THREE.MathUtils;
const soft = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const v = new THREE.Vector3(), w = new THREE.Vector3();

/* How he folds a foreleg: shoulder, elbow, knee, fetlock (radians from standing; back is positive). */
const TUCK = [0.10, -0.78, 1.75, 0.75], HALF = [-0.12, -0.62, 1.05, 0.55], OUT = [-0.42, -0.42, 0.28, 0.25];
/* top: how steep (radians), hang: seconds from forehoofs off to the top, paw: strokes a second, head: how he carries it */
export const REARS = [
  { name: 'high', top: 0.86, hang: 0.70, paw: 1.55, reach: 0.85, head: 0.10, turn: 0.12 },
  { name: 'folded', top: 0.56, hang: 0.74, paw: 0, reach: 0, head: -0.24, turn: -0.10 },
  { name: 'strike', top: 0.72, hang: 0.62, paw: 1.05, reach: 1, head: 0.0, turn: 0.20 },
  { name: 'twice', top: 0.46, hang: 0.46, paw: 1.9, reach: 0.4, head: 0.05, turn: 0, then: { name: 'again', top: 0.80, hang: 0.64, paw: 1.5, reach: 0.8, head: 0.12, turn: 0 } },
];

/** A smooth path from place p, speed s to place P, speed S over T seconds, with no push at either end. */
const quintic = (p, s, P, S, T) => {
  const d = P - p - s * T, e = (S - s) * T, a = 10 * d - 4 * e, b = -15 * d + 7 * e, c = 6 * d - 3 * e;
  return (t) => { const u = clamp(t / T, 0, 1); return p + s * T * u + u ** 3 * (a + u * (b + u * c)); };
};
const cubic = (p, s, P, S, T) => { const d = P - p; return (t) => { const u = clamp(t / T, 0, 1), h = u * u * (3 - 2 * u); return p + d * h + T * (u * (1 - u) ** 2 * s - u * u * (1 - u) * S); }; };

/**
 * The path of a rear: how far his middle is ahead of the hind hooves (z), how high (y) and how steep he is (a), every STEP seconds.
 * from: where his middle stands ahead of the hind hooves, standing: its height. off: seconds the forelegs push, on: seconds they take him back.
 */
export function rearPath({ top, hang }, from, standing, com, k2, off = 0.46, on = 0.56) {
  const LOW = 0.045, SHORT = 1.115, LONG = 1.145, n = Math.round(hang / STEP), rate = Math.PI / 2 / hang;
  const hip = (a) => { const z = HIP.z - com.z, y = HIP.y - com.y, c = Math.cos(a), s = Math.sin(a); return [z * c - y * s, z * s + y * c]; };
  const half = (A) => {
    const Z = [A], Y = [], a = [];
    let z = A, vz = 0, grip = 0, least = 9;
    const high = (i) => { const [hz, hy] = hip(a[i]), l = lerp(LONG, SHORT, i / n); return Math.sqrt(Math.max(0.3, l * l - (z + hz) ** 2)) - hy; };
    for (let i = 0; i <= n; i++) {
      a.push(LOW + (top - LOW) * Math.cos(rate * i * STEP));
      if (i) { // the push goes through the hooves, so holding him up and turning him decide how fast his middle moves over them
        const m = Math.min(i, 9), rise = i > 2 ? (i > 2 * m ? Y[i - 1] - 2 * Y[i - 1 - (m >> 1)] + Y[i - 1 - 2 * (m >> 1)] : 2 * (Y[i - 1] - Y[0]) * ((m >> 1) / Math.max(1, i - 1)) ** 2) / ((m >> 1 || 1) * STEP) ** 2 : 0;
        const fy = G + clamp(rise, -7, 12), acc = (-k2 * rate * rate * (a[i - 1] - LOW) + fy * z) / Y[i - 1];
        grip = Math.max(grip, Math.abs(acc / fy)); least = Math.min(least, fy / G);
        vz += acc * STEP; z += vz * STEP; Z.push(z);
      }
      Y.push(high(i));
    }
    return { Z, Y, a, vz, vy: -(Y[n] - Y[n - 1]) / STEP, va: (top - LOW) * rate, grip, least };
  };
  let lo = -0.2, hi = 0.75, h;
  for (let i = 0; i < 40; i++) { const A = (lo + hi) / 2; h = half(A); if (h.Z[n] + h.vz * off * 0.42 > from) hi = A; else lo = A; }
  const path = [], put = (z, y, a) => path.push([z, y, a]), end = n, m = Math.round(off / STEP), M = Math.round(on / STEP);
  const zs = quintic(from, 0, h.Z[end], -h.vz, off), ys = quintic(standing, 0, h.Y[end], h.vy, off), as = quintic(0, 0, h.a[end], h.va, off);
  for (let i = 0; i < m; i++) put(zs(i * STEP), ys(i * STEP), as(i * STEP));
  for (let i = n; i > 0; i--) put(h.Z[i], h.Y[i], h.a[i]);
  for (let i = 0; i <= n; i++) put(h.Z[i], h.Y[i], h.a[i]);
  const zd = quintic(h.Z[end], h.vz, from, 0, on), yd = quintic(h.Y[end], -h.vy, standing, 0, on), ad = quintic(h.a[end], -h.va, 0, 0, on);
  for (let i = 1; i <= M; i++) put(zd(i * STEP), yd(i * STEP), ad(i * STEP));
  return { path, off, up: 2 * n * STEP, on, long: (path.length - 1) * STEP, grip: h.grip, least: h.least, ahead: h.Z[0] };
}

export class Leap {
  constructor(stride) {
    this.s = stride; this.kind = null; this.stage = ''; this.t = 0; this.ask = { y: 0, a: 0 };
    this.last = -1; this.hurdle = null; // () => meters from his middle to the rail ahead, or Infinity
    this.onUp = null; // (what) as he goes: 'rear' | 'jump'
    for (const l of stride.legs) l.leap = null;
  }

  get on() { return !!this.kind; }

  /** Stands him up. Only from standing, on four feet. */
  rear(pick) {
    const s = this.s; if (this.kind || s.speed > 0.35 || !s.legs.every((l) => l.down)) return false;
    let i = pick ?? Math.floor(Math.random() * (REARS.length - 1)); if (pick === undefined && i >= this.last) i++; // never the same one twice running
    this.last = i; this.up(REARS[i % REARS.length]);
    return true;
  }

  up(how) {
    const s = this.s, hind = s.legs.filter((l) => l.k);
    this.how = how; this.kind = 'rear'; this.stage = 'up'; this.t = 0; this.side = Math.random() < 0.5 ? 0 : 1;
    s.gait = 'stand'; s.blend = { stand: 1 }; s.setoff = null; s.speed = 0; s.turning = 0; s.way = 1;
    this.from = s.com.z - hind.reduce((a, l) => a + s.ahead(l), 0) / 2;
    this.plan = rearPath(how, this.from, s.com.y + s.lift.y, s.com, s.gyration ** 2);
    this.was = this.plan.path[0]; this.y0 = s.com.y;
    for (const l of s.legs) { l.leap = { home: l.at.clone(), from: new THREE.Vector3(), free: 0 }; l.fresh = false; l.switched = true; }
    this.onUp?.('rear', how);
  }

  /** Asks him to jump: now, or where the fence ahead wants it. */
  jump() { if (this.kind || this.s.way < 0 || this.s.speed < 0.5) return false; this.kind = 'jump'; this.stage = 'wait'; this.t = 0; return true; }

  /** How low he hangs `a` meters ahead of his middle while he is in the air. */
  under(a) {
    const s = this.s; if (this.kind !== 'jump' || (this.stage !== 'push' && this.stage !== 'fly' && this.stage !== 'over')) return undefined;
    let low = s.com.y + s.lift.y + Math.sin(s.rock.a) * (a - s.com.z) - 0.36;
    for (const l of s.legs) for (const i of [2, 3, 4]) {
      w.setFromMatrixPosition(l.chain[i].matrixWorld);
      if (Math.abs((w.x - s.place.x) * s.facing2.x + (w.z - s.place.z) * s.facing2.z - a) < 0.22) low = Math.min(low, w.y - s.ground(w.x, w.z) - (i === 4 ? 0.05 : 0.04));
    }
    return Math.max(0, low);
  }

  /** One small step of time. Returns true when it has done the feet and the pushing itself. */
  step(dt, wanted) {
    const s = this.s; this.t += dt; this.Z = s.facing2;
    if (this.kind === 'rear') { this.rearing(dt); return true; }
    if (this.stage === 'push' || this.stage === 'fly') { // his back goes on from the canter's own push-off to its landing
      const to = s.gaits.canter.duty[1], off = to - s.phase - Math.round(to - s.phase), left = this.stage === 'push' ? Math.max(dt, this.long - this.t) : dt;
      s.phase = s.phase + off * Math.min(1, dt / left); s.phase -= Math.floor(s.phase); s.mix(dt); s.wave();
    }
    return this[this.stage](dt, wanted);
  }

  rearing(dt) {
    const s = this.s, { path, off, up, long } = this.plan, x = Math.min(this.t / STEP, path.length - 1.001), i = Math.floor(x), f = x - i;
    const now = path[i].map((p, k) => p + (path[i + 1][k] - p) * f), was = this.was; this.was = now;
    s.place.addScaledVector(this.Z, now[0] - was[0]); // his middle moves over the hooves
    s.lift.v = (now[1] - was[1]) / dt; s.lift.y = now[1] - this.y0;
    s.rock.v = (now[2] - was[2]) / dt; s.rock.a = now[2];
    s.airborne = false; s.falling = false; s.scale = 0.3;
    for (const l of s.legs) {
      if (l.k) { l.down = true; continue; }
      const late = l.left === undefined ? (l.name[0] === 'L') === !!this.side : 0, go = off - 0.02 + (late ? 0.045 : 0), back = off + up + (late ? 0.05 : -0.005);
      if (l.down && this.t > go && this.t < off + up * 0.5) { l.down = false; l.switched = true; l.up = 0; l.t = l.start = 0; }
      if (!l.down) { l.up += dt; l.t = clamp((this.t - go) / (back - go), 0, 1); if (l.t >= 1) this.land(l, l.leap.home); }
    }
    if (this.t >= long) { if (this.how.then) this.up(this.how.then); else this.done(); }
  }

  land(l, at) { l.at.copy(at); l.tip = 0; l.down = true; l.switched = true; l.yaw = l.was = this.s.yaw; this.s.onHoof?.(l); }

  leave(l) { l.down = false; l.up = 0; l.t = l.start = 0; l.switched = true; this.s.toe(l, l.leap.from); }

  done() {
    const s = this.s; this.kind = null; this.stage = ''; this.ask.y = this.ask.a = 0;
    for (const l of s.legs) { if (l.leap) l.switched = true; l.leap = null; }
  }

  // ------------------------------------------------------------------ over
  /** Cantering on until his hind feet are free and the fence is as far off as it should be. */
  wait() {
    const s = this.s, D = this.hurdle?.() ?? Infinity, u = Math.max(s.speed, 2.5), best = 1.75 + u * 0.36 + 0.3 * soft(4.8, 4, u), hind = s.legs.filter((l) => l.k), fore = s.legs.filter((l) => !l.k);
    if (this.t > 2.2) { this.done(); return false; }
    if (D < best + Math.max(u * 1.8, 8) && D > best + u * 0.16) { this.t = Math.min(this.t, 1); return false; }
    const free = hind.every((l) => !l.down || l.s > 0.72), held = fore.some((l) => l.down && l.s < 0.8) || !s.airborne;
    if ((free && held) || this.t > 0.7 || D < best - u * 0.1) this.gather(D);
    return false;
  }

  /** The pace he wants for it: at a walk nothing would carry him over, so he takes quicker strides at the fence first. */
  pace(asked) { return this.kind === 'jump' && this.stage === 'wait' && (this.hurdle?.() ?? Infinity) < 14 ? Math.max(asked, 4.6) : asked; }

  gather(D) {
    const s = this.s; this.stage = 'close'; this.t = 0; this.high = D < 9 ? (s.speed < 4.6 ? 4.05 : 3.75) : lerp(1.9, 3.15, soft(1.2, 5.5, s.speed));
    this.quick = 0.19;
    for (const l of s.legs) if (l.k) { if (l.down) { l.down = false; l.up = 0; } l.switched = true; l.leap = { from: s.toe(l, new THREE.Vector3()), home: new THREE.Vector3(), free: 0 }; }
    this.onUp?.('jump');
  }

  /** The hind feet come under him while a foreleg props him and lifts his front. */
  close(dt, wanted) {
    const s = this.s, k = soft(0, this.quick, this.t); this.ask.a = 0.15 * k; this.ask.y = 0.02 * k;
    s.footing(dt); s.push(dt, Math.min(wanted, s.speed));
    const lead = s.legs.find((l) => l.name === 'RH');
    for (const l of s.legs) {
      if (!l.k) continue;
      const T = this.quick + (l === lead ? 0 : 0.025), left = Math.max(0, T - this.t);
      l.down = false; l.up += dt; l.t = clamp(this.t / T, 0, 1);
      l.leap.home.copy(s.place).addScaledVector(this.Z, HIP.z + 0.36 + (l === lead ? 0 : 0.05) + s.speed * left).addScaledVector(s.side2, l.wide * 0.85);
      l.leap.home.y = s.ground(l.leap.home.x, l.leap.home.z);
      if (l.t >= 1) { s.toe(l, w); w.y = s.ground(w.x, w.z); this.land(l, l.leap.home.copy(w)); } // where the hoof has really got to
    }
    if (s.legs.every((l) => !l.k || l.down)) this.spring();
    return true;
  }

  spring() {
    const s = this.s, u = Math.max(s.speed, 2); this.stage = 'push'; this.t = 0; this.long = clamp(0.98 / u, 0.135, 0.27);
    this.ask.y = this.ask.a = 0;
    this.y = cubic(s.lift.y, s.lift.v, 0.13, this.high, this.long); this.a = cubic(s.rock.a, s.rock.v, 0.27, -0.35, this.long);
    s.gait = 'canter'; s.setoff = null;
    for (const l of s.legs) if (!l.k) { l.down = false; l.up = l.up || 0; l.t = l.start = 0; l.switched = true; l.leap = { from: s.toe(l, new THREE.Vector3()), home: new THREE.Vector3(), free: 0 }; }
  }

  /** Both hind feet push. What lifts and turns him also drives him on, because the push goes through the hooves. */
  push(dt) {
    const s = this.s, t = this.t, e = 0.004, acc = (f) => (f(t + e) - 2 * f(t) + f(t - e)) / (e * e), y = this.y(t), a = this.a(t);
    s.lift.v = (y - s.lift.y) / dt; s.lift.y = y; s.rock.v = (a - s.rock.a) / dt; s.rock.a = a;
    const held = s.legs.filter((l) => l.k && l.down), fy = Math.max(0, G + (t > e && t < this.long - e ? acc(this.y) : 0));
    const arm = held.length ? s.com.z - held.reduce((n, l) => n + s.ahead(l), 0) / held.length : 0;
    const go = clamp((s.gyration ** 2 * (t > e && t < this.long - e ? acc(this.a) : 0) + fy * arm) / (s.com.y + y), -0.6 * fy, 0.6 * fy);
    s.speed = Math.max(1.5, s.speed + clamp(go, -6, 6) * dt); s.place.addScaledVector(this.Z, s.speed * dt); s.velocity.copy(this.Z).multiplyScalar(s.speed);
    for (const l of held) if (t > this.long * 0.55 && l.missed > 0.004) this.leave(l); // at full stretch it lets go, it never drags
    s.airborne = false; s.falling = false;
    if (t >= this.long) {
      this.stage = 'fly'; this.t = this.u = 0; s.lift.v = this.high; s.rock.v = -0.35;
      const drop = Math.max(0, s.lift.y - 0.15); this.long = (this.high + Math.sqrt(this.high ** 2 + 2 * G * drop)) / G; this.rate = (-0.23 - s.rock.a) / this.long;
      for (const l of s.legs) if (l.k && l.down) this.leave(l);
    }
    return true;
  }

  /** Nothing touches the ground: his middle flies a free arc, and he can only turn about it by moving neck and legs. */
  fly(dt) {
    const s = this.s; s.airborne = true; s.falling = false;
    s.lift.v -= G * dt; s.lift.y += s.lift.v * dt;
    s.rock.v += clamp((this.rate - s.rock.v) * 12, -7, 7) * dt; s.rock.a += s.rock.v * dt;
    s.place.addScaledVector(this.Z, s.speed * dt); s.velocity.copy(this.Z).multiplyScalar(s.speed);
    this.u = clamp(this.t / this.long, 0, 1.3);
    for (const l of s.legs) { l.up += dt; l.t = clamp(this.u, 0, 1); }
    if (s.lift.y < 0.02 && this.u > 0.6) this.touch(); // late: he takes the ground with whatever is under him
    return true;
  }

  /** A forefoot has met the ground. From here the canter has him again: other foreleg next, then the hind legs. */
  touch() {
    const s = this.s; s.gait = s.speed > 3.9 ? 'canter' : 'trot'; s.phase = s.gaits[s.gait].strike.RF;
    for (const l of s.legs) { l.leap = null; l.switched = true; l.waits = false; if (!l.down) l.t = l.start = l.k ? 0.12 : 0.62; }
    this.stage = 'over'; this.t = 0;
  }

  over() { if (this.t > 0.45) this.done(); return false; }

  // ------------------------------------------------------------------ how the legs look
  /** Puts a leg where this moment wants it. The hooves that stand are held to their spots by the stride itself. */
  aim(leg) {
    const s = this.s, X = s.side2, rear = this.kind === 'rear', tilt = s.rock.a - s.ref.a;
    leg.parts.forEach((bone, i) => bone.quaternion.copy(leg.curve.stand[i][0])); leg.parts[0].updateMatrixWorld(true);
    const turn = (list, k) => list.forEach((x, i) => x && k && s.spin(leg.chain[i], X, x * k));
    if (leg.down) { s.spin(leg.chain[0], X, tilt); s.stand(leg); return; }
    if (rear) { // a foreleg off the ground: folded, or striking out, and let down onto the spot it left
      const { paw, reach } = this.how, t = this.t - this.plan.off, k = soft(0, 0.3, leg.t) * soft(1, 0.66, leg.t), left = (leg.name[0] === 'L') === !!this.side;
      const beat = paw ? 0.5 - 0.5 * Math.cos(2 * Math.PI * (paw * t + (left ? 0 : 0.5))) : 0, out = beat * reach;
      const base = left ? TUCK : HALF, fold = base.map((x, i) => lerp(x, OUT[i], out));
      turn(fold, k); s.spin(leg.chain[0], X, tilt * 0.35 * k);
      const near = Math.max(soft(0.62, 1, leg.t), soft(0.10, 0, leg.t));
      if (near > 0) { v.copy(leg.leap.home); v.y += s.ground(v.x, v.z) - leg.leap.home.y + 0.002; s.reach(leg, w.subVectors(v, s.toe(leg, new THREE.Vector3())).multiplyScalar(near)); }
      return;
    }
    if (this.stage === 'close') { // the hind foot swings to the place it will push from
      const u = soft(0, 1, leg.t); s.spin(leg.chain[1], X, 0.35 * Math.sin(Math.PI * leg.t));
      v.lerpVectors(leg.leap.from, leg.leap.home, u); v.y = lerp(leg.leap.from.y, leg.leap.home.y, u) + 0.10 * Math.sin(Math.PI * leg.t);
      s.reach(leg, w.subVectors(v, s.toe(leg, new THREE.Vector3()))); return;
    }
    const u = this.stage === 'push' ? 0 : this.u;
    if (!leg.k) { // forelegs snap up, knees high, and unfold ahead of him for the landing
      const k = (this.stage === 'push' ? soft(0, 1, this.t / this.long) : 1) * soft(0.92, 0.45, u), lead = leg.name === 'LF' ? 1 : 0, out = soft(0.45, 0.95, u);
      turn([-0.62, -0.78, 1.95, 0.9], k); turn([-0.30 - 0.14 * lead, 0.02, 0, -0.1], out);
      s.spin(leg.chain[0], X, tilt * 0.6 * out);
    } else { // hind legs trail, fold under his croup, and follow
      const k = soft(0.04, 0.34, u) * soft(1.04, 0.76, u), trail = soft(0.34, 0, u);
      turn([0.62, -0.08, 0.12, 0.35], trail); turn([0.30, 0.72, -1.02, 1.1], k); turn([0.22, 0.25, -0.3, 0.3], soft(0.8, 1, u));
    }
  }

  /** Has the lower forefoot met the ground? Looked at after the legs are drawn. */
  meet(leg) {
    const s = this.s; if (this.stage !== 'fly' || leg.k || this.u < 0.6) return;
    s.toe(leg, w); const floor = s.ground(w.x, w.z), low = Math.min(w.y, s.heel(leg, v).y) - floor;
    if (low > 0.003) return;
    leg.at.set(w.x, floor, w.z); leg.tip = Math.max(0, w.y - floor); leg.down = true; leg.yaw = leg.was = s.yaw; s.onHoof?.(leg); this.first = leg;
    this.touch();
  }

  /** What his neck does on top: { rise, pitch, yaw }. */
  neck() {
    if (this.kind === 'rear') { const { off, up } = this.plan, k = soft(off * 0.5, off + 0.25, this.t) * soft(off + up + 0.12, off + up * 0.6, this.t), h = this.how; return { rise: h.head * k, pitch: (0.30 - h.head * 0.5) * k + 0.05 * k * Math.sin(this.t * 9), yaw: h.turn * k * (this.side ? 1 : -1) }; }
    const up = this.stage === 'close' ? soft(0, this.quick, this.t) : this.stage === 'push' ? 1 - 0.6 * soft(0, this.long, this.t) : this.stage === 'fly' ? lerp(0.4, -0.55, soft(0, 0.4, this.u)) * soft(1.15, 0.7, this.u) : 0;
    return { rise: 0.28 * up, pitch: -0.12 * Math.max(0, -up), yaw: 0 }; // up to look, then stretched down over the top
  }

  /** How much his back is rounded: over the top of a jump, and tucked as he stands up. */
  get round() { return this.kind === 'rear' ? 0.16 * soft(0.1, 0.7, this.s.rock.a) : this.stage === 'fly' ? -0.10 * Math.sin(Math.PI * clamp(this.u, 0, 1)) + 0.05 : 0; }
}
