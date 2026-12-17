// Gesture engine: turns MediaPipe hand landmarks into poses, a smooth cursor and events.
import { Emitter, clamp, lerp } from './util.js';

// ---------- math ----------
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const dist = (a, b) => len(sub(a, b));
const angle = (u, v) => {
  const d = (u.x * v.x + u.y * v.y + u.z * v.z) / ((len(u) * len(v)) || 1);
  return (Math.acos(clamp(d, -1, 1)) * 180) / Math.PI;
};

const FINGERS = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

/** Compute orientation-independent hand features from 21 landmarks. */
export function features(lm, aspect = 4 / 3) {
  const P = lm.map((p) => ({ x: p.x * aspect, y: p.y, z: (p.z || 0) * aspect }));
  const palm = Math.max(dist(P[0], P[9]), 1e-4);
  const flex = {};
  for (const [name, [a, b, c, d]] of Object.entries(FINGERS)) {
    flex[name] = angle(sub(P[a], P[0]), sub(P[b], P[a])) + angle(sub(P[b], P[a]), sub(P[c], P[b])) + angle(sub(P[c], P[b]), sub(P[d], P[c]));
  }
  flex.thumb = angle(sub(P[2], P[1]), sub(P[3], P[2])) + angle(sub(P[3], P[2]), sub(P[4], P[3]));
  const dI = dist(P[4], P[8]) / palm;
  const dM = dist(P[4], P[12]) / palm;
  const spread = dist(P[8], P[20]) / palm;
  const vSep = dist(P[8], P[12]) / palm;
  const thumbOut = dist(P[4], P[5]) / palm;
  // thumb pointing up in the image (y grows downward)
  const thumbUp = (P[2].y - P[4].y) / palm;
  const thumbDir = sub(P[4], P[2]);
  const thumbVertical = Math.abs(thumbDir.y) / (Math.hypot(thumbDir.x, thumbDir.y) || 1);
  // how far the thumb tip rises above every other finger point (thumbs-up)
  let top = Infinity;
  for (let i = 5; i <= 20; i++) top = Math.min(top, P[i].y);
  const thumbTop = (top - P[4].y) / palm;
  return { palm, flex, dI, dM, spread, vSep, thumbOut, thumbUp, thumbVertical, thumbTop };
}

/**
 * Stateful pose classifier with hysteresis. `st` keeps per-hand state between frames.
 * Returns the candidate pose for this frame.
 */
export function classify(f, st, sens = 0.5) {
  const tOn = 0.3 + (sens - 0.5) * 0.14;
  const tOff = tOn + 0.15;
  const { flex } = f;

  // --- finger states with hysteresis
  st.fs = st.fs || {};
  for (const k of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
    const v = flex[k];
    const prev = st.fs[k] || 'half';
    const extOn = k === 'thumb' ? 42 : 70;
    const extOff = k === 'thumb' ? 60 : 92;
    const curOn = k === 'thumb' ? 85 : 150;
    const curOff = k === 'thumb' ? 65 : 122;
    let s = 'half';
    if (prev === 'ext') s = v < extOff ? 'ext' : v > curOn ? 'cur' : 'half';
    else if (prev === 'cur') s = v > curOff ? 'cur' : v < extOn ? 'ext' : 'half';
    else s = v < extOn ? 'ext' : v > curOn ? 'cur' : 'half';
    st.fs[k] = s;
  }
  const fs = st.fs;

  // --- pinch state machine (index or middle, mutually exclusive)
  if (st.pinch === 'index') {
    if (f.dI > tOff || flex.index > 178) st.pinch = null;
  } else if (st.pinch === 'middle') {
    if (f.dM > tOff || f.dI < f.dM - 0.02) st.pinch = null;
  }
  if (!st.pinch) {
    if (f.dI < tOn && f.dI <= f.dM + 0.04 && flex.index < 165) st.pinch = 'index';
    else if (f.dM < tOn && f.dI > tOn + 0.05 && flex.middle < 175) st.pinch = 'middle';
  }
  // pinch "approach" 0..1, used for cursor feedback and click stabilisation
  st.approach = clamp((tOff + 0.25 - f.dI) / (tOff + 0.25 - tOn), 0, 1);

  if (st.pinch === 'index') return 'pinch';
  if (st.pinch === 'middle') return 'mpinch';

  const four = ['index', 'middle', 'ring', 'pinky'];
  const allCur = four.every((k) => fs[k] === 'cur');
  const allExt = four.every((k) => fs[k] === 'ext');

  if (allCur) {
    if (fs.thumb === 'ext' && f.thumbUp > 0.38 && f.thumbVertical > 0.7 && f.thumbTop > 0.18) return 'thumbsUp';
    return 'fist';
  }
  if (allExt && fs.thumb !== 'cur' && f.spread > 0.8) return 'palm';
  if (fs.index === 'ext' && fs.middle === 'ext' && fs.ring !== 'ext' && fs.pinky !== 'ext' && f.vSep > 0.24 && fs.ring === 'cur') return 'victory';
  if (fs.index === 'ext' && fs.middle !== 'ext' && fs.ring !== 'ext' && fs.pinky !== 'ext') return 'point';
  return 'open';
}

