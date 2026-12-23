// Gives every file in public/ an address that changes with its content, so a device can keep it for good and never mixes an old model with new code.
// Also puts the early downloads into the page's head.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return f.startsWith('.') ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
const EARLY = [
  ['models/sparky.glb', 'fetch'], ['models/cuervo.glb', 'fetch'], ['models/cuervo.bin', 'fetch'], ['models/gaits.json', 'fetch'], ['models/trace.bin', 'fetch'],
  ['textures/coat_summer.webp', 'image'], ['textures/hair.webp', 'image'], ['world/trees/leaves.webp', 'image'], ['world/terrain/thatch.webp', 'image'], ['world/terrain/dirt.webp', 'image'],
];

export default function files() {
  let live = false, tags = {};
  return {
    name: 'sparky-files',
    configResolved(c) {
      live = c.command === 'serve';
      if (!live) for (const p of walk(c.publicDir)) { const name = relative(c.publicDir, p); if (/^(models|textures|world|sounds)\//.test(name)) tags[name] = createHash('sha1').update(readFileSync(p)).digest('hex').slice(0, 8); }
    },
    resolveId: (id) => (id === 'virtual:files' ? '\0files' : null),
    load: (id) => (id === '\0files' ? `export default ${JSON.stringify(tags)}` : null),
    transformIndexHtml: () => (live ? [] : EARLY.map(([f, as]) => ({ tag: 'link', injectTo: 'head', attrs: { rel: 'preload', as, crossorigin: '', href: `./${f}?v=${tags[f]}` } }))),
  };
}
