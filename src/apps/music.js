// Musik: glass pads, a beat sequencer and a theremin that is played with the hand.
import { h, clamp } from '../core/util.js';
import { store, settings } from '../core/store.js';
import { input } from '../core/input.js';
import { segmented, slider, toggle, roundBtn } from '../ui/controls.js';
import { sfx } from '../ui/sfx.js';
import { quiet } from '../core/quiet.js';
import { ic } from '../ui/icons.js';

export const spec = { w: 780, h: 620, minW: 360, minH: 480 };

// ---------- audio engine (shared, created on first use) ----------
let A = null;

function impulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function engine() {
  const ctx = sfx.ctx;
  if (!ctx) return null;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  if (A && A.ctx === ctx) return A;
  const out = ctx.createGain();
  out.gain.value = settings.get('volume') ?? 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 18;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  out.connect(comp).connect(ctx.destination);
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, 2.8, 2.6);
  const wet = ctx.createGain();
  wet.gain.value = 0.8;
  verb.connect(wet).connect(out);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  comp.connect(analyser);
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  A = { ctx, out, verb, analyser, noise };
  settings.on('change:volume', (v) => A?.out.gain.setTargetAtTime(v, A.ctx.currentTime, 0.05));
  return A;
}

/** Connect a voice to the mix with some reverb. */
function route(a, node, send = 0.3) {
  node.connect(a.out);
  if (send > 0) {
    const s = a.ctx.createGain();
    s.gain.value = send;
    node.connect(s).connect(a.verb);
  }
}

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B', 'H'];
const noteName = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const SCALES = { dur: [0, 2, 4, 7, 9], moll: [0, 3, 5, 7, 10] };

// ---------- pads ----------
function playPad(midi, kind) {
  const a = engine();
  if (!a) return;
  quiet.mark(450);
  const { ctx } = a;
  const t = ctx.currentTime + 0.004;
  const f = mtof(midi);
  const bus = ctx.createGain();
  const stops = [];
  const env = (g, peak, attack, decay) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return t + attack + decay;
  };
  let end = t + 1;
  if (kind === 'synth') {
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 6;
    filt.frequency.setValueAtTime(Math.min(9000, f * 14), t);
    filt.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), t + 0.45);
    for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(filt);
      stops.push(o);
    }
    const g = ctx.createGain();
    end = env(g, 0.16, 0.012, 1.5);
    filt.connect(g).connect(bus);
  } else if (kind === 'pluck') {
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(f * 10, t);
    filt.frequency.exponentialRampToValueAtTime(f * 1.2, t + 0.35);
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.4;
    o.connect(filt);
    o2.connect(g2).connect(filt);
    stops.push(o, o2);
    const g = ctx.createGain();
    end = env(g, 0.2, 0.003, 0.9);
    filt.connect(g).connect(bus);
  } else {
    // glass bell: a few slightly inharmonic partials with their own decays
    const parts = [[1, 0.42, 2.8], [2.01, 0.16, 1.6], [3.98, 0.07, 0.7], [5.4, 0.03, 0.35]];
    for (const [mul, amp, dec] of parts) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mul;
      const g = ctx.createGain();
      end = Math.max(end, env(g, amp, 0.004, dec));
      o.connect(g).connect(bus);
      stops.push(o);
    }
  }
  route(a, bus, kind === 'glas' ? 0.55 : 0.3);
  for (const o of stops) {
    o.start(t);
    o.stop(end + 0.05);
  }
  stops[0].onended = () => bus.disconnect();
}

