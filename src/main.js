// Sparky: he walks out of the barn, and then the pasture is his. ?still=hold&w=..  and ?quality= are for checks.
import * as THREE from 'three/webgpu';
import { at, keep } from './files.js';
import { loadSparky } from './horse/load.js';
import { coatUniforms } from './horse/materials.js';
import { Stride } from './horse/stride.js';
import { height, bare, damp, woods, water, pondsNear } from './world/height.js';
import { origin, onShift, recenter, share } from './world/space.js';
import { Terrain } from './world/terrain.js';
import { Grass, hooves } from './world/grass.js';
import { Trees } from './world/trees.js';
import { UNSEEN, Water } from './world/water.js';
import { Herd } from './world/herd.js';
import { Birds } from './world/birds.js';
import { makeBarn } from './world/barn.js';
import { Sky, makePost } from './world/sky.js';
import { Traced } from './world/trace.js';
import { Sound } from './audio/sound.js';
import { Input, pace } from './game/input.js';
import { Path } from './game/path.js';
import { Eye, VIEWS } from './game/camera.js';
import { Lesson } from './game/lesson.js';
import { measure } from './game/measure.js';
import { Dust } from './game/dust.js';
import { Habits } from './game/habits.js';
import { Will, wetAt } from './game/will.js';
import { Brush, eyesOf, partOf } from './game/brush.js';
import { Hand } from './game/hand.js';
import { Skin } from './horse/skin.js';
import { loadCuervo } from './dog/load.js';
import { Cuervo } from './dog/cuervo.js';
import { Play } from './dog/play.js';
import { Down } from './physics/down.js';
import { Boozy, loadBoozy } from './dog/boozy.js';
import { Walker, dogCircles } from './game/walker.js';

const $ = (id) => document.getElementById(id), root = document.documentElement;
const ask = new URLSearchParams(location.search);
const saved = (k, v) => { try { if (v === undefined) return localStorage.getItem(`sparky-${k}`); if (v === null) localStorage.removeItem(`sparky-${k}`); else localStorage.setItem(`sparky-${k}`, v); } catch { return null; } };
const { clamp, lerp } = THREE.MathUtils, smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------ what this device can carry
const touch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, forceWebGL: ask.has('webgl'), powerPreference: 'high-performance' });
await renderer.init();
const gpu = !!renderer.backend.isWebGPUBackend;
const TIERS = ['low', 'medium', 'high'];
// phones and tablets start light, so they stay quick and cool; the settings raise it
const quick = gpu && !touch ? await measure(renderer) : Infinity;
const guess = touch ? 'low' : quick < 1.7 ? 'high' : quick < 7 || !gpu ? 'medium' : 'low';
const chosen = ask.get('quality') ?? saved('quality');
const tier = TIERS.includes(chosen) ? chosen : TIERS.includes(saved('fits')) ? saved('fits') : guess;
const HORSE = { low: { shells: 3, strands: 0.6, coatHairs: touch ? 40000 : 70000, small: '_half' }, medium: { shells: 6, strands: 1, coatHairs: 200000 }, high: { shells: 8, strands: 1, coatHairs: 420000 } }[tier];
const DOG = { low: { shells: 2, hairs: touch ? 18000 : 30000, light: true }, medium: { shells: 3, hairs: 80000 }, high: { shells: 4, hairs: 160000 } }[tier];
const SILK = { low: { hairs: touch ? 9000 : 15000, locks: touch ? 2600 : 3600 }, medium: { hairs: 40000, locks: 6000 }, high: { hairs: 70000, locks: 9000 } }[tier]; // his hair is long, so locks do most of the covering
const SHARP = { low: touch ? 1.3 : 1.5, medium: 1.5, high: 2 }[tier];
let sharp = saved('sharp') === 'full', frames = ['30', '60', ...(touch ? ['most'] : [])].includes(saved('frames')) ? saved('frames') : 'auto'; // what she asked for in the settings
const sharpest = () => (sharp ? Math.min(devicePixelRatio, 3) : Math.min(devicePixelRatio, SHARP));
let ratio = ask.has('dpr') ? +ask.get('dpr') : sharpest();
let topRatio = ratio;
/** The most pictures a second he is drawn; 0: as many as the screen shows. Left to itself, a phone stops at 60 to stay cool. */
const most = () => ({ 30: 30, 60: 60, most: 0, auto: touch ? 60 : 0 })[frames];
renderer.setPixelRatio(ratio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
$('view').append(renderer.domElement);
renderer.domElement.setAttribute('role', 'img');
renderer.domElement.setAttribute('aria-label', 'Sparky, a palomino horse, Cuervo, a boxer, and Boozy, a toy Aussie, in a Texas pasture');

// ------------------------------------------------------------------ the world
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(46, innerWidth / innerHeight, 0.08, 20000);
const HOURS = { Afternoon: 15.5, 'Golden hour': 18.35, Sunset: 19.05 };
let hour = ask.get('hour') ?? saved('hour') ?? 'Golden hour';
if (!(hour in HOURS)) hour = 'Golden hour';
const sky = new Sky({ scene, renderer, camera, quality: tier });
sky.setHour(HOURS[hour]);
const terrain = new Terrain({ scene, quality: tier }), trees = new Trees({ scene, renderer, quality: tier }), grass = new Grass({ scene, quality: tier }), pools = new Water({ scene, quality: tier });
const ground = (x, z) => height(x + origin.x, z + origin.z);
const START = { x: 0, z: -7.2 };
const [horse, gaits, barn, , , , index, pup, bear] = await Promise.all([
  loadSparky(HORSE),
  fetch(at('models/gaits.json')).then((r) => r.json()),
  makeBarn({ quality: tier }),
  sky.ready(), terrain.ready(START.x, START.z), trees.load(),
  fetch(at('models/trace.bin')).then((r) => r.arrayBuffer()).then((b) => new Uint32Array(b)),
  loadCuervo(DOG), loadBoozy({ ...DOG, ...SILK }),
]);
scene.add(barn.group, horse.root, pup.root, bear.root);
for (const m of Object.values(horse.meshes)) if ('reflectivity' in m.material && !m.material.isMeshStandardMaterial) m.material.reflectivity = 0;
for (const m of horse.fur) m.material.reflectivity = 0;
coatUniforms.fill.value = 2.1;
camera.layers.enable(UNSEEN);
for (const m of [horse.meshes.coatHairs, ...horse.fur, pup.meshes.hairs, ...pup.fur, bear.meshes.hairs, ...bear.fur]) m.layers.set(UNSEEN);
let walker = null; // made further down, once the dogs are
const stride = new Stride(horse, gaits, ground), sound = new Sound(), dust = new Dust(scene);
/** What he keeps his body out of: the trunks, and her when she is on foot. While she brushes him it is she who makes room, so he can swing his rump round. */
const path = new Path(barn.blockers, { blockers: (x, z, r, out) => { trees.blockers(x, z, r, out); if (walker?.on && !brushingHim()) out.push({ x: walker.place.x, z: walker.place.z, r: 0.25 }); return out; } });
path.crash = barn.fence.arm(dust, sound);
stride.put(START.x, START.z, 0);
stride.solid = () => { if (opening.go) path.keep(stride); };
stride.under = (a) => stride.leap.under(a); // how much air there is below him, while he is over a fence
stride.leap.hurdle = () => path.rail(stride.place.x, stride.place.z, stride.yaw);
onShift((dx, dz) => { stride.shift(dx, dz); horse.sim.origin.x += dx; horse.sim.origin.z += dz; });
const input = new Input(renderer.domElement, $('stick')), eye = new Eye(camera, ground), lesson = new Lesson(input);
eye.blocked = (x, z, h, far) => path.clear(x, z, h, far); eye.solid = barn.solid;
onShift((dx, dz) => eye.shift(dx, dz));
sound.load();
sound.self = stride.place;
onShift((dx, dz) => sound.shift(dx, dz));
const herd = new Herd({ scene, horse, gaits, index, ground, trees, quality: tier });
herd.onCall = (horse, kind, level) => sound.play(kind, { at: horse, who: horse, level });
herd.onHooves = (far, speed, at) => sound.herd?.(far, speed, at);
const habits = new Habits({ stride, face: horse.face, sound, grass, sip: (x, z) => pools.drop(x, z, 0.35) });
const will = new Will({ stride, habits, herd, clear: (x, z, h, far) => path.clear(x, z, h, far) });
const brush = new Brush({ scene, camera, horse, index, button: $('brush'), quality: tier });
const dog = new Cuervo({ herd, dog: pup, ground, stride, camera, sound, blockers: barn.blockers, trees, pools, dust, press: (...a) => grass.press(...a) });
const boozy = new Boozy({ dog: bear, ground, stride, camera, sound, blockers: barn.blockers, trees, pools, dust, press: (...a) => grass.press(...a) });
const flank = Math.random() < 0.5 ? 1 : -1; // who waits on which side of Sparky
dog.put(-0.55 * flank, START.z - 3.4 - Math.random() * 0.8, 0); boozy.put(0.6 * flank, START.z - 2.9 - Math.random() * 0.8, 0);
const hand = new Hand({ scene, camera, skin: new Skin(pup.coat, pup.index), quality: tier });
brush.onStroke = (b) => {
  sound.brush?.(clamp(b.speed / 1.2, 0.15, 1));
  const pal = b.animal.dog;
  if (!pal) return habits.stroke(b);
  sound.rub = () => {}; // a brush sounds like a brush, not like a hand
  pal.rub(b);
  delete sound.rub;
};

// ------------------------------------------------------------------ the dogs, and her on foot
/** Every dog in the game. One with a `picture` has a button to call him, the first at the bottom; one without has none. */
const pack = [{ name: 'Cuervo', dog, pup, picture: 'cuervo.webp' }, { name: 'Boozy', dog: boozy, pup: bear, picture: 'boozy.webp' }];
const here = () => pack.find((a) => a.dog.here)?.dog ?? null, called = () => pack.find((a) => a.dog.called)?.dog ?? null;
walker = new Walker({ ground, blockers: barn.blockers, trees, herd, pups: () => pack.map((a) => a.dog) });
const pool = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, r: 0, speed: 0 })), scares = []; // what birds get up from: him, the dogs, and her on foot
const threats = () => { scares.length = 0; const add = (p, r, speed) => { const t = pool[scares.length]; t.x = p.x; t.z = p.z; t.r = r; t.speed = speed; scares.push(t); }; add(stride.place, 1.2, stride.speed); for (const a of pack) add(a.dog.place, 0.4, a.dog.body.speed); if (walker.on) add(walker.place, 0.4, walker.speed); return scares; };
const birds = new Birds({ scene, ground, trees, sound, quality: tier, threats, press: (...a) => grass.press(...a) });
/** Who she can lay a hand or the brush on. */
const sparky = { skin: brush.skin, eyes: eyesOf(horse.meshes.coat.skeleton, [1, -1].map((side) => ['DEF-head', [side * 0.0785, 1.6135, 1.2275], 0.038])), sim: horse.sim, horse: true, circles: () => herd.ghost.c, speed: () => stride.speed, place: () => stride.place, open: () => !walker.on || walker.gap(herd.ghost.c) < 2.2 && stride.speed < 0.3 };
const beasts = [sparky, ...pack.map((a) => {
  const c = [], circles = () => dogCircles(a.dog, c);
  return { skin: a.dog === dog ? hand.skin : new Skin(a.pup.coat, a.pup.index), dog: a.dog, eyes: eyesOf(a.pup.coat.skeleton, a.pup.eyes.map((e) => ['head', e.c, 0.014 * a.pup.scale])), circles, speed: () => a.dog.speed, place: () => a.dog.place, open: () => a.dog.speed < 0.5 && (walker.on ? walker.gap(circles()) < 2.2 : stride.speed < 0.3 && camera.position.distanceTo(a.dog.place) < 6.5) };
})];
dog.beast = sparky.skin; // what he lays his paw on
const play = new Play({ scene, ground, big: dog, small: boozy, horse: stride, clear: (x, z) => { path.around(x, z, 3); return path.open(x, z, 0.5) && path.clear(x, z, 0, 0.8) > 0.7 && path.clear(x, z, Math.PI, 0.8) > 0.7; } });
play.drop(0, 9, 2, 8); // somewhere in the yard
const down = new Down({ ground, boxes: barn.blockers, trees, dogs: pack.map((a) => a.dog), mass: [30, 30] }); // Boozy too is worked out at the size he was modeled
brush.animals = beasts; brush.animal = sparky;
const brushingHim = () => brush.held && brush.animal === sparky;
const stickZone = (e) => walker.on && e.pointerType === 'touch' && e.clientX < innerWidth * 0.5 && e.clientY > innerHeight * 0.55; // that thumb walks
brush.yields = stickZone;
for (const a of pack) {
  a.dog.her = walker;
  const rejoin = a.dog.rejoin.bind(a.dog); // with her on foot he is never fetched back to the horse from her side
  a.dog.rejoin = (far) => { if (!(walker.on && a.dog.called)) rejoin(far); };
}
/** The reins are slack while she is on foot: her keys and sticks move her. */
const reins = () => (walker.on ? 0 : input.size);

