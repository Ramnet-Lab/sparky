/** What Cuervo is made of: short red fawn fur, a wet black nose, brown eyes, a green collar. */
import * as THREE from 'three/webgpu';
import { Fn, atan, attribute, cameraViewMatrix, clamp, dot, float, floor, fract, hash, mix, mx_noise_float, mx_worley_noise_float, normalLocal, normalView, normalize, positionGeometry, positionLocal, positionView, positionViewDirection, pow, property, select, smoothstep, tangentLocal, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import { StrandLightingModel, StrandMaterial, coatUniforms, eyeAt, facing, hairGloss, hairShift, hairThin, modelNormalMatrixView, pixelAt } from '../horse/materials.js';

const wet = property('float', 'wetSkin');
class CoatLight extends StrandLightingModel {
  direct(input, builder) {
    super.direct(input, builder);
    const { lightDirection: L, lightColor, reflectedLight } = input, H = normalize(L.add(positionViewDirection)), nh = clamp(dot(normalView, H), 0, 1);
    reflectedLight.directSpecular.addAssign(lightColor.mul(pow(nh, 70).mul(0.13).add(pow(nh, 12).mul(0.012))).mul(wet).mul(smoothstep(0, 0.2, dot(normalView, L)))); // nose, lips and the rims of his eyes
  }
}
class Coat extends StrandMaterial { setupLightingModel() { return new CoatLight(this.wrapAmount, this.throughAmount, this.shadeTint, this.sheen); } }

/** His photographs, read against how he looks in this evening light: a golden fawn, and a mask of charcoal that still shows its hair. */
const own = (c) => c.mul(vec3(0.95, 1.18, 1.32)).add(vec3(0.012, 0.013, 0.016));

/** maps: { color, aux }, aux = shade in the folds, hair pattern, hair length (0 is bare skin).
 *  long: how long the fur on the shells is. tint: how the painted color is read. tip: where the wet nose begins, from to, along z. */
export function makeCoat(maps, { shell = 0, shells = 1, long = 0.0052, tint = own, tip = [0.45, 0.47], sheen = 0 } = {}) {
  const m = new Coat(0.16, 0.05, 0.16), flow = attribute('_flow', 'vec3'), aux = texture(maps.aux, uv()), p = positionGeometry, k = float(shell / shells);
  m.sheen = sheen;
  const nose = smoothstep(tip[0], tip[1], p.z), near = smoothstep(7, 1, positionView.z.negate()), bare = smoothstep(0.06, 0.01, aux.b);
  m.colorNode = Fn(() => {
    const strand = aux.g.sub(0.5);
    hairShift.assign(strand.mul(0.5));
    hairGloss.assign(aux.r.mul(strand.mul(1.2).add(0.8)).mul(0.62).mul(float(1).sub(bare)));
    hairThin.assign(shell ? 0.4 : 0);
    wet.assign(shell ? 0 : bare.mul(aux.r).mul(nose.mul(0.88).add(0.12)).mul(mix(float(0.6), smoothstep(0.75, 0.25, mx_worley_noise_float(p.mul(430))), near)));
    const c = tint(texture(maps.color, uv()).rgb).mul(strand.mul(mix(0.05, 0.22, near)).add(1)).toVar();
    if (shell) c.mulAssign(k.mul(0.24).add(0.84));
    else { // the nose is pebbled like leather
      const pebble = mx_worley_noise_float(p.mul(430));
      c.mulAssign(mix(float(1), smoothstep(0.85, 0.2, pebble).mul(0.9).add(0.5), bare.mul(near).mul(nose)));
    }
    return c;
  })();
  m.aoNode = aux.r;
  if (shell) {
    const len = float(long).mul(aux.b).mul(smoothstep(3.6, 1.8, positionView.z.negate()));
    m.positionNode = positionLocal.add(normalLocal.mul(len.mul(k).mul(0.8)).add(flow.mul(len).mul(k.mul(k)).mul(1.25)));
    const cell = p.mul(980), id = hash(dot(floor(cell), vec3(1, 157, 113))), d = fract(cell).sub(0.5).length();
    m.opacityNode = smoothstep(k.mul(0.62), k.mul(0.62).sub(0.25), d.sub(id.mul(0.35))).mul(smoothstep(0.03, 0.12, aux.b));
    m.alphaTest = 0.45;
  }
  return m;
}

/** Single short hairs, each the color of the skin it grows from. size: how big the animal is shown, so they are dropped at the right distance. */
export function makeHairs(maps, { tint = own, size = 1 } = {}) {
  const m = new StrandMaterial(0.16, 0.12, 0.16), corner = attribute('_corner', 'vec2'), info = attribute('_coat', 'vec2'), t = corner.x, r = info.y, aux = texture(maps.aux, uv());
  m.side = THREE.DoubleSide;
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)).add(positionViewDirection.mul(0.4)));
  m.positionNode = Fn(() => {
    const away = eyeAt().sub(positionLocal).length().mul(size), len = info.x.mul(smoothstep(3.4, 1.9, away)), half = pixelAt(positionLocal).mul(0.40).max(0.00013).mul(smoothstep(3.4, 2.6, away));
    return positionLocal.add(tangentLocal.mul(0.95).add(normalLocal.mul(r.mul(0.24).add(0.16))).mul(len).mul(t)).add(facing(positionLocal, tangentLocal).mul(corner.y.mul(half)));
  })();
  m.colorNode = Fn(() => {
    hairShift.assign(r.sub(0.5).mul(0.4)); hairGloss.assign(aux.r.mul(0.5)); hairThin.assign(0.5);
    const c = tint(texture(maps.color, uv()).rgb).toVar();
    return c.mul(varying(t).mul(0.24).add(0.84)).mul(mix(r.mul(0.46).add(0.78), r.mul(0.14).add(0.95), smoothstep(0.35, 0.75, c.g)));
  })();
  m.aoNode = aux.r;
  return m;
}

