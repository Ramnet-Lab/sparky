/** Everything you hear: hooves, water, the horse's voice, breath and grazing, the brush, the dogs, the cat, and the whistle and call for them, wind, leaves, birds, crickets, the pond and the barn. Field recordings, apart from the sung call and the two-chirp whistle, which are made (see CREDITS.md). */
import { at as place } from '../files.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const between = (a, b) => a + Math.random() * (b - a);
const LOOPS = ['wind', 'leaves', 'crickets', 'grassair', 'pond'];
const CLICK = 0.0505; // where the marker click sits in the one-shot file, seconds
const HOOF = { grass: 1.3, dirt: 1.35, wood: 1.0 };
const LOOSE = { dirt: ['grit', 1.25], grass: ['blades', 0.7] }; // what the hoof stirs up, and how loud
// name -> [level, how much of the barn echo it picks up]
const VOICE = { snort: [0.6, 1], whinny: [0.75, 1], trumpet: [0.95, 1], nicker: [0.8, 1], shake: [0.6, 1], door: [0.7, 1], sigh: [0.65, 1], yawn: [0.7, 1], sip: [0.6, 1], tear: [0.5, 1], chew: [0.65, 1] };
// the dog, and the person calling him; same [level, unused echo share] shape as above
const DOG = { bark: [0.6, 1], woo: [0.65, 1], whine: [0.75, 1], grunt: [0.65, 1], sniff: [0.55, 1], flap: [0.6, 1], lap: [0.6, 1], sneeze: [0.55, 1], jingle: [0.45, 1], paw: [0.7, 1] };
Object.assign(DOG, { peep: [0.45, 1], yip: [0.55, 1], growlet: [0.6, 1] }); // the little one
Object.assign(VOICE, DOG, { whistle: [0.55, 1], whistle2: [0.55, 1], boozy: [0.85, 1], meow: [0.6, 1], hiss: [0.5, 1], chirp: [0.55, 1] });
Object.assign(DOG, { woof: [0.6, 1], whimper: [0.65, 1], yawl: [0.65, 1], nose: [0.55, 1], snore: [0.55, 1], huff: [0.6, 1], yap: [0.55, 1] });
Object.assign(VOICE, DOG);
Object.assign(VOICE, { crack: [0.9, 1], creak: [0.6, 1] }); // fence rails
// his own voice and mouth: they come from sound.self when no place is given
const SPARKY = new Set(['snort', 'whinny', 'trumpet', 'nicker', 'shake', 'sigh', 'yawn', 'sip', 'tear', 'chew']);
// His own voice is one horse: a single recorded neigh (the fourth whinny in index.json) and his two nickers (the first two), always at one pitch.
// What varies is the cut: [sound, from, to] parts in seconds of the take, one after another, and how the pitch bends along the neigh.
const HIS_PITCH = 0.96, HIS_NEIGH = 3, HIS_NICKERS = [0, 1];
const bend = (...k) => ({ curve: Float32Array.from(k, (v) => v * HIS_PITCH), rate: (HIS_PITCH * k.reduce((s, v, i) => s + (i && i < k.length - 1 ? 2 * v : v), 0)) / (2 * k.length - 2) });
const NEIGHS = [
  { parts: [['neigh', 0.5, 2.5]], bend: bend(1, 1) }, // the plain call
  { parts: [['neigh', 0, 1.9]], bend: bend(1, 1.02, 0.97) }, // the thin squeal first, broken off
  { parts: [['neigh', 1.2, 3.1]], bend: bend(1.03, 1, 0.99) }, // the late half and its last shout
  { parts: [['nicker0', 0.2, 0.95], ['neigh', 0.6, 2.4]], bend: bend(0.98, 1.03, 0.96) }, // a greeting that opens into it
  { parts: [['neigh', 0.8, 2.4], ['nicker1', 0, 0.83]], bend: bend(1.02, 0.98) }, // chuckling after
  { parts: [['neigh', 0.5, 1.6], ['neigh', 2.6, 3.1]], bend: bend(0.99, 1.04) }, // two short shouts
  { parts: [['neigh', 0, 2.5]], bend: bend(0.96, 1.01, 1.04, 0.95) }, // climbing, then falling away
];
const TRUMPET = { parts: [['neigh', 0, 9]], bend: bend(0.98, 1.04, 1.02, 0.96) }; // all of it, for a mare
// the wild ones have the other takes, one each by their number
const WILD_NEIGHS = [0, 1, 2, 4, 5], WILD_NICKERS = [2, 3, 4, 5];
/** A wild horse's pitch, the same all its life: little ones high, big ones low. */
const pitchOf = (h) => Math.min(1.35, h.size ** -1.5 * (1 + (((h.i * 0.618) % 1) - 0.5) * 0.1));
// how loud at d meters: voices and hooves, then the quieter things that carry less
const CARRY = (d) => (d <= 7 ? 1 : d <= 40 ? (1 + (d - 7) / 11) ** -1.6 : 0.109 * (40 / d) ** 0.35);
const PAW = (d) => 1 / (1 + Math.max(0, d - 1.5) / 8), PANT = (d) => 1 / (1 + Math.max(0, d - 1.5) / 6), PURR = (d) => 1 / (1 + Math.max(0, d - 1.5) / 3);
const HEARD = 12; // placed voices, built once
const DOG_VOICES = 3; // most dog sounds at once; paws, panting and rubbing have their own limits
const STEP = 0.015; // loudness envelope step, seconds
const TYPICAL = { crack: 0.5, creak: 0.9, snort: 0.5, whinny: 2, trumpet: 3.3, nicker: 0.9, shake: 2.1, door: 2.35, sigh: 0.75, yawn: 2, sip: 0.5, tear: 0.36, chew: 0.42, whistle: 0.85, bark: 0.35, woo: 0.9, whine: 1.4, woof: 0.32, whimper: 0.7, yawl: 1.5, nose: 1.5, snore: 0.65, huff: 0.2, yap: 0.17, grunt: 0.6, sniff: 0.7, flap: 1, lap: 0.66, sneeze: 0.42, jingle: 0.25, paw: 0.1, boozy: 0.8, whistle2: 1.15, peep: 0.42, yip: 0.22, growlet: 0.7, meow: 0.63, hiss: 0.9, chirp: 0.4 }; // for when nothing has loaded
const HERD_LEVEL = [0.14, 0.24, 0.38]; // three fixed loudnesses, so a distant beat needs no node of its own

