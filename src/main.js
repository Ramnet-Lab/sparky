// Sparky: he walks out of the barn, and then the pasture is his. ?still=hold&w=..  and ?quality= are for checks.
import * as THREE from 'three/webgpu';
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
import { Brush } from './game/brush.js';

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
const quick = gpu ? await measure(renderer) : Infinity;
const guess = touch ? (quick < 3.5 && Math.min(screen.width, screen.height) >= 700 ? 'medium' : 'low') : quick < 1.7 ? 'high' : quick < 7 || !gpu ? 'medium' : 'low';
const chosen = ask.get('quality') ?? saved('quality');
const tier = TIERS.includes(chosen) ? chosen : TIERS.includes(saved('fits')) ? saved('fits') : guess;
const HORSE = { low: { shells: 4, strands: 0.6, coatHairs: 70000 }, medium: { shells: 6, strands: 1, coatHairs: 200000 }, high: { shells: 8, strands: 1, coatHairs: 420000 } }[tier];
const SHARP = { low: 1.5, medium: 1.5, high: 2 }[tier];
let ratio = ask.has('dpr') ? +ask.get('dpr') : Math.min(devicePixelRatio, SHARP);
const topRatio = ratio;
renderer.setPixelRatio(ratio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
$('view').append(renderer.domElement);
renderer.domElement.setAttribute('role', 'img');
renderer.domElement.setAttribute('aria-label', 'Sparky, a palomino horse, in a Texas pasture');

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
const [horse, gaits, barn, , , , index] = await Promise.all([
  loadSparky(HORSE),
  fetch(`${import.meta.env.BASE_URL}models/gaits.json`).then((r) => r.json()),
  makeBarn({ quality: tier }),
  sky.ready(), terrain.ready(START.x, START.z), trees.load(),
  fetch(`${import.meta.env.BASE_URL}models/trace.bin`).then((r) => r.arrayBuffer()).then((b) => new Uint32Array(b)),
]);
scene.add(barn.group, horse.root);
for (const m of Object.values(horse.meshes)) if ('reflectivity' in m.material && !m.material.isMeshStandardMaterial) m.material.reflectivity = 0;
for (const m of horse.fur) m.material.reflectivity = 0;
coatUniforms.fill.value = 2.1;
camera.layers.enable(UNSEEN);
for (const m of [horse.meshes.coatHairs, ...horse.fur]) m.layers.set(UNSEEN);
const stride = new Stride(horse, gaits, ground), sound = new Sound(), dust = new Dust(scene), path = new Path(barn.blockers, trees);
stride.put(START.x, START.z, 0);
onShift((dx, dz) => { stride.shift(dx, dz); horse.sim.origin.x += dx; horse.sim.origin.z += dz; });
const input = new Input(renderer.domElement, $('stick')), eye = new Eye(camera, ground), lesson = new Lesson(input);
eye.blocked = (x, z, h, far) => path.clear(x, z, h, far);
onShift((dx, dz) => eye.shift(dx, dz));
sound.load();
const herd = new Herd({ scene, horse, gaits, index, ground, trees, quality: tier });
herd.onCall = (far, pan) => sound.play('whinny', { far, pan, rate: 0.9 + Math.random() * 0.22 });
herd.onHooves = (far, speed) => sound.herd?.(far, speed);
const habits = new Habits({ stride, face: horse.face, sound, sip: (x, z) => pools.drop(x, z, 0.35) });
const will = new Will({ stride, habits, herd, clear: (x, z, h, far) => path.clear(x, z, h, far) });
const brush = new Brush({ scene, camera, horse, index, button: $('brush'), quality: tier });
brush.onStroke = (b) => { habits.stroke(b); sound.brush?.(clamp(b.speed / 1.2, 0.15, 1)); };

stride.onHoof = (leg) => {
  const wx = leg.at.x + origin.x, wz = leg.at.z + origin.z, depth = water(wx, wz), pan = clamp(Math.sin(eye.yaw - stride.yaw) * 0.25, -1, 1);
  if (depth > 0.01) {
    pools.drop(leg.at.x, leg.at.z, clamp(0.3 + stride.speed * 0.25, 0, 1.2));
    sound.hoof({ surface: 'water', depth, strength: clamp(0.3 + stride.speed * 0.1, 0, 1), speed: stride.speed, fore: !leg.k, pan });
    dust.splash(leg.at, leg.at.y + depth, stride.speed, { x: Math.sin(stride.yaw), z: Math.cos(stride.yaw) });
    return;
  }
  const dirt = bare(wx, wz) > 0.5 || (Math.abs(wx) < 6.5 && wz < 0 && wz > -20);
  sound.hoof({ surface: dirt ? 'dirt' : 'grass', strength: clamp(0.25 + stride.speed * 0.065, 0, 1), speed: stride.speed, fore: !leg.k, pan });
  if (damp(wx, wz) < 0.05 && stride.speed > (dirt ? 1 : 5)) dust.kick(leg.at, stride.speed, dirt ? 1 : 0, { x: Math.sin(stride.yaw), z: Math.cos(stride.yaw) });
};

// ------------------------------------------------------------------ light and lens
let post = makePost(renderer, scene, camera, tier);
const traced = gpu && tier === 'high' && ask.get('rays') !== '0'
  ? new Traced({ renderer, scene, camera, horse, sky, sun: sky.sun, barn: barn.group, index }) : null;
const hairs = horse.meshes.coatHairs.geometry.instanceCount;
function draw() {
  const near = camera.position.distanceTo(share.horse.value) - 1.2; // from farther off fewer single hairs can be told apart
  horse.meshes.coatHairs.geometry.instanceCount = Math.round(hairs * clamp(2.2 / Math.max(near, 0.1), 0.18, 1));
  traced?.update(); post.render(); traced?.after(post.depth); }
function fit() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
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
  quiet = 0;
  if (auto) { will.start(); note('He goes where he likes. Ride any time.', 4200); }
  setTimeout(() => { if (!auto && !brush.held) lesson.start(!saved('rode')); }, 350);
}
function toBarn() {
  if (origin.x || origin.z) return location.reload(); // he may be miles out
  stride.put(START.x, START.z, 0);
  horse.sim.reset = true;
  barn.doors.set(0);
  Object.assign(opening, { t: 0, on: true, go: false });
  input.enabled = false;
  root.classList.remove('riding');
}

