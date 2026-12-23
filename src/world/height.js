/** The shape of the land. Plain arithmetic, so the page, the workers and his hooves all agree on every point. World meters, y up. */
const SEED = 4177;
const pick = (i, j) => { let h = Math.imul(i ^ SEED, 374761393) + Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Repeatable random number from 0 to 1 for a whole-numbered cell. */
export const random = (i, j, k = 0) => pick(i + k * 7919, j - k * 104729);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Gradient noise, about -1 to 1, with no creases in its slope. */
export function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j;
  const f = u * u * u * (u * (u * 6 - 15) + 10), g = v * v * v * (v * (v * 6 - 15) + 10);
  const dot = (a, b, p, q) => { const t = pick(a, b) * 6.283185307; return Math.cos(t) * p + Math.sin(t) * q; };
  const a = dot(i, j, u, v), b = dot(i + 1, j, u - 1, v), c = dot(i, j + 1, u, v - 1), d = dot(i + 1, j + 1, u - 1, v - 1);
  return 1.5 * (a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g);
}

/** Height of the ground. Level around the barn at 0,0, rolling pasture beyond it, long high ridges further out. No slope is too steep to ride. */
export function height(x, z) {
  const far = Math.hypot(x, z - 10), open = smooth(24, 170, far);
  if (!open) return 0;
  const hills = 15 * noise(x / 420 + 3.1, z / 420 - 1.7) + 4.2 * noise(x / 130 - 8.3, z / 130 + 5.9) + 0.5 * noise(x / 31, z / 31) + 0.07 * noise(x / 6.3, z / 6.3);
  const lift = smooth(900, 4200, far), r = 1 - Math.abs(noise(x / 2600 + 11.7, z / 2600 + 4.4));
  return open * hills + lift * (330 * r * r - 70);
}

/** Up direction of the ground, as [x, y, z]. */
export function normal(x, z, e = 0.5) {
  const dx = height(x + e, z) - height(x - e, z), dz = height(x, z + e) - height(x, z - e), n = Math.hypot(dx, 2 * e, dz);
  return [-dx / n, (2 * e) / n, -dz / n];
}

/** How bare the soil is, 0 to 1: the barn yard and the worn track leading out of it. */
export function bare(x, z) {
  if (Math.abs(x) < 6.9 && z < 0.6 && z > -20.4) return 1; // the barn's own floor
  const yard = 1 - smooth(5, 13, Math.hypot(x * 0.9, z - 5) + 2 * noise(x / 4, z / 4));
  const bend = 9 * Math.sin(z / 55) * smooth(20, 90, z), track = z > 0 ? (1 - smooth(0.9, 2.3, Math.abs(x - bend) + 0.5 * noise(x / 3, z / 3))) * (1 - smooth(170, 260, z)) : 0;
  return Math.max(yard, track * 0.85);
}

/** How thickly trees grow, 0 to 1. Open pasture with groves; always clear around the barn and along the track. */
export function woods(x, z) {
  const clear = smooth(30, 60, Math.hypot(x, z - 10)) * smooth(9, 22, Math.abs(x - 9 * Math.sin(z / 55)) + (z > 0 && z < 260 ? 0 : 99));
  return clear * smooth(0.08, 0.62, noise(x / 210 + 21.3, z / 210 - 13.1) + 0.45 * noise(x / 60, z / 60));
}
