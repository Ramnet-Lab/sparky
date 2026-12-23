/** How quick this device's graphics are: milliseconds for one fixed piece of shading work. Smaller is quicker. */
import * as THREE from 'three/webgpu';
import { Fn, Loop, float, sin, screenUV, vec4 } from 'three/tsl';

export async function measure(renderer) {
  const device = renderer.backend.device;
  if (!device) return Infinity;
  const target = new THREE.RenderTarget(1024, 1024, { depthBuffer: false }), m = new THREE.NodeMaterial();
  m.fragmentNode = Fn(() => { const x = screenUV.x.mul(7).add(screenUV.y).toVar(); Loop(160, () => { x.assign(sin(x.mul(1.7).add(0.31)).mul(1.9).add(x.mul(float(0.2)))); }); return vec4(x, x, x, 1); })();
  const quad = new THREE.QuadMesh(m);
  const go = async (n) => { const t = performance.now(); for (let i = 0; i < n; i++) { renderer.setRenderTarget(target); quad.render(renderer); } await device.queue.onSubmittedWorkDone(); return (performance.now() - t) / n; };
  await go(2); // builds the shader and wakes the graphics chip
  let best = Infinity;
  for (let i = 0; i < 4; i++) best = Math.min(best, await go(6));
  renderer.setRenderTarget(null);
  target.dispose(); m.dispose();
  return best;
}
