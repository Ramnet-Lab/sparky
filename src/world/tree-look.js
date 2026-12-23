/** How the trees are shaded, and the flat stand-ins photographed from them for the far distance. */
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, Fn, cameraPosition, cameraViewMatrix, clamp, cos, cross, dFdx, dFdy, diffuseColor, dot, float, floor, fract, fwidth, instancedBufferAttribute, int, log2, max, mix, mod,
  normalGeometry, normalLocal, normalView, normalize, positionGeometry, positionLocal, positionView, positionViewDirection, positionWorld, pow, property, screenCoordinate, select, sign, sin,
  smoothstep, step, texture, uniform, uniformArray, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { gustAt, share, worldXZ } from './space.js';

const leafThin = property('float', 'leafThin');

/** Wrapped sunlight plus the glow of sun coming through leaves toward the eye. */
class FoliageLightingModel extends THREE.PhongLightingModel {
  constructor() { super(false); }

  // the rim of glowing leaves against a low sun; added unshadowed so it reads the same inside and beyond shadow range
  indirect(builder) {
    super.indirect(builder);
    builder.context.reflectedLight.indirectDiffuse.addAssign(diffuseColor.rgb.mul(share.sunlight).mul(leafThin.mul(0.12).add(0.05)));
    const toward = clamp(dot(positionViewDirection, cameraViewMatrix.transformDirection(share.sun).negate()), 0, 1);
    builder.context.reflectedLight.indirectDiffuse.addAssign(diffuseColor.rgb.mul(vec3(1.3, 1.0, 0.25)).mul(share.sunlight).mul(pow(toward, 5).mul(leafThin).mul(0.55)));
  }

  direct({ lightDirection: L, lightColor, reflectedLight }) {
    const nl = dot(normalView, L), w = leafThin.mul(0.45).add(0.05);
    const diff = clamp(nl.add(w).div(w.add(1)), 0, 1);
    reflectedLight.directDiffuse.addAssign(lightColor.mul(diffuseColor.rgb).mul(diff.mul(1 / Math.PI)));
    const toward = clamp(dot(positionViewDirection, L.negate()), 0, 1);
    const through = pow(toward, 3).mul(0.45).add(clamp(nl.negate(), 0, 1).mul(0.1)).add(0.04).mul(leafThin);
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(vec3(1.25, 1.2, 0.32)).mul(lightColor).mul(through));
  }
}

class FoliageMaterial extends THREE.MeshLambertNodeMaterial {
  setupLightingModel() { return new FoliageLightingModel(); }
}

/** Screen pattern from 0 to 1 that two levels of detail split between them while they change over. */
const dither = (shift = 0) => fract(fract(dot(screenCoordinate.xy.add(shift), vec2(0.06711056, 0.00583715))).mul(52.9829189));

/** Coverage is raised as the texture shrinks, or leaves thin away to nothing with distance. */
const covered = (a, coord, size) => {
  const t = coord.mul(size), mip = log2(max(max(fwidth(t.x), fwidth(t.y)), 1));
  return a.mul(mip.mul(0.28).add(1));
};

const rotate = (v, yaw) => vec3(v.x.mul(cos(yaw)).add(v.z.mul(sin(yaw))), v.y, v.z.mul(cos(yaw)).sub(v.x.mul(sin(yaw))));

