/** Fetches an animal and puts it together: bones by name, coat, fur, eyes, collar, and the light skin that hands and rays touch. */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { coatHairGeometry } from '../horse/strands.js';
import { at } from '../files.js';
import { makeCoat, makeEye, makeHairs, makeRest } from './look.js';
import { Collar, oval, plate } from './collar.js';
import { Sway, makeSilk, silkGeometry } from './silk.js';

const BASE = import.meta.env.BASE_URL;
async function map(name, color) {
  const t = await new THREE.TextureLoader().loadAsync(`${BASE}textures/${name}.webp`);
  t.flipY = false; t.anisotropy = 8; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

/** His name on steel, and a green house for his address. */
function cuervoTags(add, metal) {
  const green = new THREE.MeshStandardNodeMaterial({ color: 0x0f8a45, roughness: 0.35 }), yellow = new THREE.MeshStandardNodeMaterial({ color: 0xe6b01c, roughness: 0.4 });
  add(plate(oval(0.0105, 0.0145), 0.0012, 0.0265, -0.004, -0.0005), metal);
  add(plate([[-0.0105, -0.013], [0.0105, -0.013], [0.0125, 0.002], [0.0075, 0.0105], [0, 0.0135], [-0.0075, 0.0105], [-0.0125, 0.002]], 0.0014, 0.0265, 0.006, 0.0022), green);
  add(plate(oval(0.0065, 0.0065, 16), 0.0014, 0.017, 0.012, 0.0045), yellow);
}

const asPainted = (c) => c;
/** A coat: the materials that are this animal's own. This one shows the paint as it is. */
export const COAT = { skin: (maps, how) => makeCoat(maps, { tint: asPainted, ...how }), eye: makeEye, rest: makeRest };
const CUERVO_COAT = { skin: makeCoat, eye: (e) => makeEye(e, { iris: 1.12, up: 0.19, hue: [0.066, 0.022, 0.008] }), rest: makeRest };
/** A short even coat for an animal that does not bring its own: none on the nose and the soles, short on the face and ears. */
export const SHORT = {
  make: (maps, how) => makeHairs(maps, { tint: asPainted, ...how }),
  length(p, r, { eyes, bones }) {
    const head = bones.head, face = p.z > head.z + 0.02 && p.y > head.y - 0.06, bare = p.y < 0.01 || eyes.some((e) => Math.hypot(p.x - e.c[0], p.y - e.c[1], p.z - e.c[2]) < 0.03);
    return (bare ? 0 : face ? 0.005 : 0.012) * (0.7 + 0.6 * r);
  },
};
/** About 9 mm on his back, 4 on his face and feet, none on his nose. */
const CUERVO_HAIR = {
  make: makeHairs,
  length({ x, y, z }, r, { eyes }) {
    const ear = y > 0.862 && Math.abs(x) > 0.046, face = z > 0.36 && y > 0.68, bare = (z > 0.468 && y > 0.763) || y < 0.012 || eyes.some((e) => Math.hypot(x - e.c[0], y - e.c[1], z - e.c[2]) < 0.025);
    return bare ? 0 : (ear ? 0.0018 : face ? 0.0038 : 0.0082 - 0.0038 * Math.min(1, Math.max(0, (0.22 - y) / 0.15))) * (0.7 + 0.6 * r);
  },
};

/** The strap's shape, or nothing for an animal that wears none. */
async function loadNeck(name) {
  const r = await fetch(at(`models/${name}_neck.bin`));
  return r.ok && !r.headers.get('content-type')?.includes('html') ? new Float32Array(await r.arrayBuffer()) : null;
}

/**
 * name: models/<name>.glb and .bin, textures/<name>*.webp. light: use the thinner skin and the smaller pictures, for phones.
 * coat: { skin(maps, how), eye(eyes), rest(kind) }. hair: { make(maps, how), length(point, random, { eyes, bones }) }.
 * neck: the collar's { long, color, ... } and tags(add, metal) what hangs from it, if it has <name>_neck.bin.
 * silk: { width, strands, hang, tint } for an animal with long hair in models/<name>_hair.bin, and locks how many of them to grow.
 * scale: how big it is shown. Then root is a group that shrinks it, and rig the model inside, where the body moves it.
 */
export async function loadPet(name, { shells = 4, hairs = 0, light = false, coat: look = COAT, hair = SHORT, tags, neck, silk, locks = 0, scale = 1 } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const [gltf, color, aux, lists, strap, grown] = await Promise.all([loader.loadAsync(`${BASE}models/${name}.glb`), map(light ? `${name}_half` : name, true), map(light ? `${name}_aux_half` : `${name}_aux`, false), fetch(at(`models/${name}.bin`)).then((r) => r.arrayBuffer()).then((b) => new Uint32Array(b)), neck ? loadNeck(name) : null, silk && locks ? fetch(at(`models/${name}_hair.bin`)).then((r) => r.arrayBuffer()) : null]);
  const thin = lists.slice(1, 1 + lists[0]), index = lists.slice(1 + lists[0]), rig = gltf.scene, bones = {}, meshes = {}, maps = { color, aux };
  let info = null;
  rig.traverse((o) => { if (o.isBone) bones[o.name] = o; if (o.isSkinnedMesh) meshes[o.material.name] = o; if (o.userData.eyes) info = o.userData; });
  rig.updateMatrixWorld(true);
  const eyes = ['L', 'R'].map((s, i) => { const v = info.eyes.slice(i * 9, i * 9 + 9); return { c: bones[`eye${s}`].getWorldPosition(new THREE.Vector3()).toArray(), g: v.slice(0, 3), out: v.slice(3, 6), up: v.slice(6, 9) }; });
  const rest = Object.fromEntries(Object.entries(bones).map(([n, b]) => [n, b.getWorldPosition(new THREE.Vector3())]));
  for (const [kind, o] of Object.entries(meshes)) {
    const g = o.geometry, F = g.getAttribute('_flow'), n = F.count, tan = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) tan.set([F.getX(i), F.getY(i), F.getZ(i), 1], i * 4);
    g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
    o.material = kind === 'coat' ? look.skin(maps) : kind === 'eye' ? look.eye(eyes) : look.rest(kind);
    if (!o.material.isMeshStandardMaterial) o.material.reflectivity = 0;
    o.frustumCulled = false; o.receiveShadow = true; o.castShadow = kind === 'coat';
  }
  const coat = meshes.coat;
  if (light) coat.geometry.setIndex(new THREE.BufferAttribute(thin, 1));
  const add = (geometry, material) => { const s = new THREE.SkinnedMesh(geometry, material); s.bind(coat.skeleton, coat.bindMatrix); s.frustumCulled = false; s.receiveShadow = true; s.material.reflectivity = 0; coat.parent.add(s); return s; };
  const fur = [];
  for (let i = 1; i <= shells; i++) fur.push(add(coat.geometry, look.skin(maps, { shell: i, shells })));
  if (hairs) {
    const g = coatHairGeometry(coat.geometry, hairs), d = g.getAttribute('_coat'), P = g.getAttribute('position'), p = new THREE.Vector3();
    for (let i = 0; i < d.count; i++) d.setX(i, hair.length(p.fromBufferAttribute(P, i), d.getY(i), { eyes, bones: rest }));
    meshes.hairs = add(g, hair.make(maps, { size: scale }));
  }
  let sway = null;
  if (grown) { meshes.silk = add(silkGeometry(grown, locks, coat.skeleton.bones.map((b) => b.name)), makeSilk(maps, { width: 0.0085 * Math.min(2, Math.sqrt(9000 / locks)), ...silk })); sway = new Sway(meshes.silk.material); }
  const collar = strap ? new Collar(strap, { ...neck, tags }) : null;
  if (collar) { rig.add(collar.group); meshes.collar = collar.band; }
  let root = rig;
  if (scale !== 1) { root = new THREE.Group(); root.scale.setScalar(scale); root.add(rig); }
  return { root, rig, bones, meshes, coat, fur, eyes, index, collar, sway, scale, name };
}

export const loadCuervo = (how = {}) => loadPet('cuervo', { coat: CUERVO_COAT, hair: CUERVO_HAIR, neck: { long: 0.556, wide: 0.0125, thick: 0.0046, color: [0.012, 0.150, 0.082] }, tags: cuervoTags, ...how });
