/** Sky, sun, clouds, haze, sky light and sun shadows. The sky's colors are worked out once per hour change and shared by the dome, the haze and the sky light, so they always agree. */
import * as THREE from 'three/webgpu';
import {
  Break, Fn, If, Loop, abs, acos, cameraPosition, clamp, dot, exp, float, floor, fract, int, length, reference, max, min, mix, normalWorldGeometry, normalize, output, pass, positionWorld, pow, rtt, screenUV, sin, smoothstep, sqrt, texture, texture3D, uniform, uniformArray, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { onShift, origin, share } from './space.js';

const PI = Math.PI, RAD = PI / 180;
const TIERS = {
  low: { dome: [1024, 256], tile: 12000, steps: 30, light: 3, cascades: 2, far: 70, splits: [13, 70], map: 1024, env: 64 },
  medium: { dome: [1536, 384], tile: 16000, steps: 48, light: 4, cascades: 3, far: 160, splits: [12, 40, 160], map: 2048, env: 128 },
  high: { dome: [2048, 512], tile: 22000, steps: 72, light: 5, cascades: 3, far: 160, splits: [12, 42, 160], map: 2048, env: 128 },
};
const DEFAULT_HOUR = 18.6, SUN_POWER = 4;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const step01 = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---- Sun path. Pinned so that the default hour gives exactly the shared default sun. ----
const AZ0 = 58 * Math.PI / 180, EL0 = Math.asin(new THREE.Vector3(0.62, 0.30, -0.72).normalize().y);
const RISE = 6.6, DAY = (DEFAULT_HOUR - RISE) * PI / (PI - Math.asin(EL0 / (70 * RAD)));
const elevationAt = (h) => Math.max(-3 * RAD, 70 * RAD * Math.sin(PI * (h - RISE) / DAY));
const azimuthAt = (h) => AZ0 - (h - DEFAULT_HOUR) * 0.17;

// ---- Atmosphere (meters). Single scattering with a cheap stand-in for the bounces after it. ----
const EARTH = 6360000, TOP = EARTH + 80000, EYE = EARTH + 250;
const BR = [5.8e-6, 13.5e-6, 33.1e-6], BM = 9e-6, BME = 10e-6, BO = [0.65e-6, 1.88e-6, 0.085e-6];
const densR = (h) => Math.exp(-h / 8000), densM = (h) => Math.exp(-h / 1200), densO = (h) => Math.max(0, 1 - Math.abs(h - 25000) / 15000);
const TH = 24, TM = 64;
/**
 * Soft shadow edges from a smooth tent of neighboring texels. The built-in filter turns its few taps at random in every pixel,
 * which shows as a mesh of dots along every edge; this one gives each pixel the same smooth weights.
 */
const tent = (wide) => Fn(({ depthTexture, shadowCoord, shadow, depthLayer }) => {
  const size = reference('mapSize', 'vec2', shadow), at = shadowCoord.xy.mul(size).add(0.5), base = floor(at).toVar(), f = at.sub(base).toVar();
  base.assign(base.sub(0.5));
  const lit = (x, y) => { let d = texture(depthTexture, base.add(vec2(x, y)).div(size)); if (depthTexture.isArrayTexture) d = d.depth(depthLayer); return d.compare(shadowCoord.z); };
  const taps = (s) => (wide
    ? [[s.mul(-3).add(4), s.mul(-2).add(3).div(s.mul(-3).add(4)).sub(2)], [float(7), s.add(3).div(7)], [s.mul(3).add(1), s.div(s.mul(3).add(1)).add(2)]]
    : [[s.mul(-2).add(3), s.negate().add(2).div(s.mul(-2).add(3)).sub(1)], [s.mul(2).add(1), s.div(s.mul(2).add(1)).add(1)]]);
  const sum = float(0).toVar();
  for (const [a, x] of taps(f.x)) for (const [b, y] of taps(f.y)) sum.addAssign(a.mul(b).mul(lit(x, y)));
  return sum.div(wide ? 144 : 16);
});
const tent3 = tent(false), tent5 = tent(true);
const reach = (r, mu) => -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + TOP * TOP));

