// Unified input: hand cursor (magnetic targeting), mouse, touch and pen.
import { Emitter, h, clamp, lerp } from './util.js';
import { tracker } from './tracker.js';
import { settings } from './store.js';
import { POSE_LABEL } from './gestures.js';
import { ic } from '../ui/icons.js';

const TSEL = 'button:not([disabled]), [data-t], input:not([type=hidden]):not([disabled]), textarea, a[href], [role=switch], .sl';
const CONNECTIONS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

function findBound(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (!n.__vp) continue;
    // a surface may leave its own controls to themselves (the buttons in a window's title bar)
    const own = n.__vp.skip && el.closest(n.__vp.skip);
    return own && n.contains(own) ? null : n;
  }
  return null;
}
function isEditable(el) {
  return el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset)$/i.test(el.type)) || el.isContentEditable);
}
function visible(el) {
  if (el.closest('[inert], .a-out, [aria-hidden="true"]')) return false;
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true });
  return el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
}
function rectDist(r, x, y) {
  const dx = Math.max(r.left - x, 0, x - r.right);
  const dy = Math.max(r.top - y, 0, y - r.bottom);
  return Math.hypot(dx, dy);
}

class Input extends Emitter {
  constructor() {
    super();
    this.hand = { x: innerWidth / 2, y: innerHeight / 2, dx: innerWidth / 2, dy: innerHeight / 2, visible: false, pose: 'open', target: null, approach: 0 };
    this.press = null; // active press (hand or native)
    this.grab = null; // active grab handler
    this.zoomActive = false;
    this.multi = new Map(); // extra finger presses on surfaces that take several at once (music pads)
    this.nPinch = null; // two-finger pinch on a touch screen
    this.grabProvider = null; // fn(x,y) -> handler {move, end} | null
    this.zoomProvider = null; // fn() -> handler {start, move, end} | null
    this.wheel = null; // set by main
    this.cands = [];
    this.candsT = 0;
    this.pendingClick = null;
    this.lastHandT = 0;
    this.hold = null;
  }

