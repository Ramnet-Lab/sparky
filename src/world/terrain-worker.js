/** Builds ground tiles away from the page's thread, so riding never stutters. */
import { bare, damp, height, pond, random, woods } from './height.js';

// Only the yard, the track and the ponds are ever bare, so most of the world can skip the work. Above 1 the soil is wet as well.
const soilAt = (x, z, s) => {
  if (pond(x, z)) return bare(x, z) + damp(x, z);
  if (z < -25 - s || z > 265 + s || Math.abs(x) > 25 + s) return 0;
  if (s <= 1) return bare(x, z);
  // wide spacing would alias the thin track, so average over the cell
  let v = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) v += bare(x + (i * s) / 3, z + (j * s) / 3);
  return v / 9;
};

let H = new Float32Array(0);

function tile({ x, z, size, n, buffers }) {
  const h = size / n, w = n + 5, row = n + 1, total = row * row + 4 * row;
  if (H.length !== w * w) H = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) H[j * w + i] = height(x + (i - 2) * h, z + (j - 2) * h);
  const b = buffers ?? { position: new Float32Array(total * 3), normal: new Float32Array(total * 3), morph: new Float32Array(total * 4), soil: new Float32Array(total * 2), wood: new Float32Array(total) };
  const { position: P, normal: N, morph: M, soil: S, wood: W } = b;
  const at = (i, j) => H[(j + 2) * w + i + 2];
  let lo = 1e9, hi = -1e9;
  // normal at a grid point, measured over `s` grid steps
  const nx = new Float32Array(row * row), nz = new Float32Array(row * row), so = new Float32Array(row * row);
  for (let j = 0; j <= n; j += 2) for (let i = 0; i <= n; i += 2) {
    const k = j * row + i, dx = at(i + 2, j) - at(i - 2, j), dz = at(i, j + 2) - at(i, j - 2), l = Math.hypot(dx, 4 * h, dz);
    nx[k] = -dx / l; nz[k] = -dz / l;
    so[k] = soilAt(x + i * h, z + j * h, 2 * h);
  }
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const k = j * row + i, y = at(i, j), dx = at(i + 1, j) - at(i - 1, j), dz = at(i, j + 1) - at(i, j - 1), l = Math.hypot(dx, 2 * h, dz);
    // the two points of the coarser grid this one sits between, along the same diagonal the triangles use
    const oi = i & 1, oj = j & 1, a = (j - oj) * row + i - oi, c = (j + oj) * row + i + oi;
    P[k * 3] = i * h; P[k * 3 + 1] = y; P[k * 3 + 2] = j * h;
    N[k * 3] = -dx / l; N[k * 3 + 1] = (2 * h) / l; N[k * 3 + 2] = -dz / l;
    M[k * 4] = (at(i - oi, j - oj) + at(i + oi, j + oj)) / 2 - y;
    M[k * 4 + 1] = (nx[a] + nx[c]) / 2; M[k * 4 + 2] = (nz[a] + nz[c]) / 2;
    S[k * 2] = soilAt(x + i * h, z + j * h, h); S[k * 2 + 1] = (so[a] + so[c]) / 2;
    W[k] = woods(x + i * h, z + j * h);
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  // skirts: the rim again, dropped, to close any sliver between detail levels
  const drop = size * 0.025 + 0.4;
  for (let e = 0; e < 4; e++) for (let t = 0; t <= n; t++) {
    const from = e === 0 ? t : e === 1 ? n * row + t : e === 2 ? t * row : t * row + n, to = row * row + e * row + t;
    for (let c = 0; c < 3; c++) { P[to * 3 + c] = P[from * 3 + c]; N[to * 3 + c] = N[from * 3 + c]; }
    P[to * 3 + 1] -= drop;
    for (let c = 0; c < 4; c++) M[to * 4 + c] = M[from * 4 + c];
    S[to * 2] = S[from * 2]; S[to * 2 + 1] = S[from * 2 + 1]; W[to] = W[from];
  }
  return { buffers: b, lo: lo - drop, hi };
}

/** A tiling map of tree crowns seen from above: R crown height, G B its slope, A soft noise. */
function canopy(n = 256) {
  const cells = 18, cell = n / cells, top = new Float32Array(n * n);
  for (let cj = 0; cj < cells; cj++) for (let ci = 0; ci < cells; ci++) {
    const cx = (ci + random(ci, cj, 1)) * cell, cz = (cj + random(ci, cj, 2)) * cell, r = cell * (0.45 + 0.5 * random(ci, cj, 3)), tall = 0.55 + 0.45 * random(ci, cj, 4);
    for (let y = Math.floor(cz - r); y <= cz + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      // ragged edge, so crowns are not discs
      const d = Math.hypot(x - cx, y - cz) / r + 0.35 * (random(x, y, 5) - 0.5);
      if (d >= 1) continue;
      const k = ((y + n) % n) * n + ((x + n) % n);
      top[k] = Math.max(top[k], tall * Math.sqrt(1 - d * d) * (0.8 + 0.2 * random(x, y, 6)));
    }
  }
  const value = (x, y, p, k) => {
    const s = n / p, i = Math.floor(x / s), j = Math.floor(y / s), u = x / s - i, v = y / s - j, f = u * u * (3 - 2 * u), g = v * v * (3 - 2 * v);
    const q = (a, b) => random(a % p, b % p, k);
    return (q(i, j) * (1 - f) + q(i + 1, j) * f) * (1 - g) + (q(i, j + 1) * (1 - f) + q(i + 1, j + 1) * f) * g;
  };
  const data = new Uint8Array(n * n * 4), T = (x, y) => top[((y + n) % n) * n + ((x + n) % n)];
  const byte = (v) => Math.max(0, Math.min(255, v * 255));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (y * n + x) * 4;
    data[k] = byte(T(x, y));
    data[k + 1] = byte(0.5 + (T(x + 1, y) - T(x - 1, y)));
    data[k + 2] = byte(0.5 + (T(x, y + 1) - T(x, y - 1)));
    // stretched, since summed noise huddles around the middle
    data[k + 3] = byte(0.5 + 1.8 * (0.5 * value(x, y, 8, 11) + 0.3 * value(x, y, 16, 12) + 0.2 * value(x, y, 48, 13) - 0.5));
  }
  return data;
}

const transfer = (b) => [b.position.buffer, b.normal.buffer, b.morph.buffer, b.soil.buffer, b.wood.buffer];

onmessage = ({ data }) => {
  if (data.canopy) { const map = canopy(); postMessage({ map }, [map.buffer]); return; }
  const r = tile(data);
  postMessage({ id: data.id, ...r }, transfer(r.buffers));
};
