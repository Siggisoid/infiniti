// Half-circle app wheel that opens around the index finger (image 2 style tiles).
import { Emitter, h, clamp } from '../core/util.js';
import { ic } from './icons.js';
import { sfx } from './sfx.js';

const easeOutBack = (x) => {
  const c1 = 1.5, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

export class Wheel extends Emitter {
  constructor(root) {
    super();
    this.items = [];
    this.isOpen = false;
    this.mode = 'sticky';
    this.offset = 0;
    this.offT = 0;
    this.hovered = -1;
    this.hoverLog = [];
    this.openP = 0;
    this.openV = 0;
    this.target = 0;
    this.pointerId = null;
    this.el = h('div#wheel', { 'aria-hidden': 'true' },
      h('div.wh-ring'),
      h('div.wh-needle'),
      (this.itemsEl = h('div.wh-items')),
      (this.center = h('button.wh-center', { 'aria-label': 'Menü schließen', html: ic.close })),
      (this.label = h('div.wh-label', h('b'), h('small'))),
      (this.prev = h('button.wh-nav.prev', { 'aria-label': 'Zurück blättern', html: ic.chevL })),
      (this.next = h('button.wh-nav.next', { 'aria-label': 'Weiter blättern', html: ic.chevR })),
    );
    root.append(this.el);
    this.center.addEventListener('click', () => this.close());
    this.prev.addEventListener('click', () => this.page(-1));
    this.next.addEventListener('click', () => this.page(1));
    this.el.addEventListener('wheel', (e) => {
      if (!this.isOpen) return;
      e.preventDefault();
      this.offT = clamp(this.offT + Math.sign(e.deltaY || e.deltaX) * 1, 0, this.maxOff);
    }, { passive: false });
    this._loop = this._loop.bind(this);
  }

  get tracking() {
    return this.isOpen && this.mode === 'track';
  }
  get maxOff() {
    return Math.max(0, this.items.length - this.slots);
  }

  setItems(items) {
    this.items = items;
    this.itemsEl.replaceChildren(
      ...items.map((it, i) => {
        const b = h('button.wh-it', { 'aria-label': it.name, 'data-t': '', html: it.tile });
        b.addEventListener('click', () => this.select(i));
        b.addEventListener('pointerenter', () => this.mode === 'sticky' && this._hover(i));
        it._el = b;
        it._s = 1;
        return b;
      }),
    );
  }

  _geom() {
    const sw = innerWidth, sh = innerHeight;
    this.R = clamp(Math.min(sw, sh) * 0.24, 116, 205);
    this.T = clamp(this.R * 0.43, 52, 84);
    this.slots = sw < 560 ? 5 : 7;
    this.slotDeg = 180 / this.slots; // angle per slot (not `step`: that is the keyboard method)
    this.el.style.setProperty('--R', this.R + 'px');
    this.el.style.setProperty('--T', this.T + 'px');
  }

  /** Open around (x,y). mode 'track' = select by moving (hand/touch drag), 'sticky' = stays open. */
  open(x, y, mode = 'sticky', pointerId = null) {
    if (!this.items.length) return;
    this._geom();
    const { R, T } = this;
    const sw = innerWidth, sh = innerHeight;
    const up = y > R + T + 70;
    this.flip = up ? 1 : -1;
    this.ox = x;
    this.oy = y;
    // the pointer starts at the origin: a position left over from the last gesture would select at once
    this.hx = x;
    this.hy = y;
    this.ax = clamp(x, R + T / 2 + 14, sw - R - T / 2 - 14);
    // on narrow screens the control center sits at the bottom: the wheel (and its label) stay above it
    const floor = Math.min(sh, this.floor?.() ?? sh);
    this.ay = up ? clamp(y, R + T / 2 + 56, Math.min(sh - 110, floor - 84)) : clamp(y, 60, Math.min(sh - R - T - 60, floor - R - T - 24));
    this.el.classList.toggle('down', !up);
    this.el.style.transform = `translate3d(${this.ax}px, ${this.ay}px, 0)`;
    this.mode = mode;
    this.pointerId = pointerId;
    this.t0 = performance.now();
    this.maxDist = 0;
    this.offT = clamp(Math.round(this.offT), 0, this.maxOff);
    this.offset = this.offT;
    this.hovered = -1;
    this.hoverLog = [];
    this.selected = -1;
    this.target = 1;
    this.el.classList.add('show');
    this.el.classList.toggle('sticky', mode === 'sticky');
    this.el.setAttribute('aria-hidden', 'false');
    this._label(null);
    if (!this.isOpen) {
      this.isOpen = true;
      this.openP = 0;
      this.openV = 0;
      this.emit('open', mode);
      sfx.play('open');
      this._last = performance.now();
      requestAnimationFrame(this._loop);
    }
  }

  update(x, y) {
    if (!this.tracking) return;
    this.hx = x;
    this.hy = y;
  }

  /** End of a tracking gesture. `at`: when it ended; the app hovered `lookback` ms before that,
   *  for at least `dwell` ms, is opened (a hand's release moves the pointer, a finger's does not). */
  release({ at = performance.now(), lookback = 0, dwell = 0 } = {}) {
    if (!this.tracking) return;
    const dt = performance.now() - this.t0;
    this.pointerId = null;
    this._spin(0);
    const i = this._settled(at - lookback, dwell);
    if (i >= 0) this.select(i);
    // pointing at an app but not resting on it: stay open, a tap opens it
    else if (this.hovered >= 0 || dt < 600 || this.maxDist < this.R * 0.3) {
      this.mode = 'sticky';
      this.el.classList.add('sticky');
      this._label(null); // "App wählen / Tippen zum Öffnen" instead of "Finger bewegen"
      this.emit('sticky');
    } else this.close();
  }

  cancel() {
    this.close();
  }

  /** The app hovered at time t, if it had been hovered for at least `dwell` ms by then; else -1. */
  _settled(t, dwell) {
    let e = null;
    for (const x of this.hoverLog) if (x.t <= t) e = x;
    return e && e.i >= 0 && t - e.t >= dwell ? e.i : -1;
  }

  toggle(x, y) {
    if (this.isOpen) this.close();
    else this.open(x, y, 'sticky');
  }

  /** Keyboard: move the highlight by d items (it scrolls into view). */
  step(d) {
    if (!this.isOpen || !this.items.length) return;
    const n = this.items.length;
    const start = this.hovered < 0 ? Math.round(this.offset + this.slots / 2 - 0.5) : this.hovered + d;
    const i = clamp(start, 0, n - 1);
    if (this.mode !== 'sticky') {
      this.mode = 'sticky';
      this.pointerId = null;
      this.el.classList.add('sticky');
      this.emit('sticky');
    }
    if (i === this.hovered) this._label(this.items[i]);
    this._hover(i);
    this.offT = clamp(i - Math.floor(this.slots / 2), 0, this.maxOff);
  }

  /** Keyboard: open the highlighted item. */
  enter() {
    if (this.isOpen && this.hovered >= 0) this.select(this.hovered);
  }

  page(dir) {
    this.offT = clamp(Math.round(this.offT) + dir * (this.slots - 2), 0, this.maxOff);
    sfx.play('tick');
  }

  select(i) {
    const it = this.items[i];
    if (!it || this.selected >= 0) return;
    this.selected = i;
    const r = it._el.getBoundingClientRect();
    sfx.play('select');
    this.emit('select', it);
    setTimeout(() => {
      this.close(true);
      try {
        it.action?.(r);
      } catch (e) {
        console.error(e);
      }
    }, 140);
  }

  close(fromSelect = false) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.mode = 'sticky';
    this.pointerId = null;
    this.target = 0;
    this._spin(0);
    this.el.setAttribute('aria-hidden', 'true');
    this.emit('close', fromSelect);
    if (!fromSelect) sfx.play('close');
  }

  _hover(i) {
    if (i === this.hovered) return;
    this.hovered = i;
    this.hoverLog.push({ i, t: performance.now() });
    if (this.hoverLog.length > 12) this.hoverLog.shift();
    this._label(i >= 0 ? this.items[i] : null);
    if (i >= 0) {
      sfx.play('tick');
      try { navigator.vibrate?.(4); } catch {}
    }
  }

  _label(it) {
    const [b, s] = this.label.children;
    if (it) {
      b.textContent = it.name;
      s.textContent = this.mode === 'track' ? 'Loslassen zum Öffnen' : it.hint || '';
      this.label.classList.add('on');
    } else {
      const finger = this.pointerId != null; // opened by a long press on a touch screen
      b.textContent = this.mode === 'track' ? (finger ? 'Finger bewegen' : 'Hand bewegen') : 'App wählen';
      s.textContent = this.mode === 'track' ? 'Richtung zeigt die App, am Rand dreht sich das Rad' : 'Tippen zum Öffnen';
      this.label.classList.toggle('on', true);
    }
  }

  _spin(dir) {
    if (dir === this.spinDir) return;
    this.spinDir = dir;
    this.el.classList.toggle('spin-l', dir < 0);
    this.el.classList.toggle('spin-r', dir > 0);
  }

  _track(dt) {
    if (!this.tracking || this.hx == null) return;
    const vx = this.hx - this.ox, vy = this.hy - this.oy;
    const d = Math.hypot(vx, vy);
    this.maxDist = Math.max(this.maxDist, d);
    // a larger calm zone in the middle; once on an app, the hand may come back a little before it lets go
    const dead = this.R * (this.hovered >= 0 ? 0.24 : 0.32);
    if (d < dead) {
      this._hover(-1);
      this._spin(0);
      this.needle = null;
      this.offT = clamp(Math.round(this.offT), 0, this.maxOff);
      return;
    }
    let th = (Math.atan2(-vy * this.flip, vx) * 180) / Math.PI;
    if (th < -90) th += 360;
    const s = (180 - th) / 180;
    this.needle = { th, d };
    const n = this.slots;
    const edge = 0.5 / n;
    // edge rotation: keeps turning while the hand stays at the edge, stops when it comes back
    let spin = 0;
    if (s < edge && this.offT > 0) {
      const depth = clamp((edge - s) / edge, 0, 2.5);
      this.offT = Math.max(0, this.offT - (2.2 + depth * 3.2) * dt);
      spin = -1;
    } else if (s > 1 - edge && this.offT < this.maxOff) {
      const depth = clamp((s - (1 - edge)) / edge, 0, 2.5);
      this.offT = Math.min(this.maxOff, this.offT + (2.2 + depth * 3.2) * dt);
      spin = 1;
    } else {
      this.offT += (Math.round(this.offT) - this.offT) * Math.min(1, dt * 10);
    }
    this._spin(spin);
    const f = clamp(s * n - 0.5, -0.49, n - 0.51);
    const pos = this.offset + f;
    // stay on the app until the hand is clearly over the next one: no flicker at the border between two
    const idx = this.hovered >= 0 && Math.abs(pos - this.hovered) < 0.65 ? this.hovered : Math.round(pos);
    this._hover(clamp(idx, 0, this.items.length - 1));
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this._last) / 1000 || 0.016);
    this._last = now;
    // spring for open progress
    const k = 260, c = 26;
    this.openV += ((this.target - this.openP) * k - this.openV * c) * dt;
    this.openP += this.openV * dt;
    if (this.target === 0 && this.openP < 0.02) this.openP = 0;
    this._track(dt);
    this.offset += (this.offT - this.offset) * Math.min(1, dt * 16);

    const { R, T, slotDeg: step, flip } = this;
    const P = clamp(this.openP, 0, 1.15);
    this.el.style.setProperty('--p', P.toFixed(3));
    const center = this.offset + this.slots / 2;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const local = i - this.offset;
      const ang = 180 - (local + 0.5) * step;
      const lo = step * 0.25, hi = 180 - step * 0.25;
      let e = 1;
      // past the ends of the arc a tile fades within half a slot, leaving room for the page arrows
      if (ang < lo) e = 1 - (lo - ang) / (step * 0.5);
      else if (ang > hi) e = 1 - (ang - hi) / (step * 0.5);
      e = clamp(e, 0, 1);
      const kk = Math.abs(i - center + 0.5);
      const pi = clamp(P * 1.35 - kk * 0.05, 0, 1);
      const pe = this.target ? easeOutBack(pi) : pi;
      const r = R * (0.2 + 0.8 * pe);
      const a = (ang * Math.PI) / 180;
      const x = Math.cos(a) * r;
      const y = -Math.sin(a) * r * flip;
      const want = i === this.selected ? 1.5 : i === this.hovered ? 1.3 : 1;
      it._s += (want - it._s) * Math.min(1, dt * 18);
      const sc = (0.35 + 0.65 * pe) * it._s;
      const op = i === this.selected ? clamp(1 - (it._s - 1.3) * 3, 0, 1) * e : pe * e;
      const el = it._el;
      el.style.transform = `translate3d(${x - T / 2}px, ${y - T / 2}px, 0) scale(${sc.toFixed(3)})`;
      el.style.opacity = op.toFixed(3);
      el.style.zIndex = i === this.hovered ? 3 : 1;
      el.style.pointerEvents = op > 0.5 && this.mode === 'sticky' ? 'auto' : 'none';
      el.classList.toggle('hot', i === this.hovered);
    }
    // needle towards the hand direction
    const nd = this.el.querySelector('.wh-needle');
    if (this.tracking && this.needle) {
      const len = clamp(this.needle.d, 0, R - T * 0.55);
      nd.style.opacity = '1';
      nd.style.width = len + 'px';
      nd.style.transform = `rotate(${-this.needle.th * flip}deg)`;
    } else nd.style.opacity = '0';
    this.prev.style.opacity = this.offT > 0.01 ? '' : '0';
    this.next.style.opacity = this.offT < this.maxOff - 0.01 ? '' : '0';

    if (this.isOpen || this.openP > 0.01 || Math.abs(this.openV) > 0.01) requestAnimationFrame(this._loop);
    else {
      this.el.classList.remove('show', 'sticky');
      this.label.classList.remove('on');
    }
  }
}