function transmittanceTable() {
  const t = new Float32Array(TH * TM * 3);
  for (let i = 0; i < TH; i++) {
    const r = EARTH + 60000 * (i / (TH - 1)) ** 2;
    for (let j = 0; j < TM; j++) {
      const mu = -0.2 + 1.2 * j / (TM - 1), k = (i * TM + j) * 3;
      if (mu < 0 && r * Math.sqrt(1 - mu * mu) < EARTH) continue; // the earth is in the way
      const len = reach(r, mu), ds = len / 40;
      let R = 0, M = 0, O = 0;
      for (let s = 0; s < 40; s++) {
        const d = (s + 0.5) * ds, h = Math.sqrt(r * r + d * d + 2 * r * mu * d) - EARTH;
        R += densR(h) * ds; M += densM(h) * ds; O += densO(h) * ds;
      }
      for (let c = 0; c < 3; c++) t[k + c] = Math.exp(-(BR[c] * R + BME * M + BO[c] * O));
    }
  }
  return t;
}

const LW = 96, LH = 64;
/** Fills one row (one elevation) of the sky table. Columns are the turn away from the sun, 0 to 180 degrees. */
function skyRow(table, sunEl, row, out) {
  const el = (row / (LH - 1)) ** 2 * PI / 2, mu = Math.sin(el), flat = Math.cos(el), sy = Math.sin(sunEl), sf = Math.cos(sunEl);
  const len = reach(EYE, mu), N = 28;
  for (let col = 0; col < LW; col++) {
    const az = col / (LW - 1) * PI;
    const dx = flat * Math.sin(az), dz = flat * Math.cos(az), cos = dz * sf + mu * sy;
    const pr = 3 / (16 * PI) * (1 + cos * cos), g = 0.72, pm = (1 - g * g) / (4 * PI * (1 + g * g - 2 * g * cos) ** 1.5);
    let oR = 0, oM = 0, oO = 0, r0 = 0, g0 = 0, b0 = 0, prev = 0;
    for (let s = 1; s <= N; s++) {
      const next = len * (s / N) ** 2.2, ds = next - prev, d = (next + prev) / 2;
      prev = next;
      const x = dx * d, y = EYE + mu * d, z = dz * d, r = Math.sqrt(x * x + y * y + z * z), h = r - EARTH;
      const R = densR(h), M = densM(h), O = densO(h);
      oR += R * ds * 0.5; oM += M * ds * 0.5; oO += O * ds * 0.5;
      const muS = (y * sy + z * sf) / r;
      const i = Math.min(TH - 1, Math.round(Math.sqrt(Math.max(0, h) / 60000) * (TH - 1)));
      const j = Math.max(0, Math.min(TM - 1, (muS + 0.2) / 1.2 * (TM - 1))), j0 = Math.floor(j), j1 = Math.min(TM - 1, j0 + 1), f = j - j0;
      for (let c = 0; c < 3; c++) {
        const sun = table[(i * TM + j0) * 3 + c] * (1 - f) + table[(i * TM + j1) * 3 + c] * f;
        const view = Math.exp(-(BR[c] * oR + BME * oM + BO[c] * oO));
        const scatter = BR[c] * R + BM * M;
        // second and later bounces: soft, from all directions, a little bluer than the direct beam
        const v = view * ds * (sun * (BR[c] * R * pr + BM * M * pm) + scatter * (0.35 * sun + [0.028, 0.040, 0.062][c]) / (4 * PI));
        if (c === 0) r0 += v; else if (c === 1) g0 += v; else b0 += v;
      }
      oR += R * ds * 0.5; oM += M * ds * 0.5; oO += O * ds * 0.5;
    }
    // grade: a richer blue overhead and a honeyed horizon toward the sun
    const high = Math.sqrt(mu), toward = Math.max(0, Math.cos(az)) ** 2 * (1 - high);
    const E = 17;
    let cr = r0 * E * (1 - 0.30 * high + 0.18 * toward), cg = g0 * E * (1 - 0.08 * high - 0.02 * toward), cb = b0 * E * (1 + 0.10 * high - 0.32 * toward);
    const lum = 0.21 * cr + 0.72 * cg + 0.07 * cb, sat = 1.34;
    const k = (row * LW + col) * 3;
    out[k] = Math.max(0, lum + (cr - lum) * sat); out[k + 1] = Math.max(0, lum + (cg - lum) * sat); out[k + 2] = Math.max(0, lum + (cb - lum) * sat);
  }
}