  init(root) {
    this.root = root;
    this.skel = h('canvas#skel');
    this.hl = h('div#hl');
    this.cur = h('div#cur', h('div.ring'), h('div.dot'), h('svg.prog', { viewBox: '0 0 60 60', html: '<circle cx="30" cy="30" r="26"/>' }));
    this.tag = h('div#ptag.glass');
    root.append(this.skel, this.hl, this.cur, this.tag);
    this._sizeSkel();
    addEventListener('resize', () => this._sizeSkel());

    const eng = tracker.engine;
    eng.on('frame', (f) => this._onFrame(f));
    eng.on('pose', (hand, from, to) => hand.primary && this._onPose(from, to));
    eng.on('press', (hand, p) => this._handDown(p));
    eng.on('release', (hand, info) => this._handUp(info));
    eng.on('mdown', (hand, p) => this._menuDown(p));
    eng.on('mup', () => this._menuUp());
    eng.on('fistStart', (hand) => this._grabStart(hand));
    eng.on('fistMove', (hand, d) => this._grabMove(d));
    eng.on('fistEnd', () => this._grabEnd());
    eng.on('hold', (hand, kind, p) => this._holdUI(kind, p));
    eng.on('holdDone', (hand, kind) => this.emit('holdDone', kind));
    eng.on('swipe', (dir) => this.emit('swipe', dir));
    eng.on('zoomStart', (z) => this._zoomStart(z));
    eng.on('zoom', (z) => this._zoomMove(z));
    eng.on('zoomEnd', () => this._zoomEnd());
    eng.on('lost', () => this._handLost());

    // native pointers
    document.addEventListener('pointerdown', (e) => this._nDown(e), { capture: true, passive: false });
    addEventListener('pointermove', (e) => this._nMove(e), { passive: false });
    addEventListener('pointerup', (e) => this._nUp(e));
    addEventListener('pointercancel', (e) => this._nUp(e, true));
    document.addEventListener('contextmenu', (e) => {
      if (isEditable(e.target)) return;
      e.preventDefault();
      // a long press on a touch screen also fires contextmenu: the pointer code already handles it (bgHold)
      if (e.pointerType === 'touch' || this.touches.size || performance.now() - this.lastTouchT < 800) return;
      this.emit('context', e.clientX, e.clientY);
    });
    this.touches = new Map();
    this.lastTouchT = -1e9;
    // the finger that ends a long press may still "click" on release: that must not hit the wheel that opened under it
    this._eatClickT = -1e9;
    document.addEventListener('click', (e) => {
      if (e.pointerType === 'mouse' || performance.now() - this._eatClickT > 600) return;
      this._eatClickT = -1e9;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    this._raf();
  }

  _sizeSkel() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.skel.width = innerWidth * d;
    this.skel.height = innerHeight * d;
    this.skelScale = d;
  }

  /** Register an element as a press/drag surface. */
  bind(el, handlers) {
    el.__vp = handlers;
    if (handlers.surface) el.dataset.surface = '';
    return el;
  }

  // ---------- targeting ----------
  _collect() {
    const t = performance.now();
    if (t - this.candsT < 200) return this.cands;
    this.candsT = t;
    const layer = document.getElementById('app');
    this.cands = Array.from(layer.querySelectorAll(TSEL)).filter((el) => !el.closest('#hl, #cur, #ptag'));
    return this.cands;
  }

  invalidate() {
    this.candsT = 0;
  }

  /** Find the best target for the hand cursor at (x,y). */
  targetAt(x, y) {
    const direct = document.elementFromPoint(x, y);
    const surface = direct?.closest?.('[data-surface]') || null;
    const directT = direct?.closest?.(TSEL) || null;
    // a real control directly under the cursor always wins
    if (directT && directT !== surface && visible(directT)) return directT;
    const mag = settings.get('magnet');
    const R = surface ? 14 : 24 + mag * 60;
    let best = null, bestD = Infinity, bestA = Infinity;
    for (const el of this._collect()) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const d = rectDist(r, x, y);
      if (d > R) continue;
      const a = r.width * r.height;
      if (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && a < bestA)) {
        if (!visible(el)) continue;
        // occlusion check at the closest point of the element
        const px = clamp(x, r.left + 2, r.right - 2), py = clamp(y, r.top + 2, r.bottom - 2);
        const top = document.elementFromPoint(px, py);
        if (top && top !== el && !el.contains(top) && !top.closest('#hl, #cur, #ptag')) continue;
        best = el; bestD = d; bestA = a;
      }
    }
    // hysteresis: keep the current target if it is still close
    const cur = this.hand.target;
    if (cur && cur !== best && cur.isConnected && best) {
      const d = rectDist(cur.getBoundingClientRect(), x, y);
      if (d <= bestD + 14 && d <= R) return cur;
    }
    if (best) return best;
    return surface || null;
  }

  _setTarget(el) {
    const prev = this.hand.target;
    if (prev === el) return;
    prev?.classList.remove('vhover');
    this.hand.target = el;
    if (el && !el.hasAttribute('data-surface')) el.classList.add('vhover');
    this.emit('hover', el, prev);
  }

  // ---------- hand frames ----------
  _onFrame(f) {
    const p = f.primary;
    this.lastHandT = performance.now();
    this._skeleton(f);
    if (!p || !p.cursor) {
      this.hand.visible = false;
      return;
    }
    // cursor speed (px/ms) between hand frames: the drawn cursor glides on with it until the next frame arrives
    const now = performance.now(), H0 = this.hand, dtf = now - (H0.t || 0);
    const ok = H0.visible && dtf > 0 && dtf < 150;
    H0.vx = ok ? lerp(H0.vx || 0, (p.cursor.x - H0.x) / dtf, 0.6) : 0;
    H0.vy = ok ? lerp(H0.vy || 0, (p.cursor.y - H0.y) / dtf, 0.6) : 0;
    H0.t = now;
    this.hand.visible = true;
    this.hand.x = p.cursor.x;
    this.hand.y = p.cursor.y;
    this.hand.pose = p.pose;
    this.hand.approach = p.pressed ? 1 : p.approach;
    this.hand.primaryHand = p;
    if (this.wheel?.tracking) {
      this.wheel.update(p.cursor.x, p.cursor.y);
      this._setTarget(null);
    } else if (this.press?.src === 'hand') {
      this._handMove();
    } else if (!this.grab && !this.zoomActive) {
      this._setTarget(this.targetAt(p.cursor.x, p.cursor.y));
    }
    this.emit('handFrame', f);
  }

  _onPose(from, to) {
    this.cur.dataset.pose = to;
    if (settings.get('gestureHints') && ['fist', 'victory', 'thumbsUp', 'mpinch'].includes(to)) this._showTag(POSE_LABEL[to]);
    this.emit('pose', to, from);
  }

  _showTag(text) {
    this.tag.textContent = text;
    this.tag.classList.add('on');
    clearTimeout(this._tagT);
    this._tagT = setTimeout(() => this.tag.classList.remove('on'), 1100);
  }

  _handDown(p) {
    if (this.wheel?.tracking) return;
    this._cancelPendingClick();
    const x = p?.x ?? this.hand.x, y = p?.y ?? this.hand.y;
    let el = this.targetAt(x, y);
    if (el) this._setTarget(el);
    el = this.hand.target;
    const pt = { x, y, src: 'hand' };
    this.emit('handPress', pt);
    if (!el) {
      // drag-scroll whatever scrollable area is under the cursor
      const under = document.elementFromPoint(x, y);
      const sc = under?.closest?.('.scroll');
      this.press = { src: 'hand', el: null, scroll: sc, x0: x, y0: y, x, y, s0: sc?.scrollTop || 0, moved: false, t0: performance.now(), vy: 0, ly: y, lt: performance.now() };
      return;
    }
    const bound = findBound(el);
    el.classList.add('vpress');
    this.press = { src: 'hand', el, bound, x0: x, y0: y, x, y, moved: false, t0: performance.now() };
    if (bound) bound.__vp.down?.(this._pt(this.press));
    else if (isEditable(el)) {
      el.focus({ preventScroll: true });
    }
  }

  _handMove() {
    const pr = this.press;
    const x = this.hand.x, y = this.hand.y;
    pr.x = x;
    pr.y = y;
    // a hand held in a pinch wobbles more than a finger on glass: up to 22 px it is still a tap
    if (!pr.moved && Math.hypot(x - pr.x0, y - pr.y0) > 22) pr.moved = true;
    if (pr.bound) pr.bound.__vp.move?.(this._pt(pr));
    else if (pr.scroll) {
      const t = performance.now();
      pr.scroll.scrollTop = pr.s0 - (y - pr.y0) * 1.4;
      const dt = Math.max(1, t - pr.lt);
      pr.vy = lerp(pr.vy, ((y - pr.ly) / dt) * 1.4, 0.4);
      pr.ly = y;
      pr.lt = t;
    }
  }

  _handUp(info) {
    const pr = this.press;
    if (!pr || pr.src !== 'hand') return;
    this.press = null;
    pr.el?.classList.remove('vpress');
    if (info?.cancel) {
      pr.bound?.__vp.cancel?.();
      return;
    }
    if (pr.bound) {
      pr.bound.__vp.up?.(this._pt(pr));
      if (!pr.moved) this._delayClick(() => pr.bound.__vp.tap ? pr.bound.__vp.tap(this._pt(pr)) : null);
      return;
    }
    if (pr.scroll) {
      // momentum
      let v = -pr.vy * 16;
      const sc = pr.scroll;
      const step = () => {
        if (Math.abs(v) < 0.4) return;
        sc.scrollTop += v;
        v *= 0.92;
        requestAnimationFrame(step);
      };
      if (pr.moved) requestAnimationFrame(step);
      return;
    }
    if (pr.el && !pr.moved && !isEditable(pr.el)) {
      const el = pr.el;
      this._delayClick(() => el.isConnected && el.click());
    }
  }

  _delayClick(fn) {
    // wait briefly: a pinch that turns into a fist is a grab, not a click
    this._cancelPendingClick();
    this.pendingClick = setTimeout(() => {
      this.pendingClick = null;
      fn();
    }, 70);
  }
  _cancelPendingClick() {
    if (this.pendingClick) clearTimeout(this.pendingClick);
    this.pendingClick = null;
  }

  _pt(pr) {
    return { x: pr.x, y: pr.y, x0: pr.x0, y0: pr.y0, dx: pr.x - pr.x0, dy: pr.y - pr.y0, src: pr.src, moved: pr.moved, id: pr.id };
  }

  _menuDown(p) {
    // the middle pinch came back within the grace time: it was one misread frame, the menu stays as it is
    if (this._menuUpT) {
      clearTimeout(this._menuUpT);
      this._menuUpT = 0;
      if (this.wheel?.tracking) return;
    }
    this._cancelPendingClick();
    if (this.press?.src === 'hand') this._handUp({ cancel: true });
    this.emit('menuDown', p?.x ?? this.hand.x, p?.y ?? this.hand.y);
  }
  _menuUp() {
    const at = performance.now();
    clearTimeout(this._menuUpT);
    // one misread frame must not open an app: only a release that lasts counts
    this._menuUpT = setTimeout(() => {
      this._menuUpT = 0;
      this.emit('menuUp', at);
    }, 150);
  }

  _grabStart(hand) {
    this._cancelPendingClick();
    if (this.press?.src === 'hand') this._handUp({ cancel: true });
    if (this.wheel?.tracking) return;
    const x = hand.center?.x ?? this.hand.x, y = hand.center?.y ?? this.hand.y;
    const cx = this.hand.x, cy = this.hand.y;
    this._setTarget(null);
    const handler = this.grabProvider?.(cx, cy, x, y);
    if (handler) {
      this.grab = handler;
      this.cur.classList.add('grabbing');
      this.emit('grab', true);
    } else {
      this._showTag('Nichts zum Greifen');
    }
  }
  _grabMove(d) {
    this.grab?.move?.(d);
  }
  _grabEnd() {
    if (!this.grab) return;
    const g = this.grab;
    this.grab = null;
    this.cur.classList.remove('grabbing');
    g.end?.();
    this.emit('grab', false);
  }

  _zoomStart(z) {
    if (this.wheel?.tracking || this.grab) return;
    const handler = this.zoomProvider?.(z);
    if (!handler) return;
    this.zoomActive = handler;
    handler.start?.(z);
    this._showTag('Zoomen');
  }
  _zoomMove(z) {
    this.zoomActive?.move?.(z);
  }
  _zoomEnd() {
    this.zoomActive?.end?.();
    this.zoomActive = false;
  }

  _holdUI(kind, p) {
    this.hold = kind ? { kind, p } : null;
    const c = this.cur.querySelector('.prog circle');
    const L = 2 * Math.PI * 26;
    c.style.strokeDasharray = `${L}`;
    c.style.strokeDashoffset = `${L * (1 - (kind ? p : 0))}`;
    this.cur.classList.toggle('holding', !!kind && p > 0.04);
    this.emit('hold', kind, p);
  }

  _handLost() {
    this._cancelPendingClick();
    if (this.press?.src === 'hand') this._handUp({ cancel: true });
    this._grabEnd();
    this._setTarget(null);
    this.hand.visible = false;
    if (this.wheel?.tracking) this.wheel.cancel?.();
  }

  // ---------- native pointers ----------
  _nDown(e) {
    this.emit('nativeDown', e);
    const bound = findBound(e.target);
    if (e.pointerType === 'touch') {
      // "free": not on a control or a drag surface, so two such fingers tapping together open the assistant
      const free = !bound?.__vp.multi && !e.target.closest('button, input, textarea, a, [role=switch], .sl');
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, t: performance.now(), moved: false, free });
      if (this.touches.size === 2) {
        this._twoTap = [...this.touches.values()].every((t) => t.free) ? performance.now() : 0;
        this._cancelHold();
      } else this._twoTap = 0;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.wheel?.tracking) return;
    // another finger on a surface that plays several notes at once is a press of its own (chords on the pads)
    if (e.pointerType === 'touch' && bound?.__vp.multi && this.press && this.press.src !== 'hand' && this.press.bound === bound && this.press.id !== e.pointerId) {
      e.preventDefault();
      const pr = { src: 'touch', id: e.pointerId, el: bound, bound, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, t0: performance.now() };
      this.multi.set(e.pointerId, pr);
      bound.__vp.down?.(this._pt(pr));
      return;
    }
    // two fingers: pinch to resize windows, zoom drawings, scale and turn 3D objects
    if (e.pointerType === 'touch' && this.touches.size === 2 && !this.multi.size && this._pinchBegin()) {
      if (!isEditable(e.target)) e.preventDefault();
      return;
    }
    if (this.nPinch) return;
    if (bound) {
      if (!isEditable(e.target)) e.preventDefault();
      const pr = { src: e.pointerType || 'mouse', id: e.pointerId, el: bound, bound, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, t0: performance.now() };
      this.press = pr;
      bound.classList.add('vpress');
      bound.__vp.down?.(this._pt(pr));
      return;
    }
    if (!e.target.closest('.wwrap, #layer-ui, #wheel, #as, #tut, [data-nobg], button, input, textarea, a') && this.touches.size <= 1) {
      // long press on the background opens the menu wheel
      const x = e.clientX, y = e.clientY, id = e.pointerId;
      this._cancelHold();
      this.bgHold = {
        id, x, y,
        timer: setTimeout(() => {
          this.bgHold = null;
          try { navigator.vibrate?.(8); } catch {}
          this.emit('bgHold', x, y, id);
        }, 430),
      };
    }
  }

  _cancelHold() {
    if (this.bgHold) clearTimeout(this.bgHold.timer);
    this.bgHold = null;
  }

  /** Two fingers touch: hand the gesture to whatever lies between them (window, drawing, 3D object). */
  _pinchBegin() {
    if (this.zoomActive || this.grab) return false;
    const ids = [...this.touches.keys()];
    const [a, b] = ids.map((id) => this.touches.get(id));
    const center = { x: (a.cx + b.cx) / 2, y: (a.cy + b.cy) / 2 };
    const z0 = { center, points: [{ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }], src: 'touch' };
    const handler = this.zoomProvider?.(z0);
    if (!handler) return false;
    // the first finger's press (a stroke, a drag) becomes part of the pinch
    const pr = this.press;
    if (pr && pr.src !== 'hand') {
      this.press = null;
      pr.bound.classList.remove('vpress');
      pr.bound.__vp.cancel?.({ pinch: true, id: pr.id });
    }
    this._cancelHold();
    this.nPinch = { ids, d0: Math.max(1, Math.hypot(b.cx - a.cx, b.cy - a.cy)), a0: Math.atan2(b.cy - a.cy, b.cx - a.cx), c0: center };
    this.zoomActive = handler;
    handler.start?.(z0);
    return true;
  }

  _pinchMove() {
    const np = this.nPinch;
    const [a, b] = np.ids.map((id) => this.touches.get(id));
    if (!a || !b) return;
    const center = { x: (a.cx + b.cx) / 2, y: (a.cy + b.cy) / 2 };
    let rotation = Math.atan2(b.cy - a.cy, b.cx - a.cx) - np.a0;
    while (rotation > Math.PI) rotation -= 2 * Math.PI;
    while (rotation < -Math.PI) rotation += 2 * Math.PI;
    const scale = Math.hypot(b.cx - a.cx, b.cy - a.cy) / np.d0;
    this.zoomActive?.move?.({ scale, rotation, center, dx: center.x - np.c0.x, dy: center.y - np.c0.y, src: 'touch' });
  }

  _nMove(e) {
    const tch = this.touches.get(e.pointerId);
    if (tch) {
      tch.cx = e.clientX;
      tch.cy = e.clientY;
      if (Math.hypot(e.clientX - tch.x, e.clientY - tch.y) > 10) tch.moved = true;
    }
    if (this.nPinch?.ids.includes(e.pointerId)) {
      e.preventDefault();
      this._pinchMove();
      return;
    }
    const mp = this.multi.get(e.pointerId);
    if (mp) {
      mp.x = e.clientX;
      mp.y = e.clientY;
      if (!mp.moved && Math.hypot(mp.x - mp.x0, mp.y - mp.y0) > 6) mp.moved = true;
      mp.bound.__vp.move?.(this._pt(mp));
      return;
    }
    if (this.bgHold && this.bgHold.id === e.pointerId && Math.hypot(e.clientX - this.bgHold.x, e.clientY - this.bgHold.y) > 12) this._cancelHold();
    if (this.wheel?.tracking && this.wheel.pointerId === e.pointerId) {
      this.wheel.update(e.clientX, e.clientY);
      return;
    }
    const pr = this.press;
    if (!pr || pr.src === 'hand' || pr.id !== e.pointerId) return;
    pr.x = e.clientX;
    pr.y = e.clientY;
    if (!pr.moved && Math.hypot(pr.x - pr.x0, pr.y - pr.y0) > 6) pr.moved = true;
    pr.bound.__vp.move?.(this._pt(pr));
  }

  _nUp(e, cancel = false) {
    const tch = this.touches.get(e.pointerId);
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'touch') this.lastTouchT = performance.now();
    if (tch?.moved) this._twoTap = 0;
    if (this.nPinch?.ids.includes(e.pointerId)) {
      // lifting either finger ends the pinch (one that never moved still counts as a two-finger tap below)
      this.nPinch = null;
      this._zoomEnd();
    }
    if (this._twoTap && this.touches.size === 0) {
      const dt = performance.now() - this._twoTap;
      this._twoTap = 0;
      if (!cancel && dt < 350 && tch) this.emit('twoFingerTap');
    }
    const mp = this.multi.get(e.pointerId);
    if (mp) {
      this.multi.delete(e.pointerId);
      if (cancel) mp.bound.__vp.cancel?.({ id: mp.id });
      else {
        mp.x = e.clientX;
        mp.y = e.clientY;
        mp.bound.__vp.up?.(this._pt(mp));
      }
      return;
    }
    if (this.bgHold && this.bgHold.id === e.pointerId) this._cancelHold();
    if (this.wheel?.tracking && this.wheel.pointerId === e.pointerId) {
      this._eatClickT = performance.now();
      this.wheel.release();
      return;
    }
    const pr = this.press;
    if (!pr || pr.src === 'hand' || pr.id !== e.pointerId) return;
    this.press = null;
    pr.bound.classList.remove('vpress');
    if (cancel) {
      pr.bound.__vp.cancel?.();
      return;
    }
    pr.x = e.clientX;
    pr.y = e.clientY;
    pr.bound.__vp.up?.(this._pt(pr));
    if (!pr.moved) pr.bound.__vp.tap?.(this._pt(pr));
  }

  // ---------- visuals ----------
  _raf = () => {
    const H = this.hand;
    const fresh = performance.now() - this.lastHandT < 500;
    const show = H.visible && fresh;
    this._fps();
    // layout is read before any style is written, so the browser never has to lay out twice in a frame
    const t = show ? H.target : null;
    let r = null;
    if (t && t.isConnected && !t.hasAttribute('data-surface') && !this.press) r = t.getBoundingClientRect();
    this.cur.classList.toggle('on', show);
    if (show) {
      // between hand frames the cursor runs ahead along its speed (at most one camera frame), not while pressing
      const ahead = this.press ? 0 : Math.min(33, performance.now() - (H.t || 0));
      let tx = H.x + (H.vx || 0) * ahead, ty = H.y + (H.vy || 0) * ahead;
      if (r) {
        if (r.width < 280 && r.height < 160) {
          const pull = 0.12 + settings.get('magnet') * 0.3;
          tx = lerp(tx, r.left + r.width / 2, pull);
          ty = lerp(ty, r.top + r.height / 2, pull);
        } else r = null;
      }
      // same glide at 60, 120 or 30 Hz screens
      const k = 1 - Math.pow(0.45, (this._dt || 16.7) / 16.7);
      H.dx = lerp(H.dx, tx, k);
      H.dy = lerp(H.dy, ty, k);
      this.cur.style.transform = `translate3d(${H.dx}px, ${H.dy}px, 0)`;
      this.cur.style.setProperty('--ap', H.approach.toFixed(3));
      this.cur.classList.toggle('pressed', !!(this.press && this.press.src === 'hand'));
      this.tag.style.transform = `translate3d(${H.dx + 26}px, ${H.dy + 26}px, 0)`;
      if (r) {
        if (this._brEl !== t) this._br = parseFloat(getComputedStyle(t).borderTopLeftRadius) || 12;
        this._brEl = t;
        const br = this._br;
        const pad = 6;
        this.hl.style.transform = `translate3d(${r.left - pad}px, ${r.top - pad}px, 0)`;
        this.hl.style.width = r.width + pad * 2 + 'px';
        this.hl.style.height = r.height + pad * 2 + 'px';
        this.hl.style.borderRadius = Math.min(br + pad, (r.height + pad * 2) / 2) + 'px';
        this.hl.classList.add('on');
        this.cur.classList.add('snap');
      } else {
        this.hl.classList.remove('on');
        this.cur.classList.remove('snap');
      }
    } else {
      this.hl.classList.remove('on');
      if (H.target && !this.press) this._setTarget(null);
    }
    requestAnimationFrame(this._raf);
  };

  // Slow device: when frames take long for 2 s, the glass stops blurring the live camera
  // (that blur is redone for every camera frame and is the most expensive thing on screen).
  _fps() {
    const now = performance.now();
    const dt = Math.min(100, now - (this._lastF || now));
    this._lastF = now;
    this._dt = dt || 16.7;
    if (document.hidden || dt <= 0 || document.documentElement.classList.contains('lite')) return;
    this._ft = this._ft ? this._ft * 0.95 + dt * 0.05 : dt;
    this._slowSince = this._ft > 24 ? this._slowSince || now : 0;
    if (this._slowSince && now - this._slowSince > 2000) {
      document.documentElement.classList.add('lite');
      try {
        localStorage.setItem('infiniti.lite', '1');
      } catch {}
    }
  }

  _skeleton(f) {
    const g = this.skel.getContext('2d');
    const d = this.skelScale;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (!(settings.get('showSkeleton') || this.forceSkeleton)) return;
    for (const hd of f.hands) {
      const P = hd.screenLm;
      if (!P?.length) continue;
      // a wide faint line under a thin one looks like a glow without shadowBlur, which costs frames
      g.lineCap = 'round';
      g.beginPath();
      for (const [a, b] of CONNECTIONS) {
        g.moveTo(P[a].x, P[a].y);
        g.lineTo(P[b].x, P[b].y);
      }
      g.lineWidth = 7;
      g.strokeStyle = hd.primary ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.08)';
      g.stroke();
      g.lineWidth = 2.2;
      g.strokeStyle = hd.primary ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.45)';
      g.stroke();
      for (let i = 0; i < P.length; i++) {
        g.fillStyle = i === 8 || i === 4 || i === 12 ? '#fff' : 'rgba(255,255,255,0.7)';
        g.beginPath();
        g.arc(P[i].x, P[i].y, i === 8 ? 5 : 3, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  get handActive() {
    return this.hand.visible && performance.now() - this.lastHandT < 500;
  }
}

export const input = new Input();
export { ic };