// ---------- drums ----------
function noiseSrc(a) {
  const s = a.ctx.createBufferSource();
  s.buffer = a.noise;
  return s;
}
function drum(name, t) {
  const a = A || engine();
  if (!a) return;
  const { ctx } = a;
  quiet.mark(Math.max(0, (t - ctx.currentTime) * 1000) + 380);
  const g = ctx.createGain();
  route(a, g, name === 'kick' ? 0.05 : 0.15);
  const decay = (peak, d, at = t) => {
    g.gain.setValueAtTime(peak, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + d);
  };
  if (name === 'kick') {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    decay(0.95, 0.45);
    o.connect(g);
    o.start(t);
    o.stop(t + 0.5);
  } else if (name === 'snare') {
    const n = noiseSrc(a);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1300;
    n.connect(hp).connect(g);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(200, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.1);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.5, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(og).connect(g);
    decay(0.5, 0.2);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.25);
    o.start(t);
    o.stop(t + 0.15);
  } else if (name === 'hat') {
    const n = noiseSrc(a);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 10500;
    bp.Q.value = 0.7;
    n.connect(hp).connect(bp).connect(g);
    decay(0.4, 0.055);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.08);
  } else if (name === 'clap') {
    const n = noiseSrc(a);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 0.9;
    n.connect(bp).connect(g);
    g.gain.setValueAtTime(0.0001, t);
    for (const k of [0, 0.011, 0.022]) {
      g.gain.setValueAtTime(0.55, t + k);
      g.gain.exponentialRampToValueAtTime(0.08, t + k + 0.009);
    }
    g.gain.setValueAtTime(0.45, t + 0.033);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.25);
  }
}

const ROWS = [
  { id: 'kick', name: 'Bass-Drum', hue: 8 },
  { id: 'snare', name: 'Snare', hue: 35 },
  { id: 'hat', name: 'Hi-Hat', hue: 190 },
  { id: 'clap', name: 'Klatschen', hue: 280 },
];
const STEPS = 8;
const DEFAULT_PATTERN = [
  [1, 0, 0, 0, 1, 0, 1, 0],
  [0, 0, 1, 0, 0, 0, 1, 0],
  [1, 1, 1, 1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0, 0, 0, 1],
];

const seq = {
  on: false,
  step: 0,
  next: 0,
  timer: 0,
  queue: [],
  bpm: store.get('music.bpm', 100),
  pattern: (() => {
    const p = store.get('music.beat', null);
    return Array.isArray(p) && p.length === ROWS.length ? p.map((r) => Array.from({ length: STEPS }, (_, i) => (r?.[i] ? 1 : 0))) : DEFAULT_PATTERN.map((r) => [...r]);
  })(),
};
function seqSchedule() {
  const a = A;
  if (!a || !seq.on) return;
  const ahead = a.ctx.currentTime + 0.12;
  while (seq.next < ahead) {
    ROWS.forEach((r, i) => seq.pattern[i][seq.step] && drum(r.id, seq.next));
    seq.queue.push({ t: seq.next, s: seq.step });
    seq.next += 60 / seq.bpm / 2;
    seq.step = (seq.step + 1) % STEPS;
  }
}
function seqStart() {
  const a = engine();
  if (!a || seq.on) return;
  seq.on = true;
  quiet.hold('beats', true);
  seq.step = 0;
  seq.queue = [];
  seq.next = a.ctx.currentTime + 0.06;
  seqSchedule();
  seq.timer = setInterval(seqSchedule, 25);
}
function seqStop() {
  if (seq.on) quiet.mark(500); // the last scheduled hits still ring out
  seq.on = false;
  quiet.hold('beats', false);
  clearInterval(seq.timer);
  seq.queue = [];
}

