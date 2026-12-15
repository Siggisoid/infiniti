// Double-clap detector tests on synthetic sounds. Run: node tests/clap.test.mjs
// The browser's signal chain is emulated as clap.js builds it: a BiquadFilter highpass (1.6 kHz, Q in
// dB as the Web Audio spec defines it) next to the full-band signal, both read as the latest 8192
// samples by irregular timer ticks and handed to the same ClapStream the app uses.
import { ClapStream, features, spectrumDb, FRAME } from '../src/assistant/clapcore.js';

const SR = 48000;
const BUF = 8192;

// ---------------------------------------------------------------- signal chain
function highpass(x, f0 = 1600, QdB = 0.7) {
  const w0 = (2 * Math.PI * f0) / SR, cw = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.pow(10, QdB / 20));
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Feed a signal through the detector as the browser does; returns the outputs with their times (ms). */
function detect(x, { pausedAt = null, sens = 0.55, jank = false } = {}) {
  const hp = highpass(x);
  const cs = new ClapStream({ sampleRate: SR });
  const out = [];
  let seed = 11;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let total = Math.floor(0.3 * SR); total <= x.length; ) {
    const t = (total / SR) * 1000;
    const paused = !!pausedAt && t >= pausedAt[0] && t < pausedAt[1];
    const from = Math.max(0, total - BUF);
    for (const o of cs.process(hp.subarray(from, total), x.subarray(from, total), total, { sens, paused })) out.push({ t: Math.round(t), r: o });
    // timer ticks every 12–32 ms; with jank, now and then 90–160 ms late (a busy main thread)
    total += Math.round(SR * (jank && r() < 0.2 ? 0.09 + r() * 0.07 : 0.012 + r() * 0.02));
  }
  return out;
}

// ---------------------------------------------------------------- sounds
let rs = 12345;
const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647) * 2 - 1;
const len = (s) => Math.floor(s * SR);

/** Quiet room: pink-ish noise and a little mains hum. */
function room(seconds, level = 0.0015) {
  const x = new Float32Array(len(seconds));
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = rnd();
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25 * level + Math.sin((2 * Math.PI * 50 * i) / SR) * level * 0.4;
  }
  return x;
}

/** Resonant band-pass (RBJ) for shaping noise bursts. */
function bandpass(x, f0, Q) {
  const w0 = (2 * Math.PI * f0) / SR, alpha = Math.sin(w0) / (2 * Q), cw = Math.cos(w0), a0 = 1 + alpha;
  const b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** A hand clap: a noise burst (resonance of the hands around 1.5 kHz plus broadband air), a fast decay and a short room tail. */
function clapSound(f0 = 1500) {
  const n = len(0.25);
  const w = Float32Array.from({ length: n }, rnd);
  const body = bandpass(w, f0, 0.9);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.0006) * (Math.exp(-t / 0.007) + 0.05 * Math.exp(-t / 0.05));
    x[i] = (body[i] * 2.2 + w[i] * 0.45) * env;
  }
  return x;
}
/** A mouse click: very short and bright. */
function clickSound() {
  const n = len(0.04);
  const w = highpass(Float32Array.from({ length: n }, rnd), 5000, 0);
  return w.map((v, i) => v * Math.exp(-i / SR / 0.0015));
}
/** A knock on a wooden desk: a damped low resonance and a small contact click. */
function knockSound() {
  const n = len(0.2);
  return Float32Array.from({ length: n }, (_, i) => {
    const t = i / SR;
    return Math.sin(2 * Math.PI * 240 * t) * Math.exp(-t / 0.03) + Math.sin(2 * Math.PI * 610 * t) * 0.5 * Math.exp(-t / 0.02) + rnd() * 0.25 * Math.exp(-t / 0.0015);
  });
}
/** A beep: a gated tone (sine or square). */
function beepSound(freq, seconds, square = false) {
  return Float32Array.from({ length: len(seconds) }, (_, i) => {
    const s = Math.sin((2 * Math.PI * freq * i) / SR);
    return square ? Math.sign(s) * 0.8 : s;
  });
}

