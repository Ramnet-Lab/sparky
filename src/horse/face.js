/** His face: a jaw the skin truly hangs from, lips that lift and droop, front teeth, tongue, eyelids, nostrils and ears. */
import * as THREE from 'three/webgpu';
import { attribute, float, mix, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { noise } from '../world/height.js';

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const { clamp } = THREE.MathUtils;
// places on the resting horse, meters: y up, z toward his nose
const LIP_U = [0, 1.405, 1.447], LIP_L = [0, 1.352, 1.395], EYE = [0.0785, 1.6135, 1.2275];
const CREASE = new THREE.Vector3(0.266, -0.03, -0.963).normalize(); // the line between the corners of his left eye
const JOINT = { z: 1.09, y: 1.462 }, CORNER = { z: 1.36, y: 1.395 }; // the line his jaw opens along, from the joint to the corner of the mouth
// how wide his eye stands open along that line, in degrees, from its front corner to its back one (measured on the model)
const OPEN = [[-0.034, 0], [-0.028, 38], [-0.024, 50], [-0.020, 53], [-0.014, 50], [-0.008, 43], [0, 34], [0.004, 27], [0.008, 19], [0.015, 0]];
const open = (u) => { for (let i = 1; i < OPEN.length; i++) if (u <= OPEN[i][0]) { const [a, p] = OPEN[i - 1], [b, r] = OPEN[i]; return u < a ? 0 : (p + (r - p) * (u - a) / (b - a)) / 53; } return 0; };
const q = new THREE.Quaternion(), v = new THREE.Vector3();

/** Reshapes the rig once, before anything copies it: skin weights for jaw, lips and lids, and new teeth. */
export function rigFace(meshes, bones) {
  const old = meshes.coat.skeleton, list = [...old.bones], inverses = old.boneInverses.map((m) => m.clone());
  const add = (name, parent, at) => { // a bone whose own axes are the horse's axes
    const b = new THREE.Bone(), p = bones[parent];
    b.name = name;
    new THREE.Matrix4().multiplyMatrices(inverses[list.indexOf(p)], new THREE.Matrix4().makeTranslation(...at)).decompose(b.position, b.quaternion, b.scale);
    p.add(b); bones[name] = b; list.push(b);
    inverses.push(new THREE.Matrix4().makeTranslation(-at[0], -at[1], -at[2]));
    return list.length - 1;
  };
  const U = add('lipU', 'DEF-skull', LIP_U), L = add('lipL', 'DEF-jaw001', LIP_L), D = ['L', 'R'].map((s, i) => ['lid', 'fold'].map((n) => add(n + s, 'DEF-skull', [i ? -EYE[0] : EYE[0], EYE[1], EYE[2]])));
  const jaw = list.indexOf(bones['DEF-jaw']), jaw2 = list.indexOf(bones['DEF-jaw001']), skull = list.indexOf(bones['DEF-skull']);
  const skeleton = new THREE.Skeleton(list, inverses);

  const give = (I, W, i, id, k) => { // hands bone `id` the share k of a vertex; the rest keep their proportions
    if (k <= 0.003) return;
    const w = new Map();
    for (let c = 0; c < 4; c++) { const b = I.getComponent(i, c), s = W.getComponent(i, c) * (1 - k); if (s > 0) w.set(b, (w.get(b) ?? 0) + s); }
    w.set(id, (w.get(id) ?? 0) + k);
    const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, t) => s + t[1], 0);
    for (let c = 0; c < 4; c++) { I.setComponent(i, c, top[c]?.[0] ?? 0); W.setComponent(i, c, (top[c]?.[1] ?? 0) / sum); }
  };
  const share = (I, W, i, ...ids) => { let s = 0; for (let c = 0; c < 4; c++) if (ids.includes(I.getComponent(i, c))) s += W.getComponent(i, c); return s; };
  const roomy = (g) => { // bone numbers past 255, and weights fine enough to split
    const I = g.getAttribute('skinIndex'), W = g.getAttribute('skinWeight'), n = I.count, i2 = new THREE.BufferAttribute(new Uint16Array(n * 4), 4), w2 = new THREE.BufferAttribute(new Float32Array(n * 4), 4);
    for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { i2.setComponent(i, c, I.getComponent(i, c)); w2.setComponent(i, c, W.getComponent(i, c)); }
    g.setAttribute('skinIndex', i2); g.setAttribute('skinWeight', w2);
    return [i2, w2];
  };

  {
    const g = meshes.coat.geometry, P = g.getAttribute('position'), [I, W] = roomy(g);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (z < 0.98 || y < 1.2) continue;
      // the skin over the jawbone goes with it, stretching across the cheek
      const line = JOINT.y + (CORNER.y - JOINT.y) * (z - JOINT.z) / (CORNER.z - JOINT.z), under = ss(-0.05, 0.03, line - y) * ss(1.0, 1.12, z) * (1 - ss(1.30, 1.37, z));
      let low = share(I, W, i, jaw, jaw2);
      if (under > low) { give(I, W, i, jaw, (under - low) / (1 - low + 1e-6)); low = under; }
      if (z > 1.33) {
        const lower = ss(0.45, 0.6, low);
        give(I, W, i, U, (1 - lower) * ss(1.435, 1.375, y) * ss(1.36, 1.435, z));
        give(I, W, i, L, lower * ss(1.355, 1.41, z));
      }
      // the upper lid rolls about the line between the eye's corners; halfway up, a second joint folds with it at half the turn
      v.set(Math.abs(x) - EYE[0], y - EYE[1], z - EYE[2]);
      const u = v.dot(CREASE), far = v.length();
      if (far < 0.06 && Math.abs(x) > 0.05) {
        const up = Math.atan2(v.y - u * CREASE.y, v.x - u * CREASE.x), k = open(u) * ss(-0.28, 0.03, up) * (1 - ss(0.5, 1.7, up)) * (1 - ss(0.044, 0.06, far)), [lid, fold] = D[x > 0 ? 0 : 1];
        const whole = Math.max(0, k * 2 - 1), half = k * 2 - whole * 2;
        give(I, W, i, fold, half); give(I, W, i, lid, whole);
      }
    }
  }
  for (const k of ['gums', 'teeth']) {
    const g = meshes[k].geometry, P = g.getAttribute('position'), [I, W] = roomy(g), group = pieces(g), keep = [];
    for (const ids of group) {
      let y = 0, z = 0;
      for (const i of ids) { y += P.getY(i) / ids.length; z += P.getZ(i) / ids.length; }
      const upper = k === 'gums' ? y > 1.43 : y > 1.436 - (z - 1.27) * 0.45 && z < 1.35;
      const front = k === 'teeth' && z > 1.35; // the sculpted front teeth were thorns; proper ones follow below
      for (const i of ids) { for (let c = 0; c < 4; c++) { I.setComponent(i, c, c ? 0 : upper ? skull : jaw2); W.setComponent(i, c, c ? 0 : 1); } keep[i] = !front; }
    }
    if (k === 'teeth') g.setIndex(Array.from(g.index.array).filter((_, i, a) => keep[a[i - (i % 3)]]));
  }
  for (const m of Object.values(meshes)) { const at = m.bindMatrix.clone(); if (m.skeleton === old || m.skeleton.bones[0] === old.bones[0]) m.bind(skeleton, at); }

  const mouth = new THREE.SkinnedMesh(frontTeeth(skull, jaw2), mouthMaterial());
  mouth.name = 'mouth';
  mouth.bind(skeleton, meshes.coat.bindMatrix);
  mouth.frustumCulled = false;
  mouth.receiveShadow = true;
  meshes.coat.parent.add(mouth);
  meshes.mouth = mouth;
}

