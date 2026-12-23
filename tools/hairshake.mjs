// Measures mane and tail shake: fast wobble of every lock with uneven frame times. node tools/hairshake.mjs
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
  const { horse, step, setGait, stride, THREE } = window.sparky, sim = horse.sim, out = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [hz, noise] of [[60, 0.2]]) for (const g of ['stand', 'walk', 'trot', 'canter', 'gallop']) {
    setGait(g); for (let i = 0; i < 1200; i++) step(1 / 120);
    const track = sim.chains.map(() => ({ hair: [], groom: [] })), T = []; let ms = 0, t = 0, worst = 9, spread = 0;
    for (let i = 0; i < hz * 3; i++) { const dt = (1 + (rnd() - 0.5) * 2 * noise) / hz, t0 = performance.now(); step(dt); ms += performance.now() - t0; t += dt; T.push(t);
      sim.chains.forEach((c, k) => { track[k].hair.push(c.p.at(-1).clone()); track[k].groom.push(c.b.at(-1).clone()); });
      if (i % 10 === 0) worst = Math.min(worst, sim.worst()); }
    // wobble faster than about 8 times a second: distance from a straight line through the points 30 ms either side
    const shake = (P) => { let s = 0, m = 0, n = 0; for (let i = 0; i < P.length; i++) { let a = i, b = i; while (a > 0 && T[i] - T[a] < 0.03) a--; while (b < P.length - 1 && T[b] - T[i] < 0.03) b++; if (T[i] - T[a] < 0.03 || T[b] - T[i] < 0.03) continue; const f = (T[i] - T[a]) / (T[b] - T[a]), d = P[a].clone().lerp(P[b], f).distanceTo(P[i]) * 1000; s += d * d; n++; m = Math.max(m, d); } return [Math.sqrt(s / n), m]; };
    for (const kind of ['mane', 'fore', 'tail']) { const ids = sim.chains.map((c, k) => (c.kind === kind ? k : -1)).filter((k) => k >= 0); const h = ids.map((k) => shake(track[k].hair)), r = ids.map((k) => shake(track[k].groom)); const avg = (x) => (x.reduce((a, b) => a + b[0], 0) / x.length).toFixed(2), mx = (x) => Math.max(...x.map((y) => y[1])).toFixed(1);
      out.push(`${hz} Hz ${g} ${kind}: hair ${avg(h)} mm (worst ${mx(h)}), his own body motion there ${avg(r)} mm (worst ${mx(r)})`); }
    out.push(`   ${(ms / hz / 3).toFixed(1)} ms per frame, lowest guide ${worst.toFixed(1)} mm above the skin`);
  }
  return out; });
console.log(rows.join('\n')); await b.close();