stride.onHoof = (leg) => {
  const wx = leg.at.x + origin.x, wz = leg.at.z + origin.z, depth = water(wx, wz);
  if (depth > 0.01) {
    pools.drop(leg.at.x, leg.at.z, clamp(0.3 + stride.speed * 0.25, 0, 1.2));
    sound.hoof({ surface: 'water', depth, strength: clamp(0.3 + stride.speed * 0.1, 0, 1), speed: stride.speed, fore: !leg.k, at: stride.place });
    dust.splash(leg.at, leg.at.y + depth, stride.speed, { x: Math.sin(stride.yaw), z: Math.cos(stride.yaw) });
    return;
  }
  const down = stride.leap.on ? 0.42 : 0; // he comes down from a height
  const dirt = bare(wx, wz) > 0.5 || (Math.abs(wx) < 6.5 && wz < 0 && wz > -20);
  sound.hoof({ surface: dirt ? 'dirt' : 'grass', strength: clamp(0.25 + down + stride.speed * 0.065, 0, 1), speed: stride.speed + down * 8, fore: !leg.k, at: stride.place });
  if (damp(wx, wz) < 0.05 && stride.speed + down * 8 > (dirt ? 1 : 5)) dust.kick(leg.at, stride.speed + down * 8, dirt ? 1 : 0, { x: Math.sin(stride.yaw), z: Math.cos(stride.yaw) });
};

// ------------------------------------------------------------------ light and lens
let post = makePost(renderer, scene, camera, tier);
const traced = gpu && tier === 'high' && ask.get('rays') !== '0'
  ? new Traced({ renderer, scene, camera, horse, dog: pup, sky, sun: sky.sun, barn: barn.group, index }) : null;
