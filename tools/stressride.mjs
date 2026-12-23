// Hundreds of random gait changes at random moments and frame rates: he must stay up and no planted hoof may move.
// node tools/stressride.mjs [changes]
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
const rows = await p.evaluate((count) => {
  const { stride, THREE, horse } = window.sparky, G = stride.gaits, names = ['stand', 'walk', 'trot', 'canter', 'gallop'], v = new THREE.Vector3(), out = [];
  let seed = 11, gait = 'stand', falls = 0, bad = {}, worstLow = 0, worstRock = 0, slip = 0, sink = 0, at = '', shown = 0, slipAt = '', frames = 0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const held = stride.legs.map(() => null), last = stride.legs.map(() => null); let log = [];
  for (let n = 0; n < count; n++) {
    const from = gait; do gait = names[Math.floor(rnd() * 5)]; while (gait === from);
    const hz = [30, 60, 120][Math.floor(rnd() * 3)], time = 0.4 + rnd() * 5; let down = false;
    for (let t = 0; t < time; t += 1 / hz) {
      stride.update((1 / hz) * (0.8 + 0.4 * rnd()), G[gait]?.speed ?? 0); horse.root.updateMatrixWorld(true); frames++;
      const low = stride.ref.y - stride.lift.y, rock = Math.abs(stride.rock.a - stride.ref.a) * 57.3;
      log.push(`${gait} ${t.toFixed(2)} ${stride.gait} v${stride.speed.toFixed(1)} y${(stride.lift.y * 1000).toFixed(0)}/${(stride.ref.y * 1000).toFixed(0)} rock${(stride.rock.a * 57.3).toFixed(0)}/${(stride.ref.a * 57.3).toFixed(0)} ` + stride.legs.map((l) => (l.down ? `_${l.s.toFixed(2)}F${l.load.toFixed(1)}` : `^${l.t.toFixed(2)}`)).join(' ')); if (log.length > 9) log.shift();
      worstLow = Math.max(worstLow, low); if (rock > worstRock) { worstRock = rock; at = `${from}>${gait}`; }
      if (!down && (low > 0.15 || rock > 25)) { down = true; falls++; bad[`${from}>${gait}`] = (bad[`${from}>${gait}`] ?? 0) + 1; if (shown++ < 2) out.push(...log, '--'); }
      if (low > 1) break;
      stride.legs.forEach((l, k) => { stride.toe(l, v); if (!l.down) { held[k] = null; return; } if (!held[k]) held[k] = v.clone(); const m = Math.hypot(held[k].x - v.x, held[k].z - v.z); if (m > slip) { slip = m; slipAt = `${from}>${gait} at ${hz} Hz`; } sink = Math.max(sink, Math.abs(held[k].y - v.y)); });
    }
    if (down) { stride.lift.y = stride.lift.v = stride.rock.a = stride.rock.v = 0; }
  }
  out.push(`${count} changes, ${frames} frames: ${falls} stumbles ${JSON.stringify(bad)}, lowest ${(worstLow * 1000).toFixed(0)} mm under his stride, most off level ${worstRock.toFixed(1)} deg (${at}), planted toe moved at most ${(slip * 1000).toFixed(2)} mm along the ground (${slipAt}), ${(sink * 1000).toFixed(1)} mm up or down`);
  return out;
}, +(process.argv[2] ?? 300));
console.log(rows.join('\n')); await b.close();