// ------------------------------------------------------------------ what he does when left alone, and when called
const idle = { t: 0, next: 7, until: 0, look: 0, lookFor: 0 };
function mind(dt) { // standing while she watches: he helps himself to grass, or to the water in front of him
  if (will.on || brush.held) return;
  if (stride.speed > 0.2 || input.size) { Object.assign(idle, { t: 0, next: 7, until: 0 }); stride.graze = 0; habits.set('none'); habits.wet = false; if (idle.lookFor <= 0) stride.glance = 0; }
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
      if (idle.pool) habits.sup(dt, idle.pool.y, wetAt); else if (habits.act === 'graze') stride.graze = habits.phase === 'chew' && habits.chews % 2 ? 0.7 : 1;
      if (idle.t > idle.until) { stride.graze = 0; habits.set('none'); habits.wet = false; idle.until = 0; idle.next = idle.t + 8 + Math.random() * 10; idle.look = (Math.random() - 0.5) * 1.2; idle.lookFor = 3; }
    }
  }
  if (idle.lookFor > 0) { idle.lookFor -= dt; stride.glance = idle.look; } else if (stride.speed < 0.2) stride.glance = 0;
}
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function call(kind = 'nicker') { // he lifts his head and looks round at you
  Object.assign(idle, { t: 0, next: 9, until: 0, look: clamp(near(eye.yaw - stride.yaw) * 0.8, -1, 1), lookFor: 2.6 });
  if (!will.on) { stride.graze = 0; habits.set('none'); }
  habits.say(kind);
  if (kind === 'whinny') herd.answer();
}