// Frames a candidate pose must persist before it becomes the accepted pose.
const DWELL = { pinch: 1, mpinch: 1, fist: 2, palm: 3, victory: 4, thumbsUp: 4, point: 2, open: 2 };

// ---------- One Euro filter ----------
class LowPass {
  constructor() { this.y = null; }
  f(x, a) { this.y = this.y == null ? x : a * x + (1 - a) * this.y; return this.y; }
}
export class OneEuro {
  constructor(minCutoff = 1, beta = 0.007, dCutoff = 1) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = new LowPass(); this.dx = new LowPass(); this.t = null;
  }
  reset() { this.x = new LowPass(); this.dx = new LowPass(); this.t = null; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(v, t) {
    const dt = this.t == null ? 1 / 30 : Math.max(1e-3, (t - this.t) / 1000);
    const prev = this.x.y;
    this.t = t;
    const dv = prev == null ? 0 : (v - prev) / dt;
    const edv = this.dx.f(dv, OneEuro.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edv);
    return this.x.f(v, OneEuro.alpha(cutoff, dt));
  }
}

// ---------- engine ----------
export class GestureEngine extends Emitter {
  constructor() {
    super();
    this.hands = new Map(); // key -> hand state
    this.primaryKey = null;
    this.opts = { hand: 'right', reach: 1.35, smoothing: 0.55, pinchSens: 0.5, mirror: true };
    this.view = { vw: 640, vh: 480, sw: globalThis.innerWidth || 1280, sh: globalThis.innerHeight || 800 };
    this.lastSeen = 0;
    this.present = false;
    this.zoom = null;
    this.swipeCool = 0;
  }

  setOptions(o) { Object.assign(this.opts, o); }
  setView(v) { Object.assign(this.view, v); }

  /** Map a normalized video point to screen pixels (cover fit + mirror + reach gain). */
  toScreen(p, gain = this.opts.reach) {
    const { vw, vh, sw, sh } = this.view;
    const s = Math.max(sw / vw, sh / vh);
    const dw = vw * s, dh = vh * s;
    const ox = (sw - dw) / 2, oy = (sh - dh) / 2;
    const nx = this.opts.mirror ? 1 - p.x : p.x;
    let x = ox + nx * dw, y = oy + p.y * dh;
    if (gain !== 1) {
      const cx = sw / 2, cy = sh * 0.48;
      x = cx + (x - cx) * gain;
      y = cy + (y - cy) * gain;
    }
    return { x, y };
  }

  _filterParams(heavy) {
    const s = this.opts.smoothing;
    if (heavy) return [0.25, 0.0005];
    return [lerp(2.4, 0.7, s), lerp(0.014, 0.004, s)];
  }

