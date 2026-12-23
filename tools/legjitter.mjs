// Popping and jitter of every leg joint: sudden changes of turning speed from one drawn frame to the next, against the pose without ground contact. node tools/legjitter.mjs
import { chromium } from 'playwright';
import { readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';

/** Newest full Chromium already on this machine, or undefined to let Playwright pick. */
function installedChromium() {
  const root = `${homedir()}/Library/Caches/ms-playwright`;
  if (!existsSync(root)) return undefined;
  const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]);
  return dirs.map((d) => `${root}/${d}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`).find(existsSync);
}

const b = await chromium.launch({ headless: true, executablePath: installedChromium(), args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-features=Vulkan'] });
const p = await b.newPage({ viewport: { width: 500, height: 400 } });
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto('http://127.0.0.1:5199/studio.html?hairs=0&view=side');
await p.waitForFunction(() => window.sparky && document.title.startsWith('ready'), null, { timeout: 60000 });
const rows = await p.evaluate(() => {
  const { horse, stride, THREE } = window.sparky, out = [], G = stride.gaits, HZ = 60;
  const rides = [['walk', 'walk'], ['trot', 'trot'], ['canter', 'canter'], ['gallop', 'gallop'], ['trot', 'walk'], ['walk', 'trot'], ['walk', 'stand'], ['stand', 'walk'], ['gallop', 'trot']];
  const names = { F: ['shoulder', 'elbow', 'knee', 'fetlock', 'hoof'], H: ['hip', 'stifle', 'hock', 'fetlock', 'hoof'] };
  for (const [from, to] of rides) {
    const set = (g) => G[g]?.speed ?? 0;
    for (let i = 0; i < 600; i++) stride.update(1 / HZ, set(from));
    const rec = stride.legs.map(() => names.F.map(() => ({ fin: [], raw: [] }))), down = stride.legs.map(() => []), info = stride.legs.map(() => []);
    for (let i = 0; i < 240; i++) { stride.update(1 / HZ, set(to));
      stride.legs.forEach((l, k) => { down[k].push(l.down); info[k].push(`${l.down ? 'down s' + l.s.toFixed(2) : 'air t' + l.t.toFixed(2)}`);
        l.chain.forEach((b, j) => { rec[k][j].fin.push(b.quaternion.clone()); rec[k][j].raw.push(l.aim[l.parts.indexOf(b)].clone()); }); }); }
    // second difference of the rotation, degrees per frame squared: a smooth motion stays small, a pop is a spike
    const jerk = (Q) => { const r = []; const step = (a, b) => { const q = a.clone().invert().multiply(b); if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w); return new THREE.Vector3(q.x, q.y, q.z).multiplyScalar(2 * 57.3); }; for (let i = 2; i < Q.length; i++) r.push(step(Q[i - 1], Q[i]).sub(step(Q[i - 2], Q[i - 1])).length()); return r; };
    const line = [];
    for (const [end, legs] of [['F', [0, 1]], ['H', [2, 3]]]) names[end].forEach((n, j) => {
      let m = 0, mr = 0, s = 0, sr = 0, c = 0, where = '';
      for (const k of legs) { const a = jerk(rec[k][j].fin), r = jerk(rec[k][j].raw); a.forEach((x, i) => { if (x > m) { m = x; where = `${stride.legs[k].name} ${info[k][i]} > ${info[k][i + 1]} > ${info[k][i + 2]}`; } s += x * x; c++; }); r.forEach((x) => { mr = Math.max(mr, x); sr += x * x; }); }
      line.push(`  ${end} ${n.padEnd(8)} worst ${m.toFixed(1)} (pose alone ${mr.toFixed(1)})  usual ${Math.sqrt(s / c).toFixed(2)} (${Math.sqrt(sr / c).toFixed(2)})  at ${where}`);
    });
    out.push(`${from} > ${to}`, ...line);
  }
  return out; });
console.log(rows.join('\n')); await b.close();
