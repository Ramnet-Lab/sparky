// Composes the foliage atlas and bark for the trees from CC0 photo scans (ambientcg.com). node tools/make_trees.mjs
// Needs curl, unzip, magick and cwebp. Sources are kept in tmp/tree_src.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';

const SRC = 'tmp/tree_src', OUT = 'public/world/trees';
mkdirSync(SRC, { recursive: true }); mkdirSync(OUT, { recursive: true });
const run = (cmd, ...a) => execFileSync(cmd, a);

function source(id, fmt) {
  const dir = `${SRC}/${id}`;
  if (!existsSync(dir)) {
    mkdirSync(dir);
    run('curl', '-sfL', '-o', `${dir}.zip`, `https://ambientcg.com/get?file=${id}_1K-${fmt}.zip`);
    run('unzip', '-oq', `${dir}.zip`, '-d', dir);
  }
  const find = (end) => { const f = readdirSync(dir).find((n) => n.endsWith(end)); return `data:image/${fmt === 'PNG' ? 'png' : 'jpeg'};base64,${readFileSync(`${dir}/${f}`).toString('base64')}`; };
  return { color: find(`_Color.${fmt.toLowerCase()}`), alpha: fmt === 'PNG' ? find('_Opacity.png') : null };
}

const leaves = { oak: source('LeafSet022', 'PNG'), elm: source('LeafSet001', 'PNG'), cedar: source('LeafSet019', 'PNG'), brush: source('LeafSet024', 'PNG') };

function installedChromium() {
  const root = `${homedir()}/Library/Caches/ms-playwright`;
  if (!existsSync(root)) return undefined;
  const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]);
  return dirs.map((d) => `${root}/${d}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`).find(existsSync);
}
const browser = await chromium.launch({ headless: true, executablePath: installedChromium() });
const page = await browser.newPage();

