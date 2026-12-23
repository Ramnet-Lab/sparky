// Keeps the game's files on the device. Addresses with a tag never change, so they come from the device first;
// the page itself, and anything without a tag, comes fresh when there is a connection.
const BOX = 'sparky-1', HERE = new URL('./', self.location).href;
const lasting = (u) => u.startsWith(HERE) && (/\/assets\/[^?]+-[\w-]{8}\.\w+$/.test(u) || /\?v=\w+$/.test(u));
const stem = (u) => u.replace(/\?.*/, '').replace(/(\/assets\/.+)-[\w-]{8}(\.\w+)$/, '$1$2');

async function put(box, url, answer) {
  if (!answer.ok || answer.status !== 200) return;
  await box.put(url, answer);
  for (const k of await box.keys()) if (k.url !== url && stem(k.url) === stem(url)) await box.delete(k); // the older copy of the same file
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('sparky-') && k !== BOX) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => e.waitUntil((async () => {
  const box = await caches.open(BOX);
  for (const u of e.data?.keep ?? []) if (u.startsWith(HERE) && !(await box.match(u))) try { await put(box, u, await fetch(u, { cache: 'force-cache' })); } catch { /* next time */ }
})()));
self.addEventListener('fetch', (e) => {
  const { request: r } = e;
  if (r.method !== 'GET' || !r.url.startsWith(HERE) || r.headers.has('range')) return;
  if (lasting(r.url)) {
    e.respondWith((async () => {
      const box = await caches.open(BOX), had = await box.match(r.url);
      if (had) return had;
      const got = await fetch(r);
      e.waitUntil(put(box, r.url, got.clone()).catch(() => {}));
      return got;
    })());
  } else {
    const name = r.mode === 'navigate' ? HERE : r.url;
    e.respondWith((async () => {
      const box = await caches.open(BOX);
      try {
        const got = await fetch(r);
        if (got.status === 200) e.waitUntil(box.put(name, got.clone()).catch(() => {}));
        return got;
      } catch (err) { const had = await box.match(name); if (had) return had; throw err; }
    })());
  }
});
