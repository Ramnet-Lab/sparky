// Sparky, Cuervo and Boozy are male. This finishes the skin under the belly of the packed models, as in their photos and a vet's anatomy plates:
// Sparky is a gelding, so a sheath only; Cuervo's sheath and scrotum get their true size; Boozy, who had nothing there, gets both, mostly under his coat.
// Points already there keep their places in the list (the hair and the lighter triangle lists count on it); finer ones are added after them.
// Run once after packing a model: node tools/male.mjs <sparky|cuervo|boozy> && python3 tools/male_skin.py <name>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2], from = process.argv[3] ?? `public/models/${name}.glb`;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), soft = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;

/* Each shape is a patch of belly skin (center z, half length, half width) drawn out into a rounded body: `at` its middle, `size` its half sizes, `tilt` nose up,
   `wrap` how far round it the skin goes (90 is a dome, more has a neck), `mouth` the opening at its front. Meters, z forward. */
const PLAN = {
  sparky: { legs: /thigh|shin|leg|foot|toe|hoof|mid_hip/i, fine: { x: 0.10, y: 0.93, z: [-0.47, -0.10], rounds: 2 },
    fold: { z: [-0.460, -0.180], x: 0.068, deep: 0.054, lean: 0.020, mouth: { deep: 0.008, wide: 0.014 } } },
  cuervo: { legs: /thigh|shin|foot|paw|toe|hock/i, fine: { x: 0.05, y: 0.36, z: [-0.40, -0.17], rounds: 2 },
    pair: { from: [0, 0.306, -0.342], x: 0.0128, y: 0.290, z: -0.343, size: [0.0165, 0.0300, 0.0240], join: 0.0110 } },
  boozy: { legs: /thigh|shin|foot|paw|toe|hock/i, fine: { x: 0.05, y: 0.33, z: [-0.42, -0.08], rounds: 2 },
    fold: { z: [-0.300, -0.122], x: 0.0165, deep: 0.021, lean: 0.010, mouth: { deep: 0.004, wide: 0.005 } },
    shapes: [
      { z: -0.338, long: 0.034, wide: 0.030, at: [0, 0.258, -0.336], size: [0.0215, 0.026, 0.022], tilt: 0, wrap: 118, back: 1, pair: 0.0045 }] },
}[name];
if (!PLAN) throw new Error('usage: node tools/male.mjs <sparky|cuervo|boozy> [model to start from]');

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
const mesh = root.listMeshes().find((m) => m.listPrimitives().some((p) => p.getMaterial()?.getName() === 'coat')), prim = mesh.listPrimitives().find((p) => p.getMaterial().getName() === 'coat');
if (mesh.getExtras().male) throw new Error('already done: pack the model again first, or give the unfinished one as the second argument');
const bones = root.listNodes().find((n) => n.getMesh() === mesh).getSkin().listJoints().map((j) => j.getName());

const at = {}, sizes = {};
for (const s of prim.listSemantics()) { const a = prim.getAttribute(s), n = a.getElementSize(), v = []; sizes[s] = n; at[s] = []; for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); at[s].push(v.slice(0, n)); } }
const P = at.POSITION, N = at.NORMAL, J = at.JOINTS_0, W = at.WEIGHTS_0, first = P.length;
let tri = []; { const I = prim.getIndices().getArray(); for (let i = 0; i < I.length; i += 3) tri.push([I[i], I[i + 1], I[i + 2]]); }

