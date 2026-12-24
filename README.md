# Sparky

![Sparky, a palomino, cantering across a pasture track at golden hour](public/preview.jpg)

Sparky is a palomino horse, and this is his pasture. **[Ride him](https://ghzgod.github.io/sparky/)** in the browser on a phone, tablet or computer. The barn doors open, he walks out, and from there you can go anywhere: the hills, woods and grass never end.

| | Ride | Look | More |
| --- | --- | --- | --- |
| Touch | Left thumb: push to go, farther to run, lean to turn, pull down to back up | Drag the right side, pinch for distance | Tap him to pat him, tap or drag the brush to groom him |
| Keyboard | W A S D or arrows (S backs up), Shift to run | Drag the mouse, scroll for distance | C view, Q call, B brush, K call Cuervo, J call Boozy, P photo, M sound |
| Gamepad | Left stick, pull back to back up | Right stick | Y view, X jump or rear up, D-pad up call, A pat, B call Cuervo, LB brush, RB call Boozy, View photo, Menu settings |

There are four views (behind him, beside him, on his back, Free look), three times of day, and a photo mode. Leave him alone in the grass and he starts to graze: he bites real blades off, and they stay short until they grow back.

**Free look** puts you on your own feet. Walk with W A S D, the left thumb or the left stick (Shift, or the stick pushed all the way, to jog), and look about with the mouse, the right side of the screen or the right stick. Sparky stays by you while you are near, and wanders off when he has been left alone. Whistle and Cuervo runs to you, comes along when you walk off, and sits when you stop; stand still and you crouch down to him. Walk up to either of them to rub him or brush him. Change the view again to ride.

**Left alone** for 20 seconds, with nobody riding, brushing or petting him, he goes his own way. He wanders, runs, grazes, wades in for a drink and goes to see the wild horses. Take over whenever you like.

**The brush** works anywhere on him, and on the dogs, once they stand close and still. Hair lies the way you brush it, coat, mane and tail. He likes his rump done best, turns it straight to you when he wants it, and swings around when one side has had enough.

**Cuervo** is the boxer. Whistle and he comes at a run. Rub him with your hand: he leans, tilts his head, and rolls over if you find the right spot. Then he goes back to being a boxer, sniffing about, play bowing and tearing around in circles. He pants after a run, sneezes when he plays, grumbles when you ride off without him, lies down in the shade when he is hot, and now and then takes off after the wild horses until he is worn out.

**Boozy** is the toy Aussie, under half Cuervo's size and in charge of him. Call him and somebody sings his name. Scratch his rump and his whole back end goes. He follows you like a shadow, asks for things in a tiny stuttering voice, and takes Cuervo's bed when he fancies it.

**Together** they play. Cuervo bows with his behind in the air and waits for Boozy to come and chase him, and lies down for him at the end. An old rope lies about near the barn: now and then Boozy brings Cuervo the other end of it, and Cuervo, ten times his weight, lets himself be pulled in.

## How he moves

There is no looped animation sliding over a floor. His body is a mass that only gravity and his hooves can move.

- A planted hoof is a fixed point in the world. His body travels over it, and it lifts when the leg runs out of reach.
- The dogs move by the same rule: the paws that are down carry the body, and it goes no farther than they reach.
- A dog that lies down or rolls over is handed to a real physics engine: weight, ground and joints decide how he lies, and his muscles only lead. It is fetched after the ride begins and sleeps when he does.
- Legs only push, within the grip a hoof has on dirt. With no hoof down, he falls freely until the next one lands.
- Elbows, knees, stifles, hocks and fetlocks stop where a real horse's do.
- Head and neck are weights on a spring, carried by the withers. The loin folds and opens with every gallop stride.
- Mane, forelock and tail are simulated strands with weight, stiffness and air drag.
- Skin weights are solved against real strides, with a helper bone inside each big joint, so shoulder and flank bend like muscle.

## The world

- Terrain, tracks, fences, woods and every blade of grass come from one seed and are built around him as he goes. The ground is put back under the origin every so often, so a long ride stays steady.
- One wind moves the grass, the trees, his mane and the sound.
- Ponds turn up every so often, with mirrored banks and cattails. He can wade or run through them, and the water slows him down.
- A band of wild horses grazes somewhere out there. They look up, call back, and run if he comes at them too fast. Each has a voice of its own, and when he catches sight of the mares he gives them his biggest neigh.
- Every hoofbeat you hear is a hoof landing.
- Trees, fences, the barn and the other horses are solid.
- Songbirds and a hawk use the sky and the trees. Crows come down to feed on the ground and burst off when he gets close.
- On a fast graphics card the picture is ray traced: soft sun shadows, and light that bounces between him, the barn and the ground. Browsers offer no access to ray-tracing hardware, so the rays are followed in ordinary shader code. Other devices get shadow maps.

The game picks a picture quality for the device; you can change it in Settings. Phones and tablets start on the light one, which keeps them cool. After the first visit the files stay on the device, so it opens right away. It draws with WebGPU and falls back to WebGL 2.

## Run it

```
npm install
npm run dev
```

Then open http://127.0.0.1:5199.

The finished model is in `public/`. To rebuild it, download [Horse Rigged All Gaits](https://blendswap.com/blend/28627) into `models/` and make a `tmp/` folder, then use Blender 5.2: `tools/extract_base.py` first, `tools/build_sparky.py` second, `python3 tools/pack_textures.py` (needs Pillow) third, `node tools/pack_sparky.mjs` fourth, `node tools/male.mjs sparky && python3 tools/male_skin.py sparky` fifth, and `node tools/make_tracer.mjs` last.

Boozy is sculpted, painted, rigged and given his long hair by `tools/build_boozy.py` in Blender, then `node tools/pack_pet.mjs boozy` and `python3 tools/pack_pet_textures.py boozy`.

Cuervo starts from the boxer sculpt named in the credits, saved as `models/cuervo/boxer.glb`. Run `tools/build_cuervo.py` in Blender, then `node tools/pack_cuervo.mjs`, `python3 tools/pack_cuervo_textures.py` and `node tools/male.mjs cuervo && python3 tools/male_skin.py cuervo`.

The motion checks need the dev server running: `node tools/stressride.mjs 900` changes gait 900 times at random and reports stumbles and hoof slip, and `node tools/legjitter.mjs` reports sudden joint movements.
