// Where the game's files are. The tag after ?v= changes only when the file does, so a copy once fetched stays good.
import { DefaultLoadingManager } from 'three/webgpu';
import tags from 'virtual:files';

const BASE = import.meta.env.BASE_URL;
export const at = (name) => `${BASE}${name}${tags[name] ? `?v=${tags[name]}` : ''}`;
DefaultLoadingManager.setURLModifier((url) => (url.startsWith(BASE) && !url.includes('?') ? at(url.slice(BASE.length)) : url));

/** Keeps everything the game has fetched on the device, so the next visit starts at once. */
export function keep() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(`${BASE}sw.js`).then(() => navigator.serviceWorker.ready).then((r) => {
    const all = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin));
    r.active.postMessage({ keep: [...new Set(all)] });
  }).catch(() => {}); // (a private window may refuse; the game plays the same)
}
