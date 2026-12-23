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
class Coat extends StrandMaterial { setupLightingModel() { return new CoatLight(this.wrapAmount, this.throughAmount, this.shadeTint); } }

/** His photographs, read against how he looks in this evening light: a golden fawn, and a mask of charcoal that still shows its hair. */
const own = (c) => c.mul(vec3(0.97, 1.13, 1.16)).add(vec3(0.0115, 0.0105, 0.0100));

/** maps: { color, aux }, aux = shade in the folds, hair pattern, hair length (0 is bare skin). */
export function makeCoat(maps, { shell = 0, shells = 1 } = {}) {
  const m = new Coat(0.16, 0.05, 0.16), flow = attribute('_flow', 'vec3'), aux = texture(maps.aux, uv()), p = positionGeometry, k = float(shell / shells);
  const nose = smoothstep(0.45, 0.47, p.z), near = smoothstep(7, 1, positionView.z.negate()), bare = smoothstep(0.06, 0.01, aux.b);
  m.colorNode = Fn(() => {
    const strand = aux.g.sub(0.5);
    hairShift.assign(strand.mul(0.5));
    hairGloss.assign(aux.r.mul(strand.mul(1.2).add(0.8)).mul(0.62).mul(float(1).sub(bare)));
    hairThin.assign(shell ? 0.4 : 0);
    wet.assign(shell ? 0 : bare.mul(aux.r).mul(nose.mul(0.88).add(0.12)).mul(mix(float(0.6), smoothstep(0.75, 0.25, mx_worley_noise_float(p.mul(430))), near)));
    const c = own(texture(maps.color, uv()).rgb).mul(strand.mul(mix(0.05, 0.22, near)).add(1)).toVar();
    if (shell) c.mulAssign(k.mul(0.24).add(0.84));
    else { // the nose is pebbled like leather
      const pebble = mx_worley_noise_float(p.mul(430));
      c.mulAssign(mix(float(1), smoothstep(0.85, 0.2, pebble).mul(0.9).add(0.5), bare.mul(near).mul(nose)));
    }
    return c;
  })();
  m.aoNode = aux.r;
  if (shell) {
    const len = float(0.0052).mul(aux.b).mul(smoothstep(3.6, 1.8, positionView.z.negate()));
    m.positionNode = positionLocal.add(normalLocal.mul(len.mul(k).mul(0.8)).add(flow.mul(len).mul(k.mul(k)).mul(1.25)));
    const cell = p.mul(980), id = hash(dot(floor(cell), vec3(1, 157, 113))), d = fract(cell).sub(0.5).length();
    m.opacityNode = smoothstep(k.mul(0.62), k.mul(0.62).sub(0.25), d.sub(id.mul(0.35))).mul(smoothstep(0.03, 0.12, aux.b));
    m.alphaTest = 0.45;
  }
  return m;
}

/** Single short hairs, each the color of the skin it grows from. */
export function makeHairs(maps) {
  const m = new StrandMaterial(0.16, 0.12, 0.16), corner = attribute('_corner', 'vec2'), info = attribute('_coat', 'vec2'), t = corner.x, r = info.y, aux = texture(maps.aux, uv());
  m.side = THREE.DoubleSide;
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)).add(positionViewDirection.mul(0.4)));
  m.positionNode = Fn(() => {
    const away = eyeAt().sub(positionLocal).length(), len = info.x.mul(smoothstep(3.4, 1.9, away)), half = pixelAt(positionLocal).mul(0.40).max(0.00013).mul(smoothstep(3.4, 2.6, away));
    return positionLocal.add(tangentLocal.mul(0.95).add(normalLocal.mul(r.mul(0.24).add(0.16))).mul(len).mul(t)).add(facing(positionLocal, tangentLocal).mul(corner.y.mul(half)));
  })();
  m.colorNode = Fn(() => {
    hairShift.assign(r.sub(0.5).mul(0.4)); hairGloss.assign(aux.r.mul(0.5)); hairThin.assign(0.5);
    const c = own(texture(maps.color, uv()).rgb).toVar();
    return c.mul(varying(t).mul(0.24).add(0.84)).mul(mix(r.mul(0.46).add(0.78), r.mul(0.14).add(0.95), smoothstep(0.35, 0.75, c.g)));
  })();
  m.aoNode = aux.r;
  return m;
}