// ---- Cloud noise: a tiling 64^3 volume, soft billows in red, rounded cells in green. ----
async function noiseVolume() {
  const S = 64, data = new Uint8Array(S * S * S * 4);
  let seed = 91;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const lattice = (n) => ({ n, v: Float32Array.from({ length: n * n * n }, rnd), p: Float32Array.from({ length: n * n * n * 3 }, rnd) });
  const octaves = [4, 8, 16, 32].map(lattice), cells = [4, 8, 16].map(lattice);
  const value = ({ n, v }, x, y, z) => {
    const i = Math.floor(x * n), j = Math.floor(y * n), k = Math.floor(z * n);
    let a = x * n - i, b = y * n - j, c = z * n - k;
    a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
    const at = (p, q, r) => v[((k + r) % n) * n * n + ((j + q) % n) * n + ((i + p) % n)];
    const l = (p, q, t) => p + (q - p) * t;
    return l(l(l(at(0, 0, 0), at(1, 0, 0), a), l(at(0, 1, 0), at(1, 1, 0), a), b), l(l(at(0, 0, 1), at(1, 0, 1), a), l(at(0, 1, 1), at(1, 1, 1), a), b), c);
  };
  const worley = ({ n, p }, x, y, z) => {
    const i = Math.floor(x * n), j = Math.floor(y * n), k = Math.floor(z * n);
    let best = 9;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const q = ((((k + c + n) % n) * n + ((j + b + n) % n)) * n + ((i + a + n) % n)) * 3;
      const u = i + a + p[q] - x * n, v = j + b + p[q + 1] - y * n, w = k + c + p[q + 2] - z * n, d = u * u + v * v + w * w;
      if (d < best) best = d;
    }
    return 1 - Math.min(1, Math.sqrt(best));
  };
  for (let z = 0, o = 0; z < S; z++) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, o += 4) {
      const u = x / S, v = y / S, w = z / S;
      const f = value(octaves[0], u, v, w) * 0.52 + value(octaves[1], u, v, w) * 0.27 + value(octaves[2], u, v, w) * 0.14 + value(octaves[3], u, v, w) * 0.07;
      const c = worley(cells[0], u, v, w) * 0.6 + worley(cells[1], u, v, w) * 0.28 + worley(cells[2], u, v, w) * 0.12;
      data[o] = clamp01((f - 0.5) * 1.9 + 0.5) * 255; data[o + 1] = clamp01((c - 0.12) * 1.5) * 255; data[o + 3] = 255;
    }
    if (z % 6 === 5) await new Promise((r) => setTimeout(r, 0)); // keep the loading screen alive
  }
  const t = new THREE.Data3DTexture(data, S, S, S);
  t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export class Sky {
  constructor({ scene, renderer, camera, quality = 'medium' }) {
    this.scene = scene; this.renderer = renderer; this.camera = camera;
    this.tier = TIERS[quality] ?? TIERS.medium; this.quality = quality;
    /** Suggested renderer.toneMappingExposure for AgX. */
    this.exposure = 1.15;
    this.hour = DEFAULT_HOUR;
    this.time = 0;

    this.u = {
      sunDir: uniform(new THREE.Vector3()), sunFlat: uniform(new THREE.Vector2(0, 1)),
      disc: uniform(new THREE.Color()), glow: uniform(new THREE.Color()),
      cloudSun: uniform(new THREE.Color()), ambTop: uniform(new THREE.Color()), ambLow: uniform(new THREE.Color()),
      ground: uniform(new THREE.Color()), drift: uniform(new THREE.Vector2()), blend: uniform(0),
    };
    this.haze = Array.from({ length: 9 }, () => new THREE.Vector3());

    this.table = transmittanceTable();
    this.work = new Float32Array(LW * LH * 3);
    const lut = new THREE.DataTexture(new Uint16Array(LW * LH * 4), LW, LH, THREE.RGBAFormat, THREE.HalfFloatType);
    lut.minFilter = lut.magFilter = THREE.LinearFilter; lut.needsUpdate = true;
    this.lut = lut;
    this.row = -1; // next sky table row to compute, -1 when up to date

    const [w, h] = this.tier.dome;
    this.domes = [0, 1, 2].map(() => {
      const rt = new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
      rt.texture.wrapS = THREE.RepeatWrapping;
      return rt;
    });
    this.tiles = Math.ceil((w * h) / this.tier.tile);
    this.tile = 0;

    // the sun and its cascaded shadows
    const sun = new THREE.DirectionalLight(share.sunlight.value, SUN_POWER);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.tier.map, this.tier.map);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 150 + this.tier.far * 1.8 + 100;
    sun.shadow.filterNode = quality === 'low' ? tent3 : tent5;
    const { splits, far, cascades } = this.tier;
    this.csm = new CSMShadowNode(sun, { cascades, maxFar: far, lightMargin: 150, mode: 'custom', customSplitsCallback: (n, near, f, out) => { for (const s of splits) out.push(Math.min(1, s / f)); } });
    this.csm.fade = quality === 'high';
    sun.shadow.shadowNode = this.csm;
    this.sun = sun;
    scene.add(sun, sun.target);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    // fill for materials that take no image based light (Lambert and Phong kinds)
    this.fill = new THREE.HemisphereLight(0x8fa8d0, 0x6a5530, 1);
    scene.add(this.fill);

    this.projection = new Float32Array(2);
    this.frame = 0;
    this.stale = false;
    this.offShift = false;
    onShift((dx, dz) => {
      if (this.offShift) return;
      sun.position.x += dx; sun.position.z += dz; sun.target.position.x += dx; sun.target.position.z += dz;
      for (const l of this.csm.lights) l.shadow.needsUpdate = true;
    });
  }

  async ready() {
    this.noise = await noiseVolume();
    this._buildShaders();
    this._aim(this.hour);
    for (let r = 0; r < LH; r++) skyRow(this.table, this.atmosEl, r, this.work);
    this._publish();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    // three finished cloud pictures to start from
    for (let i = 0; i < 3; i++) this._renderDome(this.domes[i], 0, 1);
    this.cloudA.value = this.domes[0].texture; this.cloudB.value = this.domes[1].texture;
    this._light();
  }

  /** Change the time of day. 18.6 is the golden hour the land is tuned for. Spread over the next second or so of frames. */
  setHour(h) {
    this.hour = h;
    this._aim(h);
    if (this.noise) this.row = 0;
  }

  _aim(h) {
    const el = elevationAt(h), az = azimuthAt(h), v = share.sun.value;
    v.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    this.u.sunDir.value.copy(v);
    this.u.sunFlat.value.set(v.x, v.z).normalize();
    // the air is colored as if the sun were lower than it is drawn, which is what a dusty evening looks like
    this.atmosEl = el * (0.17 + 0.55 * step01(20 * RAD, 55 * RAD, el));
    const through = (e, c) => { const j = (Math.sin(e) + 0.2) / 1.2 * (TM - 1), a = Math.max(0, Math.floor(j)); return this.table[(1 * TM + a) * 3 + c] * (1 - (j - a)) + this.table[(1 * TM + Math.min(TM - 1, a + 1)) * 3 + c] * (j - a); };
    const base = [1.0, 0.80, 0.54], low = Math.max(el, 1.5 * RAD);
    const c = base.map((b, i) => b * through(low * 0.6, i) / through(EL0 * 0.6, i));
    const peak = Math.max(...c, 1e-4);
    share.sunlight.value.setRGB(c[0] / Math.max(1, peak), c[1] / Math.max(1, peak), c[2] / Math.max(1, peak));
    this.day = step01(-2 * RAD, 9 * RAD, el);
    // open the lens a little as the light fails
    this.exposure = 1.15 + 0.5 * (1 - this.day);
    this.sun.color.copy(share.sunlight.value);
    this.sun.intensity = SUN_POWER * Math.min(1.1, peak) * this.day;
    const s = share.sunlight.value;
    this.u.disc.value.setRGB(s.r, s.g * 0.96, s.b * 0.9).multiplyScalar(45 * step01(-1 * RAD, 1 * RAD, el));
    this.u.glow.value.setRGB(s.r, s.g * 0.88, s.b * 0.66).multiplyScalar(this.day);
    this.u.cloudSun.value.setRGB(s.r, s.g * 0.90, s.b * 0.72).multiplyScalar(1.75 * this.day + 0.1);
  }

  /** Copies the finished sky table to the GPU and takes haze and ambient colors from it. */
  _publish() {
    const d = this.lut.image.data, w = this.work, half = THREE.DataUtils.toHalfFloat;
    for (let i = 0; i < LW * LH; i++) { d[i * 4] = half(w[i * 3]); d[i * 4 + 1] = half(w[i * 3 + 1]); d[i * 4 + 2] = half(w[i * 3 + 2]); d[i * 4 + 3] = half(1); }
    this.lut.needsUpdate = true;
    const at = (row, col, i) => w[(row * LW + col) * 3 + i];
    for (let k = 0; k < 9; k++) {
      const col = Math.round(k / 8 * (LW - 1)), row = 12; // a few degrees up
      const v = this.haze[k].set(at(row, col, 0), at(row, col, 1), at(row, col, 2));
      // distance reads a touch bluer and dimmer than the sky behind it, so ridges stand out as layers
      const away = k / 8;
      v.x *= 0.84 - 0.30 * away; v.y *= 0.80 - 0.12 * away; v.z *= 0.90 + 0.22 * away;
    }
    const top = LH - 8, mid = 36;
    this.u.ambTop.value.setRGB(at(top, 48, 0), at(top, 48, 1), at(top, 48, 2));
    this.u.ambLow.value.setRGB(at(mid, 66, 0), at(mid, 66, 1), at(mid, 66, 2));
    const s = share.sunlight.value, up = Math.max(0, share.sun.value.y) * this.sun.intensity / PI, amb = this.u.ambTop.value;
    this.u.ground.value.setRGB(0.16 * (s.r * up + amb.r), 0.14 * (s.g * up + amb.g), 0.06 * (s.b * up + amb.b));
    // hemisphere fill: sky above (kept cool), sunlit pasture below
    this.fill.color.setRGB(amb.r * 0.7 + this.u.ambLow.value.r * 0.3, amb.g * 0.7 + this.u.ambLow.value.g * 0.3, amb.b * 0.7 + this.u.ambLow.value.b * 0.3).multiplyScalar(1.2);
    this.fill.groundColor.copy(this.u.ground.value).multiplyScalar(1.6);
    this.fill.intensity = 1;
  }

  _light() {
    this.envTarget = this.pmrem.fromScene(this.envScene, 0, 0.1, 100, { size: this.tier.env, renderTarget: this.envTarget ?? null });
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.7;
  }

  _buildShaders() {
    const u = this.u;
    const lut = texture(this.lut);
    /** Clear sky radiance in a direction. */
    const air = (d) => {
      const flat = normalize(d.xz.add(vec2(1e-5, 0)));
      const az = acos(clamp(dot(flat, u.sunFlat), -1, 1)).div(PI);
      const el = sqrt(clamp(d.y, 0, 1).asin().div(PI / 2));
      return lut.sample(vec2(az.mul((LW - 1) / LW).add(0.5 / LW), el.mul((LH - 1) / LH).add(0.5 / LH))).level(0).rgb;
    };

    this._buildClouds(air);

    this.cloudA = texture(this.domes[0].texture);
    this.cloudB = texture(this.domes[1].texture);
    const clouds = (d) => {
      const at = vec2(d.x.atan(d.z).div(2 * PI).fract(), sqrt(clamp(d.y, 0, 1).asin().div(PI / 2)));
      return mix(this.cloudA.sample(at).level(0), this.cloudB.sample(at).level(0), u.blend);
    };

    this.scene.backgroundNode = Fn(() => {
      const d = normalize(normalWorldGeometry).toVar();
      const c = clouds(d).toVar();
      const cos = clamp(dot(d, u.sunDir), -1, 1).toVar();
      // angle from the sun's center, stable for tiny angles
      const ang = length(d.sub(u.sunDir)).toVar();
      const clear = float(1).sub(c.a).toVar();
      const col = air(d).mul(clear).add(c.rgb).toVar();
      // aureole: wide soft warmth, then a tight halo that thin cloud spreads
      const wide = pow(max(cos, 0), 10).mul(0.16).add(pow(max(cos, 0), 90).mul(0.42));
      const halo = exp(ang.mul(-55)).mul(1.9);
      col.addAssign(u.glow.mul(wide.add(halo)).mul(clear.mul(0.75).add(0.25)).mul(smoothstep(-0.02, 0.03, d.y)));
      const limb = sqrt(clamp(float(1).sub(ang.div(0.0075).pow2()), 0, 1)).mul(0.5).add(0.5);
      col.addAssign(u.disc.mul(smoothstep(0.0080, 0.0070, ang)).mul(limb).mul(clear.mul(clear)));
      // dither so the long gradients never band
      const n = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453));
      return vec4(col.mul(n.sub(0.5).mul(0.018).add(1)), 1);
    })();

    // haze: thicker in low ground, colored by the sky in that direction
    const haze = uniformArray(this.haze, 'vec3');
    this.scene.fogNode = Fn(() => {
      const ray = positionWorld.sub(cameraPosition).toVar();
      const dist = length(ray).toVar();
      const d = ray.div(max(dist, 0.001)).toVar();
      const layer = (H, base) => {
        const a = clamp(cameraPosition.y.add(base).div(H), -1.5, 30), b = clamp(positionWorld.y.add(base).div(H), -1.5, 30);
        const k = b.sub(a);
        const flat = abs(k).lessThan(0.01);
        return flat.select(exp(a.negate()), exp(a.negate()).sub(exp(b.negate())).div(flat.select(float(1), k)));
      };
      const depth = dist.mul(layer(260, 0).mul(0.00017).add(layer(7, 6).mul(0.00028).mul(smoothstep(40, 400, dist))));
      const amount = float(1).sub(exp(depth.negate())).mul(smoothstep(8, 60, dist));
      const flat = normalize(d.xz.add(vec2(1e-5, 0)));
      const at = acos(clamp(dot(flat, u.sunFlat), -1, 1)).div(PI).mul(7.999).toVar();
      const i = int(floor(at));
      const near = mix(haze.element(i), haze.element(i.add(1)), fract(at));
      const glow = u.glow.mul(pow(max(dot(d, u.sunDir), 0), 8).mul(0.20));
      return vec4(mix(output.rgb, near.add(glow), amount), output.a);
    })();

    // what the sky light is made from: the sky without its sun, and the ground's bounce underneath
    const env = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    env.fog = false;
    env.colorNode = Fn(() => {
      const d = normalize(positionWorld).toVar();
      const c = clouds(d);
      const sky = air(d).mul(float(1).sub(c.a)).add(c.rgb).add(u.glow.mul(pow(max(dot(d, u.sunDir), 0), 12).mul(0.2)));
      return mix(u.ground, sky, smoothstep(-0.08, 0.06, d.y));
    })();
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), env));
  }

  _buildClouds(air) {
    const u = this.u, { steps, light } = this.tier;
    const noise = texture3D(this.noise);
    const sample = (p) => noise.sample(p).level(0);
    const R = 6371000;
    /** Distance along a ray rising at sine s to the shell h meters up. Written to keep precision. */
    const shell = (s, h) => { const c = float(2 * R * h + h * h); return c.div(s.mul(R).add(sqrt(s.mul(s).mul(R * R).add(c)))); };
    const LO = 1500, HI = 2900;
    const density = (p, fine) => Fn(() => {
      const h = p.y.add(dot(p.xz, p.xz).div(2 * R));
      const hf = h.sub(LO).div(HI - LO).toVar();
      const q = p.xz.add(u.drift).toVar();
      const cover = sample(vec3(q.div(26000), 0.37)).r;
      const shape = sample(vec3(q.x, h.mul(1.3), q.y).div(5200));
      // flat bases, domed tops that rise higher where the cloud is thicker
      const amount = smoothstep(0.55, 0.80, cover);
      const profile = smoothstep(0.0, 0.10, hf).mul(smoothstep(amount.mul(0.85).add(0.15), 0.08, hf));
      const body = shape.r.mul(0.45).add(shape.g.mul(0.55)).mul(profile).sub(float(0.62).sub(amount.mul(0.36))).mul(4.5).mul(smoothstep(0.02, 0.3, amount)).toVar();
      if (fine) {
        const det = sample(vec3(q.x, h, q.y).div(1500)).g;
        body.subAssign(float(1).sub(det).mul(0.6).mul(float(1).sub(body.clamp(0, 1).mul(0.6))));
      }
      return clamp(body, 0, 1);
    })();

    const hg = (cos, g) => float(1 - g * g).div(pow(float(1 + g * g).sub(cos.mul(2 * g)), 1.5));

    const mat = new THREE.NodeMaterial();
    mat.fog = false;
    mat.fragmentNode = Fn(() => {
      const at = uv();
      const az = at.x.mul(2 * PI), el = at.y.mul(at.y).mul(PI / 2);
      const d = vec3(sin(az).mul(el.cos()), el.sin(), az.cos().mul(el.cos())).toVar();
      const s = max(d.y, 0.0005).toVar();
      const cos = dot(d, u.sunDir).toVar();
      const phase = hg(cos, 0.62).mul(0.45).add(hg(cos, -0.15).mul(0.55)).toVar();
      const sky = air(d).toVar();
      const acc = vec3(0).toVar(), T = float(1).toVar();

      // cumulus
      const t0 = shell(s, LO).toVar();
      const len = min(shell(s, HI).sub(t0), 6500);
      const ds = len.div(steps).toVar();
      // a fixed, patternless offset per texel turns the march's slicing into fine grain, with no weave
      const jitter = fract(sin(dot(at, vec2(127.1, 311.7))).mul(43758.5453));
      const t = t0.add(ds.mul(jitter.mul(0.55))).toVar();
      Loop(steps, () => {
        const p = d.mul(t).toVar();
        const den = density(p, true).toVar();
        If(den.greaterThan(0.002), () => {
          const od = float(0).toVar();
          let near = 0;
          for (let i = 0; i < light; i++) {
            const far = 60 * 2.1 ** i + near;
            od.addAssign(density(p.add(u.sunDir.mul((near + far) / 2)), i < 2).mul((far - near) * 0.014));
            near = far;
          }
          const hf = clamp(p.y.add(dot(p.xz, p.xz).div(2 * R)).sub(LO).div(HI - LO), 0, 1);
          const lit = exp(od.negate()).mul(0.85).add(exp(od.mul(-0.18)).mul(0.15));
          // thin edges catch the light, deep folds stay dim
          const powder = float(1).sub(exp(den.mul(-7))).mul(0.5).add(0.5);
          const shade = mix(u.ambLow.mul(vec3(0.62, 0.55, 0.72)), u.ambTop.mul(1.25), hf).add(u.ground.mul(0.25));
          const c = u.cloudSun.mul(lit).mul(phase.mul(0.62)).mul(mix(powder, float(1), clamp(cos, 0, 1))).add(shade.mul(hf.mul(0.5).add(0.6)));
          const a = float(1).sub(exp(den.mul(ds).mul(-0.012)));
          acc.addAssign(c.mul(a).mul(T));
          T.mulAssign(float(1).sub(a));
        });
        If(T.lessThan(0.02), () => { Break(); });
        t.addAssign(ds);
      });
      // distance sinks them into the air
      const clear = exp(t0.div(-42000));
      acc.assign(mix(sky.mul(float(1).sub(T)), acc, clear));

      // cirrus: long streaks combed by the high wind, behind the cumulus
      const hit = d.mul(shell(s, 8500));
      const q = hit.xz.add(u.drift.mul(2.5));
      const along = dot(q, vec2(0.93, 0.36)), across = dot(q, vec2(-0.36, 0.93));
      const warp = sample(vec3(q.div(52000), 0.61)).r;
      const patch = smoothstep(0.42, 0.78, sample(vec3(q.div(120000), 0.13)).r);
      const broad = sample(vec3(along.div(90000), across.div(14000).add(warp.mul(0.9)), 0.3)).r;
      const comb = sample(vec3(along.div(26000), across.div(3200).add(warp.mul(1.1)), 0.72)).r;
      const hair = sample(vec3(along.div(8000), across.div(900).add(warp.mul(2.2)).add(comb.mul(0.3)), 0.5)).r;
      const wisp = smoothstep(0.34, 0.86, broad.mul(0.42).add(comb.mul(0.38)).add(hair.mul(0.2))).mul(patch).mul(exp(shell(s, 8500).div(-260000))).mul(0.72);
      const ice = u.cloudSun.mul(phase.mul(0.22).add(0.2)).add(u.ambTop.mul(0.7)).add(u.ambLow.mul(0.2));
      acc.addAssign(mix(sky, ice, exp(shell(s, 8500).div(-200000))).mul(wisp).mul(T));
      T.mulAssign(float(1).sub(wisp));

      const fade = smoothstep(0.006, 0.06, d.y);
      return vec4(acc.mul(fade), float(1).sub(T).mul(fade));
    })();
    this.cloudQuad = new THREE.QuadMesh(mat);
  }

  /** Draws one upright strip of a cloud picture. */
  _renderDome(target, index, count) {
    const r = this.renderer, [w, h] = this.tier.dome, x = Math.floor(w * index / count);
    target.scissorTest = count > 1;
    target.scissor.set(x, 0, Math.floor(w * (index + 1) / count) - x, h);
    const old = r.getRenderTarget(), clear = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(target);
    this.cloudQuad.render(r);
    r.setRenderTarget(old);
    r.autoClear = clear;
  }

  /** Call once a frame before rendering. x, y, z: the horse's scene position. */
  update(dt, x, y, z) {
    if (!this.noise) return;
    this.time += dt;
    this.frame++;
    const { sun, csm, camera } = this;
    sun.target.position.set(x, y, z);
    sun.position.copy(share.sun.value).multiplyScalar(200).add(sun.target.position);

    // cascades follow the lens: redo their sizes after a resize or zoom
    const P = camera.projectionMatrix.elements;
    if (csm.mainFrustum && (this.projection[0] !== Math.fround(P[0]) || this.projection[1] !== Math.fround(P[5]))) {
      this.projection[0] = P[0]; this.projection[1] = P[5];
      csm.updateFrustums();
      for (let i = 0; i < csm.lights.length; i++) {
        const s = csm.lights[i].shadow, texel = (s.camera.right - s.camera.left) / s.mapSize.width;
        s.normalBias = texel * 1.4;
        s.bias = -0.00004 * (i + 1);
        s.autoUpdate = i === 0;
        s.needsUpdate = true;
      }
    }
    // distant cascades hold still things; redraw them in turns
    for (let i = 1; i < csm.lights.length; i++) if ((this.frame + i) % (i === 1 ? 2 : 5) === 0) csm.lights[i].shadow.needsUpdate = true;

    // the sky table, one row a frame after an hour change
    if (this.row >= 0) {
      skyRow(this.table, this.atmosEl, this.row, this.work);
      if (++this.row === LH) { this.row = -1; this._publish(); this.stale = 2; }
    }

    // clouds: paint the next picture strip by strip while fading between the last two
    const wind = share.wind.value;
    if (this.tile === 0) this.u.drift.value.set(origin.x + camera.position.x - wind.x * this.time * 9, origin.z + camera.position.z - wind.y * this.time * 9);
    this._renderDome(this.domes[2], this.tile, this.tiles);
    this.tile++;
    this.u.blend.value = Math.min(1, this.tile / this.tiles);
    if (this.tile === this.tiles) {
      this.tile = 0;
      this.domes.push(this.domes.shift());
      this.cloudA.value = this.domes[0].texture; this.cloudB.value = this.domes[1].texture;
      this.u.blend.value = 0;
      // after an hour change, wait for two repainted pictures before relighting
      if (this.stale && --this.stale === 0) this._light();
    }
  }

  dispose() {
    this.offShift = true;
    this.scene.remove(this.sun, this.sun.target, this.fill);
    this.scene.backgroundNode = null;
    this.scene.fogNode = null;
    this.scene.environment = null;
    this.csm.dispose();
    this.sun.dispose();
    for (const d of this.domes) d.dispose();
    this.envTarget?.dispose();
    this.pmrem?.dispose();
    this.lut.dispose();
    this.noise?.dispose();
    this.cloudQuad?.material.dispose();
    this.envScene?.children[0].material.dispose();
    this.envScene?.children[0].geometry.dispose();
  }
}