const hairs = horse.meshes.coatHairs.geometry.instanceCount;
for (const a of pack) a.fuzz = a.pup.meshes.hairs.geometry.instanceCount;
function draw() {
  const near = camera.position.distanceTo(share.horse.value) - 1.2; // from farther off fewer single hairs can be told apart
  horse.meshes.coatHairs.geometry.instanceCount = Math.round(hairs * clamp(2.2 / Math.max(near, 0.1), 0.18, 1));
  for (const { dog: d, pup: body, fuzz } of pack) {
    const off = camera.position.distanceTo(d.place);
    body.meshes.hairs.geometry.instanceCount = Math.round(fuzz * clamp(1.6 / Math.max(off - 0.4, 0.1), 0.2, 1)); body.meshes.hairs.visible = off < 9;
    for (const m of body.fur) m.visible = off < 4;
  }
  traced?.update(); post.render(); traced?.after(post.depth); }
function fit() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  wiped = true; // the window's new size empties the canvas: draw again at once
}
let wiped = false;
addEventListener('resize', fit);
fit();

// ------------------------------------------------------------------ opening: he walks out, and the eye swings round behind him
const opening = { t: 0, on: true, go: false };
const wide = () => camera.aspect > 0.75; // the same line as the loading picture's 3/4
const START_EYE = () => (wide() ? { p: [0, 1.75, 0], yaw: 0.30, pitch: 0.012, far: 13.2, fov: 40 } : { p: [0, 2.35, 0], yaw: 0.16, pitch: 0.0, far: 14.5, fov: 56 });
/** The loading picture fills the window by trimming its longer side, so the first live view is trimmed the same way and nothing jumps. */
const trimmed = (fov) => { const cut = Math.min(1, (wide() ? 16 / 9 : 1 / 2) / camera.aspect); return Math.atan(Math.tan(fov * Math.PI / 360) * cut) * 360 / Math.PI; };
const spot = new THREE.Vector3();
function openingEye(dt) {
  const s = START_EYE(), v = VIEWS.chase, k = smooth((stride.place.z - 1.5) / 8.5); // turns with his steps, not the clock
  const h = Math.min(1, smooth((stride.place.z + 3) / 7));
  spot.set(stride.place.x + Math.sin(stride.yaw) * v.ahead, stride.place.y + v.up, stride.place.z + Math.cos(stride.yaw) * v.ahead);
  const from = new THREE.Vector3(...s.p);
  from.z -= origin.z; from.x -= origin.x;
  from.lerp(spot, Math.max(h * 0.75, k));
  const far = lerp(lerp(s.far, wide() ? 6.2 : 7.4, h), v.far * (wide() ? 1 : 1.22), k);
  eye.place(from, lerp(s.yaw, Math.PI, k), lerp(s.pitch, v.pitch, k), far, lerp(trimmed(s.fov), v.fov + (camera.aspect < 1 ? 9 : 0), k), lerp(wide() ? 0 : 0.1, camera.aspect < 1 ? 0.1 : 0, k));
  if (k >= 1) { // hand over
    opening.on = false;
    Object.assign(eye, { yaw: Math.PI, pitch: v.pitch, far: v.far, up: v.up, ahead: v.ahead, fov: camera.fov, pull: 1, settle: 1 });
    eye.point.copy(spot); eye.fresh = false; eye.zoom = 1;
  }
}
function go() {
  opening.go = true;
  input.enabled = true;
  root.classList.add('riding');
  $('go').textContent = 'Go!';
  $('go').classList.add('on');
  setTimeout(() => $('go').classList.remove('on'), 2300);
  for (const a of pack) { // out of the barn, each with an idea of his own, and never the same one twice running
    const had = saved(`first-${a.name}`), ways = a.dog.firsts().filter((w) => w !== had), way = ways[Math.floor(Math.random() * ways.length)];
    saved(`first-${a.name}`, way); a.dog.begin(way, a.dog.lasts()[way] ?? 7 + Math.random() * 4);
  }
  setTimeout(() => down.load(), 3000); // the first seconds of the ride are for the ride
  quiet = 0;
  setTimeout(() => { if (!brush.held && !walker.on) lesson.start(!saved('rode')); }, 350);
}
function toBarn() {
  if (origin.x || origin.z) return location.reload(); // he may be miles out
  stride.put(START.x, START.z, 0);
  if (eye.view === 'free') { eye.set('chase'); picks(); stance(); }
  eye.from = null; // the barn is a cut: an ease left half done would fling the eye back out when he is out of the doors
  pack.forEach((a, i) => { a.dog.free(); a.dog.put(-0.5 - i, START.z - 3.4, 0); a.dog.begin('follow', 1e9); });
  horse.sim.reset = true;
  barn.doors.set(0);
  Object.assign(opening, { t: 0, on: true, go: false });
  input.enabled = false;
  root.classList.remove('riding');
}

// ------------------------------------------------------------------ what he does when left alone, and when called
const idle = { t: 0, next: 7, until: 0, look: 0, lookFor: 0 };
function mind(dt) { // standing while she watches: he helps himself to grass, or to the water in front of him
  if (will.on || brushingHim()) return;
  if (stride.speed > 0.2 && !habits.stepping || reins() || stride.leap.on) { Object.assign(idle, { t: 0, next: 7, until: 0 }); stride.graze = 0; habits.set('none'); habits.wet = false; if (idle.lookFor <= 0) stride.glance = 0; }
  else {
    idle.t += dt;
    const x = stride.place.x, z = stride.place.z, sin = Math.sin(stride.yaw), cos = Math.cos(stride.yaw);
    if (idle.t > idle.next && !idle.until) {
      const pool = water(x + origin.x + sin * 0.9, z + origin.z + cos * 0.9) > 0.05 && water(x + origin.x + sin * 0.6, z + origin.z + cos * 0.6) < 0.4 ? pondsNear(x + origin.x, z + origin.z, 60)[0] : null, dirt = bare(x + origin.x, z + origin.z) > 0.3;
      idle.pool = pool; idle.until = idle.t + (pool ? 12 : 22) + Math.random() * 9;
      if (pool) habits.set('drink'); else if (!dirt) habits.set('graze'); else idle.until = idle.t + 5;
      if (dirt && !pool) stride.graze = 0.35;
    }
    if (idle.until) {
      if (idle.pool) habits.sup(dt, idle.pool.y, wetAt); else if (habits.act === 'graze') habits.browse(dt);
      if (idle.t > idle.until) { stride.graze = 0; habits.set('none'); habits.wet = false; idle.until = 0; idle.next = idle.t + 8 + Math.random() * 10; idle.look = (Math.random() - 0.5) * 1.2; idle.lookFor = 3; }
    }
  }
  if (idle.lookFor > 0) { idle.lookFor -= dt; stride.glance = idle.look; } else if (stride.speed < 0.2 && habits.act !== 'graze') stride.glance = 0;
}
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// he catches sight of the mares: head high and the great call. Whoever has the reins keeps them, so his legs carry on
const court = { up: 0, wait: 0, near: 0, ate: 0 };
function courting(dt) {
  if (!opening.go) { court.up = court.near = 0; return; }
  court.up += dt; court.wait -= dt;
  const x = herd.center.x - stride.place.x, z = herd.center.z - stride.place.z, far = Math.hypot(x, z);
  court.near = herd.placed && far < 90 ? court.near + dt : 0;
  court.ate = stride.speed > 0.3 ? 0 : habits.act === 'graze' ? 30 : court.ate - dt; // looking up between mouthfuls is still grazing
  if (!herd.placed || far > 70 || court.up < 20 || court.wait > 0 || habits.voice || brushingHim() || stride.leap.on) return;
  if (court.ate > 0 && court.near > 120) return; // old company by now
  const off = near(Math.atan2(x, z) - stride.yaw);
  if (Math.abs(off) > 1.7 && Math.abs(near(off - stride.glance)) > 0.9) return; // behind him, unseen
  idle.t = idle.until = idle.lookFor = 0; idle.next = 9; stride.graze = 0; habits.set('none'); habits.wet = false;
  if (will.on && (will.doing === 'graze' || will.doing === 'drink')) { will.begin('rest', 8); will.part = 1; }
  if (stride.bow.a > 0.25) return; // out of the grass first: it is called with his head high
  court.wait = 180;
  herd.court(habits.say('trumpet', undefined, clamp(off, -0.9, 0.9)) + 0.3 + Math.random() * 0.6);
}
function call(kind = 'nicker') { // he lifts his head and looks round at you
  const toHer = walker.on ? Math.atan2(walker.place.x - stride.place.x, walker.place.z - stride.place.z) : eye.yaw;
  Object.assign(idle, { t: 0, next: 9, until: 0, look: clamp(near(toHer - stride.yaw) * 0.8, -1, 1), lookFor: 2.6 });
  if (will.on && will.doing === 'graze') { will.stop(); quiet = 0; } // even off on his own he lifts his head from the grass to a call
  if (!will.on) { stride.graze = 0; habits.set('none'); }
  habits.say(kind);
  if (kind === 'whinny') herd.answer();
}

