/** Thumb, keys, mouse and gamepad, all turned into the same few wishes: where to go, how fast, where to look. */
const DEAD = 0.08;
const PACE = [[DEAD, 0.9], [0.35, 1.7], [0.55, 3.8], [0.78, 6.6], [1, 12.5]]; // how far the stick is pushed, and the speed (m/s) it asks for
export function pace(m) {
  if (m < DEAD) return 0;
  for (let i = 1; i < PACE.length; i++) if (m <= PACE[i][0]) { const [a, u] = PACE[i - 1], [b, v] = PACE[i]; return u + ((m - a) / (b - a)) * (v - u); }
  return PACE.at(-1)[1];
}
const KEYS = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'run', ShiftRight: 'run' };

export class Input {
  constructor(surface, stick) {
    this.x = this.y = 0; // -1..1, right and forward
    this.size = 0; // how far it is pushed, 0..1
    this.look = { x: 0, y: 0 }; // radians asked for since the last frame
    this.zoom = 1;
    this.using = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    this.held = new Set();
    this.enabled = false;
    this.away = false; // the settings are open, so he is not being ridden
    this.onTap = this.onKey = this.onUse = this.onPad = null;
    this.warm = 0;
    this.surface = surface;
    this.stick = stick;
    this.knob = stick.firstElementChild;
    this.points = new Map();
    this.thumb = null;
    this.pads = {};
    surface.addEventListener('pointerdown', (e) => this.down(e));
    addEventListener('pointermove', (e) => this.move(e));
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, (e) => this.up(e));
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    surface.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom *= Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0016); }, { passive: false });
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = KEYS[e.code];
      if (k && !e.target.closest?.('dialog,input,select')) { this.use('keys'); this.held.add(k); if (e.code.startsWith('Arrow')) e.preventDefault(); }
      if (!e.repeat) this.onKey?.(e);
    });
    addEventListener('keyup', (e) => this.held.delete(KEYS[e.code]));
    addEventListener('blur', () => { this.held.clear(); this.points.clear(); this.release(); });
  }

  use(kind) { if (kind !== this.using) { this.using = kind; this.onUse?.(kind); } }

  /** Is a finger or the mouse button holding the view right now? */
  get looking() { for (const p of this.points.values()) if (!p.steer) return true; return false; }

  get radius() { return Math.min(72, 0.17 * Math.min(innerWidth, innerHeight) + 8); }

  down(e) {
    if (e.pointerType === 'touch') this.use('touch');
    if (this.claim?.(e)) return;
    const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: e.timeStamp, far: 0, steer: false };
    if (e.pointerType === 'touch' && this.enabled && !this.thumb && e.clientX < innerWidth * 0.5) {
      p.steer = true;
      this.thumb = p;
      this.stick.style.transform = `translate(${p.x0}px,${p.y0}px)`;
      this.stick.style.setProperty('--r', `${this.radius}px`);
      this.knob.style.transform = '';
      this.stick.classList.add('on');
    }
    this.points.set(e.pointerId, p);
  }

  move(e) {
    const p = this.points.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, others = [...this.points.values()].filter((o) => o !== p && !o.steer);
    if (p.steer) {
      const r = this.radius, x = e.clientX - p.x0, y = e.clientY - p.y0, l = Math.hypot(x, y), k = l > r ? r / l : 1;
      this.knob.style.transform = `translate(${x * k}px,${y * k}px)`;
      if (l > r * 1.35) { p.x0 = e.clientX - (x / l) * r * 1.35; p.y0 = e.clientY - (y / l) * r * 1.35; this.stick.style.transform = `translate(${p.x0}px,${p.y0}px)`; } // the ring follows a thumb that wanders
    } else if (others.length) { // two fingers: closer or farther
      const o = others[0], was = Math.hypot(p.x - o.x, p.y - o.y), is = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (was > 10) this.zoom *= was / Math.max(10, is);
    } else {
      const k = e.pointerType === 'touch' ? 0.0062 : 0.0045;
      this.look.x += dx * k; this.look.y += dy * k;
    }
    p.x = e.clientX; p.y = e.clientY; p.far = Math.max(p.far, Math.hypot(p.x - p.x0, p.y - p.y0));
  }

  up(e) {
    const p = this.points.get(e.pointerId);
    if (!p) return;
    this.points.delete(e.pointerId);
    if (p === this.thumb) this.release();
    if (e.type === 'pointerup' && p.far < 8 && e.timeStamp - p.at < 350) this.onTap?.(p.x, p.y);
  }

  release() { this.thumb = null; this.stick.classList.remove('on'); }

  /** Is this gamepad button down? */
  pressed(i) { for (const k in this.pads) if (this.pads[k] && k.endsWith(`:${i}`)) return true; return false; }

  /** Call once a frame. */
  read(dt) {
    let x = 0, y = 0, size = 0;
    const h = this.held;
    if (this.thumb) {
      const r = this.radius; x = (this.thumb.x - this.thumb.x0) / r; y = -(this.thumb.y - this.thumb.y0) / r;
      size = Math.min(1, Math.hypot(x, y));
    } else {
      x = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0); y = (h.has('up') ? 1 : 0) - (h.has('down') ? 1 : 0);
      if (x || y) { // held keys gather pace by themselves: walk, then trot; with Shift, canter, then gallop
        this.warm = Math.min(1, this.warm + dt / 1.8);
        size = h.has('run') ? 0.8 + 0.2 * this.warm : 0.33 + 0.24 * this.warm;
      } else this.warm = 0;
    }
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad?.connected) continue;
      const [lx = 0, ly = 0, rx = 0, ry = 0] = pad.axes, l = Math.hypot(lx, ly), cut = (v) => (Math.abs(v) > 0.14 ? v : 0);
      if (l > 0.16) { this.use('pad'); x = lx; y = -ly; size = Math.min(1, (l - 0.16) / 0.8); }
      const tilt = Math.max(Math.abs(lx), Math.abs(ly)) > 0.6 ? (Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 15 : 14) : ly > 0 ? 13 : 12) : 0; // the stick can also step through a menu
      if (this.away && tilt && tilt !== this.tilt) this.onPad?.(tilt);
      this.tilt = tilt;
      if (cut(rx) || cut(ry)) { this.use('pad'); this.look.x += cut(rx) * dt * 2.4; this.look.y += cut(ry) * dt * 1.6; }
      pad.buttons.forEach((b, i) => {
        const key = `${pad.index}:${i}`;
        if (b.pressed && !this.pads[key]) { this.brand = /054c|sony|dualsense|dualshock|playstation/i.test(pad.id) ? '\u25cb' : 'B'; this.use('pad'); if (!this.onPad?.(i)) this.onKey?.({ code: { 0: 'Pat', 2: 'Space', 12: 'KeyQ', 3: 'KeyC', 1: 'KeyK', 4: 'KeyB', 5: 'KeyJ', 8: 'KeyP', 9: 'Escape' }[i] }); }
        this.pads[key] = b.pressed;
      });
    }
    if (!this.enabled || this.away) size = 0;
    const l = Math.hypot(x, y) || 1;
    this.x = x / l; this.y = y / l; this.size = size;
  }
}
