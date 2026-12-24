/**
 * Builds one kind of bird at one level of detail: a lofted body, two-part wings with separate flight feathers, a tail fan,
 * jointed legs with toes. Meters, +z ahead, +y up, +x the bird's left. Every vertex also knows where it lies with the wing folded.
 * part: x what it is (0 body, 1 lower mandible, 2 wing, 3 tail, 4 thigh, 5 shank, 6 toe, 7 eye), y along, z across, w side.
 */
import * as THREE from 'three/webgpu';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

// linear colors
const BLACK = [0.011, 0.011, 0.014], BILL = [0.014, 0.013, 0.013], LEG = [0.022, 0.019, 0.018];

// sections from the tail base to the bill tip: z, middle height, half width, half height up, half height down
const CROW_BODY = [[-0.128, 0.008, 0.012, 0.008, 0.008], [-0.095, 0.006, 0.027, 0.020, 0.020], [-0.055, 0.003, 0.047, 0.038, 0.039], [-0.012, 0.001, 0.060, 0.050, 0.056],
  [0.028, 0.004, 0.062, 0.053, 0.064], [0.062, 0.015, 0.054, 0.049, 0.058], [0.090, 0.034, 0.040, 0.040, 0.043], [0.110, 0.052, 0.032, 0.033, 0.033],
  [0.128, 0.063, 0.032, 0.032, 0.029], [0.148, 0.067, 0.030, 0.031, 0.026], [0.166, 0.064, 0.024, 0.026, 0.022], [0.176, 0.062, 0.018, 0.019, 0.017]];
const CROW_BILL = [[0.170, 0.063, 0.0145, 0.0180], [0.188, 0.063, 0.0115, 0.0160], [0.206, 0.060, 0.0085, 0.0125], [0.220, 0.056, 0.0050, 0.0080], [0.230, 0.050, 0.0006, 0.0008]];

export const KINDS = {
  crow: {
    body: CROW_BODY, bill: CROW_BILL, s: 1,
    neck: [0, 0.035, 0.085], jaw: [0, 0.056, 0.168], tip: [0, 0.050, 0.230], eye: [0.0262, 0.0735, 0.153, 0.0062],
    shoulder: [0.040, 0.030, 0.052], arm: 0.155, hand: 0.062, chord: 0.112, sec: 0.092, secN: 9,
    // primaries from the inner one out: length, degrees swung from straight back toward the tip, half width
    prim: [[0.098, 8, 0.015], [0.103, 14, 0.015], [0.110, 21, 0.0148], [0.124, 30, 0.0146], [0.142, 40, 0.0142], [0.170, 51, 0.0138], [0.190, 61, 0.0135], [0.200, 70, 0.013], [0.188, 79, 0.0122], [0.140, 87, 0.011]], fingers: 5,
    tail: 0.158, tailN: 10, tailW: 0.0165, round: 0.14, tailBase: [0, 0.008, -0.100],
    hip: [0.024, -0.038, 0.004], thigh: 0.064, shank: 0.060, stand: 0.142, toe: 0.036, toeR: 0.0042, shankR: 0.0048,
    perchSep: 0.026, span: 0.92, upright: 0.3,
  },
  song: {
    body: CROW_BODY.map(([z, y, rx, u, d]) => [z * 0.46, y * 0.46, rx * 0.46, u * 0.46, d * 0.47]),
    bill: [[0.0782, 0.029, 0.0060, 0.0075], [0.087, 0.0285, 0.0042, 0.0054], [0.095, 0.0275, 0.0022, 0.0028], [0.101, 0.026, 0.0003, 0.0004]], s: 0.46,
    neck: [0, 0.016, 0.039], jaw: [0, 0.026, 0.077], tip: [0, 0.026, 0.101], eye: [0.0124, 0.0336, 0.0705, 0.0031],
    shoulder: [0.0175, 0.014, 0.023], arm: 0.052, hand: 0.024, chord: 0.050, sec: 0.040, secN: 7,
    prim: [[0.040, 10, 0.0075], [0.045, 18, 0.0075], [0.052, 29, 0.0073], [0.062, 42, 0.007], [0.072, 54, 0.0068], [0.080, 65, 0.0064], [0.080, 76, 0.006], [0.062, 86, 0.0052]], fingers: 1,
    tail: 0.074, tailN: 8, tailW: 0.0088, round: 0.08, tailBase: [0, 0.004, -0.046],
    hip: [0.011, -0.018, 0.002], thigh: 0.028, shank: 0.027, stand: 0.062, toe: 0.017, toeR: 0.0017, shankR: 0.002,
    perchSep: 0.011, span: 0.35, upright: 0.32,
  },
  hawk: {
    body: CROW_BODY.map(([z, y, rx, u, d], i) => [z * 1.22, y * 1.15, rx * (i > 6 ? 1.38 : 1.35), u * 1.3, d * 1.3]),
    bill: [[0.208, 0.074, 0.016, 0.022], [0.225, 0.074, 0.012, 0.020], [0.240, 0.069, 0.008, 0.015], [0.248, 0.059, 0.004, 0.008], [0.249, 0.047, 0.0005, 0.0006]], s: 1.22,
    neck: [0, 0.042, 0.104], jaw: [0, 0.062, 0.204], tip: [0, 0.047, 0.249], eye: [0.0352, 0.084, 0.187, 0.0085],
    shoulder: [0.055, 0.040, 0.066], arm: 0.215, hand: 0.098, chord: 0.205, sec: 0.160, secN: 11,
    prim: [[0.165, 7, 0.027], [0.172, 13, 0.027], [0.182, 21, 0.027], [0.200, 32, 0.0265], [0.228, 44, 0.026], [0.262, 56, 0.025], [0.278, 66, 0.024], [0.270, 75, 0.023], [0.245, 83, 0.021], [0.190, 91, 0.019]], fingers: 5,
    tail: 0.205, tailN: 12, tailW: 0.027, round: 0.2, tailBase: [0, 0.01, -0.12],
    hip: [0.036, -0.05, 0.005], thigh: 0.090, shank: 0.082, stand: 0.195, toe: 0.050, toeR: 0.0065, shankR: 0.0082,
    perchSep: 0.04, span: 1.22, upright: 0.55,
  },
};