/** Vertices grouped by the separate pieces of a mesh. */
function pieces(g) {
  const P = g.getAttribute('position'), n = P.count, up = Int32Array.from({ length: n }, (_, i) => i), seen = new Map();
  const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < n; i++) { const k = `${P.getX(i).toFixed(4)},${P.getY(i).toFixed(4)},${P.getZ(i).toFixed(4)}`; if (seen.has(k)) up[root(i)] = root(seen.get(k)); else seen.set(k, i); }
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) { up[root(ix[i])] = root(ix[i + 1]); up[root(ix[i + 1])] = root(ix[i + 2]); }
  const out = new Map();
  for (let i = 0; i < n; i++) { const r = root(i); if (!out.has(r)) out.set(r, []); out.get(r).push(i); }
  return [...out.values()];
}

/** Six upper and six lower incisors set in their gums, and a tongue. Color: x tooth or flesh, y along the tooth, z its own shade. */
function frontTeeth(skull, jaw) {
  const pos = [], nor = [], tone = [], bone = [], index = [];
  const block = (map, nu, nv, id, kind, own) => { // a closed patch of nu by nv points
    const base = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = map(i / nu, j / nv); pos.push(...p); nor.push(0, 0, 0); tone.push(kind, j / nv, own); bone.push(id, 0, 0, 0); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; index.push(a, b, c, b, d, c); }
  };
  const HALF = 0.030, DEEP = 0.019;
  const arch = (t) => { const a = t * 1.25; return [Math.sin(a) * HALF / Math.sin(1.25), Math.cos(a), a]; }; // -1..1 along the row
  for (const up of [1, 0]) {
    const id = up ? skull : jaw, front = up ? 1.4335 : 1.4275, bite = up ? 1.3585 : 1.3555, dir = up ? 1 : -1; // `dir`: from the biting edge toward the gum
    const place = (t, h, out) => { const [x, c, a] = arch(t); return [x + Math.sin(a) * out, bite + dir * h, front - DEEP * (1 - c) / (1 - Math.cos(1.25)) + Math.cos(a) * out - (up ? 0.32 : 0.55) * h]; };
    const wide = [0.38, 0.345, 0.275], at = [];
    let t0 = 0;
    for (const w of wide) { at.push([t0, t0 + w]); t0 += w; }
    for (const side of [1, -1]) at.forEach(([a, b], k) => {
      const mid = side * (a + b) / 2, half = (b - a) / 2 * 0.93, own = (k * 0.37 + (side > 0 ? 0.11 : 0.53) + up * 0.29) % 1;
      // each tooth is a rounded column, flat where it bites and narrower at the gum
      block((u, w) => {
        const an = u * Math.PI * 2, cx = Math.sign(Math.cos(an)) * Math.abs(Math.cos(an)) ** 0.55, cz = Math.sign(Math.sin(an)) * Math.abs(Math.sin(an)) ** 0.7;
        const h = w < 0.12 ? 0.0003 : (w - 0.12) / 0.88 * 0.0165, r = w < 0.01 ? 0 : w < 0.12 ? 0.86 : 1 - 0.16 * ((w - 0.12) / 0.88) ** 2;
        return place(mid + cx * half * r, h, cz * 0.0052 * r);
      }, 14, 7, id, 1, own);
    });
    // the gum they stand in
    block((u, w) => {
      const t = (u * 2 - 1) * 1.06, a = w * Math.PI * 2, scallop = 0.0013 * Math.cos(t / 0.355 * Math.PI * 2);
      return place(t, 0.0215 + Math.cos(a) * -0.0105 + (Math.cos(a) > 0.3 ? scallop : 0), Math.sin(a) * 0.0088);
    }, 40, 10, id, 0, 0.5);
  }
  // tongue: broad and flat, lying in the lower jaw
  block((u, w) => {
    const a = u * Math.PI * 2, z = 1.262 + 0.146 * w, end = Math.sqrt(Math.max(0, 1 - Math.max(0, (w - 0.8) / 0.2) ** 2)), half = (0.017 + 0.009 * Math.sin(w * 2.6)) * Math.max(end, 0.02);
    const x = Math.cos(a) * half, groove = -0.0022 * Math.exp(-((x / 0.004) ** 2));
    return [x, 1.4085 - (z - 1.262) * 0.44 + 0.012 * Math.sin(w * Math.PI) * 0.7 + Math.sin(a) * 0.0065 * Math.max(end, 0.05) + (Math.sin(a) > 0 ? groove : 0), z];
  }, 18, 14, jaw, 0.5, 0.5);
  const g = new THREE.BufferGeometry(), n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('tone', new THREE.Float32BufferAttribute(tone, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bone, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function mouthMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide }), tone = attribute('tone', 'vec3'), p = positionGeometry;
  const lines = p.x.mul(2600).add(tone.z.mul(20)).sin().mul(0.5).add(0.5); // fine upright lines in old ivory
  const ivory = mix(vec3(0.66, 0.55, 0.34), vec3(0.50, 0.36, 0.18), smoothstep(0.35, 1, tone.y).mul(0.75).add(tone.z.mul(0.2))).mul(lines.mul(0.10).add(0.92)).mul(mix(0.45, 1, smoothstep(0.02, 0.16, tone.y)));
  const gum = vec3(0.235, 0.098, 0.088), tongue = vec3(0.36, 0.135, 0.125);
  m.colorNode = mix(mix(gum, tongue, smoothstep(0.2, 0.5, tone.x)), ivory, smoothstep(0.7, 0.9, tone.x));
  m.roughnessNode = mix(float(0.42), float(0.28), tone.x);
  return m;
}

