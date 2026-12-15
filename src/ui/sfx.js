// Subtle synthesized interface sounds (Web Audio). Needs one user activation to unlock.
import { settings } from '../core/store.js';
import { quiet } from '../core/quiet.js';

let ctx = null;
let master = null;

function ac() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

function tone(freq, dur, { type = 'sine', vol = 0.15, attack = 0.004, slide = 0, delay = 0 } = {}) {
  const c = ac();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, { vol = 0.1, freq = 3000, q = 0.8, delay = 0 } = {}) {
  const c = ac();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.value = vol;
  s.connect(f).connect(g).connect(master);
  s.start(t);
}

// how long each sound is audible (ms): clap detection ignores the microphone meanwhile
const LENGTH = { tick: 120, pop: 220, grab: 260, drop: 260, open: 420, close: 380, select: 420, shutter: 380, done: 480, error: 520, sleep: 720, wake: 1150 };

const SOUNDS = {
  tick: () => tone(2400, 0.03, { type: 'triangle', vol: 0.035 }),
  open: () => { noise(0.22, { vol: 0.06, freq: 1800, q: 0.6 }); tone(520, 0.18, { vol: 0.05, slide: 1.6 }); },
  close: () => { noise(0.18, { vol: 0.05, freq: 1200, q: 0.6 }); tone(700, 0.16, { vol: 0.04, slide: 0.6 }); },
  select: () => { tone(880, 0.12, { vol: 0.07 }); tone(1320, 0.18, { vol: 0.06, delay: 0.06 }); },
  pop: () => tone(660, 0.09, { type: 'triangle', vol: 0.07, slide: 1.8 }),
  done: () => { tone(660, 0.14, { vol: 0.07 }); tone(990, 0.22, { vol: 0.07, delay: 0.09 }); },
  error: () => { tone(300, 0.16, { type: 'triangle', vol: 0.07 }); tone(220, 0.22, { type: 'triangle', vol: 0.07, delay: 0.12 }); },
  wake: () => { tone(523, 0.5, { vol: 0.06, attack: 0.03 }); tone(784, 0.6, { vol: 0.05, attack: 0.04, delay: 0.08 }); tone(1046, 0.8, { vol: 0.04, attack: 0.05, delay: 0.16 }); },
  sleep: () => { tone(784, 0.4, { vol: 0.04, attack: 0.03 }); tone(523, 0.5, { vol: 0.04, attack: 0.04, delay: 0.1 }); },
  shutter: () => { noise(0.07, { vol: 0.22, freq: 4000, q: 0.5 }); noise(0.09, { vol: 0.18, freq: 2500, q: 0.5, delay: 0.08 }); },
  grab: () => tone(240, 0.12, { type: 'sine', vol: 0.08, slide: 1.4 }),
  drop: () => tone(330, 0.12, { type: 'sine', vol: 0.06, slide: 0.7 }),
};

export const sfx = {
  /** Call inside a real user gesture: unlocks audio for the session. */
  unlock() {
    const c = ac();
    if (c && c.state !== 'running') c.resume().catch(() => {});
    return c;
  },
  get unlocked() {
    return !!ctx && ctx.state === 'running';
  },
  get ctx() {
    return ac();
  },
  play(name, force = false) {
    if (!force && !settings.get('sounds')) return;
    if (!SOUNDS[name]) return;
    if (ctx?.state === 'running') quiet.mark(LENGTH[name] ?? 400);
    try {
      SOUNDS[name]();
    } catch {}
  },
};
