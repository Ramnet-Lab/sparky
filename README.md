# Sparky

![Sparky, a palomino, cantering across a pasture track at golden hour](public/preview.jpg)

Sparky is a palomino horse, and this is his pasture. **[Ride him](https://ghzgod.github.io/sparky/)** in the browser on a phone, tablet or computer. The barn doors open, he walks out, and from there you can go anywhere: the hills, woods and grass never end.

| | Ride | Look | More |
| --- | --- | --- | --- |
| Touch | Left thumb: push to go, farther to run, lean to turn | Drag the right side, pinch for distance | Tap him to pat him, tap or drag the brush to groom him |
| Keyboard | W A S D or arrows, Shift to run | Drag the mouse, scroll for distance | C view, Q call, B brush, R automatic, P photo, M sound |
| Gamepad | Left stick | Right stick | Y view, X call, A pat, LB brush, RB automatic, View photo, Menu settings, B back |

There are four views (behind him, beside him, on his back, free), three times of day, and a photo mode. Leave him alone in the grass and he starts to graze.

**Automatic** (the horseshoe button) lets him go his own way. He wanders, runs, grazes, wades in for a drink and goes to see the wild horses. Take over whenever you like; he carries on by himself 30 seconds after you let go.

**The brush** works anywhere on him. He likes his rump done best, and turns it to you when he wants it.

## How he moves

There is no looped animation sliding over a floor. His body is a mass that only gravity and his hooves can move.

- A planted hoof is a fixed point in the world. His body travels over it, and it lifts when the leg runs out of reach.
- Legs only push, within the grip a hoof has on dirt. With no hoof down, he falls freely until the next one lands.
- Elbows, knees, stifles, hocks and fetlocks stop where a real horse's do.
- Mane, forelock and tail are simulated strands with weight, stiffness and air drag.

- Skin weights are solved against real strides, with a helper bone inside each big joint, so shoulder and flank bend like muscle.

## The world

- Terrain, tracks, fences, woods and every blade of grass come from one seed and are built around him as he goes. The ground is put back under the origin every so often, so a long ride stays steady.
- One wind moves the grass, the trees, his mane and the sound.
- Ponds turn up every so often, with mirrored banks and cattails. He can wade or run through them, and the water slows him down.
- A band of wild horses grazes somewhere out there. They look up, call back, and run if he comes at them too fast.
- Every hoofbeat you hear is a hoof landing.
- On a fast graphics card the picture is ray traced: soft sun shadows, and light that bounces between him, the barn and the ground. Browsers offer no access to ray-tracing hardware, so the rays are followed in ordinary shader code. Other devices get shadow maps.

The game measures the device and picks a picture quality; you can change it in Settings. It draws with WebGPU and falls back to WebGL 2.

## Run it

```
npm install
npm run dev
```

Then open http://127.0.0.1:5199.

The finished model is in `public/`. To rebuild it, download [Horse Rigged All Gaits](https://blendswap.com/blend/28627) into `models/` and make a `tmp/` folder, then use Blender 5.2: `tools/extract_base.py` first, `tools/build_sparky.py` second, `python3 tools/pack_textures.py` (needs Pillow) third, and `node tools/make_tracer.mjs` last.

The motion checks need the dev server running: `node tools/stressride.mjs 900` changes gait 900 times at random and reports stumbles and hoof slip, and `node tools/legjitter.mjs` reports sudden joint movements.
