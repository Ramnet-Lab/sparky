// How far the root of every mane, forelock and tail hair moves against the skin it grows from, in each gait. node tools/hairroots.mjs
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
  const { horse, step, setGait, THREE } = window.sparky, { hair, coat } = horse.meshes, out = [];
  const H = hair.geometry.getAttribute('_hair'), HP = hair.geometry.getAttribute('position'), CP = coat.geometry.getAttribute('position');
  const v = new THREE.Vector3(), w = new THREE.Vector3(), pick = [];
  for (let i = 0; i < H.count; i += 2) if (H.getY(i) === 0 && pick.length < 9999) {
    v.fromBufferAttribute(HP, i); let best = 9, id = 0;
    for (let k = 0; k < CP.count; k++) { const d = (CP.getX(k) - v.x) ** 2 + (CP.getY(k) - v.y) ** 2 + (CP.getZ(k) - v.z) ** 2; if (d < best) { best = d; id = k; } }
    pick.push([i, id, Math.sqrt(best), v.z < -0.3 ? 'tail' : v.z > 1.05 ? 'fore' : 'mane']);
  }
  const at = (m, i, o) => { m.getVertexPosition(i, o); return o.applyMatrix4(m.matrixWorld); };
  for (const g of ['walk', 'trot', 'canter', 'gallop']) {
    setGait(g); for (let i = 0; i < 480; i++) step(1 / 120);
    const worst = { mane: 0, fore: 0, tail: 0 };
    for (let i = 0; i < 40; i++) { for (let k = 0; k < 2; k++) step(1 / 120); horse.root.updateMatrixWorld(true); hair.skeleton.update(); coat.skeleton.update();
      for (const [h, c, rest, kind] of pick) worst[kind] = Math.max(worst[kind], Math.abs(at(hair, h, v).distanceTo(at(coat, c, w)) - rest) * 1000); }
    out.push(`${g}: ${pick.length} roots, farthest any root moved from its skin: ${Object.entries(worst).map(([k, x]) => `${k} ${x.toFixed(1)} mm`).join(', ')}`);
  }
  return out; });
console.log(rows.join('\n')); await b.close();