/** The last section before the bill; the folded wing lies on a skin just outside these. */
function hull(body) {
  return (z) => {
    let i = 0;
    while (i < body.length - 2 && body[i + 1][0] < z) i++;
    const a = body[i], b = body[i + 1], t = clamp((z - a[0]) / (b[0] - a[0]));
    return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)];
  };
}

function catmull(rows, k) {
  const out = [];
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < k; j++) {
    const t = j / k, p = [rows[Math.max(i - 1, 0)], rows[i], rows[i + 1], rows[Math.min(i + 2, rows.length - 1)]];
    out.push(p[1].map((_, c) => 0.5 * (2 * p[1][c] + (p[2][c] - p[0][c]) * t + (2 * p[0][c] - 5 * p[1][c] + 4 * p[2][c] - p[3][c]) * t * t + (3 * p[1][c] - p[0][c] - 3 * p[2][c] + p[3][c]) * t * t * t)));
  }
  out.push(rows[rows.length - 1]);
  return out;
}

export function makeBird(name, near) {
  const K = KINDS[name], s = K.s;
  const P = [], N = [], C = [], A = [], FP = [], FN = [], U = [], I = [];
  const vert = (p, n, color, part, uv, fp = p, fn = n) => { P.push(...p); N.push(...n); C.push(...color); A.push(...part); FP.push(...fp); FN.push(...fn); U.push(...uv); return P.length / 3 - 1; };
  const quad = (a, b, c, d) => I.push(a, b, c, a, c, d);
  const strip = (rows) => { for (let r = 1; r < rows.length; r++) for (let j = 0; j < rows[r].length - 1; j++) quad(rows[r - 1][j], rows[r - 1][j + 1], rows[r][j + 1], rows[r][j]); };

  // ---------------- body and head
  const head = (z) => smooth(0.070 * s, 0.128 * s, z);
  const sides = near ? 12 : 6;
  const loft = near ? catmull(K.body, 2).filter((_, i) => i < 3 || i % 2 === 0 || i > 12) : [0, 2, 4, 6, 8, 11].map((i) => K.body[i]);
  const bodyColor = (x, y, z, q) => {
    if (name === 'crow') return BLACK;
    if (name === 'song') return BLACK;
    // red-tailed hawk: brown above, cream breast, a band of dark streaks across the belly, rufous over the rump
    const under = smooth(0.35, -0.25, Math.cos(q)), dark = [0.052, 0.030, 0.016];
    const front = z > 0.14 ? [0.075, 0.045, 0.022] : [0.50, 0.38, 0.22];
    const band = smooth(-0.055, -0.02, z) * smooth(0.055, 0.02, z);
    const pale = front.map((v, i) => mix(v, [0.11, 0.055, 0.025][i], band * 0.75));
    return dark.map((v, i) => mix(v, pale[i], under * smooth(0.21, 0.17, z)));
  };
  strip(loft.map(([z, cy, rx, up, down]) => Array.from({ length: sides + 1 }, (_, j) => {
    const q = (j / sides) * Math.PI * 2, sn = Math.sin(q), cs = Math.cos(q), ry = cs > 0 ? up : down;
    const n = new THREE.Vector3(sn / rx, cs / ry, z < -0.08 * s ? -12 : z > 0.16 * s ? 8 : 0).normalize();
    const p = [sn * rx, cy + cs * ry, z];
    return vert(p, [n.x, n.y, n.z], bodyColor(p[0], p[1], z, q), [0, head(z), 0, 0], [j / sides, z / s, 0, name === 'crow' ? 1 : 0.5]);
  })));
  // close the rump
  const [z0, y0] = loft[0], rump = vert([0, y0, z0 - 0.004 * s], [0, 0, -1], BLACK, [0, 0, 0, 0], [0, z0 / s, 0, 1]);
  for (let j = 0; j < sides; j++) I.push(rump, j + 1, j);

  // bill: an upper and a lower half, so it can open
  const billColor = name === 'hawk' ? [0.028, 0.028, 0.034] : BILL;
  for (const lower of [0, 1]) {
    const n = near ? 6 : 2, rows = (near ? K.bill : [K.bill[0], K.bill[K.bill.length - 1]]).map(([z, cy, rx, ry], k) => Array.from({ length: n + 1 }, (_, j) => {
      const q = (j / n) * Math.PI + (lower ? Math.PI / 2 : -Math.PI / 2), sn = Math.sin(q), cs = Math.cos(q);
      const down = lower ? (name === 'hawk' && k > 2 ? 0.2 : 0.72) : 1;
      const color = name === 'hawk' && z < 0.215 && !lower ? [0.55, 0.36, 0.05] : billColor; // the yellow cere
      return vert([sn * rx, cy + cs * ry * down, z], [sn, cs, 0.35], color, [lower, 1, 0, 0], [0, 0, 2, 0.9]);
    }));
    strip(rows);
  }

  // eyes, with a lid ring so they read at a few meters
  if (near) for (const side of [1, -1]) {
    const [ex, ey, ez, r] = K.eye, iris = name === 'hawk' ? [0.09, 0.04, 0.012] : [0.010, 0.006, 0.004];
    const rows = [0, 0.3, 0.55, 0.8, 1].map((t) => Array.from({ length: 9 }, (_, j) => {
      const q = (j / 8) * Math.PI * 2, a = t * Math.PI * 0.5;
      const o = [Math.cos(a) * 0.55, Math.sin(q) * Math.sin(a), Math.cos(q) * Math.sin(a)];
      const rr = t >= 0.99 ? r * 1.22 : r;
      return vert([side * (ex + o[0] * r), ey + o[1] * rr, ez + o[2] * rr], [side * o[0] * 1.6, o[1], o[2]], t >= 0.99 ? [0.035, 0.033, 0.033] : t < 0.3 ? [0.004, 0.003, 0.003] : iris, [7, 1, 0, side], [o[2], o[1], 3, 1]);
    }));
    strip(rows);
  }

  // ---------------- wings
  const [sx, sy, sz] = K.shoulder, reach = K.arm + K.hand;
  let tipX = 0;
  for (const [len, deg] of K.prim) tipX = Math.max(tipX, K.arm + K.hand * 0.6 + len * Math.sin(deg * RAD));
  const along = (x) => clamp((Math.abs(x) - sx) / tipX);
  // the folded wing lies against the body: z along the bird, th degrees down from the middle of the back, lift off the skin
  const H = hull(K.body), tailEnd = K.tailBase[2] - K.tail * 0.6;
  const folded = (side, z, th, lift) => {
    let [cy, rx, ry] = H(z);
    if (z < K.body[1][0]) { const t = clamp((K.body[1][0] - z) / (K.body[1][0] - tailEnd)); rx = mix(K.body[1][2], rx * 0.6, t); ry = mix(K.body[1][3], K.body[1][3] * 0.55, t); cy = K.body[1][1]; }
    const a = th * RAD, sn = Math.sin(a), cs = Math.cos(a);
    return [[side * (rx + lift) * sn, cy + (ry + lift) * cs, z], [side * sn, cs, 0.02]];
  };
  const wingColor = (a, c) => {
    if (name === 'crow') return BLACK;
    if (name === 'song') return a < 0.3 && c < 0.42 ? [0.52, 0.016, 0.004] : a < 0.34 && c < 0.56 ? [0.70, 0.42, 0.06] : BLACK; // the red shoulder and its yellow edge
    return [0.058, 0.033, 0.017];
  };

  for (const side of [1, -1]) {
    // coverts: a cambered sheet from the leading edge back over the roots of the flight feathers
    const nx = near ? 8 : 2, nc = near ? 4 : 1, rows = [];
    for (let i = 0; i <= nx; i++) {
      const t = i / nx, x = sx - (near ? 0.012 * s : 0) + reach * t;
      const lead = sz + 0.022 * s - 0.028 * s * t * t + (name === 'hawk' ? 0.02 : 0.014) * s * Math.sin(Math.PI * clamp(t * 1.25));
      const chord = K.chord * (1 - 0.45 * smooth(0.55, 1, t)) * (0.85 + 0.15 * smooth(0, 0.2, t));
      rows.push(Array.from({ length: nc + 1 }, (_, j) => {
        const c = j / nc, y = sy + Math.sin(Math.PI * Math.pow(c, 0.7)) * 0.012 * s * (1 - 0.5 * t) + 0.006 * s * (1 - c);
        const a = t * reach / tipX;
        // folded: the shoulder end rides high on the back, the wrist comes forward on the breast, the hand runs back again
        const wrist = smooth(0, 0.72, t), past = smooth(0.72, 1, t);
        const z = (0.030 + 0.040 * wrist) * s - past * 0.075 * s - c * K.chord * 0.95 + c * past * 0.03 * s;
        const th = 26 + 58 * wrist + c * (30 - 22 * wrist);
        const [fp, fn] = folded(side, z, th, (0.0065 - 0.002 * c) * s);
        return vert([side * x, y, lead - chord * c], [side * 0.02, 1, (0.5 - c) * 0.35], wingColor(a, c), [2, a, c, side], [c * 2 - 1, t * 3, near ? 4 : 1, 0.8], fp, fn);
      }));
    }
    strip(rows);

    // one flight feather: a shaft with a vane each side, its outline cut in the mesh
    const feather = ({ root, dir, len, wide, finger, kind, i, of }) => {
      const steps = near ? 3 : 2, vanes = near ? 3 : 2, r = [];
      const d = [Math.sin(dir), -Math.cos(dir)], e = [-d[1], d[0]]; // e: across, toward the leading side
      const lay = (of > 1 ? i / (of - 1) : 0);
      for (let k = 0; k <= steps; k++) {
        const t = near ? [0, 0.42, 0.72, 1][k] : [0, 0.6, 1][k];
        let w = wide * (0.55 + 0.45 * smooth(0, 0.18, t)) * (t > 0.7 ? Math.sqrt(Math.max(0, 1 - ((t - 0.7) / 0.305) ** 2)) : 1);
        if (finger) w *= 1 - 0.48 * smooth(0.42, 0.66, t); // the notch that leaves daylight between a crow's fingers
        const bend = finger ? t * t * len * 0.05 : 0; // the tips curve up and back under the load
        r.push(Array.from({ length: vanes }, (_, v) => {
          const u = vanes === 3 ? v - 1 : v * 2 - 1;
          const x = root[0] + d[0] * len * t + e[0] * w * u - bend * 0.6, z = root[2] + d[1] * len * t + e[1] * w * u - bend;
          const y = root[1] + (u === 0 ? w * 0.14 : 0) + (finger ? t * t * len * 0.07 : 0) - u * 0.0012 * s;
          let z1, th, lift;
          if (kind === 'sec') { z1 = mix((0.020 + 0.030 * lay) * s, (-0.100 + 0.016 * lay) * s, t); th = mix(44 + 40 * lay, 30 + 62 * lay, t); lift = (0.0052 - 0.0026 * lay) * s; }
          else { z1 = mix(0.030 * s, K.tailBase[2] - (0.015 + 0.088 * Math.sin(lay * Math.PI * 0.62) / 0.93) * s, t); th = mix(100 - 12 * lay, 58 - 46 * lay, t); lift = (0.0022 + 0.0026 * (1 - lay) * t) * s; }
          const [cy, rx, ry] = H(z1), girth = Math.max(0.012 * s, (rx + ry) / 2);
          const [fp, fn] = folded(side, z1, th + (-u * w * 0.85 / girth) / RAD, lift + (u === 0 ? 0.0016 * s : 0));
          fn[1] += u * 0.3 + 0.12 * Math.sin(i * 2.3); // each vane cups a little, so no two catch the light alike
          const a = along(x);
          const color = name === 'hawk' ? [0.050, 0.028, 0.015] : name === 'crow' ? [0.008, 0.008, 0.012] : [0.010, 0.010, 0.012];
          return vert([side * x, y, z], [side * -u * 0.18, 1, 0], color.map((v) => v * (0.75 + 0.5 * ((i * 0.618) % 1))), [2, a, kind === 'sec' ? 0.7 + 0.3 * t : 0.5 + 0.5 * t, side], [u, t, 1, 0.85], fp, fn);
        }));
      }
      strip(r);
    };
    const secN = near ? K.secN : 2, secW = near ? K.arm / K.secN * 0.78 : K.arm * 0.3;
    for (let i = 0; i < secN; i++) {
      const t = (i + 0.5) / secN;
      feather({ root: [sx + K.arm * t, sy - (0.001 + 0.0005 * (i % 2)) * s - i * 0.0001, sz + 0.022 * s - K.chord * 0.42], dir: mix(-7, 6, t) * RAD, len: K.sec * mix(0.92, 1.03, t) - 0.012 * s * t, wide: secW, kind: 'sec', i, of: secN });
    }
    const prim = near ? K.prim : [K.prim[1], K.prim[5], K.prim[K.prim.length - 2]];
    prim.forEach(([len, deg, w], i) => {
      const t = i / (prim.length - 1);
      feather({ root: [sx + K.arm - 0.004 * s + K.hand * t * 0.85, sy - 0.002 * s - i * 0.00025 * s, sz - 0.008 * s - 0.008 * s * t], dir: deg * RAD, len, wide: near ? w : w * 2.6, finger: near && K.fingers > 0 && i >= prim.length - K.fingers, kind: 'prim', i, of: prim.length });
    });
  }

  // ---------------- tail: feathers stacked shut here; the shader fans them about their root
  const [tx, ty, tz] = K.tailBase, tailN = near ? K.tailN - 2 : 3;
  for (let i = 0; i < tailN; i++) {
    const k = (i / (tailN - 1)) * 2 - 1, len = K.tail * (1 - K.round * k * k), wide = near ? K.tailW : K.tailW * 2.6, steps = near ? 3 : 2;
    const rows = [];
    for (let j = 0; j <= steps; j++) {
      const t = near ? [0, 0.45, 0.85, 1][j] : [0, 0.75, 1][j];
      const w = wide * (0.6 + 0.4 * smooth(0, 0.4, t)) * (t > 0.82 ? Math.sqrt(Math.max(0.03, 1 - ((t - 0.82) / 0.185) ** 2)) : 1);
      rows.push([-1, 0, 1].filter((u) => near || u).map((u) => {
        const color = name === 'hawk' ? (t > 0.84 && t < 0.93 ? [0.03, 0.016, 0.010] : t >= 0.93 ? [0.45, 0.30, 0.18] : [0.36, 0.075, 0.018]) : BLACK;
        const p = [tx + k * wide * 0.55 + u * w, ty + (u === 0 ? w * 0.1 : 0) - Math.abs(k) * 0.006 * s - u * k * 0.0006, tz - len * t];
        return vert(p, [u * 0.12, 1, 0], color, [3, t, 0, k], [u, t, 1, 0.85]);
      }));
    }
    strip(rows);
  }

  // ---------------- legs: rings whose x, y are offsets round a bone the shader places
  const legColor = name === 'hawk' ? [0.55, 0.34, 0.035] : LEG, thighColor = name === 'hawk' ? [0.34, 0.25, 0.15] : BLACK;
  for (const side of [1, -1]) {
    const ring = near ? 5 : 2;
    const tube = (type, rs, color) => strip(rs.map(([t, r]) => Array.from({ length: ring + 1 }, (_, j) => {
      const q = (j / ring) * Math.PI * (near ? 2 : 1);
      return vert([Math.cos(q) * r, Math.sin(q) * r, 0], [Math.cos(q), Math.sin(q), 0], color, [type, t, 0, side], [j / ring, t * 6, type === 4 ? 0 : 2, type === 4 ? 0.6 : 0.35]);
    })));
    const R = K.shankR;
    tube(4, near ? [[0, R * 4.2], [0.35, R * 3.6], [0.72, R * 2.1], [1, R * 1.1]] : [[0, R * 3], [1, R]], thighColor);
    tube(5, near ? [[0, R * 1.2], [0.1, R], [0.55, R * 0.82], [1, R * 1.05]] : [[0, R], [1, R]], legColor);
    // three toes ahead and one behind, each ending in a claw; y is height above the sole
    const toes = near ? [[-34, 0.86], [0, 1], [33, 0.88], [180, 0.8]] : [[0, 1], [180, 0.8]];
    for (const [deg, size] of toes) {
      const a = (deg * side) * RAD, d = [Math.sin(a), Math.cos(a)], len = K.toe * size, tr = K.toeR, n = near ? 3 : 2;
      const path = near ? [[0, tr * 1.25, 0.9], [0.45, tr, 1.15], [0.8, tr * 0.85, 0.8], [0.95, tr * 0.6, 1], [1.18, tr * 0.12, 0]] : [[0, tr, 1], [1.1, tr * 0.3, 0.4]];
      strip(path.map(([t, r, lift], i) => Array.from({ length: n + 1 }, (_, j) => {
        const q = (j / n) * Math.PI * 2, cx = Math.cos(q) * r, cy = Math.sin(q) * r;
        return vert([d[0] * len * t + d[1] * cx, Math.max(0, K.toeR * lift + cy), d[1] * len * t - d[0] * cx], [d[1] * Math.cos(q), Math.sin(q), -d[0] * Math.cos(q)], near && i >= 3 ? [0.008, 0.007, 0.007] : legColor, [6, t, 0, side], [j / n, t * 8, 2, 0.35]);
      })));
    }
  }

  // wind each triangle to face the way its normals point, or two-sided light turns sheets inside out
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) {
    if (A[I[i] * 4] === 4 || A[I[i] * 4] === 5) continue; // bones are placed later
    a.fromArray(P, I[i] * 3); b.fromArray(P, I[i + 1] * 3); c.fromArray(P, I[i + 2] * 3);
    n.fromArray(N, I[i] * 3).add(new THREE.Vector3().fromArray(N, I[i + 1] * 3)).add(new THREE.Vector3().fromArray(N, I[i + 2] * 3));
    if (b.sub(a).cross(c.sub(a)).dot(n) < 0) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
  }

  const g = new THREE.InstancedBufferGeometry();
  for (const [key, data, size] of [['position', P, 3], ['normal', N, 3], ['tint', C, 3], ['part', A, 4], ['shut', FP, 3], ['shutN', FN, 3], ['plume', U, 4]]) g.setAttribute(key, new THREE.Float32BufferAttribute(data, size));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(I), 1));
  g.instanceCount = 0;
  return g;
}