const atlas = await page.evaluate(async (leaves) => {
  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  /** Cuts each leaf of a scan out as its own picture, by walking the islands of its opacity map. */
  async function cut({ color, alpha }) {
    const c = await load(color), a = await load(alpha), W = c.width, H = c.height;
    const k = canvas(W, H), x = k.getContext('2d', { willReadFrequently: true });
    x.drawImage(a, 0, 0); const mask = x.getImageData(0, 0, W, H).data;
    x.drawImage(c, 0, 0); const img = x.getImageData(0, 0, W, H);
    for (let i = 0; i < W * H; i++) img.data[i * 4 + 3] = mask[i * 4];
    const seen = new Uint8Array(W * H), out = [];
    for (let s = 0; s < W * H; s++) {
      if (seen[s] || mask[s * 4] < 40) continue;
      const stack = [s], ids = []; seen[s] = 1; let x0 = W, x1 = 0, y0 = H, y1 = 0;
      while (stack.length) {
        const p = stack.pop(), px = p % W, py = (p / W) | 0; ids.push(p);
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const q = p + dy * W + dx;
          if (px + dx >= 0 && px + dx < W && q >= 0 && q < W * H && !seen[q] && mask[q * 4] >= 40) { seen[q] = 1; stack.push(q); }
        }
      }
      if (ids.length < 4000) continue;
      const one = canvas(x1 - x0 + 1, y1 - y0 + 1), ox = one.getContext('2d'), d = ox.createImageData(one.width, one.height);
      for (const p of ids) { const q = (((p / W) | 0) - y0) * one.width + (p % W) - x0; for (let j = 0; j < 4; j++) d.data[q * 4 + j] = img.data[p * 4 + j]; }
      ox.putImageData(d, 0, 0); out.push(one);
    }
    return out;
  }

  let seed = 7;
  const rand = (a = 0, b = 1) => { seed = (Math.imul(seed, 48271) >>> 0) % 2147483647; return a + (b - a) * (seed / 2147483647); };
  const T = 512, sheet = canvas(T * 2, T * 2), g = sheet.getContext('2d');

  /** One leaf drawn from its stalk at (x, y), pointing along ang (0 is up the picture). */
  function leaf(img, x, y, ang, len, shade, squash) {
    g.save(); g.translate(x, y); g.rotate(ang);
    const h = len, w = (img.width / img.height) * len * squash;
    g.filter = `brightness(${shade})`;
    g.drawImage(img, -w / 2, -h, w, h); g.restore();
  }
  function twig(x0, y0, cx, cy, x1, y1, w) {
    g.strokeStyle = '#4a3d2e'; g.lineCap = 'round'; g.lineWidth = w;
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
  }
  const at = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

  /** A leafy sprig seen flat: a stem from the bottom middle, side shoots, leaves crowding each shoot. */
  function cluster(set, ox, oy, { shoots, per, len, light, spread }) {
    g.save(); g.beginPath(); g.rect(ox, oy, T, T); g.clip();
    const sx = ox + T / 2, sy = oy + T - 6, list = [];
    for (let i = 0; i < shoots; i++) {
      const a = (i / (shoots - 1) - 0.5) * spread + rand(-0.18, 0.18), r = rand(0.55, 1) * (T * 0.82 - Math.abs(a) * T * 0.14);
      const bx = sx + rand(-10, 10), by = sy - rand(0, T * 0.34), ex = Math.min(ox + T - len, Math.max(ox + len, sx + Math.sin(a) * r)), ey = Math.max(oy + len, sy - Math.cos(a) * r);
      list.push([bx, by, (bx + ex) / 2 + rand(-40, 40), (by + ey) / 2 + rand(-10, 50), ex, ey]);
    }
    twig(sx, sy + 8, sx, sy - 60, sx + rand(-20, 20), sy - T * 0.4, 9);
    // back layers first and darker, so the sprig has depth of its own
    for (let layer = 0; layer < 3; layer++) {
      for (const s of list) {
        if (layer === 1) twig(...s, 4);
        for (let k = 0; k < per; k++) {
          const t = rand(0.12, 1), x = at(s[0], s[2], s[4], t), y = at(s[1], s[3], s[5], t);
          const dir = Math.atan2(s[4] - s[0], -(s[5] - s[1])) + (k % 2 ? 1 : -1) * rand(0.35, 1.5);
          leaf(set[(rand() * set.length) | 0], x, y, dir, len * rand(0.7, 1.15), light * (0.62 + layer * 0.2) * rand(0.85, 1.15), rand(0.65, 1));
        }
      }
    }
    for (const s of list) for (let k = -1; k <= 1; k++) leaf(set[(rand() * set.length) | 0], s[4], s[5], Math.atan2(s[4] - s[2], -(s[5] - s[3])) + k * 0.7, len * rand(0.8, 1.1), light * rand(0.95, 1.2), rand(0.7, 1));
    g.restore();
  }

  const oak = await cut(leaves.oak), elm = await cut(leaves.elm), cedar = await cut(leaves.cedar), brush = await cut(leaves.brush);
  cluster(oak, 0, 0, { shoots: 11, per: 22, len: 43, light: 0.92, spread: 2.6 });
  cluster(elm, T, 0, { shoots: 12, per: 23, len: 34, light: 1.0, spread: 2.5 });
  // juniper: the scanned sprays lie flat with the stalk at the right, so each is stood up and fanned
  g.save(); g.beginPath(); g.rect(0, T, T, T); g.clip();
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 17; i++) {
    const a = (i / 16 - 0.5) * 2.5 + rand(-0.2, 0.2), img = cedar[(rand() * cedar.length) | 0], len = T * rand(0.3, 0.55);
    g.save(); g.translate(T / 2 + rand(-30, 30) + Math.sin(a) * rand(0, 90), T * 2 - 8 - rand(0, T * 0.36) * (layer * 0.6));
    g.rotate(a + Math.PI / 2); g.filter = `brightness(${(0.6 + layer * 0.22) * rand(0.85, 1.15)})`;
    g.drawImage(img, -len, -len * (img.height / img.width) * 0.7, len, len * (img.height / img.width) * 1.4); g.restore();
  }
  g.restore();
  cluster(brush, T, T, { shoots: 13, per: 20, len: 33, light: 0.95, spread: 2.9 });

  // color and coverage leave the page apart: a canvas would throw away the color under clear pixels
  const src = g.getImageData(0, 0, T * 2, T * 2).data;
  const col = canvas(T * 2, T * 2), cg = col.getContext('2d'), mk = canvas(T * 2, T * 2), mg = mk.getContext('2d');
  const C = cg.createImageData(T * 2, T * 2), M = mg.createImageData(T * 2, T * 2), mean = [];
  for (let t = 0; t < 4; t++) {
    const s = [0, 0, 0]; let n = 0;
    for (let y = (t >> 1) * T; y < ((t >> 1) + 1) * T; y++) for (let x = (t & 1) * T; x < ((t & 1) + 1) * T; x++) { const i = (y * T * 2 + x) * 4; if (src[i + 3] > 200) { s[0] += src[i]; s[1] += src[i + 1]; s[2] += src[i + 2]; n++; } }
    mean.push(s.map((v) => v / n));
  }
  for (let y = 0; y < T * 2; y++) for (let x = 0; x < T * 2; x++) {
    const i = (y * T * 2 + x) * 4, a = src[i + 3], m = mean[(y >= T) * 2 + (x >= T)];
    for (let j = 0; j < 3; j++) { C.data[i + j] = a > 24 ? src[i + j] : m[j]; M.data[i + j] = a; }
    C.data[i + 3] = M.data[i + 3] = 255;
  }
  cg.putImageData(C, 0, 0); mg.putImageData(M, 0, 0);
  return { color: col.toDataURL(), alpha: mk.toDataURL(), mean };
}, leaves);
await browser.close();

for (const k of ['color', 'alpha']) writeFileSync(`${SRC}/atlas_${k}.png`, Buffer.from(atlas[k].split(',')[1], 'base64'));
run('magick', `${SRC}/atlas_color.png`, `${SRC}/atlas_alpha.png`, '-alpha', 'off', '-compose', 'CopyOpacity', '-composite', `${SRC}/atlas.png`);
run('cwebp', '-quiet', '-exact', '-q', '86', '-alpha_q', '90', `${SRC}/atlas.png`, '-o', `${OUT}/leaves.webp`);
source('Bark001', 'JPG');
run('magick', `${SRC}/Bark001/Bark001_1K-JPG_Color.jpg`, '-resize', '512x512', `${SRC}/bark.png`);
run('cwebp', '-quiet', '-q', '84', `${SRC}/bark.png`, '-o', `${OUT}/bark.webp`);
console.log('mean leaf color per tile', atlas.mean.map((m) => m.map(Math.round).join(',')).join(' | '));