// ------------------------------------------------------------------ automatic: he goes his own way until someone takes the reins
const HANDS_OFF = 30; // seconds without a touch before he is his own horse again
let auto = saved('auto') === '1', quiet = 0;
function setAuto(on) {
  auto = on; saved('auto', on ? '1' : null); quiet = 0;
  root.classList.toggle('auto', on); $('auto-button').setAttribute('aria-pressed', on);
  if (on) { if (opening.go && !brush.held) { lesson.end(false); will.start(); } note('Automatic: he goes where he likes', 2600); } else { will.stop(); note('Automatic off', 1700); }
  picks();
}
const touched = () => { quiet = 0; };
for (const n of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup']) addEventListener(n, touched, { passive: true, capture: true });
function own(dt) { // returns [speed, course] while he is on his own, or null
  if (input.size || input.looking || brush.held || paused || $('menu').open || lesson.all && lesson.step !== null) quiet = 0; else quiet += dt;
  if (input.size && will.on) { will.stop(); note(`You're riding. Hands off for ${HANDS_OFF} seconds and he goes on by himself.`, 3600); }
  if (brush.held) will.stop();
  if (auto && !will.on && quiet > HANDS_OFF) { will.start(); lesson.end(false); note('Off he goes', 1700); }
  return will.on ? will.update(dt) : null;
}

// ------------------------------------------------------------------ the brush: he loves it, and his rump most of all
const groom = { t: 0, next: 14, rump: 0, from: 0 };
function grooming(dt) { // returns the way he wants to stand, or null
  if (!brush.held) { if (groom.t) { groom.t = groom.rump = 0; stride.graze = 0; stride.glance = 0; } return null; }
  if (!groom.t) { groom.next = 9 + Math.random() * 6; habits.set('none'); lesson.end(false); }
  groom.t += dt;
  const to = Math.atan2(camera.position.x - stride.place.x, camera.position.z - stride.place.z), off = near(to - stride.yaw);
  if (groom.rump > 0) {
    groom.rump -= dt;
    if (groom.rump <= 0) groom.next = groom.t + 14 + Math.random() * 12;
    stride.graze = 0.12 * habits.joy; stride.glance = 0.45 * Math.sign(off); // looking back at you: well?
    return groom.course;
  }
  stride.graze = 0.3 * habits.joy; stride.glance = clamp(off * 0.25, -0.35, 0.35);
  if (groom.t > groom.next) {
    if (Math.abs(off) > 2.2) { groom.next = groom.t + 10; return null; } // she is already behind him
    groom.course = to + Math.PI + 0.5 * Math.sign(off || 1); groom.rump = 24;
    habits.say(Math.random() < 0.5 ? 'nicker' : 'snort');
    if (!saved('rump')) { saved('rump', '1'); note('He wants his butt brushed', 3200); }
  }
  return null;
}
/** Where the eye goes by itself: close to his face while he eats or drinks, and beside him for brushing. */
function framing(dt) {
  const back = camera.aspect < 1 ? 3.15 * clamp(0.72 / camera.aspect, 1, 1.5) : 3.15; // a narrow window needs room for his head and his rump
  if (brush.held) return groom.t < 1.6 ? { yaw: groom.side ??= stride.yaw + (Math.sin(eye.yaw - stride.yaw) < 0 ? -1 : 1) * 1.45, world: true, now: true, pitch: 0.1, far: back, up: 1.02, ahead: camera.aspect < 1 ? 0.26 : 0.02, fov: 44, follow: 0 } : { pitch: 0.1, far: back, up: 1.02, ahead: camera.aspect < 1 ? 0.26 : 0.02, fov: 44, follow: 0 };
  groom.side = undefined;
  if (eye.view === 'back' || eye.view === 'free' && !will.on || paused) return null;
  const busy = habits.act !== 'none' && stride.speed < 0.2;
  if (busy) shotSide ??= Math.sin(Math.atan2(share.sun.value.x, share.sun.value.z) - stride.yaw) < 0 ? -1 : 1; // the side the sun is on
  else shotSide = null;
  if (busy) return { yaw: shotSide * 0.95, pitch: 0.06, far: 2.5, up: lerp(1.42, 0.42, stride.bow.a), ahead: lerp(0.95, 1.12, stride.bow.a), fov: 36, follow: 0 };
  if (will.on && will.doing === 'visit' && stride.speed < 0.4) return { yaw: Math.PI - 0.5, pitch: 0.12, far: 6, up: 1.5, ahead: 0.9, fov: 38, follow: 0 };
  return null;
}
let shotSide = null;

// ------------------------------------------------------------------ buttons, keys, settings
let noteTimer = 0;
const note = (text, ms = 1700) => { $('note').textContent = text; $('note').classList.add('on'); clearTimeout(noteTimer); noteTimer = setTimeout(() => $('note').classList.remove('on'), ms); };
function setView(v, tell = true) { eye.set(v); picks(); if (tell) note(VIEWS[v].name); }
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
  pick('pick-lead', [[false, 'You ride'], [true, 'Automatic']], auto, setAuto);
  pick('pick-view', Object.entries(VIEWS).map(([k, v]) => [k, v.name]), eye.view, (v) => setView(v, false));
  pick('pick-hour', Object.keys(HOURS).map((k) => [k, k]), hour, (h) => { hour = h; saved('hour', h); sky.setHour(HOURS[h]); picks(); });
  pick('pick-quality', [['auto', 'Automatic'], ['low', 'Light'], ['medium', 'Fine'], ['high', 'Finest']], TIERS.includes(chosen) ? chosen : 'auto', (v) => { saved('quality', v === 'auto' ? null : v); saved('fits', null); location.reload(); });
  $('tier').textContent = { low: 'Showing Light.', medium: 'Showing Fine.', high: 'Showing Finest.' }[tier];
}
picks();
$('view-button').onclick = nextView;
$('sound-button').onclick = () => { mute(!sound.muted); note(sound.muted ? 'Sound off' : 'Sound on'); };
const settings = () => { picks(); $('menu').showModal(); input.away = true; };
$('menu').addEventListener('close', () => { input.away = false; });
$('menu-button').onclick = settings;
$('auto-button').onclick = () => setAuto(!auto);
root.classList.toggle('auto', auto); $('auto-button').setAttribute('aria-pressed', auto);
$('close').onclick = () => $('menu').close();
$('menu').onclick = (e) => { if (e.target === $('menu') && e.clientX < $('menu').getBoundingClientRect().left) $('menu').close(); };
$('photo').onclick = () => photo(true);
$('photo-done').onclick = () => photo(false);
$('photo-save').onclick = () => { shoot = true; };
$('teach').onclick = () => { $('menu').close(); lesson.start(); };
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
  return false;
};
input.onUse = (kind) => root.classList.toggle('pad-in-hand', kind === 'pad');
input.onKey = (e) => {
  const { code } = e;
  if (code === 'Escape' && paused) photo(false);
  else if ($('menu').open) { if (code === 'KeyC') return; }
  else if (code === 'Escape' && opening.go) { e.preventDefault?.(); settings(); } // or the same press would close it again
  else if (code === 'KeyC') nextView();
  else if (code === 'KeyM') $('sound-button').click();
  else if (code === 'KeyP') photo(!paused);
  else if (code === 'KeyQ') call('whinny');
  else if (code === 'KeyR') setAuto(!auto);
  else if (code === 'KeyB') $('brush').click();
  else if (code === 'Pat' && opening.go && !paused && !brush.held && stride.speed < 2.5) call(Math.random() < 0.6 ? 'nicker' : 'snort');
};
input.onTap = (x, y) => { // a tap on him is a pat
  if (paused || !opening.go || brush.held) return;
  spot.copy(stride.place); spot.y += 1.05; spot.project(camera);
  const px = (spot.x * 0.5 + 0.5) * innerWidth, py = (0.5 - spot.y * 0.5) * innerHeight, size = innerHeight / (camera.position.distanceTo(stride.place) * Math.tan(camera.fov * Math.PI / 360) * 2);
  if (Math.hypot(x - px, y - py) < size * 1.25 && stride.speed < 2.5) call(Math.random() < 0.6 ? 'nicker' : 'snort');
};

