// Floating glass windows (visionOS-like): open from the chosen tile, move with the bar,
// with a pinch or with the fist, resize at the corner, cycle with a swipe.
import { Emitter, h, clamp } from '../core/util.js';
import { input } from '../core/input.js';
import { settings, store } from '../core/store.js';
import { ic, appTile } from './icons.js';
import { sfx } from './sfx.js';
import { springAnimate, easeAnimate, done } from './anim.js';
import { safeInsets } from '../core/platform.js';

const ORN = 62; // ornament (close button + grab bar) below each window
const M = 12; // screen margin

const safeTop = () => safeInsets().top;

export class Win {
  constructor(wm, spec) {
    this.wm = wm;
    this.spec = spec;
    this.app = spec.app;
    this.id = `${spec.app}-${Math.random().toString(36).slice(2, 8)}`;
    this.kind = spec.kind || 'window';
    this.title = spec.title || '';
    this.color = spec.color || '#0a84ff';
    this.tile = spec.tile || appTile(spec.app, this.color);
    this.closers = [];
    this.scale = 1;
    this.tilt = 0;
    this.closed = false;
    this.x = 0;
    this.y = 0;
    this.w = spec.w || 520;
    this.h = spec.h || 560;
  }
  onClose(fn) {
    this.closers.push(fn);
  }
  close() {
    this.wm.close(this);
  }
  focus() {
    this.wm.focus(this);
  }
  setTitle(t) {
    this.title = t;
    if (this.titleEl) this.titleEl.textContent = t;
    this.wm.emit('change');
  }
  /** Add a button (or element) to the window's header. */
  addAction(el) {
    this.actions?.append(el);
    return el;
  }
  get rect() {
    const s = this.scale;
    const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
    return { left: cx - (this.w / 2) * s, top: cy - (this.h / 2) * s, right: cx + (this.w / 2) * s, bottom: cy + (this.h / 2) * s + ORN * s, width: this.w * s, height: (this.h + ORN) * s };
  }
  moveTo(x, y) {
    this.x = x;
    this.y = y;
    this.apply();
  }
  setScale(s) {
    this.scale = clamp(s, 0.6, 1.45);
    this.apply();
  }
  apply() {
    if (this.kind !== 'window' || !this.wrap) return;
    this.wrap.style.transform = `translate3d(${this.x.toFixed(1)}px, ${this.y.toFixed(1)}px, 0) scale(${this.scale.toFixed(3)}) rotate(${this.tilt.toFixed(2)}deg)`;
  }
  resize(w, hh) {
    const lim = this.wm.limits(this.spec);
    this.w = clamp(Math.round(w), lim.minW, lim.maxW);
    this.h = clamp(Math.round(hh), lim.minH, lim.maxH);
    if (this.wrap) {
      this.wrap.style.width = this.w + 'px';
      this.wrap.style.transformOrigin = `${this.w / 2}px ${this.h / 2}px`;
      this.win.style.height = this.h + 'px';
    }
    this.apply();
    if (this.built) this.spec.onResize?.(this);
  }
  pulse() {
    const el = this.kind === 'window' ? this.win : this.wrap.firstElementChild;
    if (el) springAnimate(el, [{ transform: 'scale(1.035)' }, { transform: 'scale(1)' }], { stiffness: 300, damping: 16 });
  }
}

class WindowManager extends Emitter {
  constructor() {
    super();
    this.list = [];
    this.z = 10;
    this.focused = null;
    this.opened = 0;
  }

  init(winsLayer, immLayer) {
    this.layer = winsLayer;
    this.imm = immLayer;
    addEventListener('resize', () => {
      for (const w of this.list) if (w.kind === 'window') {
        w.resize(w.w, w.h);
        this.fit(w);
        this.settle(w, false);
      }
    });
  }

  limits(spec = {}) {
    const vw = innerWidth, vh = innerHeight;
    const maxW = Math.max(260, vw - M * 2);
    const maxH = Math.max(240, vh - ORN - M * 2 - safeTop() - 8);
    return {
      minW: Math.min(spec.minW || 300, maxW),
      minH: Math.min(spec.minH || 260, maxH),
      maxW: Math.min(spec.maxW || 1400, maxW),
      maxH: Math.min(spec.maxH || 1100, maxH),
    };
  }

