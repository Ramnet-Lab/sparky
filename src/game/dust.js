/** Dust and bits of turf kicked up by his hooves, and the spray when he goes through water. */
import * as THREE from 'three/webgpu';
import { attribute, float, positionLocal, smoothstep, uv, vec3, vec4, cameraViewMatrix, cameraProjectionMatrix, modelWorldMatrix, varying, mix, vec2 } from 'three/tsl';
import { onShift, ripple, share } from '../world/space.js';

const MANY = 90, DROPS = 900;
export class Dust {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(MANY * 4), 4).setUsage(THREE.DynamicDrawUsage); // x y z size
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(MANY * 2), 2).setUsage(THREE.DynamicDrawUsage); // opacity, warmth
    g.setAttribute('puff', this.at); g.setAttribute('tone', this.look);
    g.setAttribute('kind', new THREE.InstancedBufferAttribute(Float32Array.from({ length: MANY }, (_, i) => (i * 3.71) % 19), 1));
    g.instanceCount = MANY;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const puff = attribute('puff', 'vec4'), tone = attribute('tone', 'vec2'), c = uv().sub(0.5).length().mul(2);
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(puff.xyz, 1))).add(vec4(positionLocal.xy.mul(puff.w), 0, 0)));
    m.colorNode = mix(vec3(0.20, 0.16, 0.07), vec3(0.42, 0.31, 0.19), tone.y).mul(share.sunlight.mul(1.5).add(0.35));
    // torn at the edges and thin in places, and gone before it can fill the lens
    const own = varying(tone.y.mul(7.3).add(puff.w.mul(0.12)).add(attribute('kind', 'float'))), away = varying(cameraViewMatrix.mul(vec4(puff.xyz, 1)).z.negate());
    const torn = ripple(uv().mul(1.7).add(own)).mul(0.75).add(ripple(uv().mul(4.1).sub(own)).mul(0.35));
    m.opacityNode = smoothstep(0.05, 0.9, float(1).sub(c).add(torn.mul(0.55))).mul(float(1).sub(smoothstep(0.6, 1, c))).mul(tone.x).mul(smoothstep(0.8, 3, away));
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.puffs = Array.from({ length: MANY }, () => ({ life: 0, all: 1, x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, r: 0, dirt: 0 }));
    this.next = 0;
    this.spray = new Spray(scene);
    onShift((dx, dz) => { for (const p of this.puffs) { p.x += dx; p.z += dz; } });
  }

  kick(at, speed, dirt, back) {
    const n = Math.round((dirt ? 1 + speed * 0.5 : speed * 0.16 - 0.4));
    for (let i = 0; i < n; i++) {
      const p = this.puffs[this.next = (this.next + 1) % MANY], r = () => Math.random() - 0.5;
      Object.assign(p, { all: 0.7 + Math.random() * 0.8, x: at.x + r() * 0.15, y: at.y + 0.04, z: at.z + r() * 0.15, vx: r() * 0.9 - back.x * speed * 0.07, vy: 0.25 + Math.random() * 0.1 * speed, vz: r() * 0.9 - back.z * speed * 0.07, r: 0.05 + 0.012 * speed + Math.random() * 0.08, dirt, thick: dirt ? 0.025 + 0.006 * speed : 0.025 });
      p.life = p.all;
    }
  }

  /** A hoof goes into water whose surface is at height `level`. */
  splash(at, level, speed, ahead) { this.spray.burst(at, level, speed, ahead); }

  update(dt) {
    this.spray.update(dt);
    const w = share.wind.value;
    this.puffs.forEach((p, i) => {
      if (p.life > 0) {
        p.life -= dt;
        const drag = Math.exp(-2.6 * dt);
        p.vx = p.vx * drag + w.x * dt * 1.4; p.vz = p.vz * drag + w.y * dt * 1.4; p.vy = p.vy * drag - 0.12 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.r += dt * 0.38;
      }
      const k = Math.max(0, p.life / p.all);
      this.at.setXYZW(i, p.x, k ? p.y : -99, p.z, k ? p.r * 2 : 0);
      this.look.setXY(i, k * k * (p.thick ?? 0), p.dirt);
    });
    this.at.needsUpdate = this.look.needsUpdate = true;
  }
}

/** Drops of water: thrown up and out by a hoof, falling at 9.8 m/s2, gone where they meet the surface again. */
class Spray {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4), 4).setUsage(THREE.DynamicDrawUsage); // x y z size
    this.way = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4), 4).setUsage(THREE.DynamicDrawUsage); // velocity, opacity
    g.setAttribute('drop', this.at); g.setAttribute('way', this.way);
    g.instanceCount = DROPS;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }), drop = attribute('drop', 'vec4'), way = attribute('way', 'vec4');
    const run = cameraViewMatrix.mul(vec4(way.xyz, 0)).xy, fast = run.length().add(0.001), along = run.div(fast), across = along.yx.mul(vec2(1, -1)); // drawn out along its flight, as the eye sees it
    const p = positionLocal.xy, flat = across.mul(p.x).add(along.mul(p.y).mul(fast.mul(0.9).add(1))).mul(drop.w);
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(drop.xyz, 1)).add(vec4(flat, 0, 0)));
    const c = uv().sub(0.5).length().mul(2);
    m.colorNode = vec3(0.36, 0.41, 0.45).mul(share.sunlight.mul(0.9).add(0.45)).add(share.sunlight.mul(smoothstep(0.55, 0, uv().sub(vec2(0.4, 0.6)).length().mul(3)).mul(1.6)));
    m.opacityNode = smoothstep(1, 0.35, c).mul(way.w);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3; this.mesh.visible = false;
    scene.add(this.mesh);
    this.all = Array.from({ length: DROPS }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, level: 0 }));
    this.next = 0;
    onShift((dx, dz) => { for (const d of this.all) { d.x += dx; d.z += dz; } });
  }

  burst(at, level, speed, ahead) {
    const n = Math.round(Math.min(100, 10 + speed * 11)), up = 0.7 + Math.min(speed, 9) * 0.28;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, out = (0.25 + Math.random() * 0.75) * (0.35 + speed * 0.13), d = this.all[this.next = (this.next + 1) % DROPS];
      Object.assign(d, { on: true, level, x: at.x + Math.cos(a) * 0.06, y: level + 0.01, z: at.z + Math.sin(a) * 0.06, vx: Math.cos(a) * out + ahead.x * speed * 0.3, vz: Math.sin(a) * out + ahead.z * speed * 0.3, vy: up * (0.35 + Math.random() * 0.8), r: 0.004 + Math.random() ** 5 * 0.022 });
    }
  }

  update(dt) {
    let any = false;
    this.all.forEach((d, i) => {
      if (d.on) { any = true; const k = Math.exp(-0.5 * dt); d.vy -= 9.81 * dt; d.vx *= k; d.vz *= k; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; if (d.y < d.level) d.on = false; }
      this.at.setXYZW(i, d.x, d.y, d.z, d.on ? d.r : 0); this.way.setXYZW(i, d.vx, d.vy, d.vz, d.on ? 0.62 : 0);
    });
    this.mesh.visible = any;
    this.at.needsUpdate = this.way.needsUpdate = true;
  }
}
