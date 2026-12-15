// Unified input: hand cursor (magnetic targeting), mouse, touch and pen.
import { Emitter, h, clamp, lerp } from './util.js';
import { tracker } from './tracker.js';
import { settings } from './store.js';
import { POSE_LABEL } from './gestures.js';
import { ic } from '../ui/icons.js';

const TSEL = 'button:not([disabled]), [data-t], input:not([type=hidden]):not([disabled]), textarea, a[href], [role=switch], .sl';
const CONNECTIONS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

function findBound(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) if (n.__vp) return n;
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
      this.emit('context', e.clientX, e.clientY);
    });
    this.touches = new Map();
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
    if (settings.get('gestureHints') && ['fist', 'palm', 'victory', 'thumbsUp', 'mpinch'].includes(to)) this._showTag(POSE_LABEL[to]);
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
    if (!pr.moved && Math.hypot(x - pr.x0, y - pr.y0) > 14) pr.moved = true;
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
    return { x: pr.x, y: pr.y, x0: pr.x0, y0: pr.y0, dx: pr.x - pr.x0, dy: pr.y - pr.y0, src: pr.src, moved: pr.moved };
  }

  _menuDown(p) {
    this._cancelPendingClick();
    if (this.press?.src === 'hand') this._handUp({ cancel: true });
    this.emit('menuDown', p?.x ?? this.hand.x, p?.y ?? this.hand.y);
  }
  _menuUp() {
    this.emit('menuUp');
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
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: false });
      if (this.touches.size === 2) {
        this._twoTap = performance.now();
        this._cancelHold();
      }
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.wheel?.tracking) return;
    const bound = findBound(e.target);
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

  _nMove(e) {
    const tch = this.touches.get(e.pointerId);
    if (tch && Math.hypot(e.clientX - tch.x, e.clientY - tch.y) > 10) tch.moved = true;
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
    if (this._twoTap && this.touches.size === 0) {
      const dt = performance.now() - this._twoTap;
      this._twoTap = 0;
      if (!cancel && dt < 350 && tch && !tch.moved) this.emit('twoFingerTap');
    }
    if (this.bgHold && this.bgHold.id === e.pointerId) this._cancelHold();
    if (this.wheel?.tracking && this.wheel.pointerId === e.pointerId) {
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
    this.cur.classList.toggle('on', show);
    if (show) {
      let tx = H.x, ty = H.y;
      const t = H.target;
      let r = null;
      if (t && t.isConnected && !t.hasAttribute('data-surface') && !this.press) {
        r = t.getBoundingClientRect();
        if (r.width < 280 && r.height < 160) {
          const pull = 0.12 + settings.get('magnet') * 0.3;
          tx = lerp(tx, r.left + r.width / 2, pull);
          ty = lerp(ty, r.top + r.height / 2, pull);
        } else r = null;
      }
      H.dx = lerp(H.dx, tx, 0.55);
      H.dy = lerp(H.dy, ty, 0.55);
      this.cur.style.transform = `translate3d(${H.dx}px, ${H.dy}px, 0)`;
      this.cur.style.setProperty('--ap', H.approach.toFixed(3));
      this.cur.classList.toggle('pressed', !!(this.press && this.press.src === 'hand'));
      this.tag.style.transform = `translate3d(${H.dx + 26}px, ${H.dy + 26}px, 0)`;
      if (r) {
        const cs = getComputedStyle(t);
        const br = parseFloat(cs.borderTopLeftRadius) || 12;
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

  _skeleton(f) {
    const g = this.skel.getContext('2d');
    const d = this.skelScale;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (!(settings.get('showSkeleton') || this.forceSkeleton)) return;
    for (const hd of f.hands) {
      const P = hd.screenLm;
      if (!P?.length) continue;
      g.lineWidth = 2.2;
      g.lineCap = 'round';
      g.strokeStyle = hd.primary ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.45)';
      g.shadowColor = 'rgba(120,170,255,0.9)';
      g.shadowBlur = 10;
      g.beginPath();
      for (const [a, b] of CONNECTIONS) {
        g.moveTo(P[a].x, P[a].y);
        g.lineTo(P[b].x, P[b].y);
      }
      g.stroke();
      g.shadowBlur = 0;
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