  get windows() {
    return this.list.filter((w) => w.kind === 'window');
  }
  get immersive() {
    return this.list.find((w) => w.kind === 'immersive') || null;
  }
  get(app) {
    return this.list.find((w) => w.app === app) || null;
  }

  /**
   * Open an app surface.
   * spec: { app, title, color, tile, kind: 'window'|'immersive', w, h, minW, minH, from: DOMRect,
   *         build(win) -> Element|void, onResize(win), onFocus(win) }
   */
  open(spec) {
    const ex = this.get(spec.app);
    if (ex) {
      this.focus(ex, true);
      ex.pulse();
      return ex;
    }
    if (spec.kind === 'immersive') {
      const prev = this.immersive;
      if (prev) this.close(prev);
    }
    const w = new Win(this, spec);
    if (w.kind === 'immersive') this._buildImmersive(w);
    else this._buildWindow(w);
    this.list.push(w);
    this.opened++;
    try {
      const content = spec.build?.(w);
      if (content instanceof Node) w.body.append(content);
    } catch (e) {
      console.error('[wm] build failed', spec.app, e);
      w.body.append(h('div.wempty', h('b', { text: 'Diese App konnte nicht starten.' }), h('small', { text: String(e?.message || e) })));
    }
    w.built = true;
    this.focus(w, true);
    this._animateIn(w, spec.from);
    sfx.play('open');
    input.invalidate();
    this.emit('open', w);
    this.emit('change');
    return w;
  }

  _buildWindow(w) {
    const spec = w.spec;
    const saved = store.get('wl.' + w.app, null);
    const lim = this.limits(spec);
    w.w = clamp(saved?.w || spec.w || 520, lim.minW, lim.maxW);
    w.h = clamp(saved?.h || spec.h || 560, lim.minH, lim.maxH);
    w.scale = clamp(saved?.s || 1, 0.75, 1.3);

    w.wrap = h('div.wwrap', { 'data-app': w.app });
    w.win = h('section.win.glass', { role: 'dialog', 'aria-label': w.title });
    w.titleEl = h('b.wtitle', { text: w.title });
    w.actions = h('div.wact');
    const head = h('header.whead', h('span.wtile', { html: w.tile }), w.titleEl, w.actions);
    w.body = h('div.wbody');
    const rz = h('div.wresize', { 'data-t': '', role: 'button', 'aria-label': 'Größe ändern' });
    w.win.append(head, w.body);
    const closeBtn = h('button.wclose', { 'aria-label': w.title + ' schließen', html: ic.close });
    const grab = h('div.wgrab', { 'data-t': '', role: 'button', 'aria-label': 'Fenster bewegen' }, h('i'));
    w.orn = h('div.worn', closeBtn, grab);
    // the resize arc sits just outside the window's corner, as on iPadOS, so it never covers content
    w.wrap.append(w.win, w.orn, rz);
    this.layer.append(w.wrap);

    closeBtn.addEventListener('click', () => this.close(w));
    w.wrap.addEventListener('pointerdown', () => this.focus(w), true);

    let st = null;
    const drag = {
      down: () => {
        this.focus(w);
        st = { x: w.x, y: w.y };
        w.wrap.classList.add('drag');
      },
      move: (pt) => st && w.moveTo(st.x + pt.dx, st.y + pt.dy),
      up: () => {
        w.wrap.classList.remove('drag');
        st = null;
        this.settle(w);
        this._save(w);
      },
      cancel: () => {
        w.wrap.classList.remove('drag');
        st = null;
        this.settle(w);
      },
    };
    input.bind(grab, drag);
    // the title bar moves the window too (finger or mouse); its own buttons stay buttons
    input.bind(head, { ...drag, skip: 'button, input, textarea, a, [role=switch], .sl' });
    let rs = null;
    input.bind(rz, {
      down: () => {
        this.focus(w);
        rs = { w: w.w, h: w.h, x: w.x, y: w.y };
        w.wrap.classList.add('sizing');
      },
      move: (pt) => {
        if (!rs) return;
        // keep the top-left corner where it is while the size changes
        w.resize(rs.w + pt.dx / w.scale, rs.h + pt.dy / w.scale);
        const s = w.scale;
        w.moveTo(rs.x + ((rs.w - w.w) / 2) * (1 - s), rs.y + ((rs.h - w.h) / 2) * (1 - s));
      },
      up: () => {
        w.wrap.classList.remove('sizing');
        rs = null;
        this.settle(w);
        this._save(w);
      },
      cancel: () => {
        w.wrap.classList.remove('sizing');
        rs = null;
      },
    });

    // initial position: remembered, else centered with a small cascade
    w.resize(w.w, w.h);
    // the first window sits in the middle, further ones cascade down and to the right
    const n = this.windows.length % 5;
    let x = saved?.x, y = saved?.y;
    if (x == null || this.windows.some((o) => Math.abs(o.x - x) < 8 && Math.abs(o.y - y) < 8)) {
      x = (innerWidth - w.w) / 2 + n * 28;
      y = Math.max(M + safeTop(), (innerHeight - w.h - ORN) / 2 + n * 24);
    }
    w.moveTo(x, y);
    this.fit(w);
    this.settle(w, false);
  }