/** Material for the real geometry, bark and leaves together so each tree is one draw. */
export function makeNear(maps, tint, cut) {
  const m = new FoliageMaterial();
  const a = attribute('a', 'vec4'), leaf = step(0.01, a.z), ao = a.w;
  const span = varying(instancedBufferAttribute(cut, 'vec2'));
  const leafTex = texture(maps.leaves, uv()), barkTex = texture(maps.bark, uv());
  const kept = () => { const d = dither(); return step(span.x, d).mul(float(1).sub(step(span.y, d))); };
  const alpha = () => mix(float(1), covered(leafTex.a, uv(), 1024), leaf);

  m.side = THREE.DoubleSide;
  m.colorNode = Fn(() => {
    leafThin.assign(leaf.mul(ao.mul(ao)));
    return mix(barkTex.rgb.mul(uniform(tint.bark)), leafTex.rgb.mul(uniform(tint.leaf)), leaf).mul(mix(1, ao, 0.3));
  })();
  // leaves brushing past the eye, or hanging between it and him, melt away so a follow camera never loses him in a crown
  const toHim = share.horse.add(vec3(0, 1.3, 0)).sub(cameraPosition), ray = positionWorld.sub(cameraPosition);
  const along = dot(ray, toHim).div(dot(toHim, toHim)), off = ray.sub(toHim.mul(along)).length();
  const hides = float(1).sub(smoothstep(0.9, 1.9, off)).mul(float(1).sub(smoothstep(0.72, 0.9, along)));
  const clearEye = smoothstep(0.7, 2.6, positionView.z.negate()).mul(float(1).sub(hides.mul(0.92)));
  // a card seen edge on would show as a streak
  const edge = abs(dot(normalize(cross(dFdx(positionView), dFdy(positionView))), positionViewDirection));
  const seen = step(dither(5), clearEye).mul(smoothstep(0.04, 0.3, edge));
  m.opacityNode = alpha().mul(kept()).mul(mix(float(1), seen, leaf));
  m.alphaTest = 0.42;
  m.maskShadowNode = alpha().greaterThan(0.45).and(kept().greaterThan(0.5));
  m.aoNode = ao;

  // cards keep the crown's normal on both faces
  const n = normalize(varying(cameraViewMatrix.transformDirection(normalLocal)));
  // bark relief from the photograph's own light and dark
  const h = barkTex.r.mul(float(1).sub(leaf)).mul(0.02);
  const px = dFdx(positionView), py = dFdy(positionView), r1 = cross(py, n), r2 = cross(n, px), det = dot(px, r1);
  const grad = r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(sign(det));
  m.normalNode = normalize(n.mul(abs(det)).sub(grad));

  const w = a.x, gust = gustAt(worldXZ(positionLocal)), t = share.time;
  const lean = gust.mul(w.mul(w)).mul(0.14).mul(sin(t.mul(1.15).add(a.y)).mul(0.4).add(0.75));
  const flutter = sin(t.mul(9).add(a.y.mul(13)).add(positionLocal.y.mul(5)).add(positionLocal.x.mul(7))).mul(a.z).mul(gust).mul(0.022);
  m.positionNode = positionLocal
    .add(vec3(share.wind.x, 0, share.wind.y).mul(lean))
    .add(vec3(0, sin(t.mul(2.1).add(a.y.mul(3))).mul(w).mul(gust).mul(0.035), 0))
    .add(normalLocal.mul(flutter));
  // leaves look up their shadow a little way toward the sun, so only other things shade them, never their own clump
  m.receivedShadowPositionNode = positionWorld.add(share.sun.mul(mix(0.06, 2.6, leaf)));
  return m;
}

const VIEWS = 8;

/** Photographs every individual from eight sides: color in one sheet, its normals in another. */
export async function bake(renderer, variants, maps, cell) {
  const rows = variants.length;
  const target = () => new THREE.RenderTarget(cell * VIEWS, cell * rows, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
  const color = target(), normals = target();
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera();
  const a = attribute('a', 'vec4'), leaf = step(0.01, a.z);
  const leafTex = texture(maps.leaves, uv()), barkTex = texture(maps.bark, uv());
  const flat = (node) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    m.colorNode = vec4(node, 1);
    m.opacityNode = mix(float(1), covered(leafTex.a, uv(), 1024), leaf);
    m.alphaTest = 0.42;
    return m;
  };
  const old = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
  renderer.autoClear = false;

  for (const [sheet, clear, pick] of [
    // color is kept as its square root so the shade inside a crown does not band
    [color, [0.3, 0.34, 0.18], (v) => mix(barkTex.rgb.mul(uniform(v.tint.bark)), leafTex.rgb.mul(uniform(v.tint.leaf)), leaf).mul(mix(1, a.w, 0.8)).sqrt()],
    [normals, [0.5, 0.8, 0.5], () => normalize(normalGeometry).mul(0.5).add(0.5)],
  ]) {
    renderer.setClearColor(new THREE.Color().setRGB(...clear, THREE.LinearSRGBColorSpace), 0);
    sheet.scissorTest = false;
    sheet.viewport.set(0, 0, sheet.width, sheet.height);
    renderer.setRenderTarget(sheet);
    renderer.clear();
    sheet.scissorTest = true;
    for (let r = 0; r < rows; r++) {
      const v = variants[r], mesh = new THREE.Mesh(v.geometry, flat(pick(v)));
      mesh.frustumCulled = false;
      scene.add(mesh);
      const mid = (v.top + v.bottom) / 2, half = (v.top - v.bottom) / 2;
      cam.left = -v.half; cam.right = v.half; cam.top = half; cam.bottom = -half; cam.near = 1; cam.far = 90;
      cam.updateProjectionMatrix();
      for (let k = 0; k < VIEWS; k++) {
        const q = (k / VIEWS) * Math.PI * 2;
        cam.position.set(Math.sin(q) * 40, mid, Math.cos(q) * 40);
        cam.lookAt(0, mid, 0);
        sheet.viewport.set(k * cell, r * cell, cell, cell);
        sheet.scissor.set(k * cell, r * cell, cell, cell);
        renderer.setRenderTarget(sheet);
        renderer.render(scene, cam);
      }
      scene.remove(mesh);
      mesh.material.dispose();
      await new Promise((ok) => setTimeout(ok, 0));
    }
  }
  renderer.setRenderTarget(old.target);
  renderer.setClearColor(old.clear, old.alpha);
  renderer.autoClear = old.auto;
  return { color, normals, cell, rows, black: !renderer.backend.isWebGPUBackend }; // WebGL clears to black where nothing is drawn
}

