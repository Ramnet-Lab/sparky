/**
 * The physics world the animals fall and wrestle in. Fixed 60 Hz steps (two halves each), at most 2 a frame, and nothing at
 * all while no doll is awake or all lie still. The ground is a small height tile round whoever is awake; walls, rails and trunks near it stand on it.
 */
import { onShift } from '../world/space.js';
import { Path } from '../game/path.js';
import { rapier } from './rapier.js';

export const H = 1 / 60, HALVES = 2;
const CELL = 0.12, CELLS = 66, SIZE = CELL * CELLS, MIDDLE = 2.4; // MIDDLE: how far from a tile's center a doll may be before it needs a new one
const WALL = 1.4, TRUNK = 2;

/**
 * ground(x, z): height in scene meters. boxes, trees: what Path takes (barn.blockers, trees). size: that of the animals in it: a small one
 * is worked out as big as he was modeled, with time running by 1/sqrt(size), which is the same fall and steadier numbers.
 * Resolves to null without wasm or SIMD.
 */
export async function physics({ ground, boxes = [], trees = null, size = 1 }) {
  const R = await rapier();
  return R && new World(R, ground, boxes, trees, size);
}

class World {
  constructor(R, ground, boxes, trees, size) {
    this.R = R; this.size = size; this.pace = Math.sqrt(size); this.ground = size === 1 ? ground : (x, z) => ground(x * size, z * size) / size;
    this.path = new Path(boxes, trees ?? { blockers: (x, z, r, out) => { out.length = 0; } });
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = H / HALVES;
    this.world.numSolverIterations = 4;
    this.world.integrationParameters.contact_natural_frequency = 60; // stiffer than usual: skin, not sponge
    this.events = new R.EventQueue(true); // the package only asks the hooks when it is given one
    this.awake = new Set(); this.tiles = []; this.acc = 0; this.alpha = 0; this.steps = 0;
    this.owner = new Map(); // collider handle: which doll and part it is
    this.hooks = {
      filterContactPair: (a, b) => { const m = this.owner.get(a), n = this.owner.get(b); return m && n && m.doll === n.doll && m.doll.skip.has(m.part * 32 + n.part) ? null : 1; },
      filterIntersectionPair: () => true,
    };
    onShift((dx, dz) => this.shift(dx, dz));
    this.dolls = new Set();
  }

  step(dt) {
    let busy = false;
    for (const d of this.awake) busy ||= !d.still;
    if (!busy) { this.acc = 0; if (!this.awake.size && this.tiles.length) this.clearTiles(); return; } // all lying still: nothing to work out
    this.acc += Math.min(dt, 0.1) / this.pace;
    for (let n = 0; n < 2 / this.pace && this.acc >= H - 1e-6; n++) {
      this.under();
      for (const d of this.awake) d.begin(H);
      for (let i = 0; i < HALVES; i++) {
        for (const d of this.awake) d.muscles(H / HALVES);
        this.world.step(this.events, this.hooks);
      }
      for (const d of this.awake) d.read(H);
      this.settle();
      this.acc -= H; this.steps++;
    }
    this.acc = Math.max(0, Math.min(this.acc, H)); // a slow frame is lost time, not a burst of steps
    this.alpha = this.acc / H;
  }

  /** Dolls that lie still go to sleep; two that may be touching only together, or one would keep waking the other. */
  settle() {
    for (const d of this.awake) {
      if (d.still || !d.quiet) continue;
      let ready = true;
      for (const o of this.awake) if (o !== d && !o.still && !o.quiet && o.at[0].distanceTo(d.at[0]) < 1.5) ready = false;
      if (ready) d.doze();
    }
  }

  /** Every awake doll has a tile under its middle. */
  under() {
    for (const t of this.tiles) t.used = false;
    for (const d of this.awake) {
      const m = d.at[0];
      let tile = this.tiles.find((t) => Math.abs(m.x - t.x) < MIDDLE && Math.abs(m.z - t.z) < MIDDLE);
      if (!tile) this.tiles.push((tile = this.tile(m.x, m.z)));
      tile.used = true;
    }
    if (this.tiles.some((t) => !t.used)) this.tiles = this.tiles.filter((t) => t.used || (this.drop(t), false));
  }

  tile(x, z) {
    const { R, world, ground, path, size: k } = this, wall = WALL / k, trunk = TRUNK / k, n = CELLS + 1, heights = new Float32Array(n * n), y = ground(x, z);
    for (let col = 0; col < n; col++) for (let row = 0; row < n; row++) heights[col * n + row] = ground(x - SIZE / 2 + col * CELL, z - SIZE / 2 + row * CELL) - y;
    const add = (desc) => world.createCollider(desc.setFriction(0.9));
    const made = [add(R.ColliderDesc.heightfield(CELLS, CELLS, heights, { x: SIZE, y: 1, z: SIZE }, R.HeightFieldFlags.FIX_INTERNAL_EDGES).setTranslation(x, y, z))];
    path.around(x * k, z * k, (SIZE / 2 + 0.5) * k);
    const stand = (desc, bx, bz, high) => made.push(add(desc.setTranslation(bx / k, ground(bx / k, bz / k) + high / 2, bz / k)));
    for (const b of path.close) stand(R.ColliderDesc.cuboid(b.hx / k, wall / 2, b.hz / k), b.x, b.z, wall);
    for (const t of path.trunks) stand(R.ColliderDesc.cylinder(trunk / 2, t.r / k), t.x, t.z, trunk);
    return { x, z, made, used: true };
  }

  drop(tile) { for (const c of tile.made) this.world.removeCollider(c, false); }
  clearTiles() { for (const t of this.tiles) this.drop(t); this.tiles.length = 0; }

  shift(dx, dz) {
    dx /= this.size; dz /= this.size;
    for (const t of this.tiles) {
      t.x += dx; t.z += dz;
      for (const c of t.made) { const p = c.translation(); c.setTranslation({ x: p.x + dx, y: p.y, z: p.z + dz }); }
    }
    for (const d of this.dolls) d.shift(dx, dz);
  }
}