/** Big brown eyes under wet lids: a deep iris that lights up low down, a black rim, and he looks up at you, so white shows under it. eyes: [{ c, g }] left, right.
 *  iris: how large it is, up: how far he looks up from straight ahead, hue: the brown where the light gets in. */
export function makeEye(eyes, { iris: wide = 1, up: lift = 0.10, hue = [0.075, 0.027, 0.009] } = {}) {
  const m = new THREE.MeshPhongNodeMaterial({ shininess: 900, specular: 0xffffff }), p = positionGeometry, left = p.x.greaterThan(0);
  const c = select(left, vec3(...eyes[0].c), vec3(...eyes[1].c)), g = select(left, vec3(...eyes[0].g), vec3(...eyes[1].g)), s = select(left, vec3(...eyes[0].out), vec3(...eyes[1].out)), t = select(left, vec3(...eyes[0].up), vec3(...eyes[1].up));
  const d = normalize(p.sub(c)), u = dot(d, s).add(0.05), w = dot(d, t), v = w.sub(lift), r = vec2(u, v).length().div(wide), front = dot(d, g);
  const streak = mx_noise_float(vec2(atan(v, u).mul(9), r.mul(5))).mul(0.34).add(1);
  const iris = mix(vec3(0.013, 0.005, 0.0025), vec3(...hue), smoothstep(0.42, -0.50, v).mul(smoothstep(0.24, 0.58, r))).mul(streak);
  const white = mix(vec3(0.38, 0.33, 0.30), vec3(0.34, 0.10, 0.085), smoothstep(0.02, -0.55, u.add(0.52).mul(1.2)).max(smoothstep(0.90, 1.02, r.mul(wide)).mul(0.7))); // red in the inner corner
  const col = mix(mix(iris, vec3(0.0012), smoothstep(0.34, 0.27, r)), vec3(0.007, 0.004, 0.003), smoothstep(0.58, 0.67, r));
  const under = smoothstep(0.62, 0.22, w); // the upper lid shades the ball under it
  m.colorNode = mix(col, white, smoothstep(0.69, 0.745, r).max(select(front.lessThan(0.1), 1, 0))).mul(under.mul(0.8).add(0.2));
  const up3 = cameraViewMatrix.transformDirection(vec3(0, 1, 0)), up = dot(normalView, up3), fres = pow(float(1).sub(clamp(dot(normalView, positionViewDirection), 0, 1)), 3).mul(0.5).add(0.05);
  const bounce = dot(normalView, positionViewDirection).mul(2).mul(up).sub(dot(positionViewDirection, up3));
  // the bright sky lies on the wet ball as one small soft window, not as a band across it
  const spot3 = smoothstep(0.21, 0.10, vec2(dot(d, s).sub(0.16), w.sub(0.30).mul(1.3)).length());
  m.emissiveNode = coatUniforms.sky.mul(under.mul(0.6).add(0.4)).mul(fres.mul(smoothstep(0, 0.45, up)).mul(0.05).add(smoothstep(0.35, 0.75, bounce).mul(0.010)).add(spot3.mul(0.11)));
  return m;
}

export function makeRest(kind) {
  const p = positionGeometry, S = (o) => new THREE.MeshStandardNodeMaterial(o);
  if (kind === 'tongue') { const m = S({ roughness: 0.30, side: THREE.DoubleSide }); m.colorNode = mix(vec3(0.56, 0.155, 0.165), vec3(0.40, 0.09, 0.10), smoothstep(0.10, 0.02, uv().x.sub(0.25).abs())).mul(mx_noise_float(p.mul(1500)).mul(0.16).add(1)); return m; }
  if (kind === 'mouth') { const m = S({ roughness: 0.42, side: THREE.DoubleSide }); m.colorNode = mix(vec3(0.016, 0.011, 0.010), vec3(0.27, 0.075, 0.075), smoothstep(0.16, 0.42, uv().y)).mul(smoothstep(1.02, 0.45, uv().y).mul(0.85).add(0.15)); return m; }
  return S({ color: 0xe4dac0, roughness: 0.32 }); // teeth
}
