/** Everything you hear: hooves, the horse's voice and breath, wind, leaves, birds, crickets and the barn. All from field recordings. */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const between = (a, b) => a + Math.random() * (b - a);
const LOOPS = ['wind', 'leaves', 'crickets', 'grassair'];
const CLICK = 0.0505; // where the marker click sits in the one-shot file, seconds
const HOOF = { grass: 1.3, dirt: 1.35, wood: 1.0 };
const LOOSE = { dirt: ['grit', 1.25], grass: ['blades', 0.7] }; // what the hoof stirs up, and how loud
// name -> [level, how much of the barn echo it picks up]
const VOICE = { snort: [0.6, 1], whinny: [0.75, 1], nicker: [0.8, 1], shake: [0.6, 1], door: [0.7, 1] };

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
  }

  /** Fetches and decodes. Never throws: a missing file only leaves that sound out. */
  load() {
    return (this._loading ??= this._load().catch(() => {}));
  }

  async _load() {
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!Offline) return;
    const base = `${import.meta.env.BASE_URL}sounds/`;
    const decoder = new Offline(1, 1, 32000); // decoding needs no tap, so it can happen early
    const get = async (file) => { const r = await fetch(base + file); if (!r.ok) throw new Error(file); return r; };
    const audio = async (name) => {
      try {
        const bytes = await (await get(`${name}.m4a`)).arrayBuffer();
        this.buffers[name] = await new Promise((ok, no) => decoder.decodeAudioData(bytes, ok, no));
        this._startLoops();
      } catch { /* silent without it */ }
    };
    try { this.index = await (await get('index.json')).json(); } catch { return; }
    await audio('shots'); // hooves matter most
    const shots = this.buffers.shots;
    if (shots) {
      // AAC decoders disagree about leading padding, so measure it from the click
      const d = shots.getChannelData(0), n = Math.min(d.length, Math.round(shots.sampleRate * 0.2));
      let at = 0, top = 0;
      for (let i = 0; i < n; i++) if (Math.abs(d[i]) > top) { top = Math.abs(d[i]); at = i; }
      this.offset = top > 0.3 ? at / shots.sampleRate - CLICK : 0;
    }
    await Promise.all(LOOPS.map(audio));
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

    // fixed voices, so a footfall only has to make its source
    for (let i = 0; i < 12; i++) {
      const g = gain(0), p = c.createStereoPanner ? c.createStereoPanner() : null;
      if (p) g.connect(p);
      this._voices.push({ g, p, bus: null });
    }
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
    return list[i];
  }

  _source(take, rate, when, to) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.buffers.shots;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start(when, Math.max(0, take[0] + this.offset), take[1]);
    return s;
  }

  /** A one-off with its own level and place. */
  _shot(name, level, pan, rate, bus, when = this.ctx.currentTime) {
    const take = this._take(name);
    if (!take) return;
    const c = this.ctx, g = c.createGain();
    g.gain.value = level;
    let end = g;
    if (c.createStereoPanner) { end = c.createStereoPanner(); end.pan.value = pan; g.connect(end); }
    end.connect(bus);
    this._source(take, rate, when, g).onended = () => { g.disconnect(); end.disconnect(); };
  }

  hoof({ surface = 'grass', strength = 0.5, speed = 0, fore = true, pan = 0 } = {}) {
    if (!this._live()) return;
    const kind = this.index.sprite[surface] ? surface : 'grass', take = this._take(kind);
    if (!take) return;
    const now = this.ctx.currentTime, pace = clamp(speed / 12, 0, 1), hard = clamp(strength, 0, 1);
    const level = HOOF[kind] * (0.4 + 0.6 * hard) * (0.6 + 0.4 * pace) * (fore ? 1 : 0.74) * between(0.88, 1.12);
    const rate = (1.07 - 0.2 * pace) * between(0.95, 1.05) * (fore ? 1 : 0.95); // heavier and deeper the faster he goes
    const v = this._voices[this._next];
    this._next = (this._next + 1) % this._voices.length;
    const bus = fore ? this.hoofBus : this.hindBus, out = v.p || v.g;
    if (v.bus !== bus) { out.disconnect(); out.connect(bus); v.bus = bus; }
    v.g.gain.cancelScheduledValues(now);
    v.g.gain.setValueAtTime(level, now);
    if (v.p) v.p.pan.setValueAtTime(clamp(pan, -1, 1) * 0.7, now);
    this._source(take, rate, now, v.g);
    this.counts.hoof++;

    const [stir, much] = LOOSE[kind] ?? [];
    if (stir && this.index.sprite[stir]) { // the ground gives a moment after the strike; at speed the hoof also throws some of it up behind
      const side = clamp(pan, -1, 1) * 0.7, loud = level * much;
      this._shot(stir, loud * between(0.45, 1), side, between(0.85, 1.12), this.hoofBus, now + between(0.012, 0.03));
      if (speed > 3) this._shot(stir, loud * (0.25 + 0.55 * pace) * between(0.5, 1), side, between(1, 1.3), this.hoofBus, now + between(0.075, 0.13));
    }

    if (speed > 7) { // weight in the ground: a slowed footfall, only its low end
      const low = this._take(kind === 'wood' ? 'grass' : kind);
      if (low) {
        const g = this.ctx.createGain();
        g.gain.value = level * clamp((speed - 7) / 4, 0, 1) * 0.7;
        g.connect(this.thumpBus);
        this._source(low, 0.55, now, g).onended = () => g.disconnect();
      }
    }

    // one breath to each stride: taken on the first forefoot down after the gap
    if (fore) {
      if (this._working(speed) && now - this._lastFore > 0.22 && now - this._lastBreath > 0.34) this._breath(now + 0.02, clamp(1.45 - speed * 0.04, 0.9, 1.3));
      this._lastFore = now;
    }
  }

  _working(speed) {
    return this._gait ? this._gait === 'canter' || this._gait === 'gallop' : speed > 4.2;
  }

  _breath(when, rate) {
    this._shot('breath', 0.16 + 0.42 * this._fatigue, between(-0.06, 0.06), rate * between(0.94, 1.04), this.horseBus, when);
    this._lastBreath = when;
    this.counts.breath++;
  }

  play(name) {
    if (!this._live() || !VOICE[name]) return;
    const take = name === 'snort' && Math.random() < 0.3 ? 'blow' : name;
    this._shot(take, VOICE[name][0], 0, between(0.96, 1.03), this.horseBus);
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

  update(dt, { speed = 0, effort = 0, gust = 1, woods = 0, indoors = 0, gait = '' } = {}) {
    if (!this.ctx) return;
    // blown after a run and slow to settle
    this._fatigue += (effort - this._fatigue) * Math.min(1, dt / (effort > this._fatigue ? 7 : 16));
    this._gait = gait;
    this._top = Math.max(speed, this._top - dt * 0.4);
    if (!this._live()) return;
    const now = this.ctx.currentTime;

    this._tick += dt;
    if (this._tick > 0.08) { this._tick = 0; this._mix(speed, clamp(gust, 0, 2), clamp(woods, 0, 1), clamp(indoors, 0, 1), now); }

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

  _mix(speed, gust, woods, indoors, now) {
    const set = (param, v, slow = 0.25) => param.setTargetAtTime(v, now, slow);
    const rush = clamp(speed / 13, 0, 1) ** 2; // air past the ears
    const { wind, leaves, crickets, grassair } = this._loops;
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
    set(this.muffle.frequency, 18000 * (650 / 18000) ** indoors, 0.2);
    set(this.outside.gain, 1 - 0.55 * indoors, 0.2);
    set(this.roomSend.gain, 0.6 * indoors, 0.15);
  }
}
