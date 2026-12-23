// Counts mane, forelock and tail hairs that end up inside the body in each gait. node tools/hairdepth.mjs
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
await p.goto('http://127.0.0.1:5199/studio.html?hairs=0&view=side'); await p.waitForFunction(() => window.sparky && document.title.startsWith('ready'), null, { timeout: 60000 });
console.log(JSON.stringify(await p.evaluate(() => {
  const { horse, step, setGait, THREE } = window.sparky, sim = horse.sim, out = {};
  const mesh = horse.meshes.strands, P = mesh.geometry.getAttribute('position'), v = new THREE.Vector3();
  for (const g of ['stand', 'walk', 'trot', 'canter', 'gallop']) {
    setGait(g); for (let i = 0; i < 480; i++) step(1 / 120);
    let worstGuide = 9, inside = 0, all = 0, worst = 0, ms = 0; const where = { mane: 0, tail: 0, fore: 0 };
    for (let i = 0; i < 180; i++) {
      const t0 = performance.now(); step(1 / 60); ms += performance.now() - t0;
      if (i < 60) continue;
      worstGuide = Math.min(worstGuide, sim.worst());
      if (i % 6) continue;
      horse.root.updateMatrixWorld(true); mesh.skeleton.update();
      for (let k = (i * 13) % 97; k < P.count; k += 97) {
        mesh.getVertexPosition(k, v); v.applyMatrix4(mesh.matrixWorld).sub(sim.origin);
        // the same push the shader applies
        const S = mesh.geometry.getAttribute('_skin'), clear = (p, n) => { const dx = v.x - p[0], dy = v.y - p[1], dz = v.z - p[2], dd = dx * n[0] + dy * n[1] + dz * n[2]; if (dd >= 0.002) return; const q = Math.min(1, Math.max(0, (0.13 - Math.hypot(dx, dy, dz)) / 0.08)), up = (0.002 - dd) * q * q * (3 - 2 * q); v.x += n[0] * up; v.y += n[1] * up; v.z += n[2] * up; };
        const a = S.getX(k) * 3, node = S.getY(k), c = node >= 0 && sim.chains.find((o) => node >= o.first && node < o.first + o.p.length);
        if (c) { const t = c.touch[node - c.first], p = c.p[node - c.first]; if (t.on) { const e = t.level - p.dot(t.normal); clear([p.x + t.normal.x * e, p.y + t.normal.y * e, p.z + t.normal.z * e], t.normal.toArray()); } }
        if (a >= 0) clear(sim.wp.subarray(a, a + 3), sim.wn.subarray(a, a + 3));
        const id = sim.nearest(v), j = id * 3, d = sim.depth(v, id), far = Math.hypot(v.x - sim.wp[j], v.y - sim.wp[j + 1], v.z - sim.wp[j + 2]);
        all++; if (d < -0.002 && far < 0.08) { inside++; where[P.getZ(k) < -0.3 ? 'tail' : P.getY(k) > 1.3 && P.getZ(k) > 1.05 ? 'fore' : 'mane']++; worst = Math.min(worst, d); }
      }
    }
    out[g] = { lowestGuideMm: +worstGuide.toFixed(1), insidePct: +(100 * inside / all).toFixed(2), worstMm: +(-worst * 1000).toFixed(0), where, msPerFrame: +(ms / 180).toFixed(2), samples: sim.count };
  }
  return out;
}), null, 1).replace(/\n\s{3,}/g, ' '));
await b.close();
