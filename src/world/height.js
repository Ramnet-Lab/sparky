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

/** The land before any pond was dug. Level around the barn at 0,0, rolling pasture beyond it, long high ridges further out. No slope is too steep to ride. */
function land(x, z) {
  const far = Math.hypot(x, z - 10), open = smooth(24, 170, far);
  if (!open) return 0;
  const hills = 15 * noise(x / 420 + 3.1, z / 420 - 1.7) + 4.2 * noise(x / 130 - 8.3, z / 130 + 5.9) + 0.5 * noise(x / 31, z / 31) + 0.07 * noise(x / 6.3, z / 6.3);
  const lift = smooth(900, 4200, far), r = 1 - Math.abs(noise(x / 2600 + 11.7, z / 2600 + 4.4));
  return open * hills + lift * (330 * r * r - 70);
}

// ---- ponds: one square of land in two holds one, wherever the ground lies level enough to keep water
const FIELD = 330, REACH = 2.3; // meters across one square, and how far the banks run, in pond widths
const ponds = new Map();
const wobble = (p, a) => p.r * (1 + 0.24 * noise(Math.cos(a) * 0.9 + p.k, Math.sin(a) * 0.9 - p.k) + 0.09 * noise(Math.cos(a) * 2.7 - p.k, Math.sin(a) * 2.7));
/** How far out from the middle of a pond a point lies: 0 the middle, 1 the water's edge. */
export const shore = (p, x, z) => { const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); return d < 0.01 ? 0 : d / wobble(p, Math.atan2(dx, dz)); };
/** The water's edge in a direction from the middle, as [x, z]. */
export const edge = (p, a, out = 1) => { const d = wobble(p, a) * out; return [p.x + Math.sin(a) * d, p.z + Math.cos(a) * d]; };
function dig(i, j) {
  if (random(i, j, 11) > 0.72) return null;
  const r = 9 + 11 * random(i, j, 12) ** 1.5, m = r * REACH * 1.35;
  let best = null, least = 0.15 * r + 0.7; // more fall than this across the banks and it would not hold water
  for (let n = 0; n < 14; n++) { // water gathers in the levelest hollow of the square
    const p = { x: i * FIELD + m + (FIELD - 2 * m) * random(i, j, 20 + n), z: j * FIELD + m + (FIELD - 2 * m) * random(i, j, 40 + n), r, k: 100 * random(i, j, 15), deep: 0.62 + 0.2 * random(i, j, 16), y: 0 };
    if (Math.hypot(p.x, p.z) < 95 || (p.z > -30 && p.z < 290 && Math.abs(p.x) < 14 + m)) continue; // not on the yard or the track
    let lo = Infinity, hi = -Infinity;
    for (let a = 0; a < 16 && hi - lo < least; a++) for (const s of [1.1, 1.6, REACH]) { const y = land(...edge(p, a * Math.PI / 8, s)); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    if (hi - lo >= least) continue;
    least = hi - lo; best = p;
  }
  if (!best) return null;
  best.y = Infinity;
  for (let a = 0; a < 48; a++) for (const s of [1.02, 1.3, 1.6, 2, REACH]) best.y = Math.min(best.y, land(...edge(best, a * Math.PI / 24, s)) - 0.16);
  return best;
}
/** The pond whose banks reach this point, or null: { x, z, r, y: water level, deep }. */
export function pond(x, z) {
  const i = Math.floor(x / FIELD), j = Math.floor(z / FIELD), id = i * 100003 + j;
  let p = ponds.get(id);
  if (p === undefined) { if (ponds.size > 4000) ponds.clear(); ponds.set(id, (p = dig(i, j))); }
  if (!p) return null;
  const dx = x - p.x, dz = z - p.z, m = p.r * REACH * 1.35;
  return dx * dx + dz * dz < m * m ? p : null;
}
/** Every pond within some meters of a point, nearest first. */
export function pondsNear(x, z, far) {
  const out = [];
  for (let i = Math.floor((x - far) / FIELD); i <= Math.floor((x + far) / FIELD); i++) for (let j = Math.floor((z - far) / FIELD); j <= Math.floor((z + far) / FIELD); j++) {
    pond((i + 0.5) * FIELD, (j + 0.5) * FIELD);
    const p = ponds.get(i * 100003 + j);
    if (p && Math.hypot(p.x - x, p.z - z) < far) out.push(p);
  }
  return out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
}
/** How deep the water stands here, meters; below 0 is dry. */
export function water(x, z) { const p = pond(x, z); return p && shore(p, x, z) < 1.2 ? p.y - height(x, z) : -1; }

/** Height of the ground, ponds and all. */
export function height(x, z) {
  const y = land(x, z), p = pond(x, z);
  if (!p) return y;
  const s = shore(p, x, z);
  if (s >= REACH) return y;
  const bed = s < 1 ? p.y - p.deep * (1 - s * s) : p.y + p.r * 0.075 * (s - 1); // shelving gently in, so he can wade
  return bed + (y - bed) * smooth(1.1, REACH, s) + 0.025 * noise(x / 1.7, z / 1.7) * smooth(1.05, 1.6, s);
}

/** Wet ground at the water's edge, 0 to 1. */
export function damp(x, z) {
  const p = pond(x, z);
  return p ? 1 - smooth(1.03, 1.2, shore(p, x, z) + 0.05 * noise(x / 2.1, z / 2.1)) : 0;
}

/** Up direction of the ground, as [x, y, z]. */
export function normal(x, z, e = 0.5) {
  const dx = height(x + e, z) - height(x - e, z), dz = height(x, z + e) - height(x, z - e), n = Math.hypot(dx, 2 * e, dz);
  return [-dx / n, (2 * e) / n, -dz / n];
}

/** How bare the soil is, 0 to 1: the barn yard and the worn track leading out of it. */
export function bare(x, z) {
  if (Math.abs(x) < 6.9 && z < 0.6 && z > -20.4) return 1; // the barn's own floor
  const p = pond(x, z), mud = p ? 1 - smooth(1.04, 1.22, shore(p, x, z) + 0.07 * noise(x / 2.6, z / 2.6) + 0.04 * noise(x / 0.9, z / 0.9)) : 0; // trodden bare where the stock comes to drink
  const yard = 1 - smooth(5, 13, Math.hypot(x * 0.9, z - 5) + 2 * noise(x / 4, z / 4));
  const bend = 9 * Math.sin(z / 55) * smooth(20, 90, z), track = z > 0 ? (1 - smooth(0.9, 2.3, Math.abs(x - bend) + 0.5 * noise(x / 3, z / 3))) * (1 - smooth(170, 260, z)) : 0;
  return Math.max(yard, track * 0.85, mud);
}

/** How thickly trees grow, 0 to 1. Open pasture with groves; always clear around the barn and along the track. */
export function woods(x, z) {
  const clear = smooth(30, 60, Math.hypot(x, z - 10)) * smooth(9, 22, Math.abs(x - 9 * Math.sin(z / 55)) + (z > 0 && z < 260 ? 0 : 99));
  const p = pond(x, z), open = p ? smooth(1.3, 1.9, shore(p, x, z)) : 1;
  return clear * open * smooth(0.08, 0.62, noise(x / 210 + 21.3, z / 210 - 13.1) + 0.45 * noise(x / 60, z / 60));
}
