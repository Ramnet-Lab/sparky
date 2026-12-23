// Measures how far each planted hoof moves over the ground. node tools/hoofslip.mjs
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
  const { horse, stride, step, setGait, speed, THREE } = window.sparky, out = [], joints = {}, v = new THREE.Vector3();
  const mesh = horse.meshes.hoof, P = mesh.geometry.getAttribute('position');
  const sole = stride.legs.map((l) => { const ids = []; for (let i = 0; i < P.count; i += 3) if (P.getY(i) < 0.002 && P.getX(i) > 0 === (l.name[0] === 'L') && P.getZ(i) > 0 === (l.name[1] === 'F')) ids.push(i); return ids; });
  const run = (label, seconds) => {
    const start = stride.legs.map(() => null), air = [0, 0, 0, 0]; let free = 0, n = 0, hi = -9, lo = 9, nose = [9, -9]; toe = 0, flat = 0, sink = 0, landings = 0, travelled = horse.root.position.z;
    for (let t = 0; t < seconds; t += 1 / 60) {
      step(1 / 60); horse.root.updateMatrixWorld(true); mesh.skeleton.update();
      n++; if (stride.airborne) free++; hi = Math.max(hi, stride.lift.y); lo = Math.min(lo, stride.lift.y); nose = [Math.min(nose[0], stride.rock.a), Math.max(nose[1], stride.rock.a)];
      stride.legs.forEach((l, k) => {
        const pts = sole[k].map((i) => mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).clone());
        const low = Math.min(...pts.map((q) => q.y)); sink = Math.min(sink, low);
        for (let i = 1; i < 4; i++) { const t = stride.bend(l, i) * 57.29578, r = (l.range[i] ?? [-9, 9]).map((x) => x * 57.29578), key = l.name[1] + i; const h = (joints[key] ??= [999, -999, r]); h[0] = Math.min(h[0], t); h[1] = Math.max(h[1], t); }
        if (!l.down) { start[k] = null; air[k]++; return; }
        const now = stride.toe(l, new THREE.Vector3());
        if (!start[k]) { start[k] = { toe: now, pts }; landings++; return; }
        toe = Math.max(toe, now.distanceTo(start[k].toe));
        pts.forEach((q, i) => { if (q.y < 0.0015 && start[k].pts[i].y < 0.0015) flat = Math.max(flat, Math.hypot(q.x - start[k].pts[i].x, q.z - start[k].pts[i].z)); });
      });
    }
    out.push(`${label}: ${landings} landings, ${(horse.root.position.z - travelled).toFixed(1)} m travelled, planted toe moved at most ${(toe * 1000).toFixed(2)} mm, sole on the ground ${(flat * 1000).toFixed(1)} mm, deepest sink ${(-sink * 1000).toFixed(1)} mm, ends at ${speed().toFixed(1)} m/s in ${stride.gait} | airborne ${(100 * free / n).toFixed(0)}%, rises ${((hi - lo) * 1000).toFixed(0)} mm, rocks ${((nose[1] - nose[0]) * 57.3).toFixed(1)} deg, off the ground ${air.map((x) => (100 * x / n).toFixed(0)).join('/')}%`);
  };
  for (const g of ['walk', 'trot', 'canter', 'gallop']) { setGait(g); run(`changing to ${g}`, 4); run(g, 4); }
  setGait('walk'); run('gallop down to walk', 8); setGait('trot'); run('walk to trot', 4); setGait('walk'); run('trot to walk', 5); setGait('stand'); run('stopping', 5); run('standing', 3);
  for (const [k, [lo, hi, r]] of Object.entries(joints)) out.push(`joint ${k}: ${lo.toFixed(0)}..${hi.toFixed(0)} deg, allowed ${r.map((x) => x.toFixed(0)).join('..')}`);
  return out;
});
console.log(rows.join('\n')); await b.close();
