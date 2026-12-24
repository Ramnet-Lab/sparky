/** The petting hand: laid on the animal under the pointer, each finger bent until its pad rests on the skin, stroking and scratching. */
import * as THREE from 'three/webgpu';
import { attribute, float, mix, mx_noise_float, normalView, positionGeometry, positionView, screenCoordinate, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { onShift, share } from '../world/space.js';

const { clamp, lerp, smoothstep: soft } = THREE.MathUtils;
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

const GAP = 0.0015;        // how far the skin of the hand stays off the coat, m
const ARRIVE = 0.15, LEAVE = 0.3, GRACE = 0.25, STILL = 0.6; // s
const YAW = 70 * Math.PI / 180, REST_YAW = 0.3; // the wrist's turn from the line of sight; a right arm comes in from the right
const REACH = 17;          // 1/s how briskly the hand comes after the spot under the pointer: an arm has weight
const FAST = 2.4, HOP = 0.12; // m/s it strokes at most, and how far from one spot to the next is a new part of him and no stroke
const SLACK = 34;          // px the animal may carry a resting hand off the pointer before it drifts back
const FRONT = 0.108, HEEL = 0.066, SIDE = 0.046, LID = 0.011; // the hand's reach round the spot, and what it leaves free round an eye, m
const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
// bend of each joint beyond the model's own, radians: [least, most, at ease]
const BEND = [[-0.35, 1.45, 0.2], [-0.05, 1.7, 0.35], [-0.15, 1.2, 0.2]];
const THUMB = [[-0.35, 0.6, 0.05], [-0.4, 0.9, 0.15], [-0.35, 1.1, 0.15]];
const SPLAY = [0, 0.035, 0, -0.035, -0.08];
const UP = new THREE.Vector3(0, 1, 0), BACK = new THREE.Vector3(0, 0, -1);

let loading = null;
/** The model, once for everyone: plain float attributes in hand space, and what the tool noted about its shape. */
function load() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (loading ??= loader.loadAsync(`${import.meta.env.BASE_URL}models/hand.glb`).then((gltf) => {
    let mesh = null;
    gltf.scene.traverse((o) => { if (o.isMesh) mesh = o; });
    mesh.updateWorldMatrix(true, false);
    const src = mesh.geometry, g = new THREE.BufferGeometry();
    const copy = (name, as, Type = Float32Array) => {
      const a = src.getAttribute(name), out = new Type(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
      g.setAttribute(as, new THREE.BufferAttribute(out, a.itemSize));
    };
    for (const n of ['position', 'normal', 'skinWeight']) copy(n, n);
    copy('skinIndex', 'skinIndex', Uint16Array);
    copy('_marka', 'markA'); copy('_markb', 'markB');
    g.setIndex(src.index);
    g.applyMatrix4(mesh.matrixWorld); // undoes the quantization
    let at = mesh;
    while (at && !at.userData.joints) at = at.parent;
    return { geometry: g, ...at.userData };
  }));
}

/** Light skin: mottled, pinker at knuckles, tips and palm, paler glossier nails, creases at the joints. */
function skinMaterial(show, detail) {
  const m = new THREE.MeshPhysicalNodeMaterial({ sheen: 0.25, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.5, 0.25, 0.18), specularIntensity: 0.6 });
  const a = attribute('markA', 'vec4'), b = attribute('markB', 'vec4'), p = positionGeometry;
  const nu = a.x.mul(4), nv = a.y.mul(4), facing = a.z, dist = b.x.mul(0.04), joint = b.y, red = b.z, palm = b.w;
  const r = nu.abs().pow(2.6).add(nv.abs().pow(2.6)).pow(1 / 2.6);
  const top = smoothstep(0.3, 0.55, facing);
  const nail = smoothstep(0.93, 1.02, r).oneMinus().mul(top);
  const fold = smoothstep(0.02, 0.2, r.sub(1.06).abs()).oneMinus().mul(top).mul(smoothstep(0.55, 0.8, nu).oneMinus());

  const blotch = mx_noise_float(p.mul(85)), fine = mx_noise_float(p.mul(420)), grain = mx_noise_float(p.mul(1500));
  const wander = mx_noise_float(p.mul(260)).mul(0.0011);
  const line = (at, width) => dist.add(wander).sub(at).div(width).pow(2).negate().exp();
  const deep = line(0, 0.00055).add(line(0.0027, 0.0004).mul(0.6)).add(line(-0.0025, 0.0004).mul(0.6));
  const crease = deep.mul(joint).mul(smoothstep(0.004, 0.008, dist.abs()).oneMinus()).mul(nail.oneMinus());

  let color = mix(vec3(0.56, 0.305, 0.195), vec3(0.50, 0.25, 0.15), smoothstep(-0.35, 0.5, blotch));
  color = mix(color, vec3(0.60, 0.31, 0.22), palm.mul(0.7));
  color = mix(color, vec3(0.53, 0.175, 0.125), red.mul(blotch.mul(0.3).add(0.72)).clamp(0, 1));
  color = color.mul(fine.mul(0.07).add(1)).mul(crease.mul(-0.2).add(1));
  color = mix(color, vec3(0.45, 0.17, 0.12), fold.mul(0.45));
  let plate = mix(vec3(0.56, 0.235, 0.205), vec3(0.66, 0.40, 0.33), smoothstep(0.35, 0.6, vec2(nu.add(1.05).mul(1.5), nv).length()).oneMinus());
  plate = mix(plate, vec3(0.70, 0.55, 0.43), smoothstep(0.66, 0.76, nu.add(nv.mul(nv).mul(0.2)))); // the free edge
  m.colorNode = mix(color, plate, nail);
  m.roughnessNode = mix(float(0.5).add(fine.mul(0.08)).add(crease.mul(0.15)), float(0.24), nail);
  m.emissiveNode = m.colorNode.mul(vec3(0.075, 0.028, 0.016)).mul(share.sunlight); // light that comes back out of flesh
  if (detail) { // creases and pores, pressed into the normal from the height's slope on screen
    const h = crease.mul(-0.00028).add(fine.mul(0.00005)).add(grain.mul(0.000025)).mul(nail.oneMinus()).add(nail.mul(0.00012));
    const sx = positionView.dFdx(), sy = positionView.dFdy(), r1 = sy.cross(normalView), r2 = normalView.cross(sx), det = sx.dot(r1);
    const grad = r1.mul(h.dFdx()).add(r2.mul(h.dFdy())).mul(det.sign());
    m.normalNode = normalView.mul(det.abs()).sub(grad).normalize();
  }
  // no transparency: the forearm and the whole hand thin out in a fine dither
  const noise = screenCoordinate.x.mul(0.06711056).add(screenCoordinate.y.mul(0.00583715)).fract().mul(52.9829189).fract();
  m.maskNode = a.w.mul(show).greaterThan(noise.mul(0.985).add(0.004));
  return m;
}