// ------------------------------------------------------------------ up on his hind legs, or over a fence
let eager = 0; // seconds he goes on trying: his head may be in the grass, or his feet still coming to rest
function leap() {
  if (!opening.go || paused || walker.on || $('menu').open) return;
  if (will.on) will.stop();
  if (brush.held) brush.drop();
  hand.lift();
  for (const a of pack) if (a.dog.called) whistle(a); // no small dog under his hooves
  quiet = 0; eager = 1.4;
  Object.assign(idle, { t: 0, next: 9, until: 0, lookFor: 0 }); stride.graze = stride.glance = 0; habits.set('none'); habits.wet = false;
}
function leaping(dt) {
  if (eager > 0) {
    eager -= dt;
    const going = !aft && (input.size > 0 || stride.speed > 0.5);
    if (going ? stride.leap.jump() : stride.bow.a < 0.25 && stride.leap.rear()) eager = 0;
  }
  const word = !aft && (input.size > 0 || stride.speed > 0.5) ? 'Jump' : 'Rear up', label = $('leap').lastElementChild;
  if (label.textContent !== word) label.textContent = word;
}
stride.leap.onUp = (what, how) => {
  lesson.did.leap = 1;
  if (what === 'rear' ? how.name !== 'again' && Math.random() < 0.65 : Math.random() < 0.2) { habits.say(what === 'rear' ? 'whinny' : 'snort'); if (what === 'rear') herd.answer(); }
};
$('leap').onpointerdown = (e) => { e.preventDefault(); leap(); }; // at once, and with the other thumb still on the stick
$('leap').onclick = (e) => { if (!e.detail) leap(); }; // from a keyboard

// ------------------------------------------------------------------ left alone long enough, he goes his own way until someone takes the reins
const HANDS_OFF = 20; // seconds of nobody riding, brushing or petting him
let quiet = 0;
for (const n of ['pointerdown', 'keydown']) addEventListener(n, () => { if (!walker.on) quiet = 0; }, { passive: true, capture: true }); // walking about is not riding
const beside = () => Math.hypot(walker.place.x - stride.place.x, walker.place.z - stride.place.z) < 2.6; // company keeps him standing
function own(dt) { // returns [speed, course] while he is on his own, or null
  const busy = walker.on ? brushingHim() || beside() : input.size || brush.held || called() || hand.active || lesson.all && lesson.step !== null;
  if (busy || paused || $('menu').open) quiet = 0; else quiet += dt;
  if (reins() && will.on) { will.stop(); }
  if (brushingHim() || !walker.on && (brush.held || called())) will.stop();
  if (reins()) for (const a of pack) if (a.dog.here) a.dog.free();
  if (opening.go && !will.on && quiet > HANDS_OFF) { will.start(); lesson.end(false); note('Off he goes', 1700); }
  return will.on ? will.update(dt) : null;
}