// ------------------------------------------------------------------ every frame
let clock = 0, about = null, wade = 0;
/** The reins: left is his left and right is his right, whichever way the eye happens to look. Pulled back, he turns round and goes the other way. */
function rein(x, y) {
  const lean = Math.atan2(x, y);
  if (Math.abs(lean) > (about === null ? 2.3 : 1.9)) return (about ??= stride.yaw - (x < 0 ? -1 : 1) * (Math.PI - 0.1));
  about = null;
  return stride.yaw - lean * 0.34;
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
  } else if (input.size) {
    speed = pace(input.size);
    course = rein(input.x, input.y);
    speed = Math.max(speed * (1 - 0.62 * smooth((Math.min(Math.abs(Math.atan2(input.x, input.y)), 2) * 0.67 - 0.5) / 1.6)), 0.9); // no one gallops through a hairpin
  } else about = null;
  if (opening.go) {
    will.live(dt);
    const his = own(dt), stand = grooming(dt);
    if (his) [speed, course] = his;
    if (brush.held && !input.size) { speed = 0; course = stand; }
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
  [speed, course] = path.guide(stride, speed, course);
  mind(dt);
  habits.update(dt, { effort: clamp((stride.speed - 3) / 9 + will.puff * 0.6, 0, 1), gone: !opening.go });
  stride.update(dt, speed, course);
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
  brush.update(dt, stride);
}
let used = 1;
function frame(dt) {
  if (!paused) step(dt); else input.read(dt);
  const p = stride.place, looked = Math.abs(input.look.x) + Math.abs(input.look.y);
  if (opening.on) openingEye(dt); else { eye.frame = framing(dt); eye.update(dt, stride, input.look, input.zoom, input.looking); }
  input.look.x = input.look.y = 0; input.zoom = 1;
  lesson.update(dt, stride, looked);
  if (!paused && recenter(p.x, p.z)) { camera.position.x = eye.camera.position.x; }
  sky.update(paused ? 0 : dt, p.x, p.y, p.z);
  const inside = barn.group.visible && Math.abs(camera.position.x + origin.x) < 6.4 && Math.abs(camera.position.z + origin.z + 10) < 9.6;
  used += ((inside ? 2.9 : 1) - used) * (1 - Math.exp(-dt * 1.8)); // eyes get used to the dark of the barn
  renderer.toneMappingExposure = sky.exposure * 1.22 * used;
  terrain.update(p.x, p.z);
  grass.update(p.x, p.z, camera, dt);
  trees.update(p.x, p.z, camera);
  pools.update(p.x, p.z);
  const wx = p.x + origin.x, wz = p.z + origin.z, near1 = pools.close;
  sound.update(dt, { pond: near1?.pond ? clamp(1 - (near1.far - near1.pond.r) / 45, 0, 1) : 0, speed: paused ? 0 : stride.speed, effort: clamp((stride.speed - 2) / 10, 0, 1), gust: share.gust.value, woods: woods(wx, wz), indoors: Math.abs(wx) < 6.5 && wz < 0 && wz > -20 ? 1 : 0, gait: paused ? 'stand' : stride.gait });
}
/** Keeps the picture smooth: sharpness gives way first, and a device that still struggles starts lighter next time. */
const pulse = { sum: 0, n: 0, slow: 0 };
function balance(ms) {
  if (ask.has('dpr') || paused || document.hidden || ms > 250) return;
  pulse.sum += ms;
  if (++pulse.n < 45) return;
  const mean = pulse.sum / pulse.n, floor = Math.max(0.62, topRatio * 0.5);
  pulse.sum = pulse.n = 0;
  if (mean > 21 && ratio > floor) ratio = Math.max(floor, ratio * clamp(17 / mean, 0.75, 0.93));
  else if (mean < 17.2 && ratio < topRatio && ++pulse.calm > 6) { ratio = Math.min(topRatio, ratio * 1.06); pulse.calm = 0; }
  else { if (mean > 34 && ratio <= floor && ++pulse.slow > 5 && tier !== 'low' && !TIERS.includes(chosen)) { saved('fits', TIERS[TIERS.indexOf(tier) - 1]); pulse.slow = -1e9; } return; }
  renderer.setPixelRatio(ratio);
}
pulse.calm = 0;