// ------------------------------------------------------------------ distance to the posed coat
const FLOPS = /ear|lip|flew|jowl|lid|jaw|tongue|tail|nose|thigh|shin|meta|toe|humerus|radius|carpus|leg|foot|arm/i; // and a leg that kicks
const near = V(), scr = V(), lid = V(), grainQ = Q(), carry = Q();
/** Signed distance from p to the triangles skin.gather() kept: + outside. 1 if there are none. */
export function distanceTo(skin, p) {
  const v = skin.now, I = skin.index;
  const B = skin.balls;
  let best = Infinity, side = 1, lean = 0;
  for (let n = 0; n < skin.nears; n++) {
    if (B) { // too far off to beat the nearest so far
      const x = p.x - B[n * 4], y = p.y - B[n * 4 + 1], z = p.z - B[n * 4 + 2], most = Math.sqrt(best) + B[n * 4 + 3] + 1e-4;
      if (x * x + y * y + z * z > most * most) continue;
    }
    const t = skin.near[n] * 3, i = I[t] * 3, j = I[t + 1] * 3, k = I[t + 2] * 3;
    const ax = v[i], ay = v[i + 1], az = v[i + 2];
    const abx = v[j] - ax, aby = v[j + 1] - ay, abz = v[j + 2] - az, acx = v[k] - ax, acy = v[k + 1] - ay, acz = v[k + 2] - az;
    const apx = p.x - ax, apy = p.y - ay, apz = p.z - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let s = 0, u = 0; // the nearest point, a + ab s + ac u
    if (d1 > 0 || d2 > 0) {
      const ab = abx * abx + aby * aby + abz * abz, ac = acx * acx + acy * acy + acz * acz, abac = abx * acx + aby * acy + abz * acz;
      const d3 = d1 - ab, d4 = d2 - abac, d5 = d1 - abac, d6 = d2 - ac;
      const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (d3 >= 0 && d4 <= d3) s = 1;
      else if (d6 >= 0 && d5 <= d6) u = 1;
      else if (vc <= 0 && d1 >= 0 && d3 <= 0) s = d1 / (d1 - d3);
      else if (vb <= 0 && d2 >= 0 && d6 <= 0) u = d2 / (d2 - d6);
      else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { u = (d4 - d3) / (d4 - d3 + d5 - d6); s = 1 - u; }
      else { s = vb / (va + vb + vc); u = vc / (va + vb + vc); }
    }
    const dx = apx - abx * s - acx * u, dy = apy - aby * s - acy * u, dz = apz - abz * s - acz * u;
    const d = dx * dx + dy * dy + dz * dz;
    if (d > best + 1e-8) continue;
    near.set(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx).normalize();
    const facing = near.x * dx + near.y * dy + near.z * dz, how = Math.abs(facing) / Math.sqrt(d + 1e-12);
    if (d < best - 1e-8 || how > lean) { side = facing < 0 ? -1 : 1; lean = how; } // on a shared edge, the face seen squarest says which side
    best = Math.min(best, d);
  }
  return best === Infinity ? 1 : Math.sqrt(best) * side;
}