/** Big dark brown eyes: a round pupil, a black rim, a little white where he looks away from. eyes: [{ c, g }] left, right. */
export function makeEye(eyes) {
  const m = new THREE.MeshPhongNodeMaterial({ shininess: 500, specular: 0xb0b0b0 }), p = positionGeometry, left = p.x.greaterThan(0);
  const c = select(left, vec3(...eyes[0].c), vec3(...eyes[1].c)), g = select(left, vec3(...eyes[0].g), vec3(...eyes[1].g)), s = select(left, vec3(...eyes[0].out), vec3(...eyes[1].out)), t = select(left, vec3(...eyes[0].up), vec3(...eyes[1].up));
  const d = normalize(p.sub(c)), u = dot(d, s), v = dot(d, t), r = vec2(u, v).length(), front = dot(d, g);
  const streak = mx_noise_float(vec2(atan(v, u).mul(8), r.mul(6))).mul(0.25).add(1);
  const iris = mix(vec3(0.016, 0.006, 0.003), vec3(0.062, 0.021, 0.007), smoothstep(0.30, -0.62, v).mul(smoothstep(0.30, 0.62, r))).mul(streak);
  const white = mix(vec3(0.42, 0.35, 0.31), vec3(0.30, 0.13, 0.10), smoothstep(0.88, 1.0, r));
  const col = mix(mix(iris, vec3(0.0015), smoothstep(0.40, 0.34, r)), vec3(0.008, 0.005, 0.004), smoothstep(0.66, 0.74, r));
  m.colorNode = mix(col, white, smoothstep(0.785, 0.835, r).max(select(front.lessThan(0.1), 1, 0)));
  const up3 = cameraViewMatrix.transformDirection(vec3(0, 1, 0)), up = dot(normalView, up3), fres = pow(float(1).sub(clamp(dot(normalView, positionViewDirection), 0, 1)), 3).mul(0.5).add(0.05);
  const bounce = dot(normalView, positionViewDirection).mul(2).mul(up).sub(dot(positionViewDirection, up3));
  m.emissiveNode = coatUniforms.sky.mul(fres.mul(smoothstep(0, 0.45, up)).mul(0.28).add(smoothstep(0.45, 0.72, bounce).mul(0.14)));
  return m;
}

export function makeRest(kind) {
  const p = positionGeometry, S = (o) => new THREE.MeshStandardNodeMaterial(o);
  if (kind === 'collar') { const m = S({ roughness: 0.62 }); m.colorNode = vec3(0.012, 0.150, 0.082).mul(mx_noise_float(p.mul(vec3(900, 900, 900))).mul(0.28).add(1)); return m; }
  if (kind === 'tongue') { const m = S({ roughness: 0.30, side: THREE.DoubleSide }); m.colorNode = mix(vec3(0.56, 0.155, 0.165), vec3(0.40, 0.09, 0.10), smoothstep(0.10, 0.02, uv().x.sub(0.25).abs())).mul(mx_noise_float(p.mul(1500)).mul(0.16).add(1)); return m; }
  if (kind === 'mouth') { const m = S({ roughness: 0.42, side: THREE.DoubleSide }); m.colorNode = mix(vec3(0.016, 0.011, 0.010), vec3(0.27, 0.075, 0.075), smoothstep(0.16, 0.42, uv().y)).mul(smoothstep(1.02, 0.45, uv().y).mul(0.85).add(0.15)); return m; }
  return S({ teeth: { color: 0xe4dac0, roughness: 0.32 }, metal: { color: 0xc9ccd0, roughness: 0.28, metalness: 0.9 }, green: { color: 0x0f8a45, roughness: 0.35 }, yellow: { color: 0xe6b01c, roughness: 0.4 }, dark: { color: 0x0b0d0c, roughness: 0.7 } }[kind]);
}
