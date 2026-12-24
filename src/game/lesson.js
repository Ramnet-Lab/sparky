/** What to do: a moving picture of the control itself, gone as soon as the rider does it. The first ride goes through all of them; every ride opens with the first. */
const THUMB = '<svg viewBox="0 0 74 92"><path d="M22 90V46C22 26 26 6 38 5c11-1 15 9 14 21l-2 18c10 3 18 9 18 20l-2 26z"/><path fill="none" d="M31 18c2-6 11-7 14-1"/></svg>';
const HAND = '<svg viewBox="0 0 74 92"><path d="M26 58V14c0-9 13-9 13 0v26c14 1 29 4 29 18 0 14-6 22-9 32H30C24 78 12 68 8 58c-3-8 6-12 11-6z"/></svg>';
const caps = (...on) => `<div class="keycaps">${['W', 'A', 'S', 'D'].map((k) => `<b class="${on.includes(k) ? `press${on.indexOf(k) ? ' two' : ''}` : ''}">${k}</b>`).join('')}</div>`;
const ARROWS = '<svg class="arrows" viewBox="0 0 48 60"><path d="m10 56 14-13 14 13"/><path d="m10 38 14-13 14 13"/><path d="m10 20 14-13 14 13"/></svg>';
const pad = (kind = '') => `<div class="pad ${kind}">${kind ? '' : ARROWS}<i></i>${THUMB}</div>`, drag = `<div class="drag">${HAND}</div>`, knob = (kind = '') => `<div class="pad knob ${kind}">${kind ? '' : ARROWS}<i>${kind === 'sweep' ? 'R' : 'L'}</i></div>`;
const UP = 'Standing still, he rears up.';
const STEPS = {
  touch: [['ride', pad(), 'Push up to ride'], ['steer', pad('steer'), 'Lean left or right to turn.'], ['leap', '', `Tap Jump while you ride. ${UP}`], ['look', drag, 'Drag the right side to look around.']],
  keys: [['ride', `<div class="ups">${ARROWS}${caps('W')}</div>`, 'Hold W to ride'], ['run', `<div class="with"><b class="wide press">Shift</b>${caps('W')}</div>`, 'Add Shift to run.'], ['steer', caps('A', 'D'), 'A and D turn him.'], ['leap', '<b class="wide press space">Space</b>', `Press Space to jump. ${UP}`], ['look', drag, 'Drag to look around.']],
  pad: [['ride', knob(), 'Left stick up to ride'], ['steer', knob('steer'), 'Lean it left or right to turn.'], ['leap', '<b class="wide press round">X</b>', `Press X to jump. ${UP}`], ['look', knob('sweep'), 'Right stick to look around.']],
};
const $ = (id) => document.getElementById(id);

export class Lesson {
  constructor(input) {
    this.input = input;
    this.step = null;
    $('skip').onclick = () => this.end();
    this.did = {};
  }

  /** `all`: the whole lesson; otherwise only how to set off. */
  start(all = true) { this.all = all; this.did = { ride: 0, run: 0, steer: 0, leap: 0, look: 0 }; this.step = 0; this.rest = 0; this.show(); }

  show() {
    const s = this.all || !this.step ? STEPS[this.input.using][this.step] : null;
    if (!s) return this.end();
    $('picture').innerHTML = s[1];
    $('say').textContent = this.input.brand === 'B' || this.input.using !== 'pad' ? s[2] : s[2].replace('Press X', 'Press square');
    if (this.input.using === 'pad' && this.input.brand && this.input.brand !== 'B') for (const b of $('picture').querySelectorAll('.round')) b.textContent = '\u25a1';
    $('skip').textContent = this.input.using === 'pad' ? `Skip (${this.input.brand ?? 'B'})` : 'Skip';
    $('skip').hidden = !this.all;
    $('lesson').dataset.step = s[0]; $('lesson').dataset.by = this.input.using;
    $('lesson').classList.add('on');
    this.kind = this.input.using;
  }

  end(learned = true) {
    if (this.step === null) return;
    learned &&= this.all;
    this.step = null;
    $('lesson').classList.remove('on'); $('lesson').dataset.step = '';
    if (learned) try { localStorage.setItem('sparky-rode', '1'); } catch { /* private window */ }
  }

  update(dt, stride, looked) {
    if (this.step === null) return;
    if (this.kind !== this.input.using) this.show();
    if (this.rest > 0) { this.rest -= dt; if (this.rest <= 0) this.show(); return; }
    const d = this.did;
    if (stride.speed > 1) d.ride += dt;
    if (stride.speed > 6) d.run += dt;
    if (stride.speed > 0.5) d.steer += Math.abs(stride.turning) * dt;
    d.look += looked;
    const [name] = STEPS[this.kind][this.step] ?? [], need = { ride: 1.6, run: 1, steer: 0.6, leap: 1, look: 0.5 }[name];
    if (d[name] >= need) { this.step++; d.steer = d.look = 0; $('lesson').classList.remove('on'); this.rest = 0.7; }
  }
}