// ------------------------------------------------------------------ the brush: he loves it, and his rump most of all
const groom = { t: 0, next: 14, rump: 0, felt: -9, set: false, look: 1, round: 0, near: 0, calm: 0 };
/** He can be brushed only where a hand can reach him: standing, and close by. On foot, so can a dog. */
const reachable = () => opening.go && !paused && (walker.on ? beasts.some((a) => a.open()) : !input.size && stride.speed < 0.3 && !called() && camera.position.distanceTo(stride.place) < 8);
brush.allowed = () => reachable();
brush.refuse = () => { if (opening.go && !paused) note(walker.on ? 'Walk up to him first' : called() ? `Send ${pack.find((a) => a.dog.called).name} to play first` : 'Stop him first, then brush him', 2400); };
function brushing(dt) { // the brush comes out when he has come to a stand, and is gone the moment he moves off
  const ok = reachable();
  const gone = walker.on ? !beasts.some((a) => walker.gap(a.circles()) < 3.4) || brushingHim() && stride.speed > 0.7 : input.size || stride.speed > 0.7;
  if (brush.held && (gone || paused)) brush.drop();
  groom.calm = ok || brush.held ? groom.calm + dt : 0;
  root.classList.toggle('beside', groom.calm > 0.35);
}
function grooming(dt) { // returns the way he wants to stand, or null
  brushing(dt);
  if (!brushingHim()) { stride.snug = 0; if (groom.t) { groom.t = groom.rump = groom.round = groom.near = 0; groom.felt = -9; stride.graze = 0; stride.glance = 0; } return null; }
  if (!groom.t) { brush.resetSides(); groom.next = 9 + Math.random() * 6; habits.set('none'); lesson.end(false); }
  groom.t += dt;
  const to = Math.atan2(camera.position.x - stride.place.x, camera.position.z - stride.place.z), off = near(to - stride.yaw);
  // it feels good: he sidles up to her and leans into the bristles
  const come = !walker.on && habits.loved && groom.t > 1.8 ? clamp(0.38 * habits.joy ** 0.5 - groom.near, 0, 0.09) * dt * 1.2 : 0;
  groom.near += come; stride.place.x += Math.sin(to) * come; stride.place.z += Math.cos(to) * come;
  stride.snug = -0.045 * Math.sin(off) * (habits.loved ? habits.joy ** 0.5 : 0);
  const { L, R } = brush.sides, most = Math.max(L, R), least = Math.min(L, R);
  if (!groom.round && most > 9 && least < most * 0.2 && Math.sign(off) === (L > R ? 1 : -1)) { // one side is done and the other has had nothing
    groom.round = L > R ? 1 : -1; groom.rump = 0;
    habits.say('nicker'); note('Now the other side', 2600);
  }
  if (groom.round) { // he swings his rump past her until the other side is in front of her
    const left = (near(-groom.round * 1.45 - off) * groom.round + 2 * Math.PI) % (2 * Math.PI); // how far there still is, going round by the tail
    stride.graze = 0.1; stride.glance = 0.45 * Math.sign(off);
    if (left > 0.22 && left < 5.6) return stride.yaw - groom.round * Math.min(left, 0.95);
    groom.round = 0; brush.resetSides(); groom.next = groom.t + 14 + Math.random() * 10;
    return null;
  }
  if (groom.rump > 0) { // straight at her, and there he stays for as long as she keeps scratching
    const wrong = near(to + Math.PI - stride.yaw);
    if (Math.abs(wrong) < 0.06) groom.set = true; else if (Math.abs(wrong) > 0.5) groom.set = false;
    if (groom.t > groom.felt + 1.2) groom.rump -= dt;
    if (groom.rump <= 0) { groom.next = groom.t + 24 + Math.random() * 16; brush.resetSides(); }
    stride.graze = 0.12 * habits.joy * (1 - habits.itch); stride.glance = 0.45 * groom.look; // looking back at you: well?
    return groom.set ? null : stride.yaw + wrong;
  }
  stride.graze = 0.3 * habits.joy * (1 - habits.itch); stride.glance = clamp(off * 0.25, -0.35, 0.35);
  if (groom.t > groom.next) {
    groom.look = Math.sign(off || 1); groom.set = false; groom.rump = 14;
    if (Math.abs(off) > 2.9) return null; // she is already behind him
    habits.say(Math.random() < 0.5 ? 'nicker' : 'snort');
    if (!saved('rump')) { saved('rump', '1'); note('He wants his butt brushed', 3200); }
  }
  return null;
}
/** Where the eye goes by itself: close to his face while he eats or drinks, and beside him for brushing. */
function framing(dt) {
  const pal = here();
  if (pal && !brush.held) {
    const b = pal.body, low = b.pose === 'belly' || b.pose === 'lie', tall = camera.aspect < 1, f = { pitch: low ? 0.42 : 0.10, far: low ? 1.95 : 1.75, up: low ? 0.26 : 0.52, ahead: low ? 0.05 : 0.14, fov: 38, follow: 0 }, k = pal.tall / dog.tall;
    f.far *= lerp(1, k, 0.75); f.up *= k; f.ahead *= k; f.low = 0.38 * k; // down to a small dog's own height, and as much closer
    if (tall) f.far *= 0.92;
    if (pal.t < 1.6) Object.assign(f, { yaw: meet ??= Math.atan2(camera.position.x - pal.place.x, camera.position.z - pal.place.z), world: true, now: true });
    return f;
  }
  meet = null;
  const back = (camera.aspect < 1 ? 3.15 * clamp(0.72 / camera.aspect, 1, 1.5) : 3.15) - groom.near; // a narrow window needs room for his head and his rump
  if (brush.held) return groom.t < 1.6 ? { yaw: groom.side ??= stride.yaw + (Math.sin(eye.yaw - stride.yaw) < 0 ? -1 : 1) * 1.45, world: true, now: true, pitch: 0.1, far: back, up: 1.02, ahead: camera.aspect < 1 ? 0.26 : 0.02, fov: 44, follow: 0 } : { pitch: 0.1, far: back, up: 1.02, ahead: camera.aspect < 1 ? 0.26 : 0.02, fov: 44, follow: 0 };
  groom.side = undefined;
  if (eye.view === 'back' || eye.view === 'free' && !will.on || paused) return null;
  if (stride.leap.kind === 'rear' && (rearSide || eye.idle > 0.8)) { rearSide ||= Math.sin(eye.yaw - stride.yaw) < 0 ? -1 : 1; return { yaw: rearSide * Math.min(Math.abs(near(eye.yaw - stride.yaw)), 1.85), now: true, pitch: 0.06, far: 5.2, up: 1.4, ahead: 0.35, fov: 44, follow: 0 }; } // round to where he can be seen
  rearSide = 0;
  const busy = habits.act !== 'none' && stride.speed < 0.4;
  if (busy) shotSide ??= Math.sin(Math.atan2(share.sun.value.x, share.sun.value.z) - stride.yaw) < 0 ? -1 : 1; // the side the sun is on
  else shotSide = null;
  if (busy) return { yaw: shotSide * 0.95, pitch: 0.06, far: 2.5, up: lerp(1.42, 0.42, stride.bow.a), ahead: lerp(0.95, 1.12, stride.bow.a), fov: 36, follow: 0 };
  if (will.on && will.doing === 'visit' && stride.speed < 0.4) return { yaw: Math.PI - 0.5, pitch: 0.12, far: 6, up: 1.5, ahead: 0.9, fov: 38, follow: 0 };
  return null;
}
let shotSide = null, meet = null, rearSide = 0;

