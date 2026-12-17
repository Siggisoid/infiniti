// Timer (dial, presets, running timers) and stopwatch with laps.
import { h, clamp, fmtTime } from '../core/util.js';
import { store } from '../core/store.js';
import { input } from '../core/input.js';
import { segmented, roundBtn, btn } from '../ui/controls.js';
import { sfx } from '../ui/sfx.js';
import { timers } from './timers.js';

export const spec = { w: 500, h: 660, minW: 340, minH: 520 };

const TAU = Math.PI * 2;
const PRESETS = [
  [30, '30 s'], [60, '1 Min'], [180, '3 Min'], [300, '5 Min'],
  [600, '10 Min'], [900, '15 Min'], [1800, '30 Min'], [3600, '1 Std'],
];

// stopwatch state survives closing the window
const sw = Object.assign({ run: false, t0: 0, acc: 0, laps: [] }, store.get('stopwatch', {}) || {});
const swSave = () => store.set('stopwatch', sw);
const swNow = () => sw.acc + (sw.run ? Date.now() - sw.t0 : 0);

function fmtSw(ms) {
  const cs = Math.floor(ms / 10) % 100;
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return (hh ? hh + ':' : '') + p(mm) + ':' + p(ss) + ',' + p(cs);
}

/** Small progress ring used by running timers. */
function miniRing() {
  const C = 2 * Math.PI * 17;
  const el = h('span.tm-mini', {
    html: `<svg viewBox="0 0 44 44"><circle class="trk" cx="22" cy="22" r="17"/><circle class="arc" cx="22" cy="22" r="17" stroke-dasharray="${C.toFixed(2)}"/></svg>`,
  });
  const arc = el.querySelector('.arc');
  el.set = (f) => arc.setAttribute('stroke-dashoffset', (C * (1 - clamp(f, 0, 1))).toFixed(2));
  return el;
}