  /** Feed a HandLandmarker result. */
  process(res, t) {
    const lms = res?.landmarks || [];
    const hd = res?.handedness || res?.handednesses || [];
    const { vw, vh } = this.view;
    const aspect = vw / vh || 4 / 3;
    const seen = new Set();

    // Assign keys: by handedness label, disambiguated by x position
    const items = lms.map((lm, i) => {
      const label = (hd[i]?.[0]?.categoryName || 'Right').toLowerCase();
      return { lm, label, score: hd[i]?.[0]?.score ?? 1 };
    });
    // keep each hand under its key by position: MediaPipe's left/right label flickers for one and the same
    // hand, and a new key would drop the pinch, the grab and the pointer for a moment
    const free = new Set(this.hands.values());
    const taken = new Set();
    for (const it of items) {
      let best = null;
      let bd = 0.25;
      for (const h of free) {
        const d = Math.hypot(h.w0.x - it.lm[0].x, h.w0.y - it.lm[0].y);
        if (d < bd) { bd = d; best = h; }
      }
      if (best) { it.label = best.key; it.known = true; free.delete(best); taken.add(best.key); }
    }
    if (items.length === 2 && !items[0].known && !items[1].known && items[0].label === items[1].label) {
      // two new hands with the same label: the one further right on screen is the right hand
      const sx = (it) => this.toScreen(it.lm[0], 1).x;
      const [a, b] = items;
      if (sx(a) > sx(b)) { a.label = 'right'; b.label = 'left'; } else { a.label = 'left'; b.label = 'right'; }
    }
    for (const it of items) {
      if (it.known) continue;
      if (taken.has(it.label)) it.label = it.label === 'right' ? 'left' : 'right';
      taken.add(it.label);
    }

    for (const it of items) {
      const key = it.label;
      seen.add(key);
      let h = this.hands.get(key);
      if (!h) {
        h = this._newHand(key);
        this.hands.set(key, h);
      }
      this._updateHand(h, it.lm, aspect, t);
    }

    // hands that disappeared
    for (const [key, h] of this.hands) {
      if (!seen.has(key) && t - h.lastT > 220) {
        this._endHand(h, t);
        this.hands.delete(key);
      }
    }

    // choose primary hand
    const pref = this.opts.hand;
    let pk = null;
    if (this.hands.size === 1) pk = [...this.hands.keys()][0];
    else if (this.hands.size > 1) {
      if (pref === 'left' || pref === 'right') pk = this.hands.has(pref) ? pref : [...this.hands.keys()][0];
      else pk = this.hands.has(this.primaryKey) ? this.primaryKey : [...this.hands.keys()][0];
    }
    if (pk !== this.primaryKey) {
      const old = this.hands.get(this.primaryKey);
      if (old) this._resetInteraction(old, t);
      this.primaryKey = pk;
    }
    for (const h of this.hands.values()) h.primary = h.key === pk;

    const present = this.hands.size > 0;
    if (present) this.lastSeen = t;
    if (present !== this.present) {
      this.present = present;
      this.emit(present ? 'found' : 'lost');
    }

    this._twoHand(t);
    for (const h of this.hands.values()) this._events(h, t);

    this.emit('frame', {
      t,
      hands: [...this.hands.values()],
      primary: pk ? this.hands.get(pk) : null,
    });
  }

  _newHand(key) {
    const [mc, b] = this._filterParams(false);
    return {
      key, st: {}, pose: 'open', cand: 'open', candN: 0, primary: false,
      fx: new OneEuro(mc, b), fy: new OneEuro(mc, b),
      cursor: null, raw: null, hist: [], lastT: 0,
      pressed: false, mpressed: false, fist: false,
      hold: null, roll: 0, rollRaw: null, palmPx: 0, center: null,
      screenLm: [], features: null, approach: 0, centerHist: [],
    };
  }