/** skin.gather(), and a ball round each triangle kept, so distanceTo can pass most of them by. */
function gather(skin, at, reach) {
  skin.gather(at, reach);
  const v = skin.now, I = skin.index, B = (skin.balls ??= new Float32Array(I.length / 3 * 4));
  for (let n = 0; n < skin.nears; n++) {
    const t = skin.near[n] * 3, i = I[t] * 3, j = I[t + 1] * 3, k = I[t + 2] * 3;
    const x = (v[i] + v[j] + v[k]) / 3, y = (v[i + 1] + v[j + 1] + v[k + 1]) / 3, z = (v[i + 2] + v[j + 2] + v[k + 2]) / 3;
    const far = (a) => (v[a] - x) ** 2 + (v[a + 1] - y) ** 2 + (v[a + 2] - z) ** 2;
    B[n * 4] = x; B[n * 4 + 1] = y; B[n * 4 + 2] = z; B[n * 4 + 3] = Math.sqrt(Math.max(far(i), far(j), far(k)));
  }
}

const o = V(), dir = V(), X = V(), Y = V(), Z = V(), n = V(), away = V(), toEye = V(), probe = V(), mid = V(), end = V(), axis = V(), seg = V(), tmp = V(), step = V();
const basis = new THREE.Matrix4(), aim = Q(), tilt = Q(), bendQ = Q(), splayQ = Q(), tryQ = Q(), foreQ = Q();

export class Hand {
  /** skin: a Skin of the animal's coat. `ready` resolves when the model is in. */
  constructor({ scene, camera, skin, quality = 'high', reach = 6 }) {
    this.camera = camera; this.skin = skin; this.reach = reach;
    this.onStroke = null;
    this.group = new THREE.Group(); this.group.name = 'hand'; this.group.visible = false;
    scene.add(this.group);
    this.show = uniform(0);
    this.state = 'off'; // off, on, leaving
    this.x = 0; this.y = 0; this.kind = 'mouse'; this.k = 0; this.clock = 0;
    this.last = { tri: -1, u: 0, v: 0 }; this.lag = V(); this.vel = V(); this.glide = V(); this.normal = V(); this.quat = Q(); this.fore = Q(); this.spot = V();
    this.lost = 0; this.still = 0; this.yaw = REST_YAW; this.turning = 0; this.heading = V(); this.push = 0; this.sent = 0; this.fresh = true; this.eyes = null; this.at = V(); this.grain = Q(); this.from = {}; this.bone = null; this.held = V(); this.aimed = Q(); this.stir = 0; this.rush = V(); this.moved = false; this.rim = 0;
    this.angle = new Float32Array(15); this.lifted = 0; this.tilts = { x: 0, z: 0 };
    this.stroke = { rest: V(), point: V(), speed: 0, press: 0, circling: 0 };
    this.model = null;
    this.ready = load().then((m) => this.build(m, quality));
    onShift((dx, dz) => { this.group.position.x += dx; this.group.position.z += dz; this.spot.x += dx; this.spot.z += dz; });
  }