export function build(win, ctx, opts = {}) {
  let tab = opts.tab || store.get('timer.tab', 'timer');
  let draft = store.get('timer.draft', 300);
  const offs = [];

  // ---------- timer page ----------
  const R = 104;
  const C = TAU * R;
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * TAU;
    const big = i % 5 === 0;
    const r1 = big ? 118 : 121, r2 = 126;
    return `<line class="tick${big ? ' big' : ''}" x1="${(130 + Math.sin(a) * r1).toFixed(1)}" y1="${(130 - Math.cos(a) * r1).toFixed(1)}" x2="${(130 + Math.sin(a) * r2).toFixed(1)}" y2="${(130 - Math.cos(a) * r2).toFixed(1)}"/>`;
  }).join('');
  const dial = h('div.tm-dial', {
    'aria-label': 'Dauer einstellen: am Ring ziehen',
    html: `<svg viewBox="0 0 260 260">${ticks}<circle class="trk" cx="130" cy="130" r="${R}"/><circle class="arc" cx="130" cy="130" r="${R}" stroke-dasharray="${C.toFixed(2)}" transform="rotate(-90 130 130)"/><circle class="knob" r="13"/></svg>`,
  });
  const arc = dial.querySelector('.arc');
  const knob = dial.querySelector('.knob');
  const big = h('b.tm-big');
  const sub = h('small', { text: 'Am Ring ziehen' });
  dial.append(h('div.tm-center', big, sub));

  const minus = roundBtn('minus', 'Kürzer', () => adjust(-1));
  const plus = roundBtn('plus', 'Länger', () => adjust(1));
  const chips = h('div.tm-chips', ...PRESETS.map(([s, l]) => {
    const b = h('button.chip.lq', { text: l, 'data-s': String(s) });
    b.addEventListener('click', () => setDraft(s, true));
    return b;
  }));
  const start = btn('Starten', () => {
    if (draft < 1) return;
    timers.start(draft);
    sfx.play('select');
    springList();
  }, 'primary l', 'play');
  start.setAttribute('data-primary', '');
  const list = h('div.tm-list');
  const tPage = h('div.tm-page.tm-timer.scroll',
    h('div.tm-dialrow', minus, dial, plus),
    chips,
    h('div.tm-startrow', start),
    h('div.h-sec', { text: 'Laufende Timer' }),
    list,
  );

  function setDraft(s, sound = false) {
    s = clamp(Math.round(s), 0, 3 * 3600);
    if (s === draft) return;
    draft = s;
    store.set('timer.draft', draft);
    if (sound) sfx.play('tick');
    renderDraft();
  }
  function adjust(dir) {
    const step = draft < 60 || (draft === 60 && dir < 0) ? 15 : draft < 600 || (draft === 600 && dir < 0) ? 60 : 300;
    setDraft(Math.max(dir < 0 ? 0 : 15, draft + dir * step), true);
  }
  function renderDraft() {
    const f = Math.min(draft, 3600) / 3600;
    arc.setAttribute('stroke-dashoffset', (C * (1 - f)).toFixed(2));
    const a = f * TAU;
    knob.setAttribute('cx', (130 + Math.sin(a) * R).toFixed(2));
    knob.setAttribute('cy', (130 - Math.cos(a) * R).toFixed(2));
    big.textContent = fmtTime(draft);
    sub.textContent = draft >= 3600 ? (draft > 3600 ? 'Über eine Stunde' : 'Eine Stunde') : 'Am Ring ziehen';
    start.disabled = draft < 1;
    for (const c of chips.children) c.classList.toggle('on', +c.dataset.s === draft);
  }

  // drag around the dial: one turn = 60 minutes, no jump across 12 o'clock
  let dragA = null;
  const angleAt = (p) => {
    const r = dial.getBoundingClientRect();
    let a = Math.atan2(p.x - (r.left + r.width / 2), -(p.y - (r.top + r.height / 2)));
    if (a < 0) a += TAU;
    return a;
  };
  input.bind(dial, {
    surface: true,
    down: (p) => {
      dial.classList.add('drag');
      const a = angleAt(p);
      dragA = { last: a, acc: Math.min(draft, 3600) / 3600 * TAU };
      // a press on the ring jumps there (unless it is right at the knob)
      let d = a - dragA.acc;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      if (Math.abs(d) > 0.2) dragA.acc = clamp(dragA.acc + d, 0, TAU);
      apply();
    },
    move: (p) => {
      if (!dragA) return;
      const a = angleAt(p);
      let d = a - dragA.last;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      dragA.last = a;
      dragA.acc = clamp(dragA.acc + d, 0, TAU);
      apply();
    },
    up: () => {
      dial.classList.remove('drag');
      dragA = null;
    },
    cancel: () => {
      dial.classList.remove('drag');
      dragA = null;
    },
  });
  function apply() {
    const min = Math.round((dragA.acc / TAU) * 60);
    setDraft(min * 60, true);
  }

  const rows = new Map();
  function renderList() {
    const items = [...timers.list].sort((a, b) => timers.remaining(a) - timers.remaining(b));
    rows.clear();
    if (!items.length) {
      list.replaceChildren(h('div.tm-none', { text: 'Kein Timer läuft. Sag zum Beispiel „Infiniti, Timer 5 Minuten“.' }));
    } else {
      list.replaceChildren(...items.map((t) => {
        const ring = miniRing();
        const time = h('b.tm-time');
        const lbl = h('small', { text: t.label || 'Timer · ' + fmtTime(t.total) });
        const pp = roundBtn(t.paused ? 'play' : 'pause', t.paused ? 'Fortsetzen' : 'Pausieren', () => (t.paused ? timers.resume(t.id) : timers.pause(t.id)), 's');
        const x = roundBtn('close', 'Timer löschen', () => {
          timers.cancel(t.id);
          sfx.play('close');
        }, 's');
        const r = h('div.tm-row' + (t.paused ? '.paused' : ''), ring, h('div.tm-rl', time, lbl), pp, x);
        rows.set(t.id, { t, ring, time });
        return r;
      }));
    }
    tickList();
    ctx.input.invalidate();
  }
  function tickList() {
    const now = Date.now();
    for (const { t, ring, time } of rows.values()) {
      const left = timers.remaining(t, now);
      time.textContent = fmtTime(Math.ceil(left - 0.05));
      ring.set(left / t.total);
    }
  }
  function springList() {
    const first = list.firstElementChild;
    first?.animate?.([{ transform: 'scale(1.04)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.9,.25,1.2)' });
  }
  offs.push(timers.on('change', renderList), timers.on('tick', tickList));

  // ---------- stopwatch page ----------
  const swTime = h('div.sw-time');
  const swLeft = h('button.sw-btn.lap');
  const swRight = h('button.sw-btn.go');
  swRight.setAttribute('data-primary', '');
  const laps = h('div.sw-laps');
  const sPage = h('div.tm-page.tm-sw',
    swTime,
    h('div.sw-btns', swLeft, swRight),
    h('div.sw-lapwrap.scroll', laps),
  );
  swRight.addEventListener('click', () => {
    if (sw.run) {
      sw.acc = swNow();
      sw.run = false;
    } else {
      sw.t0 = Date.now();
      sw.run = true;
    }
    sfx.play('tick');
    swSave();
    renderSw();
  });
  swLeft.addEventListener('click', () => {
    if (sw.run) {
      sw.laps.unshift(swNow());
      sfx.play('tick');
    } else if (swNow() > 0) {
      sw.acc = 0;
      sw.laps = [];
      sfx.play('close');
    } else return;
    swSave();
    renderSw();
  });
  function renderSw() {
    const t = swNow();
    swRight.textContent = sw.run ? 'Stopp' : t > 0 ? 'Weiter' : 'Start';
    swRight.classList.toggle('stop', sw.run);
    swLeft.textContent = sw.run || t === 0 ? 'Runde' : 'Zurücksetzen';
    swLeft.classList.toggle('long', swLeft.textContent.length > 8);
    swLeft.disabled = !sw.run && t === 0;
    // laps: lap duration = difference between consecutive lap marks
    const marks = sw.laps;
    const durs = marks.map((m, i) => m - (marks[i + 1] || 0));
    let best = -1, worst = -1;
    if (durs.length >= 2) {
      best = durs.indexOf(Math.min(...durs));
      worst = durs.indexOf(Math.max(...durs));
    }
    const rowsSw = [];
    if (sw.run || t > 0) {
      const cur = t - (marks[0] || 0);
      rowsSw.push(h('div.sw-lap.cur', h('span', { text: 'Runde ' + (marks.length + 1) }), h('b', { text: fmtSw(cur) })));
    }
    durs.forEach((d, i) => rowsSw.push(h('div.sw-lap' + (i === best ? '.best' : i === worst ? '.worst' : ''), h('span', { text: 'Runde ' + (marks.length - i) }), h('b', { text: fmtSw(d) }))));
    laps.replaceChildren(...rowsSw);
    swFrame();
    ctx.input.invalidate();
  }
  let raf = 0;
  function swFrame() {
    cancelAnimationFrame(raf);
    const t = swNow();
    swTime.textContent = fmtSw(t);
    const cur = laps.querySelector('.cur b');
    if (cur) cur.textContent = fmtSw(t - (sw.laps[0] || 0));
    if (sw.run && tab === 'stopwatch' && !win.closed) raf = requestAnimationFrame(swFrame);
  }

  // ---------- tabs ----------
  const seg = segmented([{ value: 'timer', label: 'Timer', icon: 'timer' }, { value: 'stopwatch', label: 'Stoppuhr', icon: 'refresh' }], tab, (v) => show(v), 'Ansicht');
  const root = h('div.tm', h('div.tm-tabs', seg), tPage, sPage);
  function show(v) {
    tab = v;
    store.set('timer.tab', v);
    seg.set(v);
    tPage.hidden = v !== 'timer';
    sPage.hidden = v !== 'stopwatch';
    const page = v === 'timer' ? tPage : sPage;
    page.animate?.([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.16,1,.3,1)' });
    if (v === 'stopwatch') renderSw();
    ctx.input.invalidate();
  }

  win.spec.onReopen = (w, o) => o?.tab && show(o.tab);
  win.onClose(() => {
    cancelAnimationFrame(raf);
    offs.forEach((f) => f());
  });

  renderDraft();
  renderList();
  show(tab);
  return root;
}