// ---------- theremin ----------
const TH_LOW = 45; // A2
const TH_OCT = 4;
let th = null;
function thStart() {
  const a = engine();
  if (!a) return null;
  if (th) return th;
  quiet.hold('theremin', true);
  const { ctx } = a;
  const o = ctx.createOscillator();
  const real = new Float32Array([0, 1, 0.38, 0.16, 0.07, 0.03]);
  o.setPeriodicWave(ctx.createPeriodicWave(real, new Float32Array(real.length)));
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 5.6;
  const lfoG = ctx.createGain();
  lfoG.gain.value = 0;
  lfo.connect(lfoG).connect(o.frequency);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = 3200;
  const g = ctx.createGain();
  g.gain.value = 0;
  o.connect(filt).connect(g);
  route(a, g, 0.35);
  o.start();
  lfo.start();
  th = { o, lfo, lfoG, g, f: 220, vol: 0 };
  return th;
}
function thSet(fx, fy, snap, scale) {
  const t = thStart();
  if (!t) return null;
  const now = A.ctx.currentTime;
  let m = TH_LOW + clamp(fx, 0, 1) * TH_OCT * 12;
  if (snap) {
    const deg = SCALES[scale];
    let best = m, bd = 99;
    for (let base = 24; base <= 108; base += 12) {
      for (const d of deg) {
        const dd = Math.abs(base + d - m);
        if (dd < bd) {
          bd = dd;
          best = base + d;
        }
      }
    }
    m = best;
  }
  const f = mtof(m);
  const vol = 0.04 + (1 - clamp(fy, 0, 1)) * 0.3;
  t.o.frequency.setTargetAtTime(f, now, snap ? 0.03 : 0.012);
  t.lfoG.gain.setTargetAtTime(f * 0.006, now, 0.2);
  t.g.gain.setTargetAtTime(vol, now, 0.04);
  t.f = f;
  t.m = m;
  t.vol = vol;
  return t;
}
function thStop() {
  quiet.hold('theremin', false);
  if (!th) return;
  quiet.mark(500);
  const t = th;
  th = null;
  const now = A.ctx.currentTime;
  t.g.gain.cancelScheduledValues(now);
  t.g.gain.setTargetAtTime(0, now, 0.06);
  setTimeout(() => {
    try {
      t.o.stop();
      t.lfo.stop();
      t.g.disconnect();
    } catch {}
  }, 500);
}

