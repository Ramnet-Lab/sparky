// Sparky on open ground, with a button for every gait. index.html starts it live; studio.html is for checks. ?view=side|front|face|tq|rear|graze|p1..p6 &clip=walk&t=0.3 &winter=1 &shells=8
import * as THREE from 'three/webgpu';
import { mix, mx_noise_float, positionWorld, vec3 } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadSparky } from './horse/load.js';
import { Stride } from './horse/stride.js';
import { coatUniforms } from './horse/materials.js';

const q = new URLSearchParams(document.body?.dataset.start ?? ''), touch = matchMedia('(pointer: coarse)').matches;
for (const [k, v] of new URLSearchParams(location.search)) q.set(k, v);
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, forceWebGL: q.has('webgl') });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(+(q.get('dpr') ?? Math.min(devicePixelRatio, 2)));
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa3a8);
scene.add(new THREE.HemisphereLight(0xe2e6e8, 0x9a865f, 1.35));
const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = env;
scene.environmentIntensity = 0.25;
const sun = new THREE.DirectionalLight(0xfff1da, 3.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 14 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.014;
sun.shadow.intensity = 0.86;
scene.add(sun, sun.target);
const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardNodeMaterial({ color: 0x87805f, roughness: 1 }));
const spot = positionWorld.xz; // fixed to the ground, so it never moves under him
floor.material.colorNode = mix(vec3(0.200, 0.172, 0.106), vec3(0.262, 0.226, 0.142), mx_noise_float(spot.mul(3.1)).mul(0.6).add(mx_noise_float(spot.mul(17)).mul(0.5)).add(0.5));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const horse = await loadSparky({ winter: +(q.get('winter') ?? 0) > 0, shells: +(q.get('shells') ?? (q.has('live') ? (touch ? 5 : 8) : 0)), strands: +(q.get('strands') ?? 1), coatHairs: +(q.get('hairs') ?? (touch && q.has('live') ? 160000 : 420000)) });
scene.add(horse.root);
for (const k of (q.get('hide') ?? '').split(',')) if (horse.meshes[k]) horse.meshes[k].visible = false;
coatUniforms.winter.value = +(q.get('winter') ?? 0);

// He faces +z in the game. Camera: position, target, vertical field of view, sun direction.
const views = {
  side: [[6.2, 1.05, 0], [0, 0.92, 0.25], 24, [3, 5, 2]],
  right: [[-6.2, 1.05, 0], [0, 0.92, 0.25], 24, [-3, 5, 2]],
  front: [[0, 1.3, 6.5], [0, 0.95, 0], 22, [2, 5, 4]],
  face: [[0.12, 1.62, 3.3], [0, 1.52, 1.3], 20, [2, 4, 5]],
  face_side: [[2.1, 1.6, 1.5], [0, 1.52, 1.22], 24, [3, 4, 3]],
  tq: [[3.6, 1.5, 4.4], [0, 0.95, 0.2], 25, [4, 5, 3]],
  rear: [[-3.4, 1.4, -4.4], [0, 0.95, 0], 25, [-4, 5, -2]],
  snout: [[0.10, 1.40, 2.35], [0, 1.44, 1.46], 13, [1.5, 4, 5]],
  eye: [[0.9, 1.68, 1.75], [0.07, 1.6, 1.24], 14, [3, 4, 3]],
  barn: [[-2.15, 1.42, 2.75], [-0.02, 1.36, 0.98], 26, [-3, 5, 5]],
  mane: [[2.6, 1.55, 2.2], [0.05, 1.36, 0.85], 26, [3, 5, 4]],
  gallop: [[6.4, 1.15, 0.6], [0, 0.9, 0.2], 23, [2.4, 6, 3.5]],
  foot: [[2.4, 0.35, 1.5], [0.17, 0.24, 0.62], 15, [4, 5, 3]],
  legs: [[2.6, 0.5, 2.4], [0, 0.32, 0.1], 26, [4, 5, 3]],
  p1: [[4.4, 1.5, 3.6], [0, 0.86, 0.25], 25, [2, 6, 1]],
  p2: [[-6.4, 1.35, 0.9], [0, 0.95, 0.1], 24, [-2, 5, 4]],
  p3: [[-1.9, 1.75, 4.6], [-0.05, 0.95, 0.35], 27, [3.4, 6, 3]],
  p4: [[0.25, 1.75, 2.75], [0, 1.45, 1.2], 25, [0.4, 2.2, 5]],
  p5: [[-3.4, 1.65, 3.4], [0, 0.8, 0.35], 27, [-1, 6, 2]],
  p6: [[6.6, 1.35, -0.5], [0, 0.9, 0.05], 24, [1.2, 7, -1.5]],
};
const at = q.get('cam')?.split(',').map(Number); // cam=x,y,z,tx,ty,tz,fov
const v = at ? [at.slice(0, 3), at.slice(3, 6), at[6] ?? 20, [3, 5, 2]] : views[q.get('view') ?? 'tq'];
const camera = new THREE.PerspectiveCamera(v[2], innerWidth / innerHeight, 0.05, 100);
camera.position.set(...v[0]);
function fit() { // a narrow screen still shows all of him
  camera.aspect = innerWidth / innerHeight;
  camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(v[2] / 2)) * (q.has('live') ? 1.13 * Math.max(1, 1.45 / camera.aspect) : 1)));
  if (q.has('live')) camera.setViewOffset(innerWidth, innerHeight, innerWidth * 0.08, innerHeight * (innerHeight < 500 ? 0.09 : 0), innerWidth, innerHeight); // room for his tail at a gallop, and the buttons stay clear of his feet
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
fit();
addEventListener('resize', fit);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...v[1]);
controls.update();
sun.position.set(...v[3]);

