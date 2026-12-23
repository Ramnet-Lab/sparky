// Headless screenshots of a served page. node tools/shot.mjs OUT_DIR WxH name=url [name=url ...]
import { chromium } from 'playwright';
import { mkdirSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';

/** Newest full Chromium already on this machine, or undefined to let Playwright pick. */
function installedChromium() {
  const root = `${homedir()}/Library/Caches/ms-playwright`;
  if (!existsSync(root)) return undefined;
  const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]);
  return dirs.map((d) => `${root}/${d}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`).find(existsSync);
}

const [out, size, ...jobs] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: installedChromium(), headless: true, args: ['--headless=new', '--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width, height } });
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 600)));
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 600)));
for (const j of jobs) {
  const i = j.indexOf('=');
  await page.goto(j.slice(i + 1), { waitUntil: 'load' });
  await page.waitForFunction(() => document.title.startsWith('ready'), null, { timeout: 60000 }).catch(() => console.log('TIMEOUT', j));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${j.slice(0, i)}.png` });
  console.log(j.slice(0, i), await page.title());
}
await browser.close();