  _updateHand(h, lm, aspect, t) {
    h.lastT = t;
    h.w0 = lm[0];
    h.lm = lm;
    const f = features(lm, aspect);
    h.features = f;
    const cand = classify(f, h.st, this.opts.pinchSens);
    h.approach = h.st.approach || 0;
    if (cand === h.cand) h.candN++;
    else { h.cand = cand; h.candN = 1; }
    const prevPose = h.pose;
    // other poses wait for their dwell count; a released pinch is left immediately
    if (cand !== prevPose) {
      if (h.candN >= (DWELL[cand] || 2)) h.pose = cand;
      else if (prevPose === 'pinch' || prevPose === 'mpinch') h.pose = 'open';
    }
    if (h.pose !== prevPose) this.emit('pose', h, prevPose, h.pose, t);

    // screen landmarks (no reach gain: they sit on the visible hand)
    h.screenLm = lm.map((p) => this.toScreen(p, 1));
    const c = [0, 5, 9, 13, 17].reduce((a, i) => ({ x: a.x + lm[i].x / 5, y: a.y + lm[i].y / 5, z: 0 }), { x: 0, y: 0, z: 0 });
    h.center = this.toScreen(c, 1);
    h.palmPx = Math.hypot(h.screenLm[0].x - h.screenLm[9].x, h.screenLm[0].y - h.screenLm[9].y);

    // wrist roll angle (unwrapped), in screen space
    const r = Math.atan2(h.screenLm[9].y - h.screenLm[0].y, h.screenLm[9].x - h.screenLm[0].x);
    if (h.rollRaw == null) h.roll = r;
    else {
      let d = r - h.rollRaw;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      h.roll += d;
    }
    h.rollRaw = r;

    // cursor = index fingertip with reach gain, smoothed; heavy smoothing while fingers close in
    const raw = this.toScreen(lm[8]);
    const { sw, sh } = this.view;
    raw.x = clamp(raw.x, 0, sw);
    raw.y = clamp(raw.y, 0, sh);
    h.raw = raw;
    const closing = !h.pressed && h.pose !== 'mpinch' && h.approach > 0.55;
    const [mc, b] = this._filterParams(closing);
    h.fx.minCutoff = h.fy.minCutoff = mc;
    h.fx.beta = h.fy.beta = b;
    h.cursor = { x: h.fx.filter(raw.x, t), y: h.fy.filter(raw.y, t) };
    h.hist.push({ t, x: h.cursor.x, y: h.cursor.y });
    while (h.hist.length && t - h.hist[0].t > 400) h.hist.shift();

    h.centerHist.push({ t, x: h.center.x, y: h.center.y });
    while (h.centerHist.length && t - h.centerHist[0].t > 320) h.centerHist.shift();
  }

  /** Cursor position from `ms` milliseconds ago (click stabilisation). */
  past(h, ms) {
    const target = (h.lastT || 0) - ms;
    let best = h.hist[h.hist.length - 1];
    for (const p of h.hist) {
      if (p.t <= target) best = p;
      else break;
    }
    return best ? { x: best.x, y: best.y } : h.cursor;
  }

  _resetInteraction(h, t) {
    if (h.pressed) { h.pressed = false; this.emit('release', h, { cancel: true }); }
    if (h.mpressed) { h.mpressed = false; this.emit('mup', h, { cancel: true }); }
    if (h.fist) { h.fist = false; this.emit('fistEnd', h); }
    if (h.hold) { h.hold = null; this.emit('hold', h, null, 0); }
  }

  _endHand(h, t) {
    this._resetInteraction(h, t);
  }

  _twoHand(t) {
    const hs = [...this.hands.values()];
    const both = hs.length === 2 && hs.every((h) => h.pose === 'pinch');
    if (both) {
      const [a, b] = hs;
      const pa = a.screenLm[8], pb = b.screenLm[8];
      const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      const ang = Math.atan2(pb.y - pa.y, pb.x - pa.x);
      const center = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      if (!this.zoom) {
        this.zoom = { d0: d, a0: ang, c0: center };
        for (const h of hs) if (h.pressed) { h.pressed = false; this.emit('release', h, { cancel: true }); }
        this.emit('zoomStart', { center });
      } else {
        let da = ang - this.zoom.a0;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        this.emit('zoom', { scale: d / Math.max(this.zoom.d0, 1), rotation: da, center, dx: center.x - this.zoom.c0.x, dy: center.y - this.zoom.c0.y });
      }
    } else if (this.zoom) {
      this.zoom = null;
      this.emit('zoomEnd');
    }
  }

