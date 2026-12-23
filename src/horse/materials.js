import * as THREE from 'three/webgpu';
import {
  atan, Fn, mx_noise_float, attribute, clamp, diffuseColor, dot, float, floor, fract, hash, mix,
  normalLocal, normalView, normalize, positionGeometry, positionLocal, positionView, positionViewDirection, pow,
  fwidth, log2, max, sin, smoothstep, tangentView, texture, uniform, uv, vec2, vec3, property, varying, cameraViewMatrix, modelNormalMatrix, modelWorldMatrixInverse, vec4, cameraPosition, cameraProjectionMatrix, cross, screenSize, tangentLocal, int, ivec2, select, textureLoad,
} from 'three/tsl';
import { SKIN_WIDTH } from './hairsim.js';

const hairShift = property('float', 'hairShift');
const hairGloss = property('float', 'hairGloss');
const hairThin = property('float', 'hairThin');

/** Two-lobe strand lighting (Kajiya-Kay with shifted highlights) used by coat, mane and tail. */
class StrandLightingModel extends THREE.PhongLightingModel {
  constructor(wrap, through, shade) {
    super(false);
    this.wrap = wrap;
    this.through = through;
    this.shade = shade;
  }

  indirect(builder) {
    super.indirect(builder);
    builder.context.reflectedLight.indirectDiffuse.mulAssign(warmShade(diffuseColor.rgb, this.shade).mul(coatUniforms.fill));
  }

  direct({ lightDirection, lightColor, reflectedLight }) {
    const N = normalView, V = positionViewDirection, L = lightDirection;
    const T = normalize(tangentView);
    const nl = dot(N, L);
    const w = float(this.wrap);
    const diff = clamp(nl.add(w).div(w.add(1)), 0, 1);
    reflectedLight.directDiffuse.addAssign(diff.mul(diff).mul(lightColor).mul(diffuseColor.rgb).mul(1 / Math.PI));

    const H = normalize(L.add(V));
    const lobe = (shift, exp) => {
      const t = normalize(T.add(N.mul(shift.add(hairShift))));
      const th = dot(t, H);
      return smoothstep(-1, 0, th).mul(pow(clamp(float(1).sub(th.mul(th)), 0, 1).sqrt(), exp));
    };
    const vis = smoothstep(-0.05, 0.35, nl);
    const s1 = lobe(float(0.08), float(80)).mul(0.045);
    const s2 = lobe(float(-0.12), float(18)).mul(0.15);
    const spec = mix(vec3(1), diffuseColor.rgb.mul(1.6), 0.55).mul(s1).add(diffuseColor.rgb.mul(s2)).mul(hairGloss).mul(vis);
    reflectedLight.directSpecular.addAssign(spec.mul(lightColor));

    // light passing through thin hair toward the viewer
    const back = pow(clamp(dot(V, L.negate()), 0, 1), 5).mul(this.through).mul(hairThin);
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(lightColor).mul(back));
  }
}

/** Shaded hair is lit by light that already bounced through other strands, so it turns deeper and warmer, never gray. */
const warmShade = (c, k) => {
  const peak = max(max(c.r, c.g), max(c.b, 0.02));
  return pow(c.div(peak), vec3(k)).mul(vec3(1.13, 1.0, 0.80));
};

class StrandMaterial extends THREE.MeshLambertNodeMaterial {
  constructor(wrap, through, shade) {
    super();
    this.shadeTint = shade;
    this.wrapAmount = wrap;
    this.throughAmount = through;
  }

  setupLightingModel() {
    return new StrandLightingModel(this.wrapAmount, this.throughAmount, this.shadeTint);
  }
}

const modelNormalMatrixView = (n) => cameraViewMatrix.transformDirection(modelNormalMatrix.mul(n));

export const coatUniforms = {
  winter: uniform(0),
  wet: uniform(0),
  dust: uniform(0),
  fill: uniform(1), // light thrown back up at him by the land
  sky: uniform(new THREE.Color(0.55, 0.68, 0.85)),
};