// finer skin there: every edge inside the patch is halved, and a neighbor with one or two halved edges is split to match, so nothing opens
const { fine } = PLAN, inside = (i) => Math.abs(P[i][0]) < fine.x && P[i][1] < fine.y && P[i][2] > fine.z[0] && P[i][2] < fine.z[1];
for (let round = 0; round < fine.rounds; round++) {
  const cut = new Map(), k = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const half = (a, b) => {
    const key = k(a, b); if (cut.has(key)) return cut.get(key);
    const i = P.length; cut.set(key, i);
    for (const s in at) { if (s === 'JOINTS_0' || s === 'WEIGHTS_0') continue; at[s].push(at[s][a].map((v, c) => (v + at[s][b][c]) / 2)); }
    for (const s of ['NORMAL', '_FLOW']) if (at[s]) { const v = at[s][i], l = Math.hypot(...v) || 1; at[s][i] = v.map((x) => x / l); }
    const sum = new Map(); for (const q of [a, b]) J[q].forEach((j, c) => W[q][c] && sum.set(j, (sum.get(j) ?? 0) + W[q][c] / 2));
    const best = [...sum].sort((x, y) => y[1] - x[1]).slice(0, 4), all = best.reduce((x, y) => x + y[1], 0); while (best.length < 4) best.push([0, 0]);
    J.push(best.map((x) => x[0])); W.push(best.map((x) => x[1] / all));
    // a seam in the picture runs along here twice; both halves land on the same place because both sides are cut alike
    return i;
  };
  const place = (i) => P[i].map((v) => Math.round(v * 5e4)).join(), halved = new Set();
  for (const t of tri) if (t.every(inside)) for (let e = 0; e < 3; e++) halved.add([place(t[e]), place(t[(e + 1) % 3])].sort().join('|'));
  const next = [];
  for (const [a, b, c] of tri) {
    const m = [[a, b], [b, c], [c, a]].map(([p, q]) => (halved.has([place(p), place(q)].sort().join('|')) ? half(p, q) : -1)), n = m.filter((x) => x >= 0).length;
    if (!n) next.push([a, b, c]);
    else if (n === 3) next.push([a, m[0], m[2]], [m[0], b, m[1]], [m[2], m[1], c], m);
    else { const v = [a, b, c], r = n === 1 ? m.findIndex((x) => x >= 0) : (m.findIndex((x) => x < 0) + 1) % 3, [p, q, o] = [v[r], v[(r + 1) % 3], v[(r + 2) % 3]], x = m[r], y = m[(r + 1) % 3];
      if (n === 1) next.push([p, x, o], [x, q, o]); else next.push([x, q, y], [p, x, y], [p, y, o]); }
  }
  tri = next;
}
const n = P.length, was = P.map((p) => p.slice()), skin = new Float32Array(n); // skin: how bare and dark, for the paint
const key = P.map((p) => p.map((v) => Math.round(v * 5e4)).join()), one = new Map(), id = key.map((s, i) => (one.has(s) ? one.get(s) : (one.set(s, i), i)));
const near = Array.from({ length: n }, () => new Set()); for (const t of tri) for (let e = 0; e < 3; e++) { const a = id[t[e]], b = id[t[(e + 1) % 3]]; near[a].add(b); near[b].add(a); }
const normals = () => { const g = Array.from({ length: n }, () => [0, 0, 0]); for (const t of tri) { const [a, b, c] = t.map((i) => P[i]), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; for (const i of t) for (let k = 0; k < 3; k++) g[id[i]][k] += x[k]; } return g.map((v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }); };
const grew = new Float32Array(n), start = normals(); // grew: how much a point belongs to the new flesh

