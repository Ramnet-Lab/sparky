// Measures how close he comes to each edge of the screen in every gait. node tools/framing.mjs [url]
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
for (const [w, h] of [[390, 844], [844, 390], [820, 1180], [1280, 800]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.goto(process.argv[2] ?? 'http://127.0.0.1:5199/'); await p.waitForFunction(() => document.documentElement.classList.contains('ready'), null, { timeout: 90000 });
  console.log(`${w}x${h}`, JSON.stringify(await p.evaluate(async () => {
    const { horse, camera, setGait, THREE } = window.sparky, v = new THREE.Vector3(), out = {};
    const bar = document.querySelector('nav').getBoundingClientRect().top;
    for (const g of ['stand', 'walk', 'trot', 'canter', 'gallop']) {
      setGait(g); const e = { left: 1e9, right: 1e9, top: 1e9, aboveBar: 1e9 }, t0 = performance.now();
      while (performance.now() - t0 < 6000) {
        await new Promise(requestAnimationFrame);
        for (const m of [horse.meshes.strands, horse.meshes.hoof, horse.meshes.body ?? horse.meshes.skin].filter(Boolean)) {
          const n = m.geometry.getAttribute('position').count;
          for (let k = Math.floor(Math.random() * 97); k < n; k += 97) { // a different set of hairs each frame, root to tip
            m.getVertexPosition(k, v); v.applyMatrix4(m.matrixWorld).project(camera);
            const x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
            e.left = Math.min(e.left, x); e.right = Math.min(e.right, innerWidth - x); e.top = Math.min(e.top, y); e.aboveBar = Math.min(e.aboveBar, bar - y);
          }
        }
      }
      out[g] = Object.values(e).map(Math.round).join(' ');
    }
    return out;
  })));
  await p.close();
}
await b.close();
