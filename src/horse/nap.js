/**
 * The nap of his coat: which way the brush has left the hair lying, one texel per coat vertex, read by the coat, fur shells and single hairs.
 * Texel: direction along and across the natural lie (unit, in the skin's own plane), strength 0..1, lifted (how much against the lie).
 */
import * as THREE from 'three/webgpu';
import { ivec2, textureLoad } from 'three/tsl';

const WIDE = 256, CELL = 0.05;
const HOLD = 140, FADE = 100, EVERY = 2; // seconds a stroke stays, then how long it takes to lie down again

export class Nap {
  constructor(geometry) {
    const P = geometry.getAttribute('position'), N = geometry.getAttribute('normal'), F = geometry.getAttribute('_flow'), n = P.count;
    this.n = n;
    this.at = new Float32Array(n * 3); this.normal = new Float32Array(n * 3); this.flow = new Float32Array(n * 3); this.side = new Float32Array(n * 3);
    this.value = new Float32Array(n * 4); this.stamp = new Float32Array(n);
    this.live = new Int32Array(n); this.lives = 0; this.on = new Uint8Array(n);
    const v = new THREE.Vector3(), m = new THREE.Vector3(), f = new THREE.Vector3();
    const cells = new Map();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i); m.fromBufferAttribute(N, i).normalize(); f.fromBufferAttribute(F, i);
      f.addScaledVector(m, -f.dot(m)).normalize();
      v.toArray(this.at, i * 3); m.toArray(this.normal, i * 3); f.toArray(this.flow, i * 3);
      m.cross(f).toArray(this.side, i * 3);
      const k = this.key(Math.floor(v.x / CELL), Math.floor(v.y / CELL), Math.floor(v.z / CELL));
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(i);
    }
    this.cells = new Map([...cells].map(([k, list]) => [k, Int32Array.from(list)]));
    this.data = new Uint16Array(WIDE * Math.ceil(n / WIDE) * 4);
    this.texture = new THREE.DataTexture(this.data, WIDE, Math.ceil(n / WIDE), THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.needsUpdate = true;
    this.clock = 0; this.next = EVERY;
  }

  key(x, y, z) { return (x + 64) * 16384 + (y + 64) * 128 + (z + 64); }

  /** The texel of coat vertex `index` (a TSL int). */
  read(index) { return textureLoad(this.texture, ivec2(index.mod(WIDE), index.div(WIDE))); }

  write(i) {
    const h = THREE.DataUtils.toHalfFloat, d = this.data, v = this.value, o = i * 4;
    d[o] = h(v[o]); d[o + 1] = h(v[o + 1]); d[o + 2] = h(v[o + 2]); d[o + 3] = h(v[o + 3]);
  }

  /**
   * A stroke from one spot of the resting body to another, `normal` outward there; `long` and `wide` are the half sizes of the bristles
   * along and across the stroke. Returns how it went: -1 against the lie .. 1 with it.
   */
  paint(from, to, normal, long, wide) {
    let ex = to.x - from.x, ey = to.y - from.y, ez = to.z - from.z;
    const nx = normal.x, ny = normal.y, nz = normal.z, out = ex * nx + ey * ny + ez * nz;
    ex -= nx * out; ey -= ny * out; ez -= nz * out;
    const travel = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (!(travel > 1e-4)) return 0;
    ex /= travel; ey /= travel; ez /= travel;
    const sx = ny * ez - nz * ey, sy = nz * ex - nx * ez, sz = nx * ey - ny * ex;
    const cx = (from.x + to.x) / 2, cy = (from.y + to.y) / 2, cz = (from.z + to.z) / 2, half = travel / 2, reach = Math.max(half + long, wide);
    const { at, value, flow, side } = this;
    let sum = 0, all = 0, touched = false;
    for (let a = Math.floor((cx - reach) / CELL); a <= Math.floor((cx + reach) / CELL); a++)
      for (let b = Math.floor((cy - reach) / CELL); b <= Math.floor((cy + reach) / CELL); b++)
        for (let c = Math.floor((cz - reach) / CELL); c <= Math.floor((cz + reach) / CELL); c++) {
          const list = this.cells.get(this.key(a, b, c));
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const i = list[k], j = i * 3, o = i * 4, x = at[j] - cx, y = at[j + 1] - cy, z = at[j + 2] - cz;
            if (this.normal[j] * nx + this.normal[j + 1] * ny + this.normal[j + 2] * nz < 0.15) continue; // not round the far side of a leg
            const u = Math.max(0, Math.abs(x * ex + y * ey + z * ez) - half) / long, w = (x * sx + y * sy + z * sz) / wide, h = (x * nx + y * ny + z * nz) / 0.07;
            const q = u * u + w * w + h * h;
            if (q >= 1) continue;
            const soft = Math.min(1, (1 - q) * 1.5), alpha = 1 - Math.exp((-travel / 0.022) * soft * soft * (3 - 2 * soft));
            let X = ex * flow[j] + ey * flow[j + 1] + ez * flow[j + 2], Y = ex * side[j] + ey * side[j + 1] + ez * side[j + 2];
            const l = Math.sqrt(X * X + Y * Y);
            if (!(l > 1e-3)) continue;
            X /= l; Y /= l;
            sum += X * alpha; all += alpha;
            const s = value[o + 2], mine = alpha / Math.max(1e-6, s + (1 - s) * alpha);
            const dx = value[o] + (X - value[o]) * mine, dy = value[o + 1] + (Y - value[o + 1]) * mine, dl = Math.sqrt(dx * dx + dy * dy);
            value[o] = dl > 1e-3 ? dx / dl : X; value[o + 1] = dl > 1e-3 ? dy / dl : Y;
            value[o + 2] = s + (1 - s) * alpha;
            const t = Math.min(1, Math.max(0, (0.45 - X) / 1.1));
            value[o + 3] += (t * t * (3 - 2 * t) - value[o + 3]) * alpha;
            this.stamp[i] = this.clock;
            if (!this.on[i]) { this.on[i] = 1; this.live[this.lives++] = i; }
            this.write(i);
            touched = true;
          }
        }
    if (touched) this.texture.needsUpdate = true;
    return all > 0 ? sum / all : 0;
  }

  /** Takes a share of every stroke away, 0..1: a good shake. */
  settle(amount) {
    const keep = 1 - Math.min(1, Math.max(0, amount));
    for (let k = 0; k < this.lives; k++) this.fade(this.live[k], keep);
    this.compact();
  }

  fade(i, keep) {
    const o = i * 4;
    this.value[o + 2] *= keep; this.value[o + 3] *= keep;
    if (this.value[o + 2] < 0.015) { this.value.fill(0, o, o + 4); this.on[i] = 0; }
    this.write(i);
    this.texture.needsUpdate = true;
  }

  compact() {
    let n = 0;
    for (let k = 0; k < this.lives; k++) if (this.on[this.live[k]]) this.live[n++] = this.live[k];
    this.lives = n;
  }

  /** Old strokes lie back down, a little every couple of seconds. */
  update(dt) {
    this.clock += dt;
    if (this.clock < this.next) return;
    this.next = this.clock + EVERY;
    let faded = false;
    for (let k = 0; k < this.lives; k++) {
      const i = this.live[k], age = this.clock - this.stamp[i];
      if (age <= HOLD) continue;
      const left = HOLD + FADE - age;
      this.fade(i, left <= 0 ? 0 : left / Math.min(FADE, left + EVERY));
      faded = true;
    }
    if (faded) this.compact();
  }
}