  _events(h, t) {
    if (!h.primary) return; // only the primary hand drives the pointer and gestures
    if (this.zoom) return;
    const pose = h.pose;

    // index pinch => press / release
    if (pose === 'pinch' && !h.pressed) {
      h.pressed = true;
      this.emit('press', h, this.past(h, 90));
    } else if (pose !== 'pinch' && h.pressed) {
      h.pressed = false;
      this.emit('release', h, { to: pose });
    }
    // middle pinch => menu
    if (pose === 'mpinch' && !h.mpressed) {
      h.mpressed = true;
      this.emit('mdown', h, this.past(h, 60));
    } else if (pose !== 'mpinch' && h.mpressed) {
      h.mpressed = false;
      this.emit('mup', h, {});
    }
    // fist => grab
    if (pose === 'fist' && !h.fist) {
      h.fist = true;
      h.grabRoll = h.roll;
      h.grabPalm = h.palmPx;
      h.grabCenter = { ...h.center };
      this.emit('fistStart', h);
    } else if (pose !== 'fist' && h.fist) {
      h.fist = false;
      this.emit('fistEnd', h);
    } else if (h.fist) {
      this.emit('fistMove', h, {
        dx: h.center.x - h.grabCenter.x,
        dy: h.center.y - h.grabCenter.y,
        dRoll: h.roll - h.grabRoll,
        depth: h.palmPx / Math.max(h.grabPalm, 1),
      });
    }

    // holds: palm (close), victory (photo), thumbsUp (confirm)
    const holdKinds = { palm: 850, victory: 950, thumbsUp: 650 };
    if (holdKinds[pose]) {
      const speed = this._speed(h);
      if (!h.hold || h.hold.kind !== pose) h.hold = { kind: pose, t0: t, done: false };
      if (pose === 'palm' && speed > 0.9) h.hold.t0 = t; // must hold still
      const p = clamp((t - h.hold.t0) / holdKinds[pose], 0, 1);
      if (!h.hold.done) {
        this.emit('hold', h, pose, p);
        if (p >= 1) {
          h.hold.done = true;
          this.emit('holdDone', h, pose);
          this.emit('hold', h, null, 0);
        }
      }
    } else if (h.hold) {
      h.hold = null;
      this.emit('hold', h, null, 0);
    }

    // swipe with open hand
    if ((pose === 'palm' || pose === 'open') && t > this.swipeCool && h.centerHist.length > 3) {
      const a = h.centerHist[0], b = h.centerHist[h.centerHist.length - 1];
      const dt = (b.t - a.t) / 1000;
      const dx = b.x - a.x, dy = b.y - a.y;
      const sw = this.view.sw;
      if (dt > 0.06 && Math.abs(dx) > sw * 0.2 && Math.abs(dx) > Math.abs(dy) * 2.2 && Math.abs(dx) / dt > sw * 1.1) {
        this.swipeCool = t + 900;
        h.centerHist.length = 0;
        if (h.hold) { h.hold = null; this.emit('hold', h, null, 0); }
        this.emit('swipe', dx > 0 ? 'right' : 'left', h);
      }
    }
  }

  /** Palm-center speed in screen-widths per second. */
  _speed(h) {
    const hs = h.centerHist;
    if (hs.length < 2) return 0;
    const a = hs[Math.max(0, hs.length - 4)], b = hs[hs.length - 1];
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0) return 0;
    return Math.hypot(b.x - a.x, b.y - a.y) / dt / this.view.sw;
  }

  /** Called when tracking stops entirely. */
  clear(t = performance.now()) {
    for (const h of this.hands.values()) this._endHand(h, t);
    this.hands.clear();
    this.primaryKey = null;
    if (this.zoom) { this.zoom = null; this.emit('zoomEnd'); }
    if (this.present) { this.present = false; this.emit('lost'); }
    this.emit('frame', { t, hands: [], primary: null });
  }
}

export const POSE_LABEL = {
  point: 'Zeigen',
  pinch: 'Tippen',
  mpinch: 'Menü',
  fist: 'Greifen',
  palm: 'Offene Hand',
  victory: 'Foto',
  thumbsUp: 'Bestätigen',
  open: 'Hand',
};
