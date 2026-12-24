/** Fetches Cuervo and puts him together: bones by name, coat, fur, eyes, collar, and the light skin that hands and rays touch. */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { coatHairGeometry } from '../horse/strands.js';
import { at } from '../files.js';
import { makeCoat, makeEye, makeHairs, makeRest } from './look.js';
import { loadCollar, oval, plate } from './collar.js';

const BASE = import.meta.env.BASE_URL;
async function map(name, color) {
  const t = await new THREE.TextureLoader().loadAsync(`${BASE}textures/${name}.webp`);
  t.flipY = false; t.anisotropy = 8; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

/** light: use the thinner skin and the smaller pictures, for phones. */
/** His name on steel, and a green house for his address. */
function cuervoTags(add, metal) {
  const green = new THREE.MeshStandardNodeMaterial({ color: 0x0f8a45, roughness: 0.35 }), yellow = new THREE.MeshStandardNodeMaterial({ color: 0xe6b01c, roughness: 0.4 });
  add(plate(oval(0.0105, 0.0145), 0.0012, 0.0265, -0.004, -0.0005), metal);
  add(plate([[-0.0105, -0.013], [0.0105, -0.013], [0.0125, 0.002], [0.0075, 0.0105], [0, 0.0135], [-0.0075, 0.0105], [-0.0125, 0.002]], 0.0014, 0.0265, 0.006, 0.0022), green);
  add(plate(oval(0.0065, 0.0065, 16), 0.0014, 0.017, 0.012, 0.0045), yellow);
}

export async function loadCuervo({ shells = 4, hairs = 0, light = false } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const [gltf, color, aux, lists, collar] = await Promise.all([loader.loadAsync(`${BASE}models/cuervo.glb`), map(light ? 'cuervo_half' : 'cuervo', true), map(light ? 'cuervo_aux_half' : 'cuervo_aux', false), fetch(at('models/cuervo.bin')).then((r) => r.arrayBuffer()).then((b) => new Uint32Array(b)), loadCollar('cuervo', { long: 0.548, color: [0.012, 0.150, 0.082], tags: cuervoTags })]);
  const thin = lists.slice(1, 1 + lists[0]), index = lists.slice(1 + lists[0]), root = gltf.scene, bones = {}, meshes = {}, maps = { color, aux };
  let info = null;
  root.traverse((o) => { if (o.isBone) bones[o.name] = o; if (o.isSkinnedMesh) meshes[o.material.name] = o; if (o.userData.eyes) info = o.userData; });
  root.updateMatrixWorld(true);
  const eyes = ['L', 'R'].map((s, i) => { const v = info.eyes.slice(i * 9, i * 9 + 9); return { c: bones[`eye${s}`].getWorldPosition(new THREE.Vector3()).toArray(), g: v.slice(0, 3), out: v.slice(3, 6), up: v.slice(6, 9) }; });
  for (const [kind, o] of Object.entries(meshes)) {
    const g = o.geometry, F = g.getAttribute('_flow'), n = F.count, tan = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) tan.set([F.getX(i), F.getY(i), F.getZ(i), 1], i * 4);
    g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
    o.material = kind === 'coat' ? makeCoat(maps) : kind === 'eye' ? makeEye(eyes) : makeRest(kind);
    if (!o.material.isMeshStandardMaterial) o.material.reflectivity = 0;
    o.frustumCulled = false; o.receiveShadow = true; o.castShadow = kind === 'coat';
  }
  const coat = meshes.coat;
  if (light) coat.geometry.setIndex(new THREE.BufferAttribute(thin, 1));
  const add = (geometry, material) => { const s = new THREE.SkinnedMesh(geometry, material); s.bind(coat.skeleton, coat.bindMatrix); s.frustumCulled = false; s.receiveShadow = true; s.material.reflectivity = 0; coat.parent.add(s); return s; };
  const fur = [];
  for (let i = 1; i <= shells; i++) fur.push(add(coat.geometry, makeCoat(maps, { shell: i, shells })));
  if (hairs) {
    const g = coatHairGeometry(coat.geometry, hairs), d = g.getAttribute('_coat'), P = g.getAttribute('position');
    for (let i = 0; i < d.count; i++) { // about 9 mm on his back, 4 on his face and feet, none on his nose
      const y = P.getY(i), z = P.getZ(i), ear = y > 0.862 && Math.abs(P.getX(i)) > 0.046, face = z > 0.36 && y > 0.68, bare = (z > 0.468 && y > 0.763) || y < 0.012 || eyes.some((e) => Math.hypot(P.getX(i) - e.c[0], y - e.c[1], z - e.c[2]) < 0.021);
      d.setX(i, bare ? 0 : (ear ? 0.0018 : face ? 0.0038 : 0.0082 - 0.0038 * Math.min(1, Math.max(0, (0.22 - y) / 0.15))) * (0.7 + 0.6 * d.getY(i)));
    }
    meshes.hairs = add(g, makeHairs(maps));
  }
  root.add(collar.group); meshes.collar = collar.band;
  return { root, bones, meshes, coat, fur, eyes, index, collar };
}
