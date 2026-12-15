// The double-clap detector, free of Web Audio so the very same code runs in the browser and in the
// tests. ClapStream cuts the microphone signal into frames of 1024 samples every 16 ms (without gaps,
// on the audio clock, so a busy main thread loses nothing); ClapDetector judges each frame from the
// peak and RMS of the high-passed signal (above 1.6 kHz) and, while a possible clap is examined, the
// full-band spectrum (Blackman window and dB scale as an AnalyserNode computes them).
//
// One clap: a loud and sudden onset, a fast decay and a clap-like spectrum: noise-like (not tonal),
// centred low enough (mouse clicks and key clicks are brighter), with some body below 1.5 kHz (key
// clicks are thin) but without the strong lows of knocking on wood. A double clap: exactly two such claps, 140–750 ms apart and about equally loud,
// with quiet before, between and after them, so typing, footsteps and applause (series) do not count.
// The thresholds were tuned on recordings of claps, typing, clicks, knocks, steps and alarms.

export const CLAP = {
  bandLo: 2000, // Hz, band for the noise test
  bandHi: 9000,
  flatMin: 0.2, // detrended spectral flatness: noise ≈ 0.5, tones and beeps well under 0.1
  centMax: 5000, // Hz, spectral centroid 1.5–12 kHz: claps ≈ 2–4.4 kHz, mouse clicks ≈ 5–9 kHz
  lowMax: 9, // dB, energy 0.1–1.5 kHz over 1.5–10 kHz: claps ≈ −6…+5 (cupped hands up to +10), knocks on wood ≈ +7…+23
  lowSlope: 1.5, // dB more allowed per kHz of centroid above 2.5 kHz
  lowMin: -8, // dB: a clap has some body below 1.5 kHz; key clicks are thin
  strictSlope: 2.5, // strict mode (typing elsewhere is likely): lowMin rises by this per kHz above 2.5 kHz
  rise: 2.2, // the onset peak must exceed the recent peak by this factor
  decayTo: 0.3, // ... and fall below this share of its maximum ...
  decayMs: 130, // ... within this time
  cutMin: 0.004, // a real sound leaves a room tail; one that falls to digital silence at once is synthetic
  minGap: 140, // ms between the two claps
  maxGap: 750,
  ratio: 3.2, // the louder of the two claps may be at most this many times louder
  refractory: 110, // ms after an onset in which no new onset starts
  settle: 60, // ms after a clap has faded in which a rebound (cupped hands, a near wall) still belongs to it
  quiet: 0.45, // before, between and after the claps nothing may reach this share of their peak ...
  preMin: 280, // ... during gap + 120 ms before the first clap (at least preMin, at most preMax)
  preMax: 650,
  postMin: 260, // ... and during gap + 60 ms after the second (at least postMin, at most postMax)
  postMax: 520,
};

export const FRAME = 1024;

// ---------------------------------------------------------------- spectrum (as an AnalyserNode computes it)
const WIN = new Float32Array(FRAME);
const COS = new Float64Array(FRAME / 2);
const SIN = new Float64Array(FRAME / 2);
const REV = new Uint16Array(FRAME);
const RE = new Float64Array(FRAME);
const IM = new Float64Array(FRAME);
for (let n = 0; n < FRAME; n++) {
  WIN[n] = 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / FRAME) + 0.08 * Math.cos((4 * Math.PI * n) / FRAME);
  let r = 0;
  for (let b = 1, v = n; b < FRAME; b <<= 1, v >>= 1) r = (r << 1) | (v & 1);
  REV[n] = r;
}
for (let j = 0; j < FRAME / 2; j++) {
  COS[j] = Math.cos((2 * Math.PI * j) / FRAME);
  SIN[j] = Math.sin((2 * Math.PI * j) / FRAME);
}

/** dB spectrum (20·log10(|X|/N), Blackman window) of the FRAME samples of buf that end before index end. */
export function spectrumDb(buf, end, out = new Float32Array(FRAME / 2)) {
  for (let n = 0; n < FRAME; n++) {
    const i = end - FRAME + n;
    RE[REV[n]] = (i >= 0 ? buf[i] : 0) * WIN[n];
    IM[REV[n]] = 0;
  }
  for (let size = 2; size <= FRAME; size <<= 1) {
    const half = size >> 1;
    const step = FRAME / size;
    for (let i = 0; i < FRAME; i += size) {
      for (let k = 0; k < half; k++) {
        const cr = COS[k * step];
        const ci = -SIN[k * step];
        const p = i + k;
        const q = p + half;
        const tr = RE[q] * cr - IM[q] * ci;
        const ti = RE[q] * ci + IM[q] * cr;
        RE[q] = RE[p] - tr;
        IM[q] = IM[p] - ti;
        RE[p] += tr;
        IM[p] += ti;
      }
    }
  }
  for (let k = 0; k < FRAME / 2; k++) out[k] = 20 * Math.log10(Math.hypot(RE[k], IM[k]) / FRAME);
  return out;
}