export function makeCoat(maps, { shell = 0, shells = 1 } = {}) {
  const m = new StrandMaterial(0.18, 0.05, 0.22);
  const flow = attribute('_flow', 'vec3');
  const tint = mix(texture(maps.summer, uv()), texture(maps.winter, uv()), coatUniforms.winter);
  const aux = mix(texture(maps.summerAux, uv()), texture(maps.winterAux, uv()), coatUniforms.winter);
  const p = positionGeometry;
  const near = smoothstep(9, 1.5, positionView.z.negate());
  const strand = aux.g.sub(0.5);
  const wet = coatUniforms.wet;
  const k = float(shell / shells);

  m.colorNode = Fn(() => {
    hairShift.assign(strand.mul(0.45));
    hairGloss.assign(float(mix(aux.r.mul(strand.mul(1.1).add(0.8)).mul(0.62), 2.2, wet)).mul(0.55));
    hairThin.assign(shell ? 0.5 : 0);
    const c = tint.rgb.mul(strand.mul(mix(0.10, 0.20, near)).add(1)).mul(mix(1, 0.55, wet)).toVar();
    c.assign(mix(c, vec3(0.42, 0.30, 0.19), coatUniforms.dust.mul(smoothstep(0.75, 0.1, p.y)).mul(0.6)));
    if (shell) c.mulAssign(k.mul(0.22).add(0.86));
    return c;
  })();
  m.aoNode = aux.r;

  if (shell) {
    const len = mix(0.006, 0.013, coatUniforms.winter).mul(aux.b).mul(smoothstep(4.5, 2.2, positionView.z.negate()));
    m.positionNode = positionLocal.add(normalLocal.mul(len.mul(k)).add(flow.mul(len).mul(k.mul(k)).mul(0.9)));
    const cell = p.mul(620);
    const id = hash(dot(floor(cell), vec3(1, 157, 113)));
    const d = fract(cell).sub(0.5).length();
    m.opacityNode = smoothstep(k.mul(0.62), k.mul(0.62).sub(0.25), d.sub(id.mul(0.35))).mul(smoothstep(0.02, 0.10, aux.b));
    m.alphaTest = 0.45;
  }
  return m;
}

export function makeHair(maps, sim) {
  const m = new StrandMaterial(0.45, 0.55, 0.55);
  const info = attribute('_hair', 'vec3');
  const strand = texture(maps.hair, uv());
  const shade = info.x, along = info.y;
  m.side = THREE.DoubleSide;
  if (sim) m.positionNode = onSkin(positionLocal, sim, float(0.0015));
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)));
  m.colorNode = Fn(() => {
    const cream = vec3(0.80, 0.66, 0.41), flax = vec3(0.52, 0.34, 0.14), pale = vec3(0.92, 0.84, 0.66);
    const v = strand.r.mul(0.65).add(shade.mul(0.35));
    const c = mix(flax, cream, smoothstep(0.25, 0.62, v)).toVar();
    c.assign(mix(c, pale, smoothstep(0.62, 0.95, v)));
    // the tail runs from cream at the dock to gold at the ends, the mane only warms at its tips
    const tail = smoothstep(-0.3, -0.5, positionGeometry.z);
    c.assign(mix(c, c.mul(vec3(0.80, 0.58, 0.31)), smoothstep(0.25, 0.95, along).mul(mix(0.30, 0.95, tail))));
    c.mulAssign(strand.g.mul(0.38).add(0.62)).mulAssign(shade.mul(0.3).add(0.7));
    c.mulAssign(mix(1, 0.6, coatUniforms.wet));
    hairShift.assign(strand.r.sub(0.5).mul(0.35));
    hairGloss.assign(float(0.9).add(coatUniforms.wet));
    hairThin.assign(1);
    return c;
  })();
  // far away the strands average out below the cutoff, so coverage is raised with distance to keep the hair full
  const texel = uv().mul(1024), mip = log2(max(max(fwidth(texel.x), fwidth(texel.y)), 1));
  // each lock of the card has its own length and closes to a point there
  const lane = uv().x.mul(4 * 9).add(sin(along.mul(7).add(shade.mul(20))).mul(0.35));
  const end = mix(0.60, 1.0, hash(floor(lane).add(floor(shade.mul(977)))));
  const width = smoothstep(0.0, 0.34, end.sub(along));
  const inside = smoothstep(width, width.mul(0.7).sub(0.02), fract(lane).sub(0.5).abs().mul(2)).max(smoothstep(0.9, 1, width));
  m.maskShadowNode = positionGeometry.z.lessThan(1.0).or(positionGeometry.x.greaterThan(0.13)); // the forelock is too thin to throw a solid shadow on the star
  m.opacityNode = strand.a.mul(mip.mul(0.32).add(1)).mul(inside);
  m.alphaTest = 0.4;
  return m;
}