// ------------------------------------------------------------------ buttons, keys, settings
let noteTimer = 0;
const note = (text, ms = 1700) => { $('note').textContent = text; $('note').classList.add('on'); clearTimeout(noteTimer); noteTimer = setTimeout(() => $('note').classList.remove('on'), ms); };
function setView(v, tell = true) { eye.set(v); picks(); if (tell && !(v === 'free' && opening.go)) note(VIEWS[v].name); } // on foot, stance() says how to walk
const nextView = () => { const all = Object.keys(VIEWS); setView(all[(all.indexOf(eye.view) + 1) % all.length]); };
function mute(on) { sound.setMuted(on); root.classList.toggle('muted', on); saved('muted', on ? '1' : null); $('sound-button').setAttribute('aria-pressed', !on); }
let paused = false;
function photo(on) { if (!opening.go) return; paused = on; root.classList.toggle('photo', on); if (on) $('menu').close(); }
function pick(box, items, current, use) {
  const had = $(box).contains(document.activeElement);
  $(box).replaceChildren(...items.map(([value, name]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.setAttribute('aria-pressed', value === current); b.onclick = () => use(value); return b; }));
  if (had) $(box).querySelector('[aria-pressed=true]')?.focus(); // the choices are drawn anew, so keep the rider's place
}
function picks() {
  pick('pick-view', Object.entries(VIEWS).map(([k, v]) => [k, v.name]), eye.view, (v) => setView(v, false));
  pick('pick-hour', Object.keys(HOURS).map((k) => [k, k.split(' ')[0]]), hour, (h) => { hour = h; saved('hour', h); sky.setHour(HOURS[h]); picks(); });
  pick('pick-quality', [['auto', 'Automatic'], ['low', 'Light'], ['medium', 'Fine'], ['high', 'Finest']], TIERS.includes(chosen) ? chosen : 'auto', (v) => { saved('quality', v === 'auto' ? null : v); saved('fits', null); location.reload(); });
  const name = { low: 'Light', medium: 'Fine', high: 'Finest' }[tier];
  $('tier').textContent = `${TIERS.includes(chosen) ? `You picked ${name}.` : `Automatic uses ${name} on this device.`}${touch ? ' Fine and Finest look better, but warm the device and use more battery.' : ''}`;
  pick('pick-frames', [['auto', 'Automatic'], ['30', '30'], ['60', '60'], ...(touch ? [['most', 'Highest']] : [])], frames, (v) => { frames = v; saved('frames', v === 'auto' ? null : v); picks(); });
  $('pace').textContent = `${touch ? 'Automatic stops at 60 to stay cool.' : 'Automatic goes as high as your screen does.'} 30 saves the most battery.`;
  pick('pick-sharp', [['auto', 'Automatic'], ['full', 'Full']], sharp ? 'full' : 'auto', (v) => { sharp = v === 'full'; saved('sharp', sharp ? v : null); ratio = topRatio = sharpest(); picks(); });
}
picks();
$('view-button').onclick = nextView;
$('sound-button').onclick = () => { mute(!sound.muted); note(sound.muted ? 'Sound off' : 'Sound on'); };
const settings = () => { picks(); $('menu').showModal(); input.away = true; };
$('menu').addEventListener('close', () => { input.away = false; });
$('menu-button').onclick = settings;
$('close').onclick = () => $('menu').close();
$('menu').onclick = (e) => { if (e.target === $('menu') && e.clientX < $('menu').getBoundingClientRect().left) $('menu').close(); };
$('photo').onclick = () => photo(true);
$('photo-done').onclick = () => photo(false);
$('photo-save').onclick = () => { shoot = true; };
$('teach').onclick = () => { $('menu').close(); if (eye.view === 'free') { setView('chase', false); stance(); } lesson.start(); };
$('home').onclick = () => { $('menu').close(); toBarn(); };
if (saved('muted')) mute(true);
let shoot = false;
const wake = () => sound.start();
for (const n of ['pointerdown', 'pointerup', 'keydown', 'touchend']) addEventListener(n, wake, { passive: true });
/** With a gamepad, the menu and the photo bar are worked by the pad itself. */
input.onPad = (b) => {
  if ($('menu').open) {
    if (b === 1 || b === 9) $('menu').close();
    else if (b === 0) document.activeElement?.click();
    else if (b >= 12 && b <= 15) {
      const at = document.activeElement.getBoundingClientRect(), side = b > 13, way = b % 2 ? 1 : -1, cx = (r) => (r.left + r.right) / 2, cy = (r) => (r.top + r.bottom) / 2;
      let best = Infinity, to = null;
      for (const el of $('menu').querySelectorAll('button,a')) {
        const r = el.getBoundingClientRect(), x = cx(r) - cx(at), y = cy(r) - cy(at), ahead = (side ? x : y) * way, off = Math.abs(side ? y : x);
        if (ahead > 4 && (!side || off < 10) && ahead + off * 0.3 < best) { best = ahead + off * 0.3; to = el; }
      }
      to?.focus(); to?.scrollIntoView({ block: 'nearest' });
    }
    return true;
  }
  if (paused) { if (b === 0) $('photo-save').click(); else if (b === 1 || b === 8 || b === 9) photo(false); return true; }
  if (b === 1 && lesson.step !== null) { lesson.end(); return true; }
  if (b === 0 && (here() || walker.on && beasts.some((a) => a.open()))) return true; // held down, it is a hand on him
  return false;
};
input.onUse = (kind) => { root.classList.toggle('pad-in-hand', kind === 'pad'); root.classList.toggle('by-touch', kind === 'touch'); };
input.onUse(input.using);
addEventListener('click', (e) => { if (e.detail) e.target.closest?.('button')?.blur(); }); // or the space bar would press it again
input.onKey = (e) => {
  const { code } = e;
  if (code === 'Escape' && paused) photo(false);
  else if ($('menu').open) { if (code === 'KeyC') return; }
  else if (code === 'Escape' && opening.go) { e.preventDefault?.(); settings(); } // or the same press would close it again
  else if (code === 'Space') { if (e.target?.matches?.('button:focus-visible')) return; e.preventDefault?.(); leap(); }
  else if (code === 'KeyC') nextView();
  else if (code === 'KeyM') $('sound-button').click();
  else if (code === 'KeyP') photo(!paused);
  else if (code === 'KeyQ') call('whinny');
  else if (code === 'KeyB') $('brush').click();
  else if (code === 'KeyK') whistle();
  else if (code === 'KeyJ') whistle(pack[1]);
  else if (code === 'Pat' && opening.go && !paused && !brush.held && !walker.on && stride.speed < 2.5) call(Math.random() < 0.6 ? 'nicker' : 'snort');
};
// ------------------------------------------------------------------ the dogs: whistle for one, and rub him
function whistle(a = pack[0]) {
  if (!opening.go || paused) return;
  if (a.dog.called) { a.dog.free(); $('note').classList.remove('on'); return; }
  if (brush.held) brush.drop();
  hand.lift(); a.dog.call(); tag();
}
function tag() { for (const a of pack) if (a.button) { const on = !!a.dog.called; a.button.classList.toggle('on', on); a.button.lastChild.textContent = on ? 'Go play' : `Call ${a.name}`; } }
for (const a of pack) {
  if (a.picture) {
    a.button = Object.assign(document.createElement('button'), { type: 'button', className: 'call', id: a.name.toLowerCase(), innerHTML: `<img src="${a.picture}" alt="" width="256" height="256" draggable="false"><span>Call ${a.name}</span>`, onclick: () => whistle(a) });
    $('calls').append(a.button);
  }
  a.dog.onNews = (what) => {
    tag();
    if (what === 'here') { if (!saved('rubbed')) { saved('rubbed', '1'); note(input.using === 'touch' ? 'Rub him with your finger' : input.using === 'pad' ? 'Hold A and move the right stick to rub him' : 'Hold the button and rub him', 4600); } }
    else if (what === 'gone') { if (petting.dog === a.dog) hand.lift(); }
    else if ((what === 'bark' || what === 'knock') && stride.speed < 0.3 && !brushingHim() && !will.on && a.dog.far < 14) Object.assign(idle, { look: clamp(near(Math.atan2(a.dog.place.x - stride.place.x, a.dog.place.z - stride.place.z) - stride.yaw) * 0.8, -1, 1), lookFor: 1.8 });
  };
}
root.classList.toggle('pack', $('calls').childElementCount > 1);
root.style.setProperty('--calls', $('calls').childElementCount);
/** A finger or the mouse on an animal is a hand on him, before it is anything else. From the saddle only a dog is in reach. */
let owner = null, petting = beasts[1];
const petable = (a) => opening.go && !paused && !brush.held && a.speed() < 0.5 && (walker.on ? walker.gap(a.circles()) < 2.4 : !!a.dog && a.dog.far < 5);
/** The nearest animal in reach under a window point, or null. The hand's own animal is left as it was. */
function under(x, y) {
  const mine = hand.skin;
  let best = null, far = Infinity;
  for (const a of beasts) if (petable(a)) { hand.skin = a.skin; a.skin.pose(); const hit = hand.find(x, y); if (hit && hit.far < far) { far = hit.far; best = a; } }
  hand.skin = mine;
  return best;
}
function pet(x, y, kind) {
  const a = under(x, y), was = hand.skin;
  if (!a) return false;
  hand.skin = a.skin; hand.eyes = a.eyes;
  if (!hand.touch(x, y, kind)) { hand.skin = was; hand.eyes = petting.eyes; return false; }
  petting = a;
  return true;
}
hand.onStroke = (h) => {
  if (petting.dog) return petting.dog.rub(h);
  if (partOf(h.rest) === 'rump') groom.felt = groom.t;
  habits.stroke({ part: partOf(h.rest), speed: h.speed, rest: h.rest });
  sound.rub(clamp(h.speed / 0.8, 0.15, 1));
};
input.claim = (e) => {
  if (e.button || owner !== null || stickZone(e) || !pet(e.clientX, e.clientY, e.pointerType)) return false;
  owner = e.pointerId; root.classList.add('rubbing');
  return true;
};
const letGo = (e) => { if (e.pointerId === owner) { owner = null; hand.lift(); root.classList.remove('rubbing'); } };
addEventListener('pointermove', (e) => { if (e.pointerId === owner) { if (hand.active) hand.move(e.clientX, e.clientY); else pet(e.clientX, e.clientY, e.pointerType); } else if (e.pointerType === 'mouse' && !e.buttons && (here() || walker.on) && e.target === renderer.domElement && performance.now() - sniffed > 60) { sniffed = performance.now(); root.classList.toggle('over-him', !!under(e.clientX, e.clientY)); } });
addEventListener('pointerup', letGo); addEventListener('pointercancel', letGo);
addEventListener('blur', () => { if (owner !== null) letGo({ pointerId: owner }); });
let sniffed = 0;
const palm = { x: 0, y: 0, on: false };
/** With a gamepad: hold the bottom button, and the right stick moves the hand over him. */
function padHand() {
  const a = input.using === 'pad' && input.pressed(0) ? beasts.filter(petable).sort((p, q) => walker.on ? walker.gap(p.circles()) - walker.gap(q.circles()) : p.dog.far - q.dog.far)[0] : null;
  if (!a || !(walker.on || a.dog.here)) { if (palm.on) { palm.on = false; hand.lift(); } return; }
  if (!palm.on) {
    if (a.dog) pack.find((p) => p.dog === a.dog).pup.bones.head.getWorldPosition(spot).lerp(a.dog.place, 0.18); else spot.copy(stride.place).setY(stride.place.y + 1.2);
    const q = spot.project(camera); palm.x = (q.x * 0.5 + 0.5) * innerWidth; palm.y = (0.5 - q.y * 0.5) * innerHeight; palm.on = pet(palm.x, palm.y, 'pad');
    if (!palm.on) return;
  }
  const k = Math.min(innerWidth, innerHeight) * 0.5;
  const x = clamp(palm.x + input.look.x * k, 0, innerWidth), y = clamp(palm.y + input.look.y * k * 1.5, 0, innerHeight);
  // at his edge the hand slides along it, so a stick never loses him
  for (const [u, v] of [[x, y], [x, palm.y], [palm.x, y]]) if (hand.over(u, v)) { palm.x = u; palm.y = v; break; }
  input.look.x = input.look.y = 0;
  if (hand.active) hand.move(palm.x, palm.y); else palm.on = false; // he moved from under it: start again at his head
}