// ---------------------------------------------------------------- features
/**
 * How noise-like a spectrum is, ignoring its overall slope: 1 / mean(10^(r/10)), where r is each
 * bin's distance in dB from the straight line fitted through the band. White noise gives about 0.56
 * (one frame), a sound made of a few tones (a beep, a whistle, a chord) gives values near 0.
 */
export function noisiness(db, lo, hi) {
  const n = hi - lo + 1;
  if (n < 8) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = lo; i <= hi; i++) {
    const y = db[i] > -160 ? db[i] : -160; // also catches -Infinity and NaN
    const x = i - lo;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  const icpt = (sy - slope * sx) / n;
  let sum = 0;
  for (let i = lo; i <= hi; i++) {
    const y = db[i] > -160 ? db[i] : -160;
    sum += Math.pow(10, (y - (icpt + slope * (i - lo))) / 10);
  }
  return n / sum;
}

/** Spectral features of one frame (full-band dB spectrum, bin width hz). */
export function features(db, hz) {
  const bin = (f) => Math.min(db.length - 1, Math.max(1, Math.round(f / hz)));
  let low = 0, high = 0, cn = 0, cd = 0;
  for (let i = 1; i < db.length; i++) {
    const f = i * hz;
    if (f < 100 || f >= 12000) continue;
    const pw = db[i] > -160 ? Math.pow(10, db[i] / 10) : 0;
    if (f < 1500) low += pw;
    else {
      if (f < 10000) high += pw;
      cn += f * pw;
      cd += pw;
    }
  }
  return {
    flat: noisiness(db, bin(CLAP.bandLo), bin(CLAP.bandHi)),
    cent: cd > 0 ? cn / cd : 0,
    low: 10 * Math.log10((low + 1e-20) / (high + 1e-20)),
  };
}

const clampN = (v, a, b) => (v < a ? a : v > b ? b : v);

export class ClapDetector {
  /**
   * @param {{ sampleRate: number, fftSize: number, params?: object }} o
   */
  constructor({ sampleRate, fftSize, params = {} }) {
    this.p = { ...CLAP, ...params };
    this.hz = sampleRate / fftSize;
    this.reset();
  }

  reset() {
    this.floor = 0.01;
    this.prevPeak = 0;
    this.lastOnset = -1e9;
    this.cand = null;
    this.last = null; // the last finished onset: { t, peak, end, clap }
    this.pending = null;
    this.hist = []; // recent frames: [t, peak]
  }

  /** Threshold for an onset, from the sensitivity (0..1) and the current noise floor. */
  threshold(sens) {
    return Math.max(0.12 - sens * 0.08, this.floor * (9 - sens * 4));
  }

  /** The loudest frame with from <= t < to. */
  _max(from, to) {
    let m = 0;
    for (const [t, pk] of this.hist) if (t >= from && t < to && pk > m) m = pk;
    return m;
  }