  _buildImmersive(w) {
    w.wrap = h('div.immapp', { 'data-app': w.app });
    w.body = w.wrap;
    this.imm.append(w.wrap);
    w.wrap.addEventListener('pointerdown', () => this.focus(w), true);
  }

  _animateIn(w, from) {
    if (w.kind === 'immersive') {
      for (const el of w.wrap.children) {
        springAnimate(el, [{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { stiffness: 200, damping: 24 });
      }
      return;
    }
    const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
    let t0;
    if (from && from.width) {
      const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
      const s = clamp(from.width / (w.w * w.scale), 0.05, 1);
      t0 = `translate(${(fx - cx).toFixed(1)}px, ${(fy - cy).toFixed(1)}px) scale(${s.toFixed(3)})`;
    } else t0 = 'translateY(40px) scale(0.9)';
    springAnimate(w.win, [{ transform: t0 }, { transform: 'none' }], { stiffness: 210, damping: 22 });
    w.win.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    springAnimate(w.orn, [{ opacity: 0, transform: 'translateY(-18px) scale(0.8)' }, { opacity: 1, transform: 'none' }], { stiffness: 240, damping: 22, delay: 140, fill: 'backwards' });
  }

  focus(w, force = false) {
    if (!w || w.closed) return;
    if (this.focused === w && !force) return;
    const prev = this.focused;
    this.focused = w;
    if (w.kind === 'window') {
      w.wrap.style.zIndex = String(++this.z);
    }
    for (const o of this.list) o.wrap.classList.toggle('focused', o === w);
    if (prev !== w) {
      prev?.spec.onBlur?.(prev);
      w.spec.onFocus?.(w);
    }
    this.emit('focus', w);
    this.emit('change');
  }

  close(wOrApp) {
    const w = typeof wOrApp === 'string' ? this.get(wOrApp) : wOrApp;
    if (!w || w.closed) return false;
    w.closed = true;
    for (const fn of w.closers) {
      try {
        fn(w);
      } catch (e) {
        console.error('[wm] close handler', e);
      }
    }
    if (w.kind === 'window') this._save(w);
    this.list = this.list.filter((o) => o !== w);
    if (this.focused === w) {
      this.focused = null;
      const next = [...this.windows].sort((a, b) => +b.wrap.style.zIndex - +a.wrap.style.zIndex)[0] || this.immersive;
      if (next) this.focus(next);
    }
    w.wrap.style.pointerEvents = 'none';
    const outs = [];
    if (w.kind === 'window') {
      outs.push(easeAnimate(w.win, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(18px) scale(0.9)' }], { duration: 260 }));
      outs.push(easeAnimate(w.orn, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 }));
    } else {
      for (const el of w.wrap.children) outs.push(easeAnimate(el, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.97)' }], { duration: 300 }));
    }
    Promise.all(outs.map(done)).then(() => w.wrap.remove());
    sfx.play('close');
    input.invalidate();
    this.emit('close', w);
    this.emit('change');
    return true;
  }

  closeAll() {
    for (const w of [...this.list]) this.close(w);
  }

  /** Bring the next/previous window to the front. */
  cycle(dir = 1) {
    const ws = [...this.windows].sort((a, b) => +a.wrap.style.zIndex - +b.wrap.style.zIndex);
    if (!ws.length) return null;
    if (ws.length === 1) {
      ws[0].pulse();
      this.focus(ws[0]);
      return ws[0];
    }
    let target;
    if (dir > 0) target = ws[0]; // bottom-most comes to the front
    else {
      // send the front window to the back
      const top = ws[ws.length - 1];
      let minZ = Math.min(...ws.map((w) => +w.wrap.style.zIndex));
      top.wrap.style.zIndex = String(minZ - 1);
      target = ws[ws.length - 2];
    }
    this.focus(target, true);
    springAnimate(target.win, [{ transform: `translateX(${dir > 0 ? -40 : 40}px) scale(0.94)` }, { transform: 'none' }], { stiffness: 220, damping: 20 });
    return target;
  }

  /**
   * Fully on screen where the window fits: new windows and after the screen turned (iPad upright).
   * settle() alone still lets the user push a window partly aside.
   */
  fit(w) {
    if (w.kind !== 'window') return;
    const s = w.scale, vw = innerWidth, vh = innerHeight;
    const top = M + safeTop();
    // the window scales around its own center; the close button and grab bar hang below it, the resize arc right of it
    const loX = M - (w.w * (1 - s)) / 2, hiX = vw - M - 8 - (w.w * (1 + s)) / 2;
    const loY = top - (w.h * (1 - s)) / 2, hiY = vh - M - (w.h * (1 + s)) / 2 - ORN * s;
    const x = loX <= hiX ? clamp(w.x, loX, hiX) : (vw - w.w) / 2;
    const y = loY <= hiY ? clamp(w.y, loY, hiY) : loY;
    if (Math.abs(x - w.x) >= 0.5 || Math.abs(y - w.y) >= 0.5) w.moveTo(x, y);
  }

  /** Keep a window reachable on screen. */
  settle(w, animate = true) {
    if (w.kind !== 'window') return;
    const s = w.scale;
    const hw = (w.w / 2) * s;
    const top = M + safeTop();
    let cx = w.x + w.w / 2;
    let cy = w.y + w.h / 2;
    cx = clamp(cx, 120 - hw, innerWidth - 120 + hw);
    // window top must stay below the top edge, the grab bar above the bottom edge
    const upper = top + (w.h / 2) * s;
    const lower = innerHeight - M - (w.h / 2 + ORN) * s;
    cy = upper <= lower ? clamp(cy, upper, lower) : upper;
    const nx = cx - w.w / 2, ny = cy - w.h / 2;
    if (Math.abs(nx - w.x) < 0.5 && Math.abs(ny - w.y) < 0.5) return;
    if (animate) {
      w.wrap.classList.add('settle');
      setTimeout(() => w.wrap.classList.remove('settle'), 520);
    }
    w.moveTo(nx, ny);
  }

  _save(w) {
    store.set('wl.' + w.app, { x: Math.round(w.x), y: Math.round(w.y), w: w.w, h: w.h, s: +w.scale.toFixed(3) });
  }

  /** Topmost window under (x, y), with a small tolerance around it. */
  windowAt(x, y, pad = 18) {
    const ws = [...this.windows].sort((a, b) => +b.wrap.style.zIndex - +a.wrap.style.zIndex);
    for (const w of ws) {
      const r = w.rect;
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return w;
    }
    return null;
  }

  /** Fist grab of a window: move with the hand, push/pull to scale, roll to tilt. */
  grabHandler(w) {
    const x0 = w.x, y0 = w.y, s0 = w.scale;
    this.focus(w);
    w.wrap.classList.add('lift');
    sfx.play('grab');
    try { navigator.vibrate?.(10); } catch {}
    return {
      move: (d) => {
        const g = settings.get('reach') || 1.3;
        w.tilt = clamp((-d.dRoll * 180) / Math.PI * 0.25, -8, 8);
        w.x = x0 + d.dx * g;
        w.y = y0 + d.dy * g;
        w.scale = clamp(s0 * (1 + (d.depth - 1) * 0.85), 0.7, 1.35);
        w.apply();
      },
      end: () => {
        w.wrap.classList.remove('lift');
        w.tilt = 0;
        w.wrap.classList.add('settle');
        setTimeout(() => w.wrap.classList.remove('settle'), 520);
        w.apply();
        this.settle(w);
        this._save(w);
        sfx.play('drop');
      },
    };
  }

  /** Two-hand zoom on the focused window. */
  zoomHandler() {
    const w = this.focused;
    if (!w || w.kind !== 'window') return null;
    const s0 = w.scale;
    return {
      start: () => w.wrap.classList.add('lift'),
      move: (z) => w.setScale(s0 * z.scale),
      end: () => {
        w.wrap.classList.remove('lift');
        this.settle(w);
        this._save(w);
      },
    };
  }
}

export const wm = new WindowManager();