  build({ geometry, joints, names, pads, back, palm }, quality) {
    const rest = joints.map((p) => new THREE.Vector3().fromArray(p));
    const bones = rest.map((p, i) => { const b = new THREE.Bone(); b.name = names[i]; b.position.copy(p); this.group.add(b); return b; });
    const mesh = new THREE.SkinnedMesh(geometry, skinMaterial(this.show, quality !== 'low'));
    mesh.bind(new THREE.Skeleton(bones, rest.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z))), new THREE.Matrix4());
    mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.raycast = () => {};
    this.group.add(mesh);
    const at = (s) => names.indexOf(s);
    const chains = FINGERS.map((f) => (f === 'thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip']).map((s) => at(`${f}-${s}`)));
    // for each bone of each finger: itself at rest, the axis it bends on, and the flesh under its ends
    const fingers = chains.map((c, f) => [0, 1, 2].map((k) => {
      const j = c[k], along = rest[c[k + 1]].clone().sub(rest[j]), u = new THREE.Vector3().fromArray(back[j]);
      if (!f) u.lerp(UP, 0.6).normalize(); // the thumb closes down onto what is under the palm
      const own = k ? pads[j] : pads[c[1]] * 1.15;
      return { joint: j, next: c[k + 1], along, axis: along.clone().cross(u.negate()).normalize(), pad: pads[c[k + 1]], mid: (own + pads[c[k + 1]]) / 2, limit: (f ? BEND : THUMB)[k] };
    }));
    const palms = palm.map((p) => new THREE.Vector3().fromArray(p));
    const center = new THREE.Vector3(0.004, palms.reduce((s, p) => s + p.y, 0) / palms.length, 0.055); // what lies under the pointer
    this.model = { mesh, bones, rest, fingers, palms, center, fore: at('forearm'), rot: rest.map(() => Q()) };
  }

  get active() { return this.state === 'on'; }

  /** Sets o and dir to the line of sight through a point of the window. */
  sight(x, y) {
    const c = this.camera;
    c.updateMatrixWorld();
    o.setFromMatrixPosition(c.matrixWorld);
    dir.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5).unproject(c).sub(o).normalize();
  }

  find(x, y) {
    this.sight(x, y);
    const hit = this.skin.ray(o, dir);
    return hit && hit.far <= this.reach ? hit : null;
  }

  over(x, y) {
    this.skin.pose();
    return this.find(x, y) !== null;
  }

  /** Starts petting at a window point; false if the animal is not there or too far to reach. */
  touch(x, y, kind = 'mouse') {
    this.skin.pose();
    const hit = this.find(x, y);
    if (!hit) return false;
    const again = this.state === 'leaving' && this.spot.distanceToSquared(hit.point) < 0.04;
    this.x = x; this.y = y; this.kind = kind; this.state = 'on';
    this.lost = 0; this.still = 0; this.turning = 0; this.vel.set(0, 0, 0); this.lag.set(0, 0, 0); this.heading.set(0, 0, 0);
    if (!again) { this.k = 0; this.fresh = true; this.glide.set(0, 0, 0); this.yaw = REST_YAW; this.push = 0; }
    this.last.tri = hit.tri; this.last.u = hit.u; this.last.v = hit.v;
    this.spot.copy(hit.point);
    return true;
  }

  move(x, y) { if (Math.abs(x - this.x) + Math.abs(y - this.y) > 0.5) this.moved = true; this.x = x; this.y = y; }

  lift() { if (this.state === 'on') this.state = 'leaving'; }

  /** Call after the animal and the camera have moved. */
  update(dt) {
    if (this.state === 'off' || !(dt > 0) || !this.model) return;
    this.clock += dt;
    this.k = clamp(this.k + (this.state === 'on' ? dt / ARRIVE : -dt / LEAVE), 0, 1);
    if (this.k === 0 && this.state === 'leaving') { this.state = 'off'; this.group.visible = false; return; }
    this.skin.pose();
    this.follow(dt);
    this.lie(dt);
    this.group.visible = true;
    this.fresh = false;

    const s = this.stroke;
    if (this.state === 'on' && !this.lost && this.k > 0.6 && this.clock - this.sent >= 0.05 && this.onStroke) {
      this.sent = this.clock;
      this.skin.where(this.last.tri, this.last.u, this.last.v, s.rest, this.skin.rest);
      this.skin.where(this.last.tri, this.last.u, this.last.v, s.point);
      s.speed = this.vel.length();
      s.press = clamp(this.k * (1 - s.speed * 0.35), 0.2, 1);
      s.eye = this.rim;
      s.circling = soft(Math.abs(this.turning), 1.6, 4);
      this.onStroke(s);
    }
  }

  /** The bone that carries a spot. What flops or kicks (ears, lips, a scratching leg) shakes under the hand, and does not shake the hand. */
  under(tri) {
    const { bi, bw, index, coat } = this.skin, v = index[tri * 3] * 4;
    let k = 0;
    for (let c = 1; c < 4; c++) if (bw[v + c] > bw[v + k]) k = c;
    let bone = coat.skeleton.bones[bi[v + k]];
    while (FLOPS.test(bone.name) && bone.parent?.isBone) bone = bone.parent;
    return bone;
  }

  /** The spot it lies on. It rides on the skin; only the pointer moves it over the skin, and a pointer at rest leaves it where it lies. */
  follow(dt) {
    const skin = this.skin, last = this.last, c = this.camera;
    skin.where(last.tri, last.u, last.v, probe); // the old spot, where the animal has taken it
    if (!this.fresh) { // everything the hand remembers turns with him
      carry.copy(this.bone.getWorldQuaternion(grainQ)).multiply(this.grain.invert());
      this.quat.premultiply(carry).normalize(); this.aimed.premultiply(carry).normalize();
      this.glide.applyQuaternion(carry).add(this.bone.localToWorld(seg.copy(this.held))).sub(probe);
      for (const v of [this.normal, this.rush, this.vel, this.lag, this.heading]) v.applyQuaternion(carry);
    }
    Object.assign(this.from, last);
    step.set(0, 0, 0);
    if (this.state === 'on') {
      this.stir = this.moved ? 1 : this.stir * Math.exp(-dt * 6); this.moved = false;
      c.updateMatrixWorld();
      scr.copy(probe).project(c);
      const ax = (scr.x * 0.5 + 0.5) * innerWidth, ay = (0.5 - scr.y * 0.5) * innerHeight, dx = this.x - ax, dy = this.y - ay, off = Math.hypot(dx, dy);
      const px = 2 * Math.tan(c.fov * Math.PI / 360) * tmp.setFromMatrixPosition(c.matrixWorld).distanceTo(probe) / innerHeight; // m to a pixel there
      const go = Math.min(off * ease(dt, 45 * this.stir) + Math.max(0, off - SLACK) * ease(dt, 1.4), off, FAST * dt / px), mx = dx / (off || 1) * go, my = dy / (off || 1) * go;
      let hit = null;
      if (go > 0.05) {
        for (const [u, v] of [[mx, my], [mx, 0], [0, my]]) { // at his edge it slides along the edge
          hit = this.find(ax + u, ay + v);
          if (hit && hit.point.distanceTo(probe) > HOP && this.stir < 0.3) hit = null; // a leg went by in front: stay on the spot
          if (hit) break;
        }
      }
      this.lost = off * px > 0.3 ? this.lost + dt : 0;
      if (this.lost > GRACE) this.lift(); // the pointer has left him
      if (hit) { last.tri = hit.tri; last.u = hit.u; last.v = hit.v; this.at.copy(hit.point); } else this.at.copy(probe);
      this.spare();
      step.subVectors(this.at, probe);
      this.glide.sub(step); // the hand has that way to travel
      if (step.lengthSq() > HOP * HOP) step.set(0, 0, 0); // from one part of the animal to another is no stroke
      probe.copy(this.at);
    }
    this.bone = this.under(last.tri); this.bone.getWorldQuaternion(this.grain); this.bone.worldToLocal(this.held.copy(probe));
    if (this.fresh) { this.glide.set(0, 0, 0); this.rush.set(0, 0, 0); }
    // a spring without a bounce brings it over
    tmp.copy(this.rush).addScaledVector(this.glide, REACH);
    const fade = Math.exp(-REACH * dt);
    this.rush.copy(tmp).multiplyScalar(-REACH * dt).add(seg.copy(tmp).addScaledVector(this.glide, -REACH)).multiplyScalar(fade);
    this.glide.addScaledVector(tmp, dt).multiplyScalar(fade);
    this.spot.copy(probe).add(this.glide);

    const was = this.vel.length();
    this.vel.lerp(step.multiplyScalar(1 / Math.max(dt, 0.001)), ease(dt, 14));
    this.lag.lerp(this.vel, ease(dt, 9));
    const speed = this.vel.length();
    this.still = speed < 0.03 && this.state === 'on' ? this.still + dt : 0;
    // how steadily the stroke keeps turning one way
    this.turning *= Math.exp(-dt / 0.8);
    if (speed > 0.05 && was > 0.05 && this.heading.lengthSq()) {
      const turned = Math.atan2(tmp.crossVectors(this.heading, this.vel).dot(this.normal), this.heading.dot(this.vel));
      if (Math.abs(turned) < 1.2) this.turning += turned;
    }
    if (speed > 0.05) this.heading.copy(this.vel);
  }

  /** Nobody puts a hand on an eye: the spot is pushed off by as much as fingers, palm or heel would cover one. eyes: [{ bone, at, r }]. */
  spare() {
    const { at, last, skin } = this;
    this.rim = 0;
    if (!this.eyes || this.fresh) return;
    Y.copy(this.normal); Z.set(0, 0, 1).applyQuaternion(this.quat); Z.addScaledVector(Y, -Z.dot(Y)).normalize(); X.crossVectors(Y, Z);
    let mx = 0, mz = 0;
    const seen = this.eyes.map((e) => {
      lid.copy(e.at).applyMatrix4(e.bone.matrixWorld).sub(at);
      return { x: lid.dot(X), z: lid.dot(Z), y: lid.dot(Y), r: e.r + LID };
    }).filter((e) => Math.abs(e.y) < 0.09 + e.r);
    for (let turn = 0; turn < 4; turn++) {
      let clear = true;
      for (const e of seen) {
        const x = e.x - mx, z = e.z - mz, ahead = FRONT + e.r - z, back = z + HEEL + e.r, side = SIDE + e.r - Math.abs(x);
        if (ahead <= 0 || back <= 0 || side <= 0) continue;
        clear = false;
        if (side < Math.min(ahead, back) && !turn) mx -= (Math.sign(x) || 1) * side; // the shortest way off
        else if (ahead < back) mz -= ahead; else mz += back; // between the two, only up his brow or down his nose
      }
      if (clear) break;
    }
    if (!mx && !mz) return;
    this.rim = 1;
    // a little of the way at a time, and never onto another part of him: failing that it stays where it was
    skin.where(this.from.tri, this.from.u, this.from.v, seg);
    lid.copy(at).addScaledVector(X, mx).addScaledVector(Z, mz).sub(seg).clampLength(0, 0.03).add(seg).addScaledVector(Y, 0.1);
    const on = skin.ray(lid, tmp.copy(Y).negate());
    if (!on || on.point.distanceTo(seg) > 0.055) { at.copy(seg); Object.assign(last, this.from); return; }
    at.copy(on.point); last.tri = on.tri; last.u = on.u; last.v = on.v;
  }

  /** Turns the hand to the skin and the viewer, rests the palm, and bends the fingers. */
  lie(dt) {
    const skin = this.skin, M = this.model, fresh = this.fresh, g = this.group, spot = this.spot;
    gather(skin, spot, 0.23);
    const cam = this.camera.matrixWorld.elements;
    toEye.setFromMatrixPosition(this.camera.matrixWorld).sub(spot).normalize();

    // the lie of the patch under the whole hand: its own normal, with the slope felt round about
    skin.normal(this.last.tri, this.last.u, this.last.v, n);
    X.set(0, 1, 0).addScaledVector(n, -n.y);
    if (X.lengthSq() < 0.01) X.set(1, 0, 0).addScaledVector(n, -n.x);
    X.normalize(); Z.crossVectors(n, X);
    tmp.copy(n);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      probe.copy(spot).addScaledVector(X, a * 0.045).addScaledVector(Z, b * 0.045).addScaledVector(n, 0.05);
      const d = distanceTo(skin, probe); // the way the distance grows from here is that side's normal
      seg.set(0, 0, 0);
      for (let c = 0; c < 3; c++) { mid.copy(probe); mid.setComponent(c, mid.getComponent(c) + 0.003); seg.setComponent(c, distanceTo(skin, mid) - d); }
      if (d > 0 && d < 0.2) tmp.addScaledVector(seg.normalize(), 0.5);
    }
    tmp.normalize();
    if (fresh) this.normal.copy(tmp); else this.normal.lerp(tmp, ease(dt, 16)).normalize();
    Y.copy(this.normal);

    // fingers away from the viewer, turned along the line of the stroke as far as a wrist would
    away.set(cam[4] - toEye.x, cam[5] - toEye.y, cam[6] - toEye.z);
    away.addScaledVector(Y, -away.dot(Y));
    if (away.lengthSq() < 0.05) away.set(share.ahead.value.x, 0, share.ahead.value.y).addScaledVector(Y, -(share.ahead.value.x * Y.x + share.ahead.value.y * Y.z));
    away.normalize();
    const speed = this.vel.length();
    if (speed > 0.06) {
      let want = Math.atan2(tmp.crossVectors(away, this.vel).dot(Y), away.dot(this.vel));
      while (want - this.yaw > Math.PI / 2) want -= Math.PI; // either way along the line, the nearer
      while (want - this.yaw < -Math.PI / 2) want += Math.PI;
      this.yaw = clamp(this.yaw + (clamp(want, -YAW, YAW) - this.yaw) * ease(dt, 7 * soft(speed, 0.06, 0.3)), -YAW, YAW);
    }
    Z.copy(away).applyAxisAngle(Y, this.yaw);
    X.crossVectors(Y, Z).normalize(); Z.crossVectors(X, Y);
    aim.setFromRotationMatrix(basis.makeBasis(X, Y, Z));
    if (fresh) { this.quat.copy(aim); this.aimed.copy(aim); } else this.quat.slerp(this.aimed.slerp(aim, ease(dt, 20)), ease(dt, 20));
    const q = g.quaternion.copy(this.quat);
    Y.set(0, 1, 0).applyQuaternion(q);

    // the palm: tipped to the slope under it, then set down on its highest point
    const place = () => g.position.copy(M.center).applyQuaternion(q).negate().add(spot);
    place();
    let sum = 0, sx = 0, sz = 0, xx = 0, zz = 0;
    for (const p of M.palms) {
      const d = distanceTo(skin, probe.copy(p).applyQuaternion(q).add(g.position)), x = p.x - M.center.x, z = p.z - M.center.z;
      sum += d; sx += d * x; sz += d * z; xx += x * x; zz += z * z;
    }
    const t = this.tilts, pitch = clamp(Math.atan(sz / zz), -0.45, 0.6), roll = clamp(-Math.atan(sx / xx), -0.55, 0.55);
    const rate = fresh ? 1 : ease(dt, 14);
    t.x += (pitch * 0.8 - t.x) * rate; t.z += (roll * 0.8 - t.z) * rate;
    q.multiply(tilt.setFromAxisAngle(X.set(1, 0, 0), t.x)).multiply(tilt.setFromAxisAngle(Z.set(0, 0, 1), t.z));
    Y.set(0, 1, 0).applyQuaternion(q);
    place();
    let low = 1;
    for (const p of M.palms) low = Math.min(low, distanceTo(skin, probe.copy(p).applyQuaternion(q).add(g.position)));
    const lift = clamp(GAP - low, -0.03, 0.05);
    if (fresh) this.lifted = lift; else this.lifted += (lift - this.lifted) * ease(dt, lift > this.lifted ? 26 : 10);
    g.position.addScaledVector(Y, this.lifted);

    this.bend(dt);

    // whatever still cuts into the coat lifts the whole hand clear, and lets it down gently
    let under = 0;
    const test = (p, flesh) => { under = Math.min(under, distanceTo(skin, probe.copy(p).applyQuaternion(q).add(g.position)) - flesh); };
    for (const finger of M.fingers) for (const b of finger) {
      const from = M.bones[b.joint].position, to = M.bones[b.next].position;
      test(to, b.pad);
      test(mid.lerpVectors(from, to, 0.5), b.mid);
    }
    for (const p of M.palms) test(p, 0);
    const need = clamp(-under, 0, 0.04);
    if (fresh) this.push = need; else this.push += (need - this.push) * ease(dt, need > this.push ? 30 : 5);
    g.position.addScaledVector(Y, this.push);

    this.arm(dt);

    // in from the viewer's side, out the same way
    const out = 1 - this.k * this.k * (3 - 2 * this.k), far = this.state === 'on' ? 0.13 : 0.07;
    g.position.addScaledVector(toEye, out * far).addScaledVector(Y, out * 0.05);
    this.show.value = this.state === 'on' ? Math.min(1, this.k * 1.5) : this.k;
  }

  /** Each finger from the knuckle out: every bone bends until the flesh at its far end meets the coat. */
  bend(dt) {
    const skin = this.skin, M = this.model, g = this.group, q = g.quaternion, { bones, rest, rot } = M;
    const fresh = this.fresh, leaving = this.state === 'leaving';
    const scratch = soft(this.still, STILL, STILL + 0.35);
    X.set(1, 0, 0).applyQuaternion(q); Z.set(0, 0, 1).applyQuaternion(q);
    const side = this.lag.dot(X), ahead = this.lag.dot(Z);
    M.fingers.forEach((finger, f) => {
      const root = finger[0].joint;
      bones[root].position.copy(rest[root]);
      let parent = rot[0].identity(); // the palm
      // tips trail a little behind the stroke
      const splay = SPLAY[f] - clamp(side * (f ? 0.28 : 0.1), -0.13, 0.13);
      for (let k = 0; k < 3; k++) {
        const b = finger[k], from = bones[b.joint].position, [least, most, idle] = b.limit;
        if (!k) splayQ.setFromAxisAngle(UP, splay); else splayQ.identity();
        /** How far the finger from this bone out, straight beyond it, is from the coat at a bend of a; 0 is resting. */
        const clear = (a) => {
          tryQ.copy(parent).multiply(splayQ).multiply(bendQ.setFromAxisAngle(b.axis, a));
          seg.copy(from);
          let least = Infinity;
          for (let j = k; j < 3; j++) {
            const c = finger[j];
            end.copy(c.along).applyQuaternion(tryQ);
            mid.copy(end).multiplyScalar(0.55).add(seg).applyQuaternion(q).add(g.position);
            seg.add(end);
            end.copy(seg).applyQuaternion(q).add(g.position);
            least = Math.min(least, distanceTo(skin, end) - c.pad, distanceTo(skin, mid) - c.mid);
          }
          return least - GAP;
        };
        let a = idle;
        const i = f * 3 + k;
        if (!leaving) {
          let lo = least, hi = null, nearest = Infinity, best = idle;
          let c = clear(least);
          if (c <= 0) a = least;
          else {
            for (let s = 1; s <= 8; s++) {
              const t = least + ((most - least) * s) / 8;
              c = clear(t);
              if (c <= 0) { hi = t; break; }
              lo = t;
              if (c < nearest) { nearest = c; best = t; }
            }
            if (hi === null) a = lerp(best, idle, soft(nearest, 0.006, 0.03)); // over an edge: close after it, or else hang at ease
            else {
              for (let s = 0; s < 6; s++) { const h = (lo + hi) / 2; if (clear(h) > 0) lo = h; else hi = h; }
              a = lo;
            }
          }
          if (f && k === 1) { // the middle joint leads the trail and the scratch; the last joint then finds the coat again
            const wave = Math.max(0, Math.sin(this.clock * Math.PI * 2 * 3.8 + f * 1.4));
            a = clamp(a + scratch * wave * 0.24 - clamp(ahead * 0.35, -0.14, 0.1), least, most);
          }
        }
        if (fresh) this.angle[i] = a;
        else {
          const want = (a - this.angle[i]) * ease(dt, a < this.angle[i] ? 36 : 22);
          this.angle[i] += clamp(want, -14 * dt, 14 * dt);
        }
        rot[b.joint].copy(parent).multiply(splayQ).multiply(bendQ.setFromAxisAngle(b.axis, this.angle[i]));
        bones[b.joint].quaternion.copy(rot[b.joint]);
        bones[b.next].position.copy(b.along).applyQuaternion(rot[b.joint]).add(from);
        bones[b.next].quaternion.copy(rot[b.joint]);
        parent = rot[b.joint];
      }
    });
  }

  /** The forearm: back from the wrist, up off the coat and toward the eye. */
  arm(dt) {
    const M = this.model, g = this.group, q = g.quaternion, bone = M.bones[M.fore], skin = this.skin;
    seg.copy(toEye).applyQuaternion(aim.copy(q).invert());
    seg.multiplyScalar(0.4).add(BACK);
    seg.y += 0.45;
    seg.normalize();
    if (seg.z > -0.55) { seg.z = -0.55; seg.normalize(); } // a wrist only bends so far
    for (let s = 0; s < 6; s++) { // higher still if it would pass into the animal
      let clear = 1;
      for (const [along, thick] of [[0.05, 0.028], [0.09, 0.033], [0.125, 0.036]]) clear = Math.min(clear, distanceTo(skin, probe.copy(seg).multiplyScalar(along).applyQuaternion(q).add(g.position)) - thick);
      if (clear > 0) break;
      seg.y += 0.2; seg.normalize();
    }
    foreQ.setFromUnitVectors(BACK, seg);
    if (this.fresh) this.fore.copy(foreQ); else this.fore.slerp(foreQ, ease(dt, 10));
    bone.quaternion.copy(this.fore);
  }
}