input.onTap = (x, y) => { // a tap on him is a pat
  if (paused || !opening.go || brush.held) return;
  spot.copy(stride.place); spot.y += 1.05; spot.project(camera);
  const px = (spot.x * 0.5 + 0.5) * innerWidth, py = (0.5 - spot.y * 0.5) * innerHeight, size = innerHeight / (camera.position.distanceTo(stride.place) * Math.tan(camera.fov * Math.PI / 360) * 2);
  if (Math.hypot(x - px, y - py) < size * 1.25 && stride.speed < 2.5) call(Math.random() < 0.6 ? 'nicker' : 'snort');
};

// ------------------------------------------------------------------ every frame
let clock = 0, aft = false, wade = 0; // aft: he is asked to go backward
/** The reins: left is his left and right is his right, whichever way the eye happens to look. Pulled straight back, he steps backward, and his rump goes to the side that is asked for. */
function rein(x, y) {
  const lean = Math.atan2(x, y);
  aft = Math.abs(lean) > (aft ? 1.9 : 2.1);
  return aft ? stride.yaw + (Math.PI - Math.abs(lean)) * Math.sign(lean) * 0.45 : stride.yaw - lean * 0.34;
}
function step(dt) {
  clock += dt;
  input.read(dt);
  let speed = 0, course = null;
  if (brush.state === 'kept' && input.using === 'pad') { // the right stick moves the brush over him
    const k = Math.min(innerWidth, innerHeight) * 0.42;
    brush.x = clamp(brush.x + input.look.x * k, 0, innerWidth); brush.y = clamp(brush.y + input.look.y * k * 1.5, 0, innerHeight);
    brush.overUI = false;
    input.look.x = input.look.y = 0;
  }
  if (!opening.go) {
    opening.t += dt;
    if (opening.t > 0.5) { if (!opening.rolled) { sound.play('door'); opening.rolled = true; } barn.doors.set(Math.min(1, (opening.t - 0.5) / 2.6)); }
    if (opening.t > 1.9) { speed = 1.55; course = 0; }
    if (stride.place.z > 9.5) go();
  } else if (reins()) {
    speed = pace(input.size);
    course = rein(input.x, input.y);
    speed = Math.max(speed * (1 - 0.62 * smooth((Math.min(Math.abs(Math.atan2(input.x, input.y)), 2) * 0.67 - 0.5) / 1.6)), 0.9); // no one gallops through a hairpin
    if (aft) speed = eager > 0 || stride.way > 0 && stride.speed > 0.1 ? 0 : 0.55 + 0.4 * input.size; // first he stops
  } else aft = false;
  if (opening.go) {
    will.live(dt);
    const his = own(dt), stand = grooming(dt);
    if (his) [speed, course] = his;
    if (brushingHim() && !reins()) { speed = 0; course = stand; }
    if (!walker.on) {
      if (called() && !input.size) { speed = 0; course = null; } // he waits while she sees to the dog
      if (brush.held) called()?.free();
    }
  }
  const deep = water(stride.place.x + origin.x, stride.place.z + origin.z);
  if (deep > 0) speed = Math.min(speed, Math.max(1.1, 11 * Math.exp(-deep * 3.6))); // water holds his legs back
  stride.drag = deep > 0 ? 0.55 * (0.35 * Math.min(deep, 0.9) + 0.55 * Math.max(0, deep - 0.65)) : 0; // half water's density x the legs and chest in it, over his 450 kg
  if (deep > 0.25 && stride.speed > 0.7 && (wade += stride.speed * dt) > 0.75) { // his chest and forearms push a wave ahead of them
    wade = 0;
    const sin = Math.sin(stride.yaw), cos = Math.cos(stride.yaw), side = Math.random() < 0.5 ? -0.16 : 0.16;
    spot.set(stride.place.x + sin * 0.62 + cos * side, 0, stride.place.z + cos * 0.62 - sin * side);
    pools.drop(spot.x, spot.z, clamp(0.2 + stride.speed * 0.16, 0, 0.9));
    if (stride.speed > 2.2) dust.splash(spot, stride.place.y + deep, stride.speed * 0.9, { x: sin, z: cos });
  }
  path.bold = !walker.on && !will.on;
  if (aft && !walker.on && opening.go) { [speed, course] = path.behind(stride, speed, course); speed = -speed; }
  else { [speed, course] = path.guide(stride, speed, course); speed = stride.leap.pace(speed); }
  leaping(dt);
  mind(dt);
  courting(dt);
  if (!will.on && habits.pace && !called()) { speed = habits.pace; course = null; } // a step on to fresh grass
  habits.update(dt, { effort: clamp((stride.speed - 3) / 9 + will.puff * 0.6, 0, 1), gone: !opening.go });
  stride.update(dt, speed, course);
  barn.fence.update(dt, stride);
  play.update(dt);
  for (const a of pack) a.dog.update(dt);
  down.update(dt);
  for (const a of pack) { a.pup.sway?.update(dt, a.dog.place, a.dog.body.yaw, a.pup.scale, horse.sim.wind); }
  share.time.value = clock;
  const p = stride.place, breeze = 0.95 + 0.35 * Math.sin(clock * 0.31) + 0.2 * Math.sin(clock * 0.83 + 1);
  share.gust.value = breeze;
  horse.sim.wind.set(share.wind.value.x, 0, share.wind.value.y).multiplyScalar(1.5 * breeze);
  horse.sim.carry.copy(stride.velocity);
  horse.sim.update(dt);
  share.horse.value.copy(p);
  share.ahead.value.set(Math.sin(stride.yaw), Math.cos(stride.yaw));
  stride.legs.forEach((l, i) => hooves.array[i].set(l.at.x, l.at.y, l.at.z, l.down ? 1 : 0));
  dust.update(dt);
  herd.update(dt, stride);
  birds.update(dt, camera, clock);
  if (walker.on) {
    herd.layRider(); // Sparky's sides, neck and head as they are now, even before the wild ones are anywhere
    const was = walker.stepped;
    walker.move(dt, input);
    if (Math.floor(walker.stepped / 0.7) > Math.floor(was / 0.7)) grass.press(walker.place.x, walker.place.z, 0.22, 0.5, Math.sin(walker.yaw), Math.cos(walker.yaw));
  }
  brush.update(dt, stride);
  if (hand.active && !petable(petting)) { owner = null; hand.lift(); root.classList.remove('rubbing'); }
}
/** Free look is on her own feet: getting down and mounting again, whichever way the view was picked. */
function stance() {
  const on = eye.view === 'free' && !opening.on;
  if (on === walker.on) return;
  eye.ease();
  hand.lift(); owner = null; palm.on = false; root.classList.remove('rubbing', 'over-him');
  if (brush.held) brush.drop();
  if (on) {
    herd.layRider();
    walker.enter(camera);
    lesson.end(false); stride.graze = 0;
    note(`You're on foot: ${{ touch: 'left thumb to walk', pad: 'left stick to walk', keys: 'WASD to walk, Shift to jog' }[input.using]}`, 3800);
  } else {
    walker.leave(); eye.reset(stride); quiet = 0;
    for (const a of pack) a.dog.free(); // up in the saddle again, and off he goes
    brush.animal = sparky; brush.skin = sparky.skin;
  }
  root.classList.toggle('afoot', on);
}
const seats = pack.map((a) => ({ place: a.dog.place, yaw: 0, speed: 0 }));
const sitter = () => { const i = pack.findIndex((a) => a.dog.here); seats[i].yaw = pack[i].dog.body.yaw; return seats[i]; };
let used = 1;
function frame(dt) {
  stance();
  if (!paused) step(dt); else input.read(dt);
  padHand();
  const looked = Math.abs(input.look.x) + Math.abs(input.look.y);
  if (opening.on) openingEye(dt);
  else if (walker.on) { walker.look(input.look); walker.see(dt, eye, paused ? null : here()); }
  else { eye.frame = framing(dt); eye.update(dt, here() && !brush.held ? sitter() : stride, input.look, input.zoom, input.looking); }
  const p = walker.on ? walker.place : stride.place; // the world is drawn round whoever is looking
  hand.update(paused ? 0 : dt);
  input.look.x = input.look.y = 0; input.zoom = 1;
  lesson.update(dt, stride, looked);
  if (!paused) recenter(p.x, p.z);
  sky.update(paused ? 0 : dt, p.x, p.y, p.z);
  const inside = barn.group.visible && Math.abs(camera.position.x + origin.x) < 6.4 && Math.abs(camera.position.z + origin.z + 10) < 9.6;
  used += ((inside ? 2.9 : 1 + 0.75 * trees.shade(p.x, p.y, p.z, share.sun.value)) - used) * (1 - Math.exp(-dt * 1.8)); // eyes get used to the dark of the barn, and to the shade of trees
  renderer.toneMappingExposure = sky.exposure * 1.22 * used;
  terrain.update(p.x, p.z);
  grass.update(p.x, p.z, camera, dt, stride.place);
  trees.update(p.x, p.z, camera);
  pools.update(p.x, p.z);
  const wx = p.x + origin.x, wz = p.z + origin.z, near1 = pools.close;
  sound.listen(camera);
  sound.update(dt, { pond: near1?.pond ? clamp(1 - (near1.far - near1.pond.r) / 45, 0, 1) : 0, speed: paused ? 0 : stride.speed, effort: clamp((stride.speed - 2) / 10, 0, 1), gust: share.gust.value, woods: woods(wx, wz), indoors: Math.abs(wx) < 6.5 && wz < 0 && wz > -20 ? 1 : 0, gait: paused ? 'stand' : stride.gait });
}
/** Keeps the picture smooth: sharpness gives way first, and a device that still struggles starts lighter next time. */
const pulse = { sum: 0, n: 0, slow: 0, calm: 0, wait: 6, rose: false };
function balance(ms) {
  if (ask.has('dpr') || sharp || paused || $('menu').open || document.hidden || ms > 250) return;
  pulse.sum += ms;
  if (++pulse.n < 45) return;
  const goal = Math.max(1000 / 60, most() ? 1000 / most() : 0), mean = pulse.sum / pulse.n, floor = Math.max(0.62, topRatio * 0.5);
  pulse.sum = pulse.n = 0;
  if (mean > goal * 1.26 && ratio > floor) {
    ratio = Math.max(floor, ratio * clamp(goal / mean, 0.75, 0.93));
    if (pulse.rose) pulse.wait = Math.min(200, pulse.wait * 2); // that was one step too sharp, so the next try comes later
    pulse.calm = 0; pulse.rose = false;
  }
  else if (mean < goal * 1.032 && ratio < topRatio && ++pulse.calm > pulse.wait) { ratio = Math.min(topRatio, ratio * 1.06); pulse.calm = 0; pulse.rose = true; }
  else { if (mean > Math.max(34, goal * 1.26) && ratio <= floor && ++pulse.slow > 5 && tier !== 'low' && !TIERS.includes(chosen)) { saved('fits', TIERS[TIERS.indexOf(tier) - 1]); pulse.slow = -1e9; } }
}
/** A new size wipes the canvas, so it is only ever set right before a picture is drawn; after one, that picture would show as a black flash. */
function resize() {
  const fresh = renderer.getPixelRatio() !== ratio;
  if (fresh) renderer.setPixelRatio(ratio);
  return fresh;
}

