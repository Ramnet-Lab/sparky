/**
 * Off their feet, animals have no legs to hold them, so nothing holds a pose for them either: from the moment one goes down
 * until it is up again, a Doll has it. Its weight, the ground and how far its joints go decide where every part of it comes
 * to lie; its muscles only lead (over onto his back for a belly rub, a leg that beats, a head that looks round).
 * The engine is fetched once the game is running, and costs nothing while everyone is on his feet or lies still.
 */
import * as THREE from 'three/webgpu';
import { physics } from './world.js';
import { Doll } from './doll.js';

const { lerp } = THREE.MathUtils, DOWN = new Set(['lie', 'belly']);
const a = new THREE.Vector3();

export class Down {
  /** dogs: Dog[]; mass: kg of each. boxes, trees: as Path takes them. */
  constructor({ ground, boxes, trees, dogs, mass }) {
    this.all = dogs.map((dog, i) => ({ dog, body: dog.body, skin: dog.dog.coat, mass: mass[i], world: null, doll: null, t: 0, puts: 0 }));
    this.from = { ground, boxes, trees }; this.ready = false;
  }

  /** Fetches the engine and measures the animals. Without it they lie the way they are drawn. */
  async load() {
    for (const one of this.all) {
      one.world = await physics({ ...this.from, size: one.body.size });
      if (!one.world) return;
      one.doll = new Doll(one.world, one.body, { mass: one.mass, skin: one.skin });
      await new Promise((go) => setTimeout(go, 60)); // one at a time, between frames
      const { doll, world, body } = one; // and once through all of it while nobody is looking, so that his first nap costs nothing
      doll.wake(0); world.step(1 / 60); doll.end(); doll.primed = false; world.step(1 / 60); body.loose = false;
      await new Promise((go) => setTimeout(go, 60));
    }
    this.ready = true;
  }

  /** After the animals have moved for this frame. */
  update(dt) {
    if (!this.ready || !dt) return;
    for (const one of this.all) {
      const { body, doll, world } = one, down = DOWN.has(body.pose);
      if (one.puts !== body.puts) { one.puts = body.puts; doll.sleep(0); doll.primed = false; } // set down somewhere else
      if (!down && !doll.on) { doll.primed = false; body.loose = false; continue; }
      if (!down && !(doll.way > 0)) this.rise(one);
      doll.aim(dt);
      if (down) {
        if (!doll.on || doll.way > 0) { one.t = 0; doll.wake(0.25); }
        one.t += dt / body.pace; this.ease(one, dt / body.pace); if (one.t > 0.45) this.follow(one);
      }
      body.loose = doll.on;
      world.step(dt);
      if (doll.on) { doll.take(); body.send(); }
    }
  }

  /** How much of himself he still holds: all of it as he starts to go down, little once he lies. */
  ease({ body, doll, t }, dt) {
    const over = body.pose === 'belly', far = doll.tipped, S = doll.strength, B = doll.bear, k = 1 - Math.exp(-dt * 6);
    const busy = Math.max(body.kick, 0.7 * Math.min(1, body.wiggle));
    const want = t < 0.45 ? HELD : over ? (far < 2 ? ROLLING : BACK) : far > 0.35 ? ROLLING : LYING;
    for (const g of ['trunk', 'neck', 'legs', 'tail']) { S[g] = lerp(S[g], want[g][0], k); B[g] = lerp(B[g], want[g][1], k); }
    S.trunk = Math.max(S.trunk, busy * 0.6 * k); S.legs = lerp(S.legs, Math.max(S.legs, body.kick * 0.85), k);
    doll.grip = want.grip; doll.heave = want.heave;
  }

  /** Wherever he has rolled to is where he is: for the eye, the hand, and the feet he will stand on. */
  follow({ body, doll }) {
    const at = a.copy(doll.parts[0].x).sub(doll.parts[0].want).setY(0); // his own units
    if (at.length() < 0.005) return;
    body.place.addScaledVector(at, body.size); body.last.add(at); body.root.position.add(at);
    for (const l of body.legs) for (const p of [l.at, l.from, l.to]) { p.x += at.x; p.z += at.z; }
    for (const p of doll.parts) p.want.add(at);
  }

  /** Up again: from where he really lies, not from where he was meant to. */
  rise(one) {
    const { doll } = one;
    this.follow(one);
    doll.sleep(0.45);
    doll.set(1); doll.grip = 1; doll.heave = 0; for (const g in doll.bear) doll.bear[g] = 1;
  }
}

// for each part of him: how stiffly it is led, and how much of its weight he carries himself. grip and heave: see Doll
const HELD = { trunk: [0.9, 0], neck: [0.8, 0.9], legs: [0.6, 0], tail: [0.5, 0.8], grip: 1, heave: 0 };
const LYING = { trunk: [0.45, 0], neck: [0.62, 0.9], legs: [0.35, 0], tail: [0.5, 0.8], grip: 0.3, heave: 0 }; // the ground carries his trunk and legs
const ROLLING = { trunk: [0.45, 0], neck: [0.5, 0.8], legs: [0.45, 0.8], tail: [0.4, 0.8], grip: 0, heave: 1.5 };
const BACK = { trunk: [0.36, 0], neck: [0.34, 0.3], legs: [0.3, 0.8], tail: [0.4, 0.8], grip: 0, heave: 0.6 };