const hairColor = (v, shade, along) => {
  const cream = vec3(0.80, 0.66, 0.41), flax = vec3(0.52, 0.34, 0.14), pale = vec3(0.92, 0.84, 0.66);
  const c = mix(mix(flax, cream, smoothstep(0.25, 0.62, v)), pale, smoothstep(0.62, 0.95, v));
  const tail = smoothstep(-0.3, -0.5, positionGeometry.z);
  return mix(c, c.mul(vec3(0.80, 0.58, 0.31)), smoothstep(0.25, 0.95, along).mul(mix(0.30, 0.95, tail)))
    .mul(shade.mul(0.3).add(0.7)).mul(mix(1, 0.6, coatUniforms.wet));
};

/** Width in meters of one screen pixel at the vertex, so a hair never gets thinner than the screen can draw. */
const eye = () => modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz; // the camera in his own space
const pixelAt = (p) => eye().sub(p).length().mul(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y));
const facing = (p, t) => normalize(cross(t, eye().sub(p)));

/** Keeps a hair vertex on top of the skin its lock is over right now, and of the skin point it rests on when he stands. */
const onSkin = (p, sim, gap) => {
  const id = attribute('_skin', 'vec2'), i = int(max(id.x, 0).add(0.5)), k = int(max(id.y, 0).add(0.5));
  const clear = (q, at, row, on) => {
    const off = q.sub(textureLoad(sim.texture, at).xyz), up = textureLoad(sim.texture, at.add(ivec2(0, row))).xyz;
    return q.add(up.mul(max(gap.sub(dot(off, up)), 0)).mul(smoothstep(0.13, 0.05, off.length())).mul(on));
  };
  const under = ivec2(k, sim.rows * 2);
  const now = clear(p, under, 1, select(id.y.greaterThanEqual(0), textureLoad(sim.texture, under).w, 0));
  return clear(now, ivec2(i.mod(SKIN_WIDTH), i.div(SKIN_WIDTH)), sim.rows, select(id.x.greaterThanEqual(0), 1, 0));
};

/** Single hairs of the mane, forelock and tail, as thin ribbons that turn toward the viewer. */
export function makeStrands(sim) {
  const m = new StrandMaterial(0.45, 0.55, 0.55);
  const info = attribute('_strand', 'vec4');
  const shade = info.x, along = info.y, bright = info.w, left = attribute('tangent', 'vec4').w;
  m.side = THREE.DoubleSide;
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)));
  m.positionNode = Fn(() => {
    const half = max(float(0.00042), pixelAt(positionLocal).mul(0.5)).mul(smoothstep(0, 0.35, left).mul(0.85).add(0.15));
    const p = onSkin(positionLocal, sim, bright.mul(0.004).add(0.002));
    return p.add(facing(p, tangentLocal).mul(info.z.mul(half)));
  })();
  m.colorNode = Fn(() => {
    hairShift.assign(bright.sub(0.5).mul(0.35));
    hairGloss.assign(float(0.9).add(coatUniforms.wet));
    hairThin.assign(1);
    return hairColor(bright.mul(0.65).add(shade.mul(0.35)), shade, along).mul(bright.mul(0.25).add(0.80));
  })();
  return m;
}