if (PLAN.fold) { // a sheath: a fold of the belly's own skin, let down between the thighs, deepest and roundest at its front
  const s = PLAN.fold, [z0, z1] = s.z, len = z1 - z0;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = was[i]; if (y > fine.y || Math.abs(x) > s.x * 1.6 || z < z0 - 0.03 || z > z1 + 0.03) continue;
    const t = (z - z0) / len, face = soft(0.05, -0.45, start[id[i]][1]); if (!face) continue;
    const wide = s.x * (0.62 + 0.38 * soft(0.1, 0.6, t)) * Math.sqrt(1 - 0.75 * clamp((t - 0.62) / 0.38) ** 2), a = Math.abs(x) / wide, across = a < 1 ? (1 - a ** 2.4) ** 1.5 : 0, along = soft(-0.02, 0.66, t) * (1 - clamp((t - 0.60) / 0.40) ** 2.6) ** 1.1, h = across * along * face;
    if (h <= 0) continue;
    const front = soft(0.45, 0.95, t), e = Math.hypot(x, (z - (z1 - len * 0.085)) * 0.9) / s.mouth.wide;
    P[i] = [x * (1 + 0.10 * h * (1 - a)), y - s.deep * h + s.mouth.deep * soft(1.1, 0.2, e), z + s.lean * h * front];
    grew[i] = clamp(h * 6); skin[i] = Math.max(soft(0.02, 0.35, h), 2 * soft(1.2, 0.5, e));
  }
}
for (const s of PLAN.shapes ?? []) {
  const turn = s.wrap * Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = was[i]; if (start[id[i]][1] > -0.15 || y > fine.y || Math.abs(x) > fine.x) continue;
    const u = x / s.wide, w = (z - s.z) / (z < s.z ? s.long * s.back : s.long), r = Math.hypot(u, w); if (r > 1.45) continue;
    const phi = Math.min(r, 1.2) * turn, c = r > 1e-6 ? [u / r, w / r] : [0, 1], tail = c[1] < 0 ? s.back : 1;
    let d = [s.size[0] * Math.sin(phi) * c[0], -s.size[1] * Math.cos(phi), s.size[2] * tail * Math.sin(phi) * c[1]];
    if (tail > 1) d[1] += s.size[1] * 0.55 * clamp(-d[2] / (s.size[2] * tail)) ** 1.5; // it runs out into the belly behind
    if (s.pair) d[1] += s.pair * Math.exp(-((d[0] / (s.size[0] * 0.22)) ** 2)) * clamp(Math.cos(phi) + 0.2); // the seam between the two
    if (s.mouth) { // the opening: a soft rim around a shallow hollow, low on the front
      const e = Math.hypot(d[0], (d[1] + s.size[1] * 0.30) * 0.85, (d[2] - s.size[2] * 0.93) * 0.55) / s.mouth.wide;
      const f = [d[0] / s.size[0] ** 2, d[1] / s.size[1] ** 2, d[2] / s.size[2] ** 2], l = Math.hypot(...f) || 1, h = -s.mouth.deep * soft(1, 0.25, e) + s.mouth.lip * Math.exp(-(((e - 1.25) / 0.4) ** 2));
      d = d.map((v, k) => v + f[k] / l * h); skin[i] = Math.max(skin[i], soft(1.3, 0.5, e) * 2);
    }
    const C = Math.cos(s.tilt), S = Math.sin(s.tilt); d = [d[0], d[1] * C + d[2] * S, d[2] * C - d[1] * S];
    const g = soft(1.32, 0.86, r); if (g <= grew[i] && !s.pair) continue;
    P[i] = P[i].map((v, k) => mix(v, s.at[k] + d[k], g)); grew[i] = Math.max(grew[i], g); skin[i] = Math.max(skin[i], g * 1.5);
  }
}
if (name === 'cuervo') { // his are there already, only too small and too short
  for (let i = 0; i < n; i++) {
    const [x, y, z] = was[i]; if (Math.abs(x) > 0.046 || y > 0.335 || z > -0.18 || z < -0.40) continue;
    const o = PLAN.pair, v = [x - o.from[0], y - o.from[1], z - o.from[2]], l = Math.hypot(...v) || 1, d = v.map((c) => c / l), p = P[i];
    const bag = soft(0.055, 0.043, l) * soft(0.42, 0.05, d[1]) * soft(0.036, 0.024, z - o.from[2]) * soft(-0.15, 0.30, d.reduce((a, c, k) => a + c * start[id[i]][k], 0)), rod = soft(-0.318, -0.296, z) * soft(0.324, 0.312, y) * soft(0.030, 0.020, Math.abs(x)) * (1 - bag);
    if (bag > 0) { // out along its own line to the skin over the two
      const field = (q) => { const f = [-1, 1].map((k) => Math.hypot((q[0] - k * o.x) / o.size[0], (q[1] - o.y - k * 0.0015) / o.size[1], (q[2] - o.z) / o.size[2]) - 1), m = o.join / o.size[0], h = clamp(0.5 + (f[1] - f[0]) / (2 * m)); return mix(f[1], f[0], h) - m * h * (1 - h); };
      let near0 = 0, far = 0.07; for (let k = 0; k < 22; k++) { const m = (near0 + far) / 2; if (field(o.from.map((c, q) => c + d[q] * m)) < 0) near0 = m; else far = m; }
      for (let k = 0; k < 3; k++) p[k] = mix(p[k], o.from[k] + d[k] * near0, bag);
    }
    if (rod > 0) { const a = clamp((z + 0.300) / 0.062), c = Math.hypot(x, y - 0.304); p[2] += 0.040 * a * rod; const w = 1 + (0.30 + 0.9 * a ** 3) * rod * soft(0.020, 0.012, c); p[0] *= w; p[1] = 0.304 + (p[1] - 0.304) * w + (0.022 * a ** 1.3) * rod; } // it lies along the belly and only its end stands off
    grew[i] = Math.max(bag, rod); skin[i] = Math.max(bag * 1.5, rod * 0.7);
  }
}
// eased, a step in and a step back out each time so that nothing shrinks
for (let k = 0; k < 24; k++) {
  const to = P.map((p) => p); for (let i = 0; i < n; i++) { if (id[i] !== i) continue; const g = grew[i]; if (g < 0.001) continue; const f = (k % 2 ? -0.52 : 0.50) * clamp(g * 4), m = [0, 0, 0]; for (const j of near[i]) for (let c = 0; c < 3; c++) m[c] += P[j][c] / near[i].size; to[i] = P[i].map((v, c) => mix(v, m[c], f)); }
  for (let i = 0; i < n; i++) P[i] = to[id[i]];
}
for (let k = 0; k < 8; k++) { const to = skin.slice(); for (let i = 0; i < n; i++) { if (id[i] !== i) continue; let m = 0; for (const j of near[i]) m += skin[j] / near[i].size; to[i] = mix(skin[i], m, 0.5); } for (let i = 0; i < n; i++) skin[i] = to[id[i]]; } // no hard line where the hair thins
const end = normals(), trunk = [];
for (let i = 0; i < n; i++) {
  if (!grew[i] && ![...near[id[i]]].some((j) => grew[j])) continue;
  N[i] = end[id[i]];
  if (at._FLOW) { const f = at._FLOW[i], d = f[0] * N[i][0] + f[1] * N[i][1] + f[2] * N[i][2], v = f.map((x, k) => x - d * N[i][k]), l = Math.hypot(...v); at._FLOW[i] = l > 0.05 ? v.map((x) => x / l) : [0, 0, -1]; }
  trunk.push(i);
}
// it hangs from the belly and never follows a leg: the belly's own bones at that length, read off the midline
const line = (z) => { const sum = new Map(); let all = 0; for (let i = 0; i < first; i++) { const p = was[i]; if (Math.abs(p[0]) > fine.x * 0.6 || start[id[i]][1] > -0.3 || Math.abs(p[2] - z) > 0.05 || p[1] > fine.y) continue; const g = Math.exp(-(((p[2] - z) / 0.025) ** 2)); J[i].forEach((j, c) => { if (W[i][c] && !PLAN.legs.test(bones[j])) { sum.set(j, (sum.get(j) ?? 0) + W[i][c] * g); all += W[i][c] * g; } }); } for (const [j, v] of sum) sum.set(j, v / all); return sum; };
const kept = new Map();
const hold = trunk.filter((i) => grew[i] > 0).map((i) => { const slot = Math.round(was[i][2] * 250) / 250; if (!kept.has(slot)) kept.set(slot, line(slot)); const g = grew[i], sum = new Map([...kept.get(slot)].map(([j, v]) => [j, v * g])); J[i].forEach((j, c) => W[i][c] && sum.set(j, (sum.get(j) ?? 0) + W[i][c] * (1 - g))); const best = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4), all = best.reduce((a, b) => a + b[1], 0); while (best.length < 4) best.push([0, 0]); return [i, best.map((b) => b[0]), best.map((b) => b[1] / all)]; });
for (const [i, j, w] of hold) { J[i] = j; W[i] = w; }

