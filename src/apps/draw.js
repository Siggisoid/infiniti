// Zeichnen: paint glowing strokes into the air over the camera picture.
// Pinch (or mouse/touch/pen) draws, a fist moves the whole drawing, two hands scale it.
import { h, clamp, debounce, uid } from '../core/util.js';
import { kv, store, settings, photos } from '../core/store.js';
import { input } from '../core/input.js';
import { coarsePointer } from '../core/platform.js';
import { camera } from '../core/camera.js';
import { ic } from '../ui/icons.js';
import { roundBtn } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { sfx } from '../ui/sfx.js';
import { springAnimate } from '../ui/anim.js';
import { addCaptureLayer, capturePhoto, shots } from './capture.js';

export const spec = { kind: 'immersive' };

const COLORS = ['#ffffff', '#64d2ff', '#0a84ff', '#bf5af2', '#ff375f', '#ff9f0a', '#ffd60a', '#30d158'];
const SIZES = [{ v: 4, label: 'Fein' }, { v: 9, label: 'Mittel' }, { v: 18, label: 'Breit' }];
const MAX_STROKES = 600;

/** The open drawing, for the grab and zoom providers in main.js. */
export let active = null;

export function build(win, ctx) {
  let strokes = []; // {c: color, w: width, t: 'pen'|'marker'|'erase', p: [x,y,x,y,...]} in screen px
  let redo = [];
  let color = store.get('draw.color', '#64d2ff');
  let size = store.get('draw.size', 9);
  let tool = store.get('draw.tool', 'pen');
  let cur = null; // stroke being drawn
  let view = { x: 0, y: 0, s: 1 }; // temporary transform while grabbing or zooming
  const dpr = () => Math.min(devicePixelRatio || 1, 2);

  const base = h('canvas.dr-cv');
  const live = h('canvas.dr-cv.live');
  const surface = h('div.dr-surface', base, live);
  // on a touch screen without a hand in view, explain the fingers instead
  const fingers = coarsePointer && !input.handActive;
  const hint = h('div.dr-hint.glass', {
    html: fingers
      ? `${ic.touch}<span><b>Ein Finger</b> malt · <b>zwei Finger</b> zoomen und verschieben alles</span>`
      : `${ic.hand}<span><b>Daumen + Zeigefinger</b> zusammen = malen · <b>Faust</b> = alles verschieben</span>`,
  });

  // ---------- toolbar ----------
  const swatches = COLORS.map((c) => {
    const b = h('button.dr-sw', { 'aria-label': 'Farbe ' + c, style: { '--c': c } });
    b.addEventListener('click', () => setColor(c));
    return b;
  });
  const sizeBtns = SIZES.map((s) => {
    const b = h('button.dr-size', { 'aria-label': 'Strich ' + s.label, title: s.label }, h('i', { style: { width: s.v + 4 + 'px', height: s.v + 4 + 'px' } }));
    b.addEventListener('click', () => {
      size = s.v;
      store.set('draw.size', size);
      renderBar();
      sfx.play('tick');
    });
    b.dataset.v = s.v;
    return b;
  });
  const toolBtn = (id, icon, label) => {
    const b = roundBtn(icon, label, () => {
      tool = id;
      store.set('draw.tool', id);
      renderBar();
    }, 's');
    b.dataset.tool = id;
    return b;
  };
  const tools = [toolBtn('pen', 'brush', 'Neon-Pinsel'), toolBtn('marker', 'type', 'Marker'), toolBtn('erase', 'eraser', 'Radierer')];
  const undoBtn = roundBtn('undo', 'Rückgängig', () => undo(), 's');
  const redoBtn = roundBtn('redo', 'Wiederholen', () => redoIt(), 's');
  const clearBtn = roundBtn('trash', 'Alles löschen', () => clearAll(), 's');
  const saveBtn = roundBtn('save', 'In Fotos sichern', () => save(), 's');
  const closeBtn = roundBtn('close', 'Zeichnen beenden', () => win.close(), 's');
  const menuBtn = roundBtn('grid', 'Menü öffnen', () => {
    const r = menuBtn.getBoundingClientRect();
    ctx.openMenu?.(r.left + r.width / 2, r.top - 20);
  }, 's');
  const bar = h('div.dr-bar.glass',
    h('div.dr-group', ...swatches),
    h('i.dr-sep'),
    h('div.dr-group', ...sizeBtns),
    h('i.dr-sep'),
    h('div.dr-group', ...tools),
    h('i.dr-sep'),
    h('div.dr-group', undoBtn, redoBtn, clearBtn, saveBtn),
    h('i.dr-sep'),
    menuBtn,
    closeBtn,
  );
  const root = h('div.dr', surface, hint, bar);

  function setColor(c) {
    color = c;
    store.set('draw.color', c);
    if (tool === 'erase') tool = 'pen';
    renderBar();
    sfx.play('tick');
  }
  function renderBar() {
    swatches.forEach((b, i) => b.classList.toggle('on', COLORS[i] === color && tool !== 'erase'));
    sizeBtns.forEach((b) => b.classList.toggle('on', +b.dataset.v === size));
    tools.forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    undoBtn.disabled = !strokes.length;
    redoBtn.disabled = !redo.length;
    clearBtn.disabled = !strokes.length;
    saveBtn.disabled = !strokes.length;
    root.style.setProperty('--ink', tool === 'erase' ? '#ffffff' : color);
  }

  // ---------- rendering ----------
  function size2(c) {
    const d = dpr();
    const W = Math.round(innerWidth * d), H = Math.round(innerHeight * d);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    return g;
  }
  function path(g, p) {
    g.beginPath();
    if (p.length <= 2) {
      g.moveTo(p[0], p[1]);
      g.lineTo(p[0] + 0.01, p[1]);
      return;
    }
    g.moveTo(p[0], p[1]);
    // quadratic curves through the midpoints: smooth lines from jittery input
    for (let i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
      g.quadraticCurveTo(p[i], p[i + 1], mx, my);
    }
    g.lineTo(p[p.length - 2], p[p.length - 1]);
  }
  function paint(g, s) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (s.t === 'erase') {
      g.globalCompositeOperation = 'destination-out';
      g.strokeStyle = '#000';
      g.lineWidth = s.w * 2.6;
      path(g, s.p);
      g.stroke();
      g.globalCompositeOperation = 'source-over';
      return;
    }
    if (s.t === 'marker') {
      g.globalAlpha = 0.9;
      g.strokeStyle = s.c;
      g.lineWidth = s.w * 1.6;
      path(g, s.p);
      g.stroke();
      g.globalAlpha = 1;
      return;
    }
    // neon: wide soft glow, colored body, bright core
    g.save();
    g.shadowColor = s.c;
    g.shadowBlur = s.w * 2.4;
    g.strokeStyle = s.c;
    g.globalAlpha = 0.55;
    g.lineWidth = s.w * 1.9;
    path(g, s.p);
    g.stroke();
    g.restore();
    g.strokeStyle = s.c;
    g.lineWidth = s.w;
    path(g, s.p);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = Math.max(1.2, s.w * 0.36);
    path(g, s.p);
    g.stroke();
  }
  function renderBase() {
    const g = size2(base);
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const s of strokes) paint(g, s);
  }
  function renderLive() {
    const g = size2(live);
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (cur) paint(g, cur);
  }
  function applyView() {
    const t = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    surface.style.transform = view.x || view.y || view.s !== 1 ? t : '';
  }
  /** Bake the temporary view transform into the stroke coordinates. */
  function commitView() {
    if (!view.x && !view.y && view.s === 1) return;
    const cx = innerWidth / 2, cy = innerHeight / 2;
    for (const s of strokes) {
      for (let i = 0; i < s.p.length; i += 2) {
        s.p[i] = +(cx + (s.p[i] - cx) * view.s + view.x).toFixed(1);
        s.p[i + 1] = +(cy + (s.p[i + 1] - cy) * view.s + view.y).toFixed(1);
      }
      s.w = +(s.w * view.s).toFixed(2);
    }
    view = { x: 0, y: 0, s: 1 };
    applyView();
    renderBase();
    persist();
  }

  const persist = debounce(() => kv.set('draw.strokes', strokes), 500);

  // ---------- input ----------
  let lastPt = null;
  input.bind(surface, {
    surface: true,
    down: (p) => {
      redo = [];
      cur = { c: color, w: size, t: tool, p: [+p.x.toFixed(1), +p.y.toFixed(1)] };
      lastPt = p;
      fadeHint();
      renderLive();
      root.classList.add('drawing');
    },
    move: (p) => {
      if (!cur) return;
      // skip tiny moves: fewer points, smoother curves
      if (lastPt && Math.hypot(p.x - lastPt.x, p.y - lastPt.y) < 1.8) return;
      lastPt = p;
      cur.p.push(+p.x.toFixed(1), +p.y.toFixed(1));
      renderLive();
    },
    up: () => finish(),
    cancel: (info) => {
      if (!info?.pinch) return finish();
      // the first finger of a two-finger pinch: its few points are no stroke
      root.classList.remove('drawing');
      cur = null;
      renderLive();
    },
  });
  function finish() {
    root.classList.remove('drawing');
    if (!cur) return;
    const s = cur;
    cur = null;
    renderLive();
    strokes.push(s);
    if (strokes.length > MAX_STROKES) strokes.splice(0, strokes.length - MAX_STROKES);
    paint(size2(base), s);
    renderBar();
    persist();
  }
  function undo() {
    if (!strokes.length) return;
    redo.push(strokes.pop());
    renderBase();
    renderBar();
    persist();
    sfx.play('tick');
  }
  function redoIt() {
    if (!redo.length) return;
    strokes.push(redo.pop());
    renderBase();
    renderBar();
    persist();
    sfx.play('tick');
  }
  function clearAll() {
    if (!strokes.length) return;
    const old = strokes;
    strokes = [];
    redo = [];
    const anim = base.animate?.([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(12px)' }], { duration: 320, easing: 'ease-in' });
    const fin = () => {
      renderBase();
      base.style.opacity = '';
    };
    if (anim) anim.onfinish = fin;
    else fin();
    renderBar();
    persist();
    sfx.play('close');
    toast('Zeichnung gelöscht', { icon: 'trash', ms: 5000, action: { label: 'Rückgängig', fn: () => { strokes = old; renderBase(); renderBar(); persist(); } } });
  }
  async function save() {
    if (!strokes.length) return;
    if (camera.active) {
      await capturePhoto();
      return;
    }
    // without camera: the drawing on black
    const d = Math.min(2, Math.max(1, devicePixelRatio || 1));
    const c = document.createElement('canvas');
    c.width = Math.round(innerWidth * d);
    c.height = Math.round(innerHeight * d);
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(base, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) return;
    const p = { id: uid('p'), t: Date.now(), blob, w: c.width, h: c.height };
    await photos.put(p);
    shots.emit('new', p);
    sfx.play('shutter', true);
    toast('Zeichnung in Fotos gesichert', { icon: 'image' });
  }

  let hintFaded = false;
  function fadeHint() {
    if (hintFaded) return;
    hintFaded = true;
    hint.classList.add('gone');
  }
  const hintT = setTimeout(fadeHint, 9000);

  // ---------- grab (fist) and two-hand zoom ----------
  const api = {
    grab() {
      if (!strokes.length) return null;
      fadeHint();
      surface.classList.add('lift');
      sfx.play('grab');
      return {
        move: (d) => {
          const g = settings.get('reach') || 1.35;
          view.x = d.dx * g;
          view.y = d.dy * g;
          view.s = clamp(1 + (d.depth - 1) * 0.9, 0.4, 2.5);
          applyView();
        },
        end: () => {
          surface.classList.remove('lift');
          commitView();
          sfx.play('drop');
        },
      };
    },
    zoom() {
      if (!strokes.length) return null;
      return {
        start: () => surface.classList.add('lift'),
        move: (z) => {
          view.s = clamp(z.scale, 0.3, 3);
          // what lay between the hands (or fingers) stays between them
          const cx = innerWidth / 2, cy = innerHeight / 2;
          const c = z.center || { x: cx + z.dx, y: cy + z.dy };
          view.x = c.x - cx - (c.x - z.dx - cx) * view.s;
          view.y = c.y - cy - (c.y - z.dy - cy) * view.s;
          applyView();
        },
        end: () => {
          surface.classList.remove('lift');
          commitView();
        },
      };
    },
    clear: () => clearAll(),
    get count() {
      return strokes.length;
    },
  };
  active = api;
  win.api = api;

  const offLayer = addCaptureLayer((g, sw, sh) => {
    if (strokes.length) g.drawImage(base, 0, 0, sw, sh);
  });
  const onResize = debounce(() => {
    renderBase();
    renderLive();
  }, 120);
  addEventListener('resize', onResize);

  win.onClose(() => {
    clearTimeout(hintT);
    finish();
    commitView();
    offLayer();
    removeEventListener('resize', onResize);
    if (active === api) active = null;
  });

  kv.get('draw.strokes', []).then((saved) => {
    if (win.closed) return;
    if (Array.isArray(saved) && saved.length && !strokes.length) {
      strokes = saved.filter((s) => s && Array.isArray(s.p) && s.p.length >= 2);
      renderBase();
      renderBar();
      springAnimate(base, [{ opacity: 0, transform: 'scale(1.04)' }, { opacity: 1, transform: 'none' }], { stiffness: 160, damping: 22 });
    }
  });

  requestAnimationFrame(() => {
    renderBase();
    renderLive();
  });
  renderBar();
  return root;
}