/** Mix sounds into a room: [sound, at (s), peak level]. */
function scene(seconds, parts, bg = 0.0015) {
  const x = room(seconds, bg);
  for (const [snd, at, level] of parts) {
    let pk = 0;
    for (const v of highpass(snd)) pk = Math.max(pk, Math.abs(v));
    const g = level / (pk || 1);
    const s = len(at);
    for (let i = 0; i < snd.length && s + i < x.length; i++) x[s + i] += snd[i] * g;
  }
  return x;
}

// ---------------------------------------------------------------- tests
let pass = 0, total = 0;
function check(name, x, wantDoubles, opts) {
  const res = detect(x, opts);
  const d = res.filter((o) => o.r === 'double');
  const ok = d.length === wantDoubles;
  total++;
  if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${d.length} double(s)${d.length ? ' at ' + d.map((o) => o.t + ' ms').join(', ') : ''}`);
  return d;
}

const C = clapSound();
check('double clap (300 ms apart)', scene(2.5, [[C, 1.0, 0.4], [clapSound(1700), 1.3, 0.35]]), 1);
check('double clap, quieter second clap (−4 dB)', scene(2.5, [[C, 1.0, 0.3], [C, 1.42, 0.19]]), 1);
check('fast double clap (170 ms)', scene(2.5, [[C, 1.0, 0.4], [C, 1.17, 0.4]]), 1);
check('slow double clap (650 ms)', scene(2.8, [[C, 1.0, 0.4], [C, 1.65, 0.4]]), 1);
check('double clap with cupped hands (1.1 kHz)', scene(2.5, [[clapSound(1100), 1.0, 0.4], [clapSound(1100), 1.3, 0.4]]), 1);
check('double clap in a noisy room', scene(2.5, [[C, 1.0, 0.35], [C, 1.33, 0.35]], 0.012), 1);
check('single clap', scene(2.5, [[C, 1.0, 0.4]]), 0);
check('three claps (a series)', scene(3, [[C, 1.0, 0.4], [C, 1.3, 0.4], [C, 1.6, 0.4]]), 0);
check('steady clapping (applause rhythm)', scene(5, Array.from({ length: 10 }, (_, i) => [C, 0.8 + i * 0.4, 0.3 + (i % 3) * 0.05])), 0);
check('two claps 100 ms apart (too fast)', scene(2.5, [[C, 1.0, 0.4], [C, 1.1, 0.4]]), 0);
check('two claps 950 ms apart (too slow)', scene(3, [[C, 1.0, 0.4], [C, 1.95, 0.4]]), 0);
check('very different loudness (1 : 5)', scene(2.5, [[C, 1.0, 0.5], [C, 1.3, 0.1]]), 0);
check('double clap while the page stutters (timers up to 160 ms late)', scene(2.5, [[C, 1.0, 0.4], [C, 1.3, 0.4]]), 1, { jank: true });
check('Chrome test microphone (400 Hz square beeps in digital silence)', scene(5, Array.from({ length: 9 }, (_, i) => [beepSound(400, 0.02, true), 0.6 + i * 0.5, 0.5]), 0), 0);
check('two short sine beeps (2.5 kHz)', scene(2.5, [[beepSound(2500, 0.06), 1.0, 0.4], [beepSound(2500, 0.06), 1.35, 0.4]]), 0);
check('two mouse clicks', scene(2.5, [[clickSound(), 1.0, 0.4], [clickSound(), 1.3, 0.4]]), 0);
check('two knocks on a desk', scene(2.5, [[knockSound(), 1.0, 0.4], [knockSound(), 1.3, 0.4]]), 0);
check('double clap while paused (own sound, typing, speech)', scene(2.5, [[C, 1.0, 0.4], [C, 1.3, 0.4]]), 0, { pausedAt: [1250, 1500] });
check('double clap at low sensitivity, loud', scene(2.5, [[C, 1.0, 0.6], [C, 1.3, 0.6]]), 1, { sens: 0 });

// the features of the synthetic clap should look like the real recordings the thresholds came from
{
  const x = scene(1, [[C, 0.3, 0.4]]);
  const f = features(spectrumDb(x, len(0.3) + 600), SR / FRAME);
  const ok = f.flat > 0.3 && f.cent > 1800 && f.cent < 4400 && f.low > -8 && f.low < 6;
  total++;
  if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} clap features look real: flat ${f.flat.toFixed(2)}, centroid ${Math.round(f.cent)} Hz, low ${f.low.toFixed(1)} dB`);
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