for (const s of prim.listSemantics()) { // the same kinds of numbers as before
  const a = prim.getAttribute(s), Kind = a.getArray().constructor, k = sizes[s], o = new Kind(n * k), top = a.getNormalized() ? { Int8Array: 127, Uint8Array: 255, Int16Array: 32767, Uint16Array: 65535 }[Kind.name] : 0;
  for (let i = 0; i < n; i++) { for (let c = 0; c < k; c++) { const v = at[s][i][c]; o[i * k + c] = top ? Math.round(clamp(v, -1, 1) * top) : s === 'POSITION' ? Math.round(v * 65536) / 65536 : v; } if (s === 'WEIGHTS_0' && top) { let d = top, b = 0; for (let c = 0; c < 4; c++) { d -= o[i * 4 + c]; if (o[i * 4 + c] > o[i * 4 + b]) b = c; } o[i * 4 + b] += d; } }
  a.setArray(o);
}
if (n > 65535) throw new Error('too many points for short triangle lists');
const list = new Uint32Array(tri.flat()); prim.getIndices().setArray(new Uint16Array(list));
mesh.setExtras({ ...mesh.getExtras(), male: 1 });
if (!root.listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
else root.listExtensionsUsed().find((e) => e.extensionName === 'EXT_meshopt_compression').setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(`public/models/${name}.glb`, doc);
console.log(name, first, 'to', n, 'points', tri.length, 'triangles, shaped', trunk.length);

if (name !== 'sparky') { // the lighter triangle lists over the same points
  const old = readFileSync(process.argv[4] ?? `public/models/${name}.bin`), u = new Uint32Array(old.buffer.slice(old.byteOffset, old.byteOffset + old.length)), thin = u[0], rays = u.length - 1 - thin;
  const pos = new Float32Array(P.flat()), nor = new Float32Array(N.flat());
  const [light] = MeshoptSimplifier.simplifyWithAttributes(list, pos, 3, nor, 3, [0.4, 0.4, 0.4], null, thin + 700 * 3, 0.02), joined = list.map((i) => id[i]);
  const [traced] = MeshoptSimplifier.simplify(joined, pos, 3, rays, 0.006, ['Prune']);
  writeFileSync(`public/models/${name}.bin`, Buffer.from(new Uint32Array([light.length, ...light, ...traced]).buffer)); console.log('light', thin / 3, 'to', light.length / 3, 'traced', rays / 3, 'to', traced.length / 3);
}
mkdirSync('tmp/male', { recursive: true });
writeFileSync(`tmp/male/${name}_new.pos`, Buffer.from(new Float32Array(P.flat()).buffer)); writeFileSync(`tmp/male/${name}_new.tri`, Buffer.from(list.buffer));
writeFileSync(`tmp/male/${name}_new.uv`, Buffer.from(new Float32Array(at.TEXCOORD_0.flat()).buffer)); writeFileSync(`tmp/male/${name}_new.skin`, Buffer.from(skin.buffer));