const gaits = await (await fetch(`${import.meta.env.BASE_URL}models/gaits.json`)).json();
const stride = new Stride(horse, gaits);
let gait = q.get('clip') ?? 'stand', rate = +(q.get('rate') ?? 1);
const seen = new THREE.Vector3();
function step(dt) {
  stride.update(dt, gaits[gait]?.speed ?? 0);
  horse.sim.carry.copy(stride.velocity);
  horse.sim.update(dt);
  // camera, light and floor keep pace; the ground itself stays where it is
  const p = stride.place;
  for (const o of [camera.position, controls.target, sun.position, sun.target.position]) o.add(p).sub(seen);
  floor.position.set(p.x, 0, p.z);
  seen.copy(p);
}
const live = q.has('live');
window.sparky = { horse, camera, stride, step, THREE, setGait: (g) => { gait = g; }, speed: () => stride.speed };
if (!live) { // ride until he is steady, then stop at the requested moment of the stride
  const goal = (((+(q.get('t') ?? 0) - (gaits[gait]?.strike.LF ?? 0)) % 1) + 1) % 1, off = () => Math.abs(((stride.phase - goal + 1.5) % 1) - 0.5);
  if (gait !== 'stand') for (let i = 0; i < 960; i++) stride.update(1 / 120, gaits[gait].speed);
  horse.sim.reset = true;
  for (let i = 0; i < 240; i++) step(1 / 120);
  if (gait !== 'stand') for (let i = 0; i < 400 && off() > 0.5 / (120 * gaits[gait].T); i++) step(1 / 120);
} else {
  const bar = document.createElement('nav');
  bar.setAttribute('aria-label', 'Gait');
  bar.style.cssText = 'position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom));transform:translateX(-50%);display:grid;grid-auto-flow:column;gap:4px;font:500 15px/1 system-ui;background:#1c1a16;border-radius:10px;padding:5px';
  const narrow = matchMedia('(max-width: 600px)'), shape = () => { bar.style.gridAutoFlow = narrow.matches ? 'row' : 'column'; bar.style.gridTemplateColumns = narrow.matches ? 'repeat(3, 112px)' : ''; };
  narrow.addEventListener('change', () => { shape(); paint(); });
  shape();
  const buttons = {};
  const paint = () => { for (const [k, b] of Object.entries(buttons)) { const on = k === gait || (k === 'slow' && rate < 1); b.setAttribute('aria-pressed', on); b.style.cssText = `font:inherit;min-height:44px;border:0;border-radius:6px;padding:12px ${narrow.matches ? 6 : 16}px;cursor:pointer;white-space:nowrap;color:${on ? '#1c1a16' : '#efe6d2'};background:${on ? '#e6c98f' : 'transparent'}`; } };
  for (const k of ['stand', ...Object.keys(stride.gaits), 'slow']) {
    buttons[k] = document.createElement('button');
    buttons[k].textContent = k === 'slow' ? 'Slow motion' : k[0].toUpperCase() + k.slice(1);
    buttons[k].onclick = () => { if (k === 'slow') rate = rate < 1 ? 1 : 0.2; else gait = k; paint(); };
    bar.append(buttons[k]);
  }
  document.body.append(bar);
  paint();
}
let last = performance.now(), frames = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05) * rate;
  if (live) step(dt);
  last = now;
  controls.update();
  renderer.render(scene, camera);
  if (++frames === 12) document.documentElement.classList.add('ready');
  if (frames === 12 && !document.body.dataset.start) document.title = `ready ${renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2'}`;
});