/** Single short hairs of the coat. Each one takes the color of the skin it grows from. */
export function makeCoatHairs(maps) {
  const m = new StrandMaterial(0.18, 0.12, 0.22);
  const corner = attribute('_corner', 'vec2'), info = attribute('_coat', 'vec2');
  const t = corner.x, r = info.y;
  const tint = mix(texture(maps.summer, uv()), texture(maps.winter, uv()), coatUniforms.winter);
  const aux = texture(maps.summerAux, uv());
  m.side = THREE.DoubleSide;
  m.normalNode = normalize(varying(modelNormalMatrixView(normalLocal)).add(positionViewDirection.mul(0.45))); // rim hairs catch light instead of outlining him in black
  m.positionNode = Fn(() => {
    const away = eye().sub(positionLocal).length();
    const len = info.x.mul(mix(1, 1.9, coatUniforms.winter)).mul(smoothstep(4.6, 2.6, away));
    const half = max(float(0.00022), pixelAt(positionLocal).mul(0.42)).mul(smoothstep(4.6, 3.6, away)); // closes completely, so no specks remain far away
    const tip = tangentLocal.mul(0.93).add(normalLocal.mul(r.mul(0.30).add(0.20))).mul(len);
    return positionLocal.add(tip.mul(t)).add(facing(positionLocal, tangentLocal).mul(corner.y.mul(half)));
  })();
  m.colorNode = Fn(() => {
    hairShift.assign(r.sub(0.5).mul(0.4));
    hairGloss.assign(mix(aux.r.mul(0.5), 2.0, coatUniforms.wet));
    hairThin.assign(0.6);
    const light = smoothstep(0.35, 0.75, tint.g); // white hairs differ less from each other than gold ones
    const c = tint.rgb.mul(varying(t).mul(0.22).add(0.86)).mul(mix(r.mul(0.44).add(0.80), r.mul(0.16).add(0.95), light)).mul(mix(1, 0.55, coatUniforms.wet));
    return mix(c, vec3(0.42, 0.30, 0.19), coatUniforms.dust.mul(smoothstep(0.75, 0.1, positionGeometry.y)).mul(0.6));
  })();
  m.aoNode = aux.r;
  return m;
}

export function makeHoof(maps) {
  const m = new THREE.MeshStandardNodeMaterial();
  const aux = texture(maps.summerAux, uv());
  m.colorNode = texture(maps.summer, uv());
  m.roughnessNode = mix(aux.g, 0.2, coatUniforms.wet);
  m.aoNode = aux.r;
  return m;
}

const GAZE = [0.798, -0.115, 0.592]; // middle of the opening between his lids, seen from the center of the left eye
/** Dark brown horse eye: a wide level pupil in the middle of the opening, amber light low in the iris, a thin gray rim. */
export function makeEye(center) {
  const m = new THREE.MeshPhongNodeMaterial({ shininess: 420, specular: 0x9a9a9a });
  const p = positionGeometry;
  const d = normalize(vec3(p.x.abs(), p.y, p.z).sub(vec3(...center)));
  const n = new THREE.Vector3(...GAZE).normalize(), s = new THREE.Vector3(n.z, 0, -n.x).normalize(), t = new THREE.Vector3().crossVectors(s, n).negate();
  if (t.y < 0) t.negate();
  const u = dot(d, vec3(...s.toArray())), v = dot(d, vec3(...t.toArray()));
  const r = vec2(u, v).length();
  const pupil = smoothstep(1.3, 0.8, vec2(u.div(0.36), v.sub(0.03).div(0.19)).length()); // about twice as wide as tall
  const streak = mx_noise_float(vec2(atan(v, u).mul(9), r.mul(5))).mul(0.22).add(1); // fine spokes
  const iris = mix(vec3(0.009, 0.004, 0.003), vec3(0.058, 0.021, 0.008), smoothstep(0.12, -0.42, v)).mul(streak);
  const rim = smoothstep(0.60, 0.66, r).mul(smoothstep(0.74, 0.68, r));
  const outside = smoothstep(0.68, 0.76, r);
  // sky seen in the wet surface, cut off by the shadow of the upper lid and lashes
  const N = normalView, up = dot(N, cameraViewMatrix.transformDirection(vec3(0, 1, 0)));
  const fres = pow(float(1).sub(clamp(dot(N, positionViewDirection), 0, 1)), 3).mul(0.5).add(0.05);
  const lid = smoothstep(0.46, 0.20, v);
  const bounce = dot(N, positionViewDirection).mul(2).mul(up).sub(dot(positionViewDirection, cameraViewMatrix.transformDirection(vec3(0, 1, 0)))); // how high the reflected view points
  const sky = smoothstep(0.42, 0.72, bounce).mul(smoothstep(0.40, 0.28, v)).mul(0.055);
  m.emissiveNode = coatUniforms.sky.mul(fres).mul(smoothstep(0.0, 0.45, up)).mul(lid).mul(0.14).add(coatUniforms.sky.mul(sky));
  m.colorNode = mix(mix(iris, vec3(0.0015), pupil), vec3(0.014, 0.009, 0.008), outside).add(vec3(0.018, 0.020, 0.024).mul(rim));
  return m;
}

export function makeMouth(kind) {
  return new THREE.MeshStandardNodeMaterial(kind === 'teeth' ? { color: 0xc9b98f, roughness: 0.4 } : { color: 0x5a3f3b, roughness: 0.5 });
}