window.sparky = { play, down, birds, THREE, renderer, scene, camera, horse, stride, walker, pack, beasts, stance, setView, barn, sky, eye, input, opening, step, frame, origin, trees, grass, path, sound, pools, herd, habits, will, brush, groom, dog, hand, whistle, lesson, get quiet() { return quiet; }, set quiet(v) { quiet = v; }, get ratio() { return ratio; }, tier, gpu, go, draw, traced, quick, get post() { return post; }, setPost: (p) => { post = p; }, frames: 0 };
const still = ask.has('still');
let last = performance.now(), shown = 0, due = 0;
// one full round behind the loading page, so nothing is built while she watches
stride.update(1 / 60, 0);
for (let i = 0; i < 40; i++) horse.sim.update(1 / 60);
frame(1 / 240);
/** The brush and the spray are drawn once out here too, or picking it up would make the first stroke stutter. */
function rehearse(on) {
  const g = brush.model.group;
  hand.group.visible = on; if (on) hand.group.position.copy(camera.getWorldDirection(spot)).multiplyScalar(3).add(camera.position);
  g.visible = brush.fluff.mesh.visible = dust.spray.mesh.visible = on;
  if (on) camera.getWorldDirection(g.position).multiplyScalar(3).add(camera.position);
}
renderer.setAnimationLoop(async () => {
  const now = performance.now(), ms = now - last;
  // no more pictures than were asked for, and on a phone hardly any behind the open settings: that keeps it cool
  const cap = touch && $('menu').open ? 11 : most();
  if (cap && shown > 8 && !wiped) { if (now < due - 2) return; due = Math.max(due + 1000 / cap, now); }
  last = now; wiped = false;
  resize();
  if (!still) frame(shown < 8 ? 1 / 240 : Math.min(ms / 1000, 0.05));
  if (shown < 6) rehearse(true); else if (shown === 6) rehearse(false);
  draw();
  window.sparky.frames = ++shown;
  if (shown === 8) { opening.t = 0; root.classList.add('ready'); document.title = 'Sparky'; setTimeout(keep, 4000); }
  if (shown > 90) balance(ms);
  if (shoot) {
    shoot = false;
    renderer.domElement.toBlob((blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sparky.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
  }
});