/** Three seconds of pink noise, its loudness wandering slowly as hair gives under a palm, joined end to end. */
function hush(c) {
  const n = c.sampleRate * 3, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0), join = Math.round(c.sampleRate * 0.2), raw = new Float32Array(n + join);
  let x = 0, y = 0, z = 0, slow = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    x = 0.997 * x + w * 0.03; y = 0.963 * y + w * 0.075; z = 0.57 * z + w * 0.21; slow += (Math.random() * 2 - 1) * 0.004 - slow * 0.0004;
    raw[i] = (x + y + z) * (0.75 + 0.25 * Math.tanh(slow * 6));
  }
  for (let i = 0; i < n; i++) { const k = i < join ? i / join : 1; d[i] = raw[i] * Math.sqrt(k) + (i < join ? raw[n + i] * Math.sqrt(1 - k) : 0); }
  return b;
}

export class Sound {
  constructor() {
    this.muted = false;
    this.ctx = null;
    this.buffers = {};
    this.index = null;
    this.offset = 0;
    this.counts = { hoof: 0, breath: 0, bird: 0, cricket: 0, snort: 0 };
    this._loading = null;
    this._loops = {};
    this._last = {};
    this._neigh = -1; // which of his neighs came last
    this._voices = [];
    this._next = 0;
    this._fatigue = 0;
    this._top = 0; // fastest recent speed, to know when he has just pulled up
    this._snortAt = 0;
    this._idleAt = 0;
    this._breathAt = 0;
    this._lastBreath = -9;
    this._lastFore = -9;
    this._birdAt = 0;
    this._cricketAt = 0;
    this._tick = 1;
    this._gait = '';
    this._envelopes = new Map(); // take -> loudness over time, worked out once
    this._splash = -1;
    this._dripAt = 0;
    this._herdAt = 0;
    this._comb = null; // { source, out, soft } while the brush is in use
    this._combEnd = 0;
    this._dogEnds = []; // when each sounding dog voice finishes
    this._pant = null; // { out, side, on } once he first pants
    this._pantAt = 0;
    this._pantSet = 0;
    this._purr = null; // { source, out, side } while the cat purrs
    this._purrSet = 0;
    this._pawAt = 0;
    this._jingleAt = 0;
    this.self = null; // where Sparky is, a live point
    this._ear = null; // the listener: position, right and forward
    this._placed = []; // voices that follow a point
    this._herd = null;
  }

  /** Call once a frame with the camera. */
  listen(camera) {
    camera.updateMatrixWorld?.();
    const e = camera.matrixWorld.elements;
    const ear = (this._ear ??= {});
    ear.x = e[12]; ear.y = e[13]; ear.z = e[14];
    ear.rx = e[0]; ear.ry = e[1]; ear.rz = e[2];
    ear.fx = -e[8]; ear.fy = -e[9]; ear.fz = -e[10];
  }

  /** The world's origin moved. */
  shift(dx, dz) {
    if (this._ear) { this._ear.x += dx; this._ear.z += dz; }
  }

  /** Where a point (or a function giving one) is to the listener: meters away, pan -0.9..0.9, dull 0..1. */
  place(point, out = {}) {
    const p = typeof point === 'function' ? point() : point, ear = this._ear;
    out.far = 0; out.pan = 0; out.dull = 0;
    if (!p || !ear || !Number.isFinite(p.x + p.z)) return out;
    const x = p.x - ear.x, y = p.y === undefined ? 0 : p.y - ear.y, z = p.z - ear.z, far = Math.hypot(x, y, z);
    out.far = far;
    out.pan = clamp((x * ear.rx + y * ear.ry + z * ear.rz) / Math.max(2, far), -1, 1) * 0.9;
    const behind = clamp(-(x * ear.fx + y * ear.fy + z * ear.fz) / Math.max(3, far), 0, 1);
    const air = 16000 / (1 + Math.max(0, far - 8) / 6); // air takes the treble first
    const cut = Math.max(900, Math.min(18000, far > 8 ? air : 18000)) * (1 - 0.75 * behind);
    out.dull = clamp(Math.log(18000 / cut) / Math.log(20), 0, 1);
    return out;
  }

  _makeVoice() {
    const c = this.ctx, gain = c.createGain(), tone = c.createBiquadFilter(), pan = c.createStereoPanner ? c.createStereoPanner() : null, wet = c.createGain();
    tone.type = 'lowpass'; tone.Q.value = -3; tone.frequency.value = 16000; wet.gain.value = 0;
    gain.connect(tone);
    if (pan) tone.connect(pan);
    (pan || tone).connect(wet);
    wet.connect(this.echo);
    return { in: gain, tone, pan, out: pan || tone, wet, key: null, bus: null, curve: CARRY, level: 1, until: 0, at: {} };
  }

  /** The placed voice for this point and bus, held for that many seconds more. */
  _voice(key, bus, seconds, curve = CARRY) {
    const now = this.ctx.currentTime;
    let v = null, spare = this._placed[0];
    for (const x of this._placed) {
      if (x.key === key && x.bus === bus && x.curve === curve) { v = x; break; }
      if (x.until < spare.until) spare = x;
    }
    const fresh = !v;
    if (fresh) {
      v = spare;
      v.key = key; v.curve = curve;
      if (v.bus !== bus) { if (v.bus) v.out.disconnect(v.bus); v.out.connect(bus); v.bus = bus; }
    }
    v.until = Math.max(fresh ? 0 : v.until, now + seconds);
    this._aim(v, fresh);
    return v;
  }

  /** Moves a voice to where its point is now: at once when it is newly taken, else smoothly. */
  _aim(v, jump = false) {
    const now = this.ctx.currentTime, at = this.place(v.key, v.at);
    const set = (param, value) => {
      if (jump) { param.cancelScheduledValues(now); param.setValueAtTime(value, now); } else param.setTargetAtTime(value, now, 0.05);
    };
    const loud = v.level * v.curve(at.far);
    set(v.in.gain, loud);
    set(v.tone.frequency, Math.min(this.ctx.sampleRate / 2, 18000 * 0.05 ** at.dull));
    if (v.pan) set(v.pan.pan, at.pan);
    set(v.wet.gain, clamp((at.far - 8) / 90, 0, 0.3));
  }

