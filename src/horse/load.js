import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { makeCoat, makeHair, makeHoof, makeEye, makeMouth, makeStrands, makeCoatHairs } from './materials.js';
import { strandGeometry, coatHairGeometry } from './strands.js';
import { Face, rigFace } from './face.js';
import { HairSim } from './hairsim.js';
import { Nap } from './nap.js';

const BASE = import.meta.env.BASE_URL;

async function map(name, color, ext = 'webp') {
  const t = await new THREE.TextureLoader().loadAsync(`${BASE}textures/${name}.${ext}`);
  t.flipY = false;
  t.anisotropy = 8;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

/** Least-squares sphere through the left cornea. */
function fitEye(g) {
  const p = g.getAttribute('position');
  const pts = [];
  for (let i = 0; i < p.count; i++) if (p.getX(i) > 0) pts.push([p.getX(i), p.getY(i), p.getZ(i)]);
  const mean = [0, 1, 2].map((k) => pts.reduce((a, q) => a + q[k], 0) / pts.length);
  const A = new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0), b = new THREE.Vector3();
  const r2 = pts.reduce((a, q) => a + q.reduce((s, x, k) => s + (x - mean[k]) ** 2, 0), 0) / pts.length;
  for (const q of pts) {
    const d = q.map((x, k) => x - mean[k]);
    const w = d.reduce((s, x) => s + x * x, 0) - r2;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) A.elements[c * 3 + r] += 2 * d[r] * d[c];
      b.setComponent(r, b.getComponent(r) + w * d[r]);
    }
  }
  const c = b.applyMatrix3(A.invert());
  return [mean[0] + c.x, mean[1] + c.y, mean[2] + c.z];
}

/** Loads Sparky. small: '_half' fetches the smaller pictures, for phones. Returns the scene root, named meshes, bones by name and clips by name. */
export async function loadSparky({ shells = 0, strands = 1, coatHairs = 0, winter = false, small = '' } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const [gltf, summer, summerAux, hair, cold, coldAux] = await Promise.all([
    loader.loadAsync(`${BASE}models/sparky.glb`),
    map('coat_summer', true), map(`coat_summer_aux${small}`, false), map('hair', false),
    ...(winter ? [map('coat_winter', true), map('coat_winter_aux', false)] : []), // the winter coat is only fetched when it is worn
  ]);
  const maps = { summer, winter: cold ?? summer, summerAux, winterAux: coldAux ?? summerAux, hair };
  let nap;
  const make = {
    coat: (geometry) => makeCoat(maps, { nap: (nap = new Nap(geometry)) }), hoof: () => makeHoof(maps), hair: () => makeHair(maps), eye: () => makeMouth('gums'),
    gums: () => makeMouth('gums'), teeth: () => makeMouth('teeth'),
  };
  const meshes = {}, bones = {};
  gltf.scene.traverse((o) => {
    if (o.isBone) bones[o.name] = o;
    if (!o.isSkinnedMesh) return;
    const kind = o.material.name;
    meshes[kind] = o;
    if (kind === 'cornea') {
      o.material = makeEye(fitEye(o.geometry));
    } else o.material = make[kind](o.geometry);
    if (kind === 'eye') o.visible = false;
    o.frustumCulled = false;
    o.castShadow = kind !== 'cornea' && kind !== 'teeth';
    o.receiveShadow = true;
    const g = o.geometry;
    const src = g.getAttribute('_flow');
    const n = g.getAttribute('position').count;
    const tan = new Float32Array(n * 4);
    if (kind === 'hair') {
      const p = g.getAttribute('position');
      for (let i = 0; i < n; i += 2) {
        const start = i % 2, along = g.getAttribute('_hair');
        const last = i + 2 >= n || along.getY(i + 2) < along.getY(i);
        const a = last ? i - 2 : i, b = last ? i : i + 2;
        const v = new THREE.Vector3(p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)).normalize();
        for (const j of [i, i + 1]) tan.set([v.x, v.y, v.z, 1], (j - start) * 4);
      }
    } else if (src) { // only his coat is combed
      for (let i = 0; i < n; i++) tan.set([src.getX(i), src.getY(i), src.getZ(i), 1], i * 4);
    }
    if (src || kind === 'hair') g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
  });
  // helper bones inside the big joints turn half as far as the joint does, so skin bends round there and never folds
  const mids = Object.values(bones).filter((b) => b.name.startsWith('DEF-mid_')).map((bone) => {
    const [, n, side] = bone.name.match(/mid_(\w+?)([LR])$/), whole = bones[`DEF-${{ arm: 'upper_arm', elbow: 'forearm', knee: 'forefoot', hip: 'thigh', stifle: 'lower_leg', hock: 'hind_foot' }[n]}${side}`];
    return { bone, whole, rest: whole.quaternion.clone() };
  });
  rigFace(meshes, bones);
  const face = new Face(bones, meshes.coat.skeleton);
  const settle = () => { for (const { bone, whole, rest } of mids) { bone.quaternion.slerpQuaternions(rest, whole.quaternion, 0.5); bone.position.copy(whole.position); } face.apply(); };
  const fur = [];
  for (let i = 1; i <= shells; i++) {
    const c = meshes.coat;
    const s = new THREE.SkinnedMesh(c.geometry, makeCoat(maps, { shell: i, shells, nap }));
    s.bind(c.skeleton, c.bindMatrix);
    s.frustumCulled = false;
    s.receiveShadow = true;
    c.parent.add(s);
    fur.push(s);
  }
  const clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
  const add = (geometry, material, like) => {
    const s = new THREE.SkinnedMesh(geometry, material);
    s.bind(like.skeleton, like.bindMatrix);
    s.frustumCulled = false;
    s.receiveShadow = true;
    like.parent.add(s);
    return s;
  };
  const sim = new HairSim(gltf.scene, meshes.coat);
  const spare = strandGeometry(meshes.hair.geometry, strands || 0.01);
  sim.attach(meshes.hair.geometry, () => 0.0015, meshes.hair.skeleton.bones);
  meshes.hair.material = makeHair(maps, sim);
  if (strands) {
    const info = spare.getAttribute('_strand');
    sim.attach(spare, (i) => info.getW(i) * 0.004 + 0.002, meshes.hair.skeleton.bones);
    meshes.strands = add(spare, makeStrands(sim), meshes.hair);
  }
  if (coatHairs) meshes.coatHairs = add(coatHairGeometry(meshes.coat.geometry, coatHairs), makeCoatHairs(maps, nap), meshes.coat);
  return { sim, nap, root: gltf.scene, meshes, bones, clips, fur, maps, settle, face };
}