  /**
   * One analysis frame. spectrum() returns the current dB spectrum; it is only called while a
   * possible clap is examined. Returns 'clap' (one clap heard), 'double' or null.
   * strict: be harder on bright, thin clicks (the page has no focus, so the user may type elsewhere).
   * @param {{ now: number, peak: number, rms: number, spectrum: () => ArrayLike<number>, sens?: number, paused?: boolean, strict?: boolean }} f
   */
  frame({ now, peak, rms, spectrum, sens = 0.55, paused = false, strict = false }) {
    const p = this.p;
    this.hist.push([now, peak]);
    while (this.hist.length && now - this.hist[0][0] > p.preMax + p.maxGap + 400) this.hist.shift();
    if (paused) {
      this.prevPeak = peak;
      this.cand = null;
      this.pending = null;
      this.last = null;
      return null;
    }
    // adaptive noise floor: falls fast, rises slowly
    this.floor = rms < this.floor ? this.floor * 0.9 + rms * 0.1 : this.floor * 0.995 + rms * 0.005;
    let out = null;

    // a double clap waits for quiet after the second clap
    const pd = this.pending;
    if (pd) {
      if (now >= pd.from && peak >= pd.limit) this.pending = null; // a third sound: a series, not a double clap
      else if (now >= pd.until) {
        this.pending = null;
        this.last = null;
        out = 'double';
      }
    }

    const c = this.cand;
    if (c) {
      if (peak > c.peak) c.peak = peak;
      if (rms > c.rms) {
        // still building up: judge the spectrum where the sound holds the most energy (with a gated
        // beep that is the frame full of tone, not the first one, which mostly holds its switch-on click)
        c.rms = rms;
        c.f = features(spectrum(), this.hz);
      }
      // faded: below its share of the maximum, or down in the background noise (noise peaks ≈ 3.5 × RMS)
      if (peak < Math.max(c.peak * p.decayTo, this.floor * 3.6)) {
        this.cand = null;
        c.end = now;
        c.settle = now + p.settle;
        c.clap = this.clapLike(c.f, strict) && peak >= c.peak * p.cutMin;
        if (c.clap) out = out || 'clap';
        this._pair(c);
        this.last = c;
      } else if (now - c.t > p.decayMs) {
        this.cand = null; // a sustained sound: no clap
        c.end = c.settle = now;
        c.clap = false;
        this.last = c;
      }
    } else if (
      peak > this.threshold(sens) &&
      peak > this.prevPeak * p.rise &&
      now - this.lastOnset > p.refractory &&
      !(this.last && now < this.last.settle)
    ) {
      this.lastOnset = now;
      this.pending = null;
      this.cand = { t: now, peak, rms, f: features(spectrum(), this.hz) };
    }
    this.prevPeak = peak * 0.6 + this.prevPeak * 0.4;
    return out;
  }

  /** Does a spectrum look like a clap? Brighter sounds may have a little more low end. */
  clapLike(f, strict = false) {
    const p = this.p;
    const above = Math.max(0, (f.cent - 2500) / 1000); // kHz of centroid above 2.5 kHz
    const lowMin = strict ? p.lowMin + above * p.strictSlope : p.lowMin;
    return f.flat >= p.flatMin && f.cent <= p.centMax && f.low >= lowMin && f.low <= p.lowMax + above * p.lowSlope;
  }

  /** c is a finished onset; with the one before it, is it a double clap? */
  _pair(c) {
    const p = this.p;
    const a = this.last;
    if (!c.clap || !a?.clap) return;
    const gap = c.t - a.t;
    if (gap < p.minGap || gap > p.maxGap) return;
    const hi = Math.max(a.peak, c.peak);
    if (hi / Math.min(a.peak, c.peak) > p.ratio) return;
    // nothing comparable before the first clap (leaving out frames that may hold its start), between
    // both (their fading tails stay below decayTo) and, checked in frame(), after the second
    const limit = p.quiet * hi;
    const pre = clampN(gap + 120, p.preMin, p.preMax);
    if (this._max(a.t - pre, a.t - 20) >= limit) return;
    if (this._max(a.settle, c.t - 20) >= limit) return;
    this.pending = { from: c.settle, until: c.t + clampN(gap + 60, p.postMin, p.postMax), limit };
  }
}

/**
 * Cuts the microphone signal into frames for a ClapDetector. Feed it whenever convenient (every
 * 16 ms, or late after a busy moment): it analyses every frame not seen yet, up to the age the
 * buffers still cover (8192 samples ≈ 170 ms), so no clap is missed or cut in half by a late timer.
 */
export class ClapStream {
  constructor({ sampleRate, params }) {
    this.sr = sampleRate;
    this.hop = Math.round(sampleRate * 0.016);
    this.det = new ClapDetector({ sampleRate, fftSize: FRAME, params });
    this.next = null; // absolute index of the sample just past the next frame
    this.spec = new Float32Array(FRAME / 2);
  }

  /**
   * hp and full hold the latest samples of the high-passed and the full-band signal; their last
   * sample has the absolute index total - 1. Returns what was heard: 'clap' and 'double' events.
   */
  process(hp, full, total, { sens = 0.55, paused = false, strict = false } = {}) {
    const L = Math.min(hp.length, full.length);
    const outs = [];
    if (L < FRAME) return outs;
    const earliest = total - L + FRAME;
    if (this.next === null) this.next = total;
    if (this.next < earliest) this.next = earliest; // lost samples (a very long pause): skip them
    for (; this.next <= total; this.next += this.hop) {
      const e = L - (total - this.next);
      let peak = 0, sum = 0;
      for (let i = e - FRAME; i < e; i++) {
        const v = hp[i];
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        sum += v * v;
      }
      const out = this.det.frame({
        now: (this.next / this.sr) * 1000,
        peak,
        rms: Math.sqrt(sum / FRAME),
        sens,
        paused,
        strict,
        spectrum: () => spectrumDb(full, e, this.spec),
      });
      if (out) outs.push(out);
    }
    return outs;
  }
}
