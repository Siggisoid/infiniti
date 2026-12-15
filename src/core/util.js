// Small shared helpers used everywhere.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => performance.now();

let uidN = 0;
export const uid = (p = 'i') => `${p}${Date.now().toString(36)}${(uidN++).toString(36)}`;

/** Escape text for use inside HTML strings. */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Create an element: h('div.cls#id', {attr}, children...) */
export function h(tag, attrs, ...kids) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || 'div');
  (m[2] || '').replace(/([.#])([\w-]+)/g, (_, t, v) => {
    if (t === '.') el.classList.add(v);
    else el.id = v;
  });
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    kids.unshift(attrs);
    attrs = null;
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') {
        // custom properties (--x) only take effect through setProperty, not by assignment
        for (const [p, val] of Object.entries(v)) {
          if (val == null) continue;
          if (p.startsWith('--')) el.style.setProperty(p, String(val));
          else el.style[p] = val;
        }
      }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

/** Tiny event emitter. */
export class Emitter {
  constructor() { this._h = new Map(); }
  on(ev, fn) {
    if (!this._h.has(ev)) this._h.set(ev, new Set());
    this._h.get(ev).add(fn);
    return () => this.off(ev, fn);
  }
  off(ev, fn) { this._h.get(ev)?.delete(fn); }
  emit(ev, ...a) {
    for (const fn of [...(this._h.get(ev) || [])]) {
      try { fn(...a); } catch (e) { console.error('[emit]', ev, e); }
    }
  }
}

export const bus = new Emitter();

/** Build a CSS linear() easing that approximates a damped spring. */
export function springEasing(stiffness = 170, damping = 18, mass = 1, steps = 48) {
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const pos = (t) => {
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  };
  // find settle time
  let T = 0.1;
  while (T < 4) {
    let settled = true;
    for (let t = T; t < T + 0.25; t += 0.02) if (Math.abs(pos(t) - 1) > 0.002) settled = false;
    if (settled) break;
    T += 0.05;
  }
  const pts = [];
  for (let i = 0; i <= steps; i++) pts.push(+pos((i / steps) * T).toFixed(4));
  pts[pts.length - 1] = 1;
  return { easing: `linear(${pts.join(',')})`, duration: Math.round(T * 1000) };
}

/** Animate an element in or out with a CSS class based animation. */
export function animateIn(el, cls = 'a-in') {
  el.classList.remove('a-out');
  el.classList.add(cls);
  const done = () => el.classList.remove(cls);
  el.addEventListener('animationend', done, { once: true });
  setTimeout(done, 900);
}

export function animateOut(el, cls = 'a-out', remove = true) {
  return new Promise((res) => {
    if (!el || !el.isConnected) return res();
    el.classList.add(cls);
    let finished = false;
    const fin = () => {
      if (finished) return;
      finished = true;
      if (remove) el.remove();
      else el.classList.remove(cls);
      res();
    };
    el.addEventListener('animationend', fin, { once: true });
    setTimeout(fin, 650);
  });
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

/** Normalize German text for fuzzy matching. */
export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