const PARTS = { // how strongly each part springs to where it is asked: [stiffness, damping share]
  jaw: [22, 1], lift: [16, 0.9], side: [15, 0.8], droop: [9, 1], flare: [12, 1], blinkL: [42, 1], blinkR: [42, 1],
  earL: [16, 0.7], earR: [16, 0.7], pinL: [13, 0.9], pinR: [13, 0.9],
};
/** Moves the face. Set `want`, call update once a frame; the pose is laid on after the gait has had its say. */
export class Face {
  constructor(bones, skeleton) {
    this.want = Object.fromEntries(Object.keys(PARTS).map((k) => [k, 0]));
    this.now = { ...this.want };
    this.speed = { ...this.want };
    this.clock = 0;
    this.held = [];
    this.tail = { swing: 0, lift: 0 };
    this.skeleton = skeleton;
    this.jaw2 = bones['DEF-jaw001']; this.jaw2.frame = skeleton.boneInverses[skeleton.bones.indexOf(this.jaw2)];
    const bind = (name) => {
      const bone = bones[name], back = skeleton.boneInverses[skeleton.bones.indexOf(bone)], b = { bone, own: bone.quaternion.clone(), at: bone.position.clone(), size: bone.scale.clone(), axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => new THREE.Vector3(...a).transformDirection(back)) };
      this.held.push(b);
      return b;
    };
    this.jaw = bind('DEF-jaw'); this.lipU = bind('lipU'); this.lipL = bind('lipL'); this.lids = ['L', 'R'].map((s, i) => { const b = [bind(`lid${s}`), bind(`fold${s}`)]; b.axis = new THREE.Vector3(CREASE.x, i ? -CREASE.y : CREASE.y, i ? -CREASE.z : CREASE.z).transformDirection(skeleton.boneInverses[skeleton.bones.indexOf(b[0].bone)]); return b; });
    this.dock = [1, 2, 3, 4].map((n) => bind(`DEF-tail00${n}`));
    this.nose = [bind('DEF-noseL'), bind('DEF-noseR')]; this.ears = [bind('DEF-earL'), bind('DEF-earR')];
    // each ear turns about its own length
    this.along = ['L', 'R'].map((s, i) => { const a = new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[`DEF-ear${s}001`])].clone().invert()), b = new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[`DEF-ear${s}`])].clone().invert()); return a.sub(b).normalize().transformDirection(skeleton.boneInverses[skeleton.bones.indexOf(this.ears[i].bone)]); });
    this.offU = this.lipU.own.clone(); this.offL = this.lipL.own.clone(); // horse axes to each lip's parent
  }

  /** Puts every bone back as the gait left it, before the gait moves them again. */
  clear() { for (const b of this.held) { b.bone.quaternion.copy(b.own); b.bone.position.copy(b.at); b.bone.scale.copy(b.size); } }

  update(dt) {
    this.clock += dt;
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (const k in PARTS) for (let i = 0, [w, d] = PARTS[k]; i < n; i++) { this.speed[k] += ((this.want[k] - this.now[k]) * w * w - 2 * d * w * this.speed[k]) * h; this.now[k] += this.speed[k] * h; }
  }

  /** Lays the face over the pose. */
  apply() {
    const f = this.now, turn = (b, axis, a) => b.bone.quaternion.multiply(q.setFromAxisAngle(axis, a)), alive = noise(this.clock * 1.7, 3.3);
    for (const b of this.held) { b.own.copy(b.bone.quaternion); b.at.copy(b.bone.position); b.size.copy(b.bone.scale); }
    turn(this.jaw, this.jaw.axes[0], clamp(f.jaw, 0, 1) * 0.42);
    turn(this.jaw, this.jaw.axes[1], f.side * 0.055);
    // upper lip: rolls up off the teeth and reaches sideways; lower lip: hangs
    const lift = clamp(f.lift, -0.35, 1.1);
    this.lipU.bone.position.add(v.set(f.side * 0.011, lift * 0.0205 + alive * 0.0006, lift * 0.0045).applyQuaternion(this.offU));
    turn(this.lipU, this.lipU.axes[0], -lift * 0.52); turn(this.lipU, this.lipU.axes[2], -f.side * 0.16);
    const drop = clamp(f.droop, -0.2, 1.1);
    this.lipL.bone.position.add(v.set(f.side * 0.006, -drop * 0.012, drop * 0.003).applyQuaternion(this.offL));
    turn(this.lipL, this.lipL.axes[0], drop * 0.38);
    this.lids.forEach((b, i) => { const shut = clamp(i ? f.blinkR : f.blinkL, 0, 1); b.forEach((j, n) => { turn(j, b.axis, shut * (n ? 0.49 : 0.98)); j.bone.scale.multiplyScalar(1 + 0.05 * shut); }); });
    this.nose.forEach((b) => b.bone.scale.multiplyScalar(1 + 0.16 * f.flare));
    this.ears.forEach((b, i) => { turn(b, this.along[i], (i ? -1 : 1) * (i ? f.earR : f.earL)); turn(b, b.axes[0], -(i ? f.pinR : f.pinL) * 0.95); });
    // the dock swings and lifts; the hair on it follows by its own weight
    this.dock.forEach((b, i) => { turn(b, b.axes[2], this.tail.swing * [0.34, 0.2, 0.08, 0][i]); turn(b, b.axes[0], this.tail.lift * [0.42, 0.16, 0, 0][i]); });
  }
}