/** Material for the far trees: a card that turns to the eye, lit by the normals in its picture. */
export function makeFar(sheets, variants, at, info, range) {
  const m = new FoliageMaterial();
  const A = instancedBufferAttribute(at, 'vec4'), B = instancedBufferAttribute(info, 'vec2'); // foot and size; individual and turn
  const size = uniformArray(variants.map((v) => new THREE.Vector4(v.half, v.bottom, v.top, 0)), 'vec4').element(int(B.x));
  const flatTo = cameraPosition.xz.sub(A.xz), dist = flatTo.length(), dir = flatTo.div(max(dist, 0.001));
  const inView = step(range.mid.sub(range.band), dist).mul(step(0.001, A.w)).mul(float(1).sub(smoothstep(range.far.sub(130), range.far, dist))); // the farthest rise out of the grass, too small to notice
  const up = positionGeometry.y;
  const sway = share.wind.mul(gustAt(worldXZ(A.xyz)).mul(up.mul(up)).mul(0.1).mul(sin(share.time.mul(1.15).add(A.x))));
  const right = vec3(dir.y, 0, dir.x.negate());
  m.positionNode = A.xyz.add(right.mul(positionGeometry.x.mul(size.x).mul(A.w).mul(inView)))
    .add(vec3(sway.x, size.y.add(up.mul(size.z.sub(size.y))).mul(A.w), sway.y).mul(inView));

  const yaw = varying(B.y), row = varying(B.x);
  const view = varying(fract(atan(dir.x, dir.y).sub(B.y).div(Math.PI * 2)).mul(VIEWS));
  const fade = varying(smoothstep(range.mid.sub(range.band), range.mid, dist));
  const sheetAt = (n) => vec2(mod(floor(view).add(n), VIEWS).add(clamp(uv().x, 0.01, 0.99)).div(VIEWS), row.add(clamp(float(1).sub(uv().y), 0.01, 0.99)).div(sheets.rows)), turn = smoothstep(0.3, 0.7, fract(view)); // one picture melts into the next as he rides round
  // sampled with the slopes of the unbroken card, so the jump between views does not blur the picture
  const gx = dFdx(uv()).div(vec2(VIEWS, sheets.rows)), gy = dFdy(uv()).div(vec2(VIEWS, sheets.rows));
  const whole = (t) => (sheets.black ? vec4(t.rgb.div(max(t.a, 0.12)).min(1), t.a) : t); // takes that black back out of the edges
  const both = (sheet) => { const a = whole(texture(sheet, sheetAt(0)).grad(gx, gy)), b = whole(texture(sheet, sheetAt(1)).grad(gx, gy)), wa = a.a.mul(float(1).sub(turn)), wb = b.a.mul(turn); return vec4(a.rgb.mul(wa).add(b.rgb.mul(wb)).div(max(wa.add(wb), 0.001)), wa.add(wb)); };
  const color = both(sheets.color.texture).toVar(), nrm = both(sheets.normals.texture);

  m.colorNode = Fn(() => {
    leafThin.assign(0.45);
    return color.rgb.mul(color.rgb);
  })();
  const texel = uv().mul(sheets.cell), mip = log2(max(max(fwidth(texel.x), fwidth(texel.y)), 1));
  m.opacityNode = color.a.mul(mip.mul(0.22).add(1)).mul(step(dither(), fade));
  m.alphaTest = 0.42;
  m.normalNode = normalize(cameraViewMatrix.transformDirection(rotate(nrm.rgb.mul(2).sub(1), yaw)));
  return m;
}
