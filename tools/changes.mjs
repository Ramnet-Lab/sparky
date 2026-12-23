// Follows every leg joint frame by frame, in slow motion, through changes of gait started at many points of the stride.
// Reports angles outside what the two steady gaits use, and sudden turns. node tools/changes.mjs [trot canter]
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
await p.goto('http://127.0.0.1:5199/studio.html?hairs=0&strands=0&shells=0&view=side'); await p.waitForFunction(() => window.sparky && document.title.startsWith('ready'), null, { timeout: 60000 });
const want = process.argv.slice(2), pairs = want.length ? [want] : [['walk', 'trot'], ['trot', 'canter'], ['canter', 'gallop'], ['gallop', 'canter'], ['canter', 'trot'], ['trot', 'walk']];
for (const [from, to] of pairs) console.log(await p.evaluate(([from, to]) => {
  const { stride, horse } = window.sparky, G = stride.gaits, dt = 1 / 300, names = ['', 'elbow', 'knee', 'fetlock'], hind = ['', 'stifle', 'hock', 'fetlock'];
  const read = () => stride.legs.map((l) => [1, 2, 3].map((i) => stride.bend(l, i) * 57.2958));
  const settle = (g, n = 1500) => { for (let i = 0; i < n; i++) stride.update(1 / 120, G[g].speed); };
  const span = {}, jerk = {};
  for (const g of [from, to]) {
    settle(g); let p1, p2;
    for (let i = 0; i < 900; i++) { stride.update(dt, G[g].speed); const now = read(); now.forEach((a, k) => a.forEach((v, j) => { const id = stride.legs[k].k * 3 + j, s = (span[id] ??= [999, -999]); s[0] = Math.min(s[0], v); s[1] = Math.max(s[1], v); if (p2) jerk[id] = Math.max(jerk[id] ?? 0, Math.abs(v - 2 * p1[k][j] + p2[k][j]) / dt / dt / 1000); })); p2 = p1; p1 = now; }
  }
  const out = {}, hard = {};
  for (let n = 0; n < 24; n++) {
    settle(from, 600); for (let i = 0; i < n * 4; i++) stride.update(1 / 120, G[from].speed);
    let p1, p2;
    for (let i = 0; i < 750; i++) {
      stride.update(dt, G[to].speed); const now = read();
      now.forEach((a, k) => a.forEach((v, j) => {
        const l = stride.legs[k], id = l.k * 3 + j, over = Math.max(span[id][0] - v, v - span[id][1]), note = `${l.name} ${l.down ? `down s${l.s.toFixed(2)} F${l.load.toFixed(1)}` : `air t${l.t.toFixed(2)}`} ${(i * dt).toFixed(2)}s v${stride.speed.toFixed(1)} start${n}`;
        if (over > (out[id]?.over ?? 0)) out[id] = { over, v, note };
        if (p2) { const q = Math.abs(v - 2 * p1[k][j] + p2[k][j]) / dt / dt / 1000; if (q > (hard[id]?.q ?? 0)) hard[id] = { q, note }; }
      }));
      p2 = p1; p1 = now;
    }
  }
  return `${from}>${to}\n` + Object.keys(span).map((id) => `  ${id > 2 ? 'hind ' + hind[id - 2] : 'fore ' + names[+id + 1]}: steady ${span[id].map(Math.round).join('..')}` + (out[id] ? `, beyond by ${out[id].over.toFixed(0)} (${out[id].note})` : '') + ` | jerk steady ${jerk[id].toFixed(1)}, change ${hard[id].q.toFixed(1)} (${hard[id].note})`).join('\n');
}, [from, to]));
await b.close();
