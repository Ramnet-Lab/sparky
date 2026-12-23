/** What every part of the world shares: where the scene sits in the world, time, wind, sun, and the color of the pasture. */
import * as THREE from 'three/webgpu';
import { Fn, float, mix, positionWorld, sin, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';

/** The scene's 0,0 in world meters. It moves in whole steps so long rides stay exact. World = scene + origin. */
export const origin = { x: 0, z: 0 };
const movers = [];
/** Called with (dx, dz) in meters to add to every scene position the part keeps. */
export const onShift = (fn) => movers.push(fn);
export const STEP = 512;
export function recenter(x, z) { // x, z: the horse in scene meters
  if (Math.hypot(x, z) < 1024) return false;
  const dx = -Math.round(x / STEP) * STEP, dz = -Math.round(z / STEP) * STEP;
  origin.x -= dx; origin.z -= dz;
  share.origin.value.set(origin.x, origin.z);
  for (const fn of movers) fn(dx, dz);
  return true;
}

export const share = {
  origin: uniform(new THREE.Vector2()),
  time: uniform(0), // seconds
  wind: uniform(new THREE.Vector2(0.8, 0.6)), // the way it blows, length 1
  gust: uniform(1), // strength: 0 still, 1 a fresh breeze, 2 strong
  horse: uniform(new THREE.Vector3()), // the ground under him, scene meters
  ahead: uniform(new THREE.Vector2(0, 1)), // the way he faces
  dog: uniform(new THREE.Vector3(0, -99, 0)), // the ground under Cuervo, the way he faces, and how far down in the grass he is, 0 to 1
  dogAhead: uniform(new THREE.Vector2(0, 1)),
  dogDown: uniform(0),
  sun: uniform(new THREE.Vector3(0.81, 0.30, 0.50).normalize()), // toward the sun
  sunlight: uniform(new THREE.Color(1.0, 0.80, 0.54)),
};
/** World meters of the point being shaded (or of a scene position). */
export const worldXZ = (p = positionWorld) => p.xz.add(share.origin);

/** Smooth noise, about -1 to 1, one feature per unit, repeating every 64 units. Drawn once into a picture, so blades and leaves can read it cheaply. */
const noisePicture = (() => {
  const N = 512, P = 64, data = new Uint16Array(N * N * 4), half = THREE.DataUtils.toHalfFloat;
  const hash = (i, j, k) => { let h = Math.imul(i & 63, 374761393) ^ Math.imul(j & 63, 668265263) ^ Math.imul(k + 1, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) & 7; };
  const slope = (h, x, y) => { const u = h < 4 ? x : y, v = 2 * (h < 4 ? y : x); return (h & 1 ? -u : u) + (h & 2 ? -v : v); };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = (x * P) / N, Y = (y * P) / N, i = Math.floor(X), j = Math.floor(Y), u = X - i, v = Y - j, a = fade(u), b = fade(v), o = (y * N + x) * 4;
    for (let k = 0; k < 2; k++) {
      const n = (1 - b) * ((1 - a) * slope(hash(i, j, k), u, v) + a * slope(hash(i + 1, j, k), u - 1, v)) + b * ((1 - a) * slope(hash(i, j + 1, k), u, v - 1) + a * slope(hash(i + 1, j + 1, k), u - 1, v - 1));
      data[o + k] = half(n * 0.6616);
    }
    data[o + 3] = half(1);
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
})();
export const ripple = (p) => texture(noisePicture, p.add(0.0625).div(64)).level(0).r;

/** Gusts rolling across the land, 0 to about 1.6. Grass and trees both use it, so one gust passes through everything. */
export const gustAt = Fn(([xz]) => {
  const along = xz.sub(share.wind.mul(share.time.mul(5.5)));
  const wide = ripple(along.div(34)), fine = ripple(along.div(9).add(share.time.mul(0.12))); // the small eddies drift across the big ones
  return smoothstep(-0.55, 0.75, wide.mul(0.75).add(fine.mul(0.4))).mul(1.15).add(0.2).add(sin(share.time.mul(1.7).add(xz.x.mul(0.3))).mul(0.05)).mul(share.gust);
});

/** Linear color of the pasture seen from far enough that blades blend. The ground uses it, and grass tips are tinted by it. */
export const pasture = Fn(([xz]) => {
  const broad = ripple(xz.div(95)).mul(0.6).add(ripple(xz.div(23)).mul(0.4)).mul(0.5).add(0.5);
  const green = vec3(0.105, 0.150, 0.030), gold = vec3(0.300, 0.235, 0.072);
  return mix(green, gold, smoothstep(0.25, 0.85, broad)).mul(ripple(xz.div(4.3)).mul(0.12).add(1));
});
export { float, vec2 };