  _track() {
    const now = this.ctx.currentTime;
    for (const v of this._placed) if (v.key && v.until > now) this._aim(v);
    const h = this._herd;
    if (h && h.key && h.until > now) this._aim(h);
  }

  /** Fetches and decodes. Never throws: a missing file only leaves that sound out. */
  load() {
    return (this._loading ??= this._load().catch(() => {}));
  }

  async _load() {
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!Offline) return;
    const decoder = new Offline(1, 1, 32000); // decoding needs no tap, so it can happen early
    const get = async (file) => { const r = await fetch(place(`sounds/${file}`)); if (!r.ok) throw new Error(file); return r; };
    const audio = async (name) => {
      try {
        const bytes = await (await get(`${name}.m4a`)).arrayBuffer();
        this.buffers[name] = await new Promise((ok, no) => decoder.decodeAudioData(bytes, ok, no));
        this._startLoops();
      } catch { /* silent without it */ }
    };
    try { this.index = await (await get('index.json')).json(); } catch { return; }
    await audio('shots'); // hooves matter most
    if (this.buffers.shots) this.offset = this._lead(this.buffers.shots);
    await Promise.all([...LOOPS, 'purr', 'comb'].map(audio));
    // wood giving way: a small sprite of its own, same marker click
    try {
      const wood = await (await get('crack.json')).json();
      await audio('crack');
      if (this.buffers.crack) {
        const lead = this._lead(this.buffers.crack);
        for (const [name, list] of Object.entries(wood.sprite)) this.index.sprite[name] = list.map(([from, length]) => [from + lead, length, 'crack']);
      }
    } catch { /* silent without it */ }
    // the small dog, the cat and the calls for them: their own sprite, with the same marker click
    try {
      const more = await (await get('friends.json')).json();
      await audio('friends');
      const b = this.buffers.friends;
      if (!b) return;
      const lead = this._lead(b);
      for (const [name, list] of Object.entries(more.sprite)) this.index.sprite[name] = list.map(([from, length]) => [from + lead, length, 'friends']);
      Object.assign(this.index.loops, more.loops);
    } catch { /* silent without them */ }
    await audio('dogs');
    if (this.buffers.dogs) {
      const lead = this._lead(this.buffers.dogs);
      for (const list of Object.values(this.index.sprite)) for (const t of list) if (t[2] === 'dogs') t[0] += lead;
    }
  }

  /** AAC decoders disagree about leading padding, so it is measured from the click. */
  _lead(buffer) {
    const d = buffer.getChannelData(0), n = Math.min(d.length, Math.round(buffer.sampleRate * 0.2));
    let at = 0, top = 0;
    for (let i = 0; i < n; i++) if (Math.abs(d[i]) > top) { top = Math.abs(d[i]); at = i; }
    return top > 0.3 ? at / buffer.sampleRate - CLICK : 0;
  }

  /** Call inside a tap or key press. A context may be passed in to render offline. */
  start(context) {
    if (this.ctx) { this._wake(); return; }
    const Live = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!context && !Live) return;
    try {
      this.ctx = context || new Live({ latencyHint: 'interactive' });
      this._offline = !!context;
      this._build();
    } catch { this.ctx = null; return; }
    if (!this._offline) {
      this._wake();
      // iOS unlocks only if something is played inside the gesture
      const s = this.ctx.createBufferSource();
      s.buffer = this.ctx.createBuffer(1, 1, 22050);
      s.connect(this.ctx.destination);
      s.start(0);
      // phone calls and tab switches can leave it stopped; any later touch brings it back
      const wake = () => this._wake();
      addEventListener('pointerdown', wake, { passive: true });
      addEventListener('touchend', wake, { passive: true });
      addEventListener('keydown', wake);
      document.addEventListener('visibilitychange', () => (document.hidden ? this.ctx.suspend().catch(() => {}) : this._wake()));
    }
    const t = this.ctx.currentTime;
    this._birdAt = t + between(1.5, 4);
    this._cricketAt = t + between(2, 5);
    this._idleAt = t + between(20, 40);
    this.load();
    this._startLoops();
  }

  _wake() {
    const c = this.ctx;
    if (c && !this._offline && !this.muted && !document.hidden && c.state !== 'running') c.resume().catch(() => {});
  }

  _build() {
    const c = this.ctx;
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filter = (type, f, to, q = 0.5) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };

    // limiter, then a soft ceiling for the transients that slip past its attack
    const ceiling = c.createWaveShaper(), curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) {
      const x = i / 1024 - 1, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
    }
    ceiling.curve = curve;
    ceiling.connect(c.destination);
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -10; limit.knee.value = 8; limit.ratio.value = 10; limit.attack.value = 0.002; limit.release.value = 0.22;
    limit.connect(ceiling);
    this.master = gain(this.muted ? 0 : 0.8, limit);

    // indoors: the outside goes muffled and his own noises ring off the boards
    this.outside = gain(1, this.master);
    this.muffle = filter('lowpass', 18000, this.outside);
    this.dry = gain(1, this.master);
    this.roomSend = gain(0);
    const room = c.createConvolver();
    room.buffer = this._room();
    this.roomSend.connect(room);
    room.connect(this.master);
    this.dry.connect(this.roomSend);

    this.hoofBus = gain(1, this.dry);
    this.hindBus = filter('lowpass', 4200, this.hoofBus);
    this.thumpBus = filter('lowpass', 130, this.dry, 0.8);
    this.horseBus = gain(1, this.dry);
    this.birdBus = filter('lowpass', 7500, this.muffle);
    this.mudBus = filter('lowpass', 650, this.dry); // the soft thud under a splash
    this.herdTone = filter('lowpass', 500, this.muffle);
    this.herdVoices = HERD_LEVEL.map((v) => gain(v, this.herdTone));

    // fixed voices, so a footfall only has to make its source
    for (let i = 0; i < 12; i++) {
      const g = gain(0), p = c.createStereoPanner ? c.createStereoPanner() : null;
      this._voices.push({ g, p, to: null });
    }

    // a soft slap or two back off the land, for what is far off
    this.echo = c.createDelay(0.5);
    this.echo.delayTime.value = 0.14;
    const dim = filter('lowpass', 2400, this.muffle), again = gain(0.3, this.echo);
    this.echo.connect(dim);
    dim.connect(again);
    this._placed = Array.from({ length: HEARD }, () => this._makeVoice());
    this._herd = this._makeVoice();
    this._herd.out.connect(this.muffle);
    this._herd.bus = this.muffle;
    this._herd.level = HERD_LEVEL[2];
    this._herdLow = filter('lowpass', 900, this._herd.in);
  }

  /** Echo of a small plank room: a few close slaps and a short woody tail. */
  _room() {
    const c = this.ctx, n = Math.round(c.sampleRate * 0.55), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        low += (Math.random() * 2 - 1 - low) * 0.35;
        d[i] = low * Math.exp(-i / (c.sampleRate * 0.11)) * (i > c.sampleRate * 0.012 ? 0.22 : 0);
      }
      for (const ms of [7, 13, 19, 29]) d[Math.round((ms + ch * 1.7) * c.sampleRate / 1000)] += 0.35 * Math.exp(-ms / 30);
    }
    return b;
  }

  /** Each bed plays twice, half a loop apart and left and right, which makes a mono recording wide. */
  _startLoops() {
    const c = this.ctx;
    if (!c || !this.index) return;
    for (const name of LOOPS) {
      const buffer = this.buffers[name], info = this.index.loops[name];
      if (!buffer || !info || this._loops[name]) continue;
      const out = c.createGain();
      out.gain.value = 0;
      let tone = null;
      if (name === 'wind' || name === 'leaves') {
        tone = c.createBiquadFilter();
        tone.type = 'lowpass'; tone.frequency.value = 2500; tone.Q.value = 0.4;
        tone.connect(out);
      }
      out.connect(this.muffle);
      const [from, length] = info;
      for (let side = 0; side < 2; side++) {
        const s = c.createBufferSource();
        s.buffer = buffer; s.loop = true; s.loopStart = from; s.loopEnd = from + length;
        if (c.createStereoPanner) {
          const p = c.createStereoPanner();
          p.pan.value = side ? 0.65 : -0.65;
          s.connect(p); p.connect(tone || out);
        } else s.connect(tone || out);
        s.start(c.currentTime, from + side * length * 0.5);
      }
      this._loops[name] = { out, tone };
      this._tick = 1; // set the levels on the next update
    }
  }

  _live() {
    return this.ctx && !this.muted && this.buffers.shots && (this._offline || this.ctx.state === 'running');
  }

  /** A random take, never one of the last two. */
  _take(name) {
    const list = this.index.sprite[name];
    if (!list) return null;
    const used = (this._last[name] ??= [-1, -1]);
    let i = 0;
    do i = (Math.random() * list.length) | 0;
    while (list.length > 2 && (i === used[0] || i === used[1]));
    used[1] = used[0]; used[0] = i;
    const take = list[i];
    return take[2] && !this.buffers[take[2]] ? null : take; // its file is not here yet
  }

  _source(take, rate, when, to) {
    const s = this.ctx.createBufferSource();
    const [buffer, from] = this._where(take);
    s.buffer = buffer;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start(when, from, take[1]);
    return s;
  }

  /** The file a take is in, and where it starts there; takes outside the one-shot file name theirs. */
  _where([from, , file]) {
    return file ? [this.buffers[file], Math.max(0, from)] : [this.buffers.shots, Math.max(0, from + this.offset)];
  }

  /** A one-off with its own level and place. */
  _shot(name, level, pan, rate, bus, when = this.ctx.currentTime, at = null, curve = CARRY) {
    const take = this._take(name);
    if (!take) return;
    const c = this.ctx, g = c.createGain();
    g.gain.value = level;
    let end = g;
    if (at) g.connect(this._voice(at, bus, when - c.currentTime + take[1] / rate, curve).in);
    else {
      if (c.createStereoPanner) { end = c.createStereoPanner(); end.pan.value = pan; g.connect(end); }
      end.connect(bus);
    }
    this._source(take, rate, when, g).onended = () => { g.disconnect(); end.disconnect(); };
  }

  /** One footfall; surface 'water' splashes, and depth (meters) makes it heavier. */
  hoof({ surface = 'grass', strength = 0.5, speed = 0, fore = true, pan = 0, depth = 0.1, at = null } = {}) {
    if (!this._live()) return;
    if (surface === 'water' && this.index.sprite.splash) return this._wade(clamp(strength, 0, 1), speed, fore, clamp(pan, -1, 1), clamp(depth / 0.35, 0, 1), at);
    const kind = this.index.sprite[surface] ? surface : 'grass', take = this._take(kind);
    if (!take) return;
    const now = this.ctx.currentTime, pace = clamp(speed / 12, 0, 1), hard = clamp(strength, 0, 1);
    const level = HOOF[kind] * (0.4 + 0.6 * hard) * (0.6 + 0.4 * pace) * (fore ? 1 : 0.74) * between(0.88, 1.12);
    const rate = (1.07 - 0.2 * pace) * between(0.95, 1.05) * (fore ? 1 : 0.95); // heavier and deeper the faster he goes
    this._fall(take, level, rate, pan, fore ? this.hoofBus : this.hindBus, now, at);

    const [stir, much] = LOOSE[kind] ?? [];
    if (stir && this.index.sprite[stir]) { // the ground gives a moment after the strike; at speed the hoof also throws some of it up behind
      const side = clamp(pan, -1, 1) * 0.7, loud = level * much;
      this._shot(stir, loud * between(0.45, 1), side, between(0.85, 1.12), this.hoofBus, now + between(0.012, 0.03), at);
      if (speed > 3) this._shot(stir, loud * (0.25 + 0.55 * pace) * between(0.5, 1), side, between(1, 1.3), this.hoofBus, now + between(0.075, 0.13), at);
    }

    if (speed > 7) { // weight in the ground: a slowed footfall, only its low end
      const low = this._take(kind === 'wood' ? 'grass' : kind);
      if (low) {
        const g = this.ctx.createGain();
        g.gain.value = level * clamp((speed - 7) / 4, 0, 1) * 0.7;
        g.connect(at ? this._voice(at, this.thumpBus, take[1] * 2).in : this.thumpBus);
        this._source(low, 0.55, now, g).onended = () => g.disconnect();
      }
    }

    if (fore) this._stride(speed, now);
  }

  /** Plays a footfall on the next of the fixed voices. */
  _fall(take, level, rate, pan, bus, now, at = null) {
    const v = this._voices[this._next];
    this._next = (this._next + 1) % this._voices.length;
    const to = at ? this._voice(at, bus, take[1] / rate).in : bus;
    if (v.to !== to) {
      v.g.disconnect();
      if (at || !v.p) v.g.connect(to); // a placed voice does its own panning
      else { v.g.connect(v.p); v.p.disconnect(); v.p.connect(to); }
      v.to = to;
    }
    v.g.gain.cancelScheduledValues(now);
    v.g.gain.setValueAtTime(level, now);
    if (v.p) v.p.pan.setValueAtTime(clamp(pan, -1, 1) * 0.7, now);
    this._source(take, rate, now, v.g);
    this.counts.hoof++;
  }

  /** The splash takes run from light to heavy, so how hard and deep he steps picks along them. */
  _wade(hard, speed, fore, pan, deep, at) {
    const list = this.index.sprite.splash, now = this.ctx.currentTime, pace = clamp(speed / 8, 0, 1);
    const force = clamp(0.45 * hard + 0.35 * pace + 0.3 * deep, 0, 1);
    let i = clamp(Math.round(force * (list.length - 1) + between(-1.4, 1.4)), 0, list.length - 1);
    if (i === this._splash) i = i ? i - 1 : 1;
    this._splash = i;
    this._fall(list[i], (0.45 + 0.6 * force) * (fore ? 1 : 0.78) * between(0.88, 1.12), between(0.93, 1.07) * (1.05 - 0.12 * deep), pan, this.hoofBus, now, at);
    this._shot('dirt', (0.35 + 0.4 * hard) * (1 - 0.5 * deep), pan * 0.7, between(0.75, 0.88), this.mudBus, now, at);
    if (speed < 7 && now >= this._dripAt && Math.random() < 0.2 + 0.25 * deep) { // water running off a lifted foot
      this._dripAt = now + between(0.7, 1.5);
      this._shot('drip', between(0.35, 0.65), pan * 0.7, between(0.9, 1.15), this.hoofBus, now + between(0.2, 0.38), at);
    }
    if (fore) this._stride(speed, now);
  }

  /** One breath to each stride: taken on the first forefoot down after the gap. */
  _stride(speed, now) {
    if (this._working(speed) && now - this._lastFore > 0.22 && now - this._lastBreath > 0.34) this._breath(now + 0.02, clamp(1.45 - speed * 0.04, 0.9, 1.3));
    this._lastFore = now;
  }

  _working(speed) {
    return this._gait ? this._gait === 'canter' || this._gait === 'gallop' : speed > 4.2;
  }

  _breath(when, rate) {
    this._shot('breath', 0.16 + 0.42 * this._fatigue, between(-0.06, 0.06), rate * between(0.94, 1.04), this.horseBus, when, this.self);
    this._lastBreath = when;
    this.counts.breath++;
  }

  /** The animals' voices and mouth noises, and the whistles and call for them; returns { seconds, loud(t) } for the mouth, even when muted, or null for an unknown name or level 0. at is a live point (or a function giving one) that the sound follows; else far is in meters and pan -1..1. A whinny or nicker is Sparky's own unless `who` names a wild horse ({ i, size }). */
  play(name, { at, far, pan, rate = 1, level = 1, who = null } = {}) {
    if (!VOICE[name] || !(level > 0) || !(rate > 0)) return null;
    if (at === undefined && far === undefined && pan === undefined && SPARKY.has(name)) at = this.self;
    const parts = this._parts(name, who, rate), away = at ? this.place(at).far : Math.max(0, far ?? 0), late = away / 340;
    let long = 0;
    for (const p of parts ?? []) long = Math.max(long, p.at + (p.to - p.from) / p.rate);
    if (parts && this._live() && (!DOG[name] || this._dogRoom(late + long))) {
      const c = this.ctx, g = c.createGain(), nodes = [g];
      g.gain.value = (VOICE[name][0] * level) / (at ? 1 : 1 + away / 25);
      const link = (node) => { nodes[nodes.length - 1].connect(node); nodes.push(node); };
      if (at) link(this._voice(at, away > 8 ? this.muffle : this.horseBus, late + long + 0.3).in);
      else if (away > 1) { const air = c.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = Math.max(900, 16000 / (1 + away / 25)); air.Q.value = 0.4; link(air); }
      if (!at) {
        if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = clamp(pan ?? 0, -1, 1); link(p); }
        nodes[nodes.length - 1].connect(away > 8 ? this.muffle : this.horseBus); // a far call is outdoors, not in his stall
      }
      const own = at ? [g] : nodes; // a placed voice stays for the next one
      let left = parts.length;
      const done = () => { if (!--left) for (const n of own) n.disconnect(); };
      for (const p of parts) this._part(p, c.currentTime + late + p.at, g, done);
    }
    const envelopes = parts?.map((p) => this._envelope(p.take)), seconds = (parts ? long : TYPICAL[name] / rate) + late;
    return {
      seconds,
      loud: (t) => {
        const since = t - late;
        if (!parts) { const u = since * rate; return u >= 0 && u < TYPICAL[name] ? Math.sin((Math.PI * u) / TYPICAL[name]) * (0.75 + 0.25 * Math.sin(u * 38)) : 0; }
        let most = 0;
        for (let n = 0; n < parts.length; n++) {
          const p = parts[n], u = (since - p.at) * p.rate, envelope = envelopes[n];
          if (!(u >= 0 && u < p.to - p.from)) continue;
          if (!envelope) { most = Math.max(most, Math.sin((Math.PI * u) / (p.to - p.from)) * (0.75 + 0.25 * Math.sin(u * 38))); continue; } // a plausible mouthful
          const k = (p.from + u) / STEP, i = k | 0, a = envelope[Math.min(i, envelope.length - 1)], b = envelope[Math.min(i + 1, envelope.length - 1)];
          most = Math.max(most, (a + (b - a) * (k - i)) * p.level);
        }
        return most;
      },
    };
  }

  /** What one utterance is made of: [{ take, from, to, at, rate, curve, level }], or null while its takes are not here. */
  _parts(name, who, rate) {
    const sprite = this.index?.sprite;
    if (!sprite) return null;
    const part = (take, from, to, at, speed, curve = null, level = 1) => ({ take, from, to: Math.min(to, take[1]), at, rate: speed, curve, level });
    if (name === 'nicker' && sprite.nicker) {
      const take = sprite.nicker[who ? WILD_NICKERS[who.i % WILD_NICKERS.length] : HIS_NICKERS[(Math.random() * 2) | 0]];
      return [part(take, 0, take[1], 0, who ? rate * pitchOf(who) : HIS_PITCH)];
    }
    if (who && name === 'whinny' && sprite.whinny) {
      const take = sprite.whinny[WILD_NEIGHS[who.i % WILD_NEIGHS.length]];
      return [part(take, 0, take[1] * between(0.82, 1), 0, rate * pitchOf(who))];
    }
    if ((name === 'whinny' || name === 'trumpet') && sprite.whinny) {
      let song = TRUMPET;
      if (name === 'whinny') { this._neigh = this._neigh < 0 ? (Math.random() * NEIGHS.length) | 0 : (this._neigh + 1 + ((Math.random() * (NEIGHS.length - 1)) | 0)) % NEIGHS.length; song = NEIGHS[this._neigh]; }
      let at = 0;
      return song.parts.map(([kind, from, to]) => {
        const chuckle = kind !== 'neigh', take = chuckle ? sprite.nicker[HIS_NICKERS[+kind.slice(-1)]] : sprite.whinny[HIS_NEIGH];
        const p = chuckle ? part(take, from, to, at, HIS_PITCH, null, 0.7) : part(take, from, to, at, song.bend.rate, song.bend.curve);
        at += (p.to - p.from) / p.rate - 0.07; // the fades overlap, so it is one breath
        if (chuckle) p.gain = 1.4; // a nicker is recorded much softer than a neigh
        return p;
      });
    }
    const take = this._take(name === 'snort' && Math.random() < 0.3 ? 'blow' : name);
    return take && [part(take, 0, take[1], 0, rate * between(0.96, 1.03))];
  }

  /** Starts one part; a cut one is eased in and out so it does not click. */
  _part(p, when, to, done) {
    const [buffer, start] = this._where(p.take), s = this.ctx.createBufferSource(), long = (p.to - p.from) / p.rate;
    let g = null;
    s.buffer = buffer;
    if (p.curve) s.playbackRate.setValueCurveAtTime(p.curve, when, long);
    else s.playbackRate.value = p.rate;
    if (p.from > 0 || p.to < p.take[1] || p.gain) {
      const level = p.gain ?? 1;
      g = this.ctx.createGain();
      g.gain.setValueAtTime(p.from > 0 ? 0 : level, when);
      g.gain.linearRampToValueAtTime(level, when + 0.05);
      g.gain.setValueAtTime(level, when + Math.max(0.05, long - 0.14));
      g.gain.linearRampToValueAtTime(p.to < p.take[1] ? 0 : level, when + long);
      s.connect(g); g.connect(to);
    } else s.connect(to);
    s.onended = () => { s.disconnect(); g?.disconnect(); done(); };
    s.start(when, start + p.from, p.to - p.from);
  }

  /** Claims one of the dog's voices for that many seconds, if one is free. */
  _dogRoom(seconds) {
    const now = this.ctx.currentTime;
    this._dogEnds = this._dogEnds.filter((end) => end > now);
    if (this._dogEnds.length >= DOG_VOICES) return false;
    this._dogEnds.push(now + seconds);
    return true;
  }

  /** One paw on the ground, far in meters or at a live point; now and then the tags on his collar ring. */
  dogStep(far = 0, pan = 0, speed = 1, at = null) {
    if (!this._live()) return;
    if (at) far = this.place(at).far;
    if (far > 40) return;
    const now = this.ctx.currentTime;
    if (now < this._pawAt) return; // feet that land together are one sound
    this._pawAt = now + 0.028;
    const pace = clamp(speed / 7, 0, 1), near = at ? 1 : 1 / (1 + Math.max(0, far) / 8), side = clamp(pan, -1, 1);
    this._shot('paw', VOICE.paw[0] * (0.45 + 0.55 * pace) * near * between(0.8, 1.15), side, between(0.9, 1.1), this.horseBus, now, at, PAW);
    if (speed > 0.5 && now >= this._jingleAt && Math.random() < 0.1 + 0.25 * pace) {
      this._jingleAt = now + between(0.7, 1.8);
      this._shot('jingle', VOICE.jingle[0] * (0.4 + 0.6 * pace) * near * between(0.7, 1.1), side, between(0.95, 1.05), this.horseBus, now + between(0.01, 0.04), at, PAW);
    }
  }

  /** Call every frame: level 0..1 is how hard he pants. Takes follow one another, quicker and louder as it rises. */
  pant(level = 0, far = 0, pan = 0, at = null) {
    if (!this._live()) return;
    if (at) far = this.place(at).far;
    const c = this.ctx, now = c.currentTime, hard = clamp(level, 0, 1), on = hard > 0.03 && far < 40;
    if (!this._pant) {
      if (!on) return;
      const out = c.createGain();
      out.gain.value = 0;
      this._pant = { out, side: null, to: null };
    }
    this._route(this._pant, at, PANT, on);
    if (now >= this._pantSet || on !== this._pant.on) { // many calls a second: a few changes are enough
      this._pantSet = now + 0.08;
      this._pant.on = on;
      this._pant.out.gain.setTargetAtTime(on ? (0.3 + 0.6 * hard) / (at ? 1 : 1 + Math.max(0, far) / 6) : 0, now, on ? 0.12 : 0.06);
      this._pant.side?.pan.setTargetAtTime(clamp(pan, -1, 1), now, 0.1);
    }
    if (!on || now < this._pantAt - 0.05) return;
    const take = this._take('pant');
    if (!take) return;
    const rate = (0.85 + 0.4 * hard) * between(0.97, 1.03), when = Math.max(now, this._pantAt), g = c.createGain();
    g.connect(this._pant.out);
    this._source(take, rate, when, g).onended = () => g.disconnect();
    this._pantAt = when + take[1] / rate - 0.06; // the fades overlap, so there is no hole between takes
  }

  /** Call every frame: level 0..1 is how contented the cat is, far in meters. A seamless loop that only runs while heard. */
  purr(level = 0, far = 0, pan = 0, at = null) {
    if (!this._live()) return;
    if (at) far = this.place(at).far;
    const c = this.ctx, now = c.currentTime, soft = clamp(level, 0, 1), on = soft > 0.02 && far < 20;
    let p = this._purr;
    if (!p) {
      const buffer = this.buffers.purr, loop = this.index.loops.purr;
      if (!on || !buffer || !loop) return;
      const [from, length] = loop, source = c.createBufferSource(), out = c.createGain();
      source.buffer = buffer; source.loop = true; source.loopStart = from; source.loopEnd = from + length;
      out.gain.value = 0;
      source.connect(out);
      p = this._purr = { source, out, side: null, to: null };
      source.onended = () => { source.disconnect(); out.disconnect(); p.side?.disconnect(); };
      source.start(now, from + between(0, length));
      this._purrSet = 0;
    }
    this._route(p, at, PURR, on);
    if (on && now < this._purrSet) return;
    this._purrSet = now + 0.08;
    p.out.gain.setTargetAtTime(on ? (0.25 + 0.65 * soft) / (at ? 1 : 1 + Math.max(0, far) / 3) : 0, now, on ? 0.15 : 0.1);
    p.side?.pan.setTargetAtTime(clamp(pan, -1, 1), now, 0.1);
    if (!on) { p.source.stop(now + 0.6); this._purr = null; }
  }

  /** Sends a running sound (panting, purring) to its placed voice, or to a plain panner of its own. */
  _route(s, at, curve, on) {
    const c = this.ctx;
    if (at) {
      if (!on && s.to) return; // fading out where it is
      const to = this._voice(at, this.horseBus, 2, curve).in;
      if (s.to !== to) { s.out.disconnect(); s.out.connect(to); s.to = to; s.side = null; }
    } else if (!s.to) {
      if (c.createStereoPanner) { s.side = c.createStereoPanner(); s.out.connect(s.side); s.side.connect(this.horseBus); s.to = s.side; }
      else { s.out.connect(this.horseBus); s.to = this.horseBus; }
    }
  }

  /** A hand smoothing a coat: one long hush that swells and dies with the stroke, soft and low, with no edge anywhere to click. */
  rub(strength = 0.6) {
    if (!this._live()) return;
    const c = this.ctx, now = c.currentTime, s = clamp(strength, 0, 1);
    let p = this._palm;
    if (!p) {
      this._hush ??= hush(c);
      const source = c.createBufferSource(), low = c.createBiquadFilter(), high = c.createBiquadFilter(), out = c.createGain();
      source.buffer = this._hush; source.loop = true;
      high.type = 'highpass'; high.frequency.value = 260; high.Q.value = 0.4; low.type = 'lowpass'; low.frequency.value = 900; low.Q.value = 0.3; out.gain.value = 0;
      source.connect(high); high.connect(low); low.connect(out); out.connect(this.horseBus);
      source.onended = () => { for (const n of [source, high, low, out]) n.disconnect(); };
      source.start(now, between(0, 2.5));
      p = this._palm = { source, low, out };
    }
    p.low.frequency.setTargetAtTime(700 + 1100 * s, now, 0.09);
    p.out.gain.cancelScheduledValues(now);
    p.out.gain.setTargetAtTime(0.05 + 0.17 * s, now, 0.07);
    p.out.gain.setTargetAtTime(0, now + 0.12, 0.10);
    clearTimeout(this._palmEnd);
    this._palmEnd = setTimeout(() => { p.source.stop(); this._palm = null; }, 1500);
  }

  /** RMS of a take in 15 ms steps, quick to open and slower to close, scaled so its loudest is 1. */
  _envelope(take) {
    let env = this._envelopes.get(take);
    if (env || !this.buffers.shots) return env || null;
    const [b, start] = this._where(take), d = b.getChannelData(0), step = STEP * b.sampleRate, from = start * b.sampleRate;
    env = new Float32Array(Math.ceil(take[1] / STEP));
    let held = 0, top = 1e-9;
    for (let k = 0; k < env.length; k++) {
      const i0 = Math.round(from + k * step), i1 = Math.min(d.length, Math.round(from + Math.min((k + 1) * step, take[1] * b.sampleRate)));
      let sum = 0;
      for (let i = i0; i < i1; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / Math.max(1, i1 - i0));
      held += (rms - held) * (rms > held ? 0.8 : 0.45);
      env[k] = held;
      top = Math.max(top, held);
    }
    for (let k = 0; k < env.length; k++) env[k] /= top;
    this._envelopes.set(take, env);
    return env;
  }

  /** The brush going through his coat, like a comb through hair: call as it moves, strength 0..1 with its speed. It falls silent by itself when the calls stop. */
  brush(strength = 0.6) {
    if (!this._live()) return;
    const c = this.ctx, now = c.currentTime, s = clamp(strength, 0, 1);
    let p = this._comb;
    if (!p) {
      const buffer = this.buffers.comb, loop = this.index.loops.comb;
      if (!buffer || !loop) return;
      const [from, length] = loop, source = c.createBufferSource(), out = c.createGain(), soft = c.createBiquadFilter();
      source.buffer = buffer; source.loop = true; source.loopStart = from; source.loopEnd = from + length;
      soft.type = 'lowpass'; soft.frequency.value = 4000; out.gain.value = 0;
      source.connect(soft); soft.connect(out); out.connect(this.horseBus);
      source.onended = () => { source.disconnect(); soft.disconnect(); out.disconnect(); };
      source.start(now, from + between(0, length));
      p = this._comb = { source, out, soft };
    }
    // faster strokes pass more hairs a second: higher, brighter, louder. A slow one is nearly a whisper
    p.source.playbackRate.setTargetAtTime(0.72 + 0.5 * s, now, 0.05);
    p.soft.frequency.setTargetAtTime(2600 + 6500 * s, now, 0.05);
    p.out.gain.cancelScheduledValues(now);
    p.out.gain.setTargetAtTime(0.05 + 0.30 * s, now, 0.03);
    p.out.gain.setTargetAtTime(0, now + 0.09, 0.045); // the hand has stopped or turned
    clearTimeout(this._combEnd);
    this._combEnd = setTimeout(() => { p.source.stop(); this._comb = null; }, 1500);
  }

  /** A soft rumble of other hooves, far in meters or at a live point. Lasts about a second; call as often as you like while they run. */
  herd(far = 40, speed = 8, at = null) {
    if (!this._live()) return;
    const now = this.ctx.currentTime, h = this._herd;
    if (at) {
      far = this.place(at).far;
      const jump = h.key !== at || h.until < now;
      h.key = at; h.until = now + 2 + far / 340;
      if (jump) this._aim(h, true);
      this._herdLow.frequency.setTargetAtTime(Math.max(220, 900 / (1 + far / 60)), now, 0.3);
    }
    const away = Math.max(0, far);
    if (now < this._herdAt - 0.15) return;
    const from = Math.max(now + away / 340, this._herdAt + away / 340), loud = away < 25 ? 2 : away < 70 ? 1 : 0;
    this.herdTone.frequency.setTargetAtTime(Math.max(180, 900 / (1 + away / 60)), now, 0.3);
    const beats = Math.round(clamp(5 + speed * 1.3, 6, 24)); // several horses, so no clean rhythm
    for (let i = 0; i < beats; i++) {
      const take = this._take('dirt');
      const soft = Math.random() < 0.4;
      if (!take) continue;
      let to = this.herdVoices[Math.max(0, loud - (soft ? 1 : 0))];
      if (at) { to = this.ctx.createGain(); to.gain.value = soft ? 0.63 : 1; to.connect(this._herdLow); }
      const s = this._source(take, between(0.55, 0.8), from + (i + between(0, 0.9)) / beats, to);
      if (at) s.onended = () => to.disconnect();
    }
    this._herdAt = Math.max(now, this._herdAt) + 1;
  }

  setMuted(b) {
    this.muted = !!b;
    const c = this.ctx;
    if (!c) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, c.currentTime, 0.04);
    if (this._offline) return;
    clearTimeout(this._sleep);
    if (this.muted) this._sleep = setTimeout(() => c.suspend().catch(() => {}), 300); // spare the battery
    else this._wake();
  }

  update(dt, { speed = 0, effort = 0, gust = 1, woods = 0, indoors = 0, gait = '', pond = 0 } = {}) {
    if (!this.ctx) return;
    // blown after a run and slow to settle
    this._fatigue += (effort - this._fatigue) * Math.min(1, dt / (effort > this._fatigue ? 7 : 16));
    this._gait = gait;
    this._top = Math.max(speed, this._top - dt * 0.4);
    if (!this._live()) return;
    const now = this.ctx.currentTime;
    this._track();

    this._tick += dt;
    if (this._tick > 0.08) { this._tick = 0; this._mix(speed, clamp(gust, 0, 2), clamp(woods, 0, 1), clamp(indoors, 0, 1), clamp(pond, 0, 1), now); }

    // puffing after the run, slower and quieter as he recovers
    if (!this._working(speed) && this._fatigue > 0.16 && now >= this._breathAt && now - this._lastBreath > 0.6) {
      this._breath(now, 0.82 + 0.3 * this._fatigue);
      this._breathAt = now + 2.3 - 1.6 * clamp(this._fatigue, 0, 1) + between(-0.1, 0.15);
    }

    if (this._top > 5 && speed < 2.2) { this._top = speed; this._snortAt = now + between(1.2, 3.5); }
    if (speed > 4) this._snortAt = 0;
    if (speed > 0.3) this._idleAt = Math.max(this._idleAt, now + 12);
    if ((this._snortAt && now >= this._snortAt) || now >= this._idleAt) {
      this.play('snort');
      this.counts.snort++;
      this._snortAt = 0;
      this._idleAt = now + between(25, 60);
    }

    if (now >= this._birdAt) {
      const r = Math.random(), name = r < 0.45 ? 'lark' : r < 0.75 ? 'dove' : 'quail';
      const far = Math.random(), side = (Math.random() < 0.5 ? -1 : 1) * between(0.25, 0.95);
      this._shot(name, (0.8 - 0.55 * far) * (speed > 6 ? 0.5 : 1), side, between(0.97, 1.03), this.birdBus);
      this.counts.bird++;
      this._birdAt = now + between(4, 13);
    }
    if (now >= this._cricketAt) {
      this._shot('cricket', between(0.15, 0.45) * (1 - 0.7 * clamp(speed / 8, 0, 1)), between(-0.95, 0.95), between(0.94, 1.06), this.birdBus);
      this.counts.cricket++;
      this._cricketAt = now + between(2.5, 8);
    }
  }

  _mix(speed, gust, woods, indoors, pond, now) {
    const set = (param, v, slow = 0.25) => param.setTargetAtTime(v, now, slow);
    const rush = clamp(speed / 13, 0, 1) ** 2; // air past the ears
    const { wind, leaves, crickets, grassair, pond: frogs } = this._loops;
    if (wind) {
      set(wind.out.gain, (0.07 + 0.18 * gust) * (1 - 0.35 * woods) + 0.5 * rush, 0.35);
      set(wind.tone.frequency, 500 + 1100 * gust + 6500 * rush, 0.35);
    }
    if (leaves) {
      set(leaves.out.gain, 0.02 * gust + woods * (0.1 + 0.3 * gust), 0.5);
      set(leaves.tone.frequency, 3000 + 3500 * gust, 0.5);
    }
    if (crickets) set(crickets.out.gain, 0.28 * (1 - 0.6 * clamp(speed / 9, 0, 1)) * (1 - 0.3 * woods), 0.8);
    if (grassair) set(grassair.out.gain, 0.35 + 0.15 * gust, 0.5);
    if (frogs) set(frogs.out.gain, 0.45 * pond ** 1.5 * (1 - 0.5 * clamp(speed / 9, 0, 1)), 0.7);
    set(this.muffle.frequency, 18000 * (650 / 18000) ** indoors, 0.2);
    set(this.outside.gain, 1 - 0.55 * indoors, 0.2);
    set(this.roomSend.gain, 0.6 * indoors, 0.15);
  }
}