window.sparky = { THREE, renderer, scene, camera, horse, stride, barn, sky, eye, input, opening, step, frame, origin, trees, path, sound, pools, herd, habits, will, brush, setAuto, lesson, get quiet() { return quiet; }, set quiet(v) { quiet = v; }, get ratio() { return ratio; }, tier, gpu, go, draw, traced, quick, get post() { return post; }, setPost: (p) => { post = p; }, frames: 0 };
const still = ask.has('still');
let last = performance.now(), shown = 0;
// one full round behind the loading page, so nothing is built while she watches
stride.update(1 / 60, 0);
for (let i = 0; i < 40; i++) horse.sim.update(1 / 60);
frame(1 / 240);
/** The brush and the spray are drawn once out here too, or picking it up would make the first stroke stutter. */
function rehearse(on) {
  const g = brush.model.group;
  g.visible = brush.fluff.mesh.visible = dust.spray.mesh.visible = on;
  if (on) camera.getWorldDirection(g.position).multiplyScalar(3).add(camera.position);
}
renderer.setAnimationLoop(async () => {
  const now = performance.now(), ms = now - last;
  last = now;
  if (!still) frame(shown < 8 ? 1 / 240 : Math.min(ms / 1000, 0.05));
  if (shown < 6) rehearse(true); else if (shown === 6) rehearse(false);
  draw();
  window.sparky.frames = ++shown;
  if (shown === 8) { opening.t = 0; root.classList.add('ready'); document.title = 'Sparky'; }
  if (shown > 90) balance(ms);
  if (shoot) {
    shoot = false;
    renderer.domElement.toBlob((blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sparky.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
  }
});