/** Antialiasing, a soft bloom, and shafts and warmth when looking toward the sun. Low quality renders straight. */
export function makePost(renderer, scene, camera, quality = 'medium') {
  if (quality === 'low') return { render: () => renderer.render(scene, camera), dispose() {} };
  const beauty = pass(scene, camera, { samples: 4 });
  const color = beauty.getTextureNode('output'), depth = beauty.getTextureNode('depth');
  // the sun's disc is capped first, or its bloom would fog the whole picture
  const glow = bloom(vec4(min(color.rgb, vec3(3.5)), 1), 0.09, 0.45, 1.2);

  const sunAt = uniform(new THREE.Vector2()), strength = uniform(0), aspect = uniform(1), tint = uniform(new THREE.Color());
  const TAPS = quality === 'high' ? 40 : 24;
  const rays = rtt(Fn(() => {
    const step = sunAt.sub(screenUV).div(TAPS).toVar();
    const jitter = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453));
    const p = screenUV.add(step.mul(jitter)).toVar();
    const sum = float(0).toVar(), weight = float(1).toVar(), total = float(0).toVar();
    Loop(TAPS, () => {
      // only open sky near the sun sends light; anything in front casts the shaft's edge
      const open = depth.sample(p).r.greaterThanEqual(0.9999999).select(float(1), float(0));
      const off = p.sub(sunAt).mul(vec2(aspect, 1));
      sum.addAssign(open.mul(exp(dot(off, off).mul(-28))).mul(weight));
      total.addAssign(weight);
      weight.mulAssign(0.955);
      p.addAssign(step);
    });
    return vec4(sum.div(total), 0, 0, 1);
  })());
  rays.setResolutionScale(0.25);

  const off = screenUV.sub(sunAt).mul(vec2(aspect, 1));
  const veil = exp(length(off).mul(-2.6)).mul(0.012);
  const post = new THREE.RenderPipeline(renderer);
  const rich = max(mix(vec3(dot(color.rgb, vec3(0.2126, 0.7152, 0.0722))), color.rgb, 1.14), vec3(0)); // the film curve pales strong light; this gives the color back
  post.outputNode = vec4(rich.add(glow.rgb).add(tint.mul(rays.r.mul(0.20).add(veil)).mul(strength)), 1);

  const v = new THREE.Vector3(), forward = new THREE.Vector3();
  return {
    depth, // the picture's depth, for the traced light
    render() {
      camera.updateMatrixWorld();
      camera.getWorldDirection(forward);
      const facing = forward.dot(share.sun.value);
      v.copy(share.sun.value).multiplyScalar(1000).add(camera.position).project(camera);
      sunAt.value.set(v.x * 0.5 + 0.5, 0.5 - v.y * 0.5);
      strength.value = step01(0.35, 0.85, facing);
      aspect.value = camera.aspect;
      tint.value.copy(share.sunlight.value);
      post.render();
    },
    dispose() { post.dispose(); beauty.dispose(); glow.dispose(); },
  };
}
