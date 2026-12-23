# Sparky

![Sparky, a palomino, trotting across open ground](public/preview.jpg)

Sparky is a palomino horse you can ride in the browser. **[Meet him](https://ghzgod.github.io/sparky/)**: pick a gait, drag to look around, scroll or pinch to get closer.

This is an early build. He stands, walks, trots, canters and gallops on open ground. Next come free riding, grassland and mountains, sound, and ray-traced light.

## How he moves

There is no looped animation sliding over a floor. His body is a mass that only gravity and his hooves can move.

- A planted hoof is a fixed point in the world. His body travels over it, and it lifts when the leg runs out of reach.
- Legs only push, within the grip a hoof has on dirt. With no hoof down, he falls freely until the next one lands.
- Elbows, knees, stifles, hocks and fetlocks stop where a real horse's do.
- Mane, forelock and tail are simulated strands with weight, stiffness and air drag.

It draws with WebGPU and falls back to WebGL 2.

## Run it

```
npm install
npm run dev
```

Then open http://127.0.0.1:5199.

The finished model is in `public/`. To rebuild it, download [Horse Rigged All Gaits](https://blendswap.com/blend/28627) into `models/` and make a `tmp/` folder, then use Blender 5.2: `tools/extract_base.py` first, `tools/build_sparky.py` second, and `python3 tools/pack_textures.py` (needs Pillow) last.

The motion checks need the dev server running: `node tools/stressride.mjs 900` changes gait 900 times at random and reports stumbles and hoof slip, and `node tools/legjitter.mjs` reports sudden joint movements.