// ---------- window ----------
export function build(win, ctx, opts = {}) {
  let tab = opts.tab || store.get('music.tab', 'pads');
  let kind = store.get('music.sound', 'glas');
  let scale = store.get('music.scale', 'dur');
  let snap = store.get('music.snap', true);
  let freehand = store.get('music.freehand', false);
  const offs = [];
  let raf = 0;

  // ---------- pads ----------
  const padGrid = h('div.pd-grid');
  function renderPads() {
    const deg = SCALES[scale];
    const pads = [];
    // DOM order is top-left to bottom-right; the lowest note sits bottom-left
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const idx = (3 - r) * 4 + c;
        const midi = 48 + Math.floor(idx / 5) * 12 + deg[idx % 5];
        const b = h('button.pd', { 'data-m': String(midi), 'aria-label': noteName(midi), style: { '--h': String(200 + idx * 11) } }, h('small', { text: noteName(midi) }));
        b.addEventListener('click', (e) => e.detail === 0 && hit(b));
        pads.push(b);
      }
    }
    padGrid.replaceChildren(...pads);
  }
  function hit(b) {
    if (!b) return;
    playPad(+b.dataset.m, kind);
    b.classList.remove('hit');
    void b.offsetWidth;
    b.classList.add('hit');
    clearTimeout(b._t);
    b._t = setTimeout(() => b.classList.remove('hit'), 420);
  }
  const lastPad = new Map(); // finger (or hand) -> the pad under it, so sliding plays each new pad once
  const padAt = (p, first) => {
    let el = first && p.src === 'hand' ? input.hand.target : null;
    if (!el || !padGrid.contains(el)) el = document.elementFromPoint(p.x, p.y);
    return el?.closest?.('.pd') || null;
  };
  input.bind(padGrid, {
    multi: true, // several fingers at once: chords on a touch screen
    down: (p) => {
      const b = padAt(p, true);
      lastPad.set(p.id, b);
      hit(b);
    },
    move: (p) => {
      const b = padAt(p, false);
      if (b && b !== lastPad.get(p.id)) {
        lastPad.set(p.id, b);
        hit(b);
      }
    },
    up: (p) => lastPad.delete(p.id),
    cancel: (info) => (info?.id != null ? lastPad.delete(info.id) : lastPad.clear()),
  });
  const soundSeg = segmented([{ value: 'glas', label: 'Glas' }, { value: 'synth', label: 'Synth' }, { value: 'pluck', label: 'Zupfen' }], kind, (v) => {
    kind = v;
    store.set('music.sound', v);
    hit(padGrid.children[9]);
  }, 'Klang');
  const scaleSeg = segmented([{ value: 'dur', label: 'Dur' }, { value: 'moll', label: 'Moll' }], scale, (v) => {
    scale = v;
    store.set('music.scale', v);
    renderPads();
    ctx.input.invalidate();
  }, 'Tonleiter');
  const pPads = h('div.mu-page.mu-pads', h('div.mu-bar', soundSeg, scaleSeg), padGrid);

  // ---------- beats ----------
  const cells = [];
  const grid = h('div.bt-grid');
  ROWS.forEach((r, ri) => {
    const lab = h('div.bt-lab', { style: { '--h': String(r.hue) } }, h('i'), h('span', { text: r.name }));
    lab.addEventListener('click', (e) => e.detail === 0 && drum(r.id, (A || engine())?.ctx.currentTime || 0));
    lab.setAttribute('data-t', '');
    grid.append(lab);
    cells[ri] = [];
    for (let s = 0; s < STEPS; s++) {
      const c = h('button.bt-c' + (s % 2 ? '' : '.down'), { 'aria-label': `${r.name}, Schritt ${s + 1}`, 'aria-pressed': String(!!seq.pattern[ri][s]), style: { '--h': String(r.hue) } });
      c.dataset.r = ri;
      c.dataset.s = s;
      c.addEventListener('click', (e) => e.detail === 0 && setCell(c, !seq.pattern[ri][s]));
      cells[ri][s] = c;
      grid.append(c);
    }
  });
  function setCell(c, v) {
    const ri = +c.dataset.r, s = +c.dataset.s;
    if (!!seq.pattern[ri][s] === v) return;
    seq.pattern[ri][s] = v ? 1 : 0;
    c.setAttribute('aria-pressed', String(v));
    store.set('music.beat', seq.pattern);
    if (v && !seq.on) drum(ROWS[ri].id, (A || engine())?.ctx.currentTime || 0);
    else sfx.play('tick');
  }
  let paint = null;
  const cellAt = (p, first) => {
    let el = first && p.src === 'hand' ? input.hand.target : null;
    if (!el || !grid.contains(el)) el = document.elementFromPoint(p.x, p.y);
    return el?.closest?.('.bt-c') || null;
  };
  input.bind(grid, {
    down: (p) => {
      const c = cellAt(p, true);
      if (!c) {
        const lab = (p.src === 'hand' ? input.hand.target : document.elementFromPoint(p.x, p.y))?.closest?.('.bt-lab');
        lab?.click();
        return;
      }
      paint = { v: !seq.pattern[+c.dataset.r][+c.dataset.s], last: c };
      setCell(c, paint.v);
    },
    move: (p) => {
      if (!paint) return;
      const c = cellAt(p, false);
      if (c && c !== paint.last) {
        paint.last = c;
        setCell(c, paint.v);
      }
    },
    up: () => (paint = null),
    cancel: () => (paint = null),
  });
  const playBtn = roundBtn('play', 'Abspielen', () => {
    if (seq.on) seqStop();
    else seqStart();
    renderTransport();
  });
  playBtn.setAttribute('data-primary', '');
  const bpmLbl = h('b.bt-bpm');
  const bpm = slider({
    value: seq.bpm, min: 60, max: 160, step: 1, label: 'Tempo',
    format: (v) => v + ' Schläge pro Minute',
    onInput: (v) => {
      seq.bpm = v;
      bpmLbl.textContent = v + ' BPM';
    },
    onChange: (v) => store.set('music.bpm', v),
  });
  bpmLbl.textContent = seq.bpm + ' BPM';
  const clearBtn = roundBtn('trash', 'Muster leeren', () => {
    seq.pattern = seq.pattern.map((r) => r.map(() => 0));
    store.set('music.beat', seq.pattern);
    cells.forEach((r) => r.forEach((c) => c.setAttribute('aria-pressed', 'false')));
    sfx.play('close');
  }, 's');
  const resetBtn = roundBtn('refresh', 'Standard-Beat', () => {
    seq.pattern = DEFAULT_PATTERN.map((r) => [...r]);
    store.set('music.beat', seq.pattern);
    cells.forEach((r, ri) => r.forEach((c, s) => c.setAttribute('aria-pressed', String(!!seq.pattern[ri][s]))));
    sfx.play('pop');
  }, 's');
  function renderTransport() {
    playBtn.innerHTML = seq.on ? ic.stop : ic.play;
    playBtn.setAttribute('aria-label', seq.on ? 'Stoppen' : 'Abspielen');
    playBtn.classList.toggle('on', seq.on);
    playBtn.classList.toggle('accent', seq.on);
    if (seq.on) loop();
    else for (const r of cells) for (const c of r) c.classList.remove('now');
  }
  const pBeats = h('div.mu-page.mu-beats', h('div.mu-bar', playBtn, h('div.bt-tempo', bpmLbl, bpm), resetBtn, clearBtn), grid);

  // ---------- theremin ----------
  const thCanvas = h('canvas.th-cv');
  const thArea = h('div.th-area', thCanvas, h('div.th-help', { text: 'Tippen und halten, dann bewegen: links tief, rechts hoch, oben laut' }));
  let thPtr = null; // {x, y} relative 0..1 while playing
  let thBy = null; // 'press' | 'hand'
  const rel = (p) => {
    const r = thArea.getBoundingClientRect();
    return { x: (p.x - r.left) / r.width, y: (p.y - r.top) / r.height };
  };
  function thPlay(p, by) {
    thPtr = rel(p);
    thBy = by;
    thSet(thPtr.x, thPtr.y, snap, scale);
    thArea.classList.add('playing');
    loop();
  }
  function thRelease() {
    const was = !!thBy;
    thPtr = null;
    thBy = null;
    thStop();
    thArea.classList.remove('playing');
    if (was) requestAnimationFrame(() => tab === 'theremin' && !win.closed && drawTheremin());
  }
  input.bind(thArea, {
    surface: true,
    down: (p) => thPlay(p, 'press'),
    move: (p) => thBy === 'press' && thPlay(p, 'press'),
    up: () => thBy === 'press' && thRelease(),
    cancel: () => thBy === 'press' && thRelease(),
  });
  // "Freihand": the visible hand plays without pinching, as long as nothing covers the area
  const uncovered = (p) => {
    const top = document.elementFromPoint(p.x, p.y);
    return !!top && thArea.contains(top);
  };
  offs.push(input.on('handFrame', (f) => {
    if (!freehand || tab !== 'theremin' || win.closed || thBy === 'press') return;
    const p = f.primary?.cursor;
    const r = thArea.getBoundingClientRect();
    const inside = p && !input.grab && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom && uncovered(p);
    if (inside) thPlay(p, 'hand');
    else if (thBy === 'hand') thRelease();
  }));
  const snapTg = toggle({ checked: snap, label: 'Auf Töne einrasten', onChange: (v) => { snap = v; store.set('music.snap', v); } });
  const freeTg = toggle({ checked: freehand, label: 'Freihand', onChange: (v) => {
    freehand = v;
    store.set('music.freehand', v);
    thArea.querySelector('.th-help').textContent = v ? 'Hand über die Fläche halten: links tief, rechts hoch, oben laut' : 'Tippen und halten, dann bewegen: links tief, rechts hoch, oben laut';
    if (!v && thBy === 'hand') thRelease();
  } });
  const pTheremin = h('div.mu-page.mu-th',
    h('div.mu-bar', h('label.mu-opt', snapTg, h('span', { text: 'Einrasten' })), h('label.mu-opt', freeTg, h('span', { text: 'Freihand (ohne Tippen)' }))),
    thArea,
  );
  if (freehand) thArea.querySelector('.th-help').textContent = 'Hand über die Fläche halten: links tief, rechts hoch, oben laut';

  // theremin + beat visuals
  let wave = null;
  function drawTheremin() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = thArea.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (thCanvas.width !== W || thCanvas.height !== H) {
      thCanvas.width = W;
      thCanvas.height = H;
    }
    const g = thCanvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = r.width, hh = r.height;
    g.clearRect(0, 0, w, hh);
    // note guides
    const deg = SCALES[scale];
    g.font = '600 11px -apple-system, system-ui, sans-serif';
    g.textAlign = 'center';
    for (let m = TH_LOW; m <= TH_LOW + TH_OCT * 12; m++) {
      const pc = ((m % 12) + 12) % 12;
      const inScale = deg.includes(pc);
      if (!inScale) continue;
      const x = ((m - TH_LOW) / (TH_OCT * 12)) * w;
      const root = pc === 0;
      g.strokeStyle = root ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)';
      g.lineWidth = root ? 1.5 : 1;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, hh);
      g.stroke();
      if (root || w > 520) {
        g.fillStyle = root ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.3)';
        g.fillText(noteName(m), clamp(x, 14, w - 14), hh - 10);
      }
    }
    // waveform
    if (A && (th || seq.on)) {
      if (!wave || wave.length !== A.analyser.fftSize) wave = new Float32Array(A.analyser.fftSize);
      A.analyser.getFloatTimeDomainData(wave);
      g.lineWidth = 2;
      g.strokeStyle = th ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.25)';
      g.beginPath();
      const n = 512;
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w;
        const y = hh / 2 + wave[i] * hh * 0.9;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
    // the playing point
    if (thPtr && th) {
      const x = thPtr.x * w, y = thPtr.y * hh;
      const rad = 26 + th.vol * 120;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(255,255,255,0.95)');
      grd.addColorStop(0.2, 'rgba(226,226,232,0.55)');
      grd.addColorStop(1, 'rgba(160,160,168,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, rad, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff';
      g.font = '650 15px -apple-system, system-ui, sans-serif';
      g.fillText(noteName(Math.round(th.m)), x, y - rad * 0.45 - 6);
    }
  }
  function drawSteps() {
    if (!A) return;
    const now = A.ctx.currentTime;
    let cur = null;
    while (seq.queue.length && seq.queue[0].t <= now) cur = seq.queue.shift();
    if (cur) {
      for (const r of cells) r.forEach((c, s) => c.classList.toggle('now', s === cur.s));
    }
  }
  function loop() {
    cancelAnimationFrame(raf);
    if (win.closed) return;
    if (tab === 'theremin') drawTheremin();
    if (seq.on) drawSteps();
    if (seq.on || (tab === 'theremin' && th)) raf = requestAnimationFrame(loop);
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => tab === 'theremin' && !win.closed && drawTheremin()) : null;
  ro?.observe(thArea);

  // ---------- tabs ----------
  const seg = segmented([
    { value: 'pads', label: 'Pads', icon: 'grid' },
    { value: 'beats', label: 'Beats', icon: 'drum' },
    { value: 'theremin', label: 'Theremin', icon: 'wave' },
  ], tab, (v) => show(v), 'Instrument');
  const root = h('div.mu', h('div.mu-tabs', seg), pPads, pBeats, pTheremin);
  function show(v) {
    if (tab === 'theremin' && v !== 'theremin') thRelease();
    tab = v;
    store.set('music.tab', v);
    seg.set(v);
    pPads.hidden = v !== 'pads';
    pBeats.hidden = v !== 'beats';
    pTheremin.hidden = v !== 'theremin';
    const page = { pads: pPads, beats: pBeats, theremin: pTheremin }[v];
    page.animate?.([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.16,1,.3,1)' });
    engine();
    loop();
    ctx.input.invalidate();
  }

  win.spec.onReopen = (w, o) => o?.tab && show(o.tab);
  win.onClose(() => {
    cancelAnimationFrame(raf);
    ro?.disconnect();
    seqStop();
    thRelease();
    offs.forEach((f) => f());
  });

  renderPads();
  renderTransport();
  show(tab);
  return root;
}
