// Double-clap detection on the microphone, plus a live input level for the assistant's visual.
// Two AnalyserNodes hold the latest ~170 ms of the signal (high-passed and full band); every tick
// hands them to a ClapStream (clapcore.js, tested offline), which analyses all new samples on the
// audio clock. A tick that comes late because the page was busy therefore loses nothing.
import { Emitter, clamp } from '../core/util.js';
import { settings } from '../core/store.js';
import { status } from '../core/status.js';
import { quiet } from '../core/quiet.js';
import { sfx } from '../ui/sfx.js';
import { ClapStream } from './clapcore.js';

const BUF = 8192; // samples the analysers keep: ~170 ms at 48 kHz
const LEVEL = 1024; // samples for the level meter

// typing and clicking make clap-like sounds right next to the microphone: pause briefly
let inputWatch = false;
function watchInput() {
  if (inputWatch) return;
  inputWatch = true;
  const hush = () => quiet.mark(320);
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup']) addEventListener(type, hush, { capture: true, passive: true });
}

class Clap extends Emitter {
  constructor() {
    super();
    this.running = false;
    this.starting = false;
    this.level = 0;
    this.muted = false; // set while the assistant speaks
  }

  get supported() {
    return !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext || window.webkitAudioContext);
  }

  async start() {
    if (this.running || this.starting) return this.running;
    if (!this.supported) return false;
    this.starting = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
    } catch {
      this.starting = false;
      status.set('clap', 'blocked');
      return false;
    }
    const ctx = sfx.ctx;
    if (!ctx || !this.starting) {
      // no audio, or stop() was called while the permission prompt was open
      for (const t of stream.getTracks()) t.stop();
      this.starting = false;
      return false;
    }
    this.stream = stream;
    for (const t of stream.getAudioTracks()) {
      t.addEventListener('ended', () => {
        // the system took the microphone away (iPadOS in the background, a call): report it so it can come back
        if (this.stream !== stream) return;
        this.stop();
        this.emit('lost');
      });
    }
    this.ctx = ctx;
    this.src = ctx.createMediaStreamSource(stream);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1600;
    hp.Q.value = 0.7;
    this.an = ctx.createAnalyser(); // high band: onsets
    this.an.fftSize = BUF;
    this.full = ctx.createAnalyser(); // full band: level and spectrum
    this.full.fftSize = BUF;
    this.src.connect(hp).connect(this.an);
    this.src.connect(this.full);
    this.hbuf = new Float32Array(BUF);
    this.fbuf = new Float32Array(BUF);
    this.cs = new ClapStream({ sampleRate: ctx.sampleRate });
    this.running = true;
    this.starting = false;
    watchInput();
    status.set('clap', 'on');
    this._tick();
    return true;
  }

  stop() {
    this.starting = false;
    if (!this.running) {
      if (status.get('clap') === 'on') status.set('clap', 'off');
      return;
    }
    this.running = false;
    clearTimeout(this._t);
    try {
      this.src?.disconnect();
    } catch {}
    for (const t of this.stream?.getTracks() || []) t.stop();
    this.stream = null;
    status.set('clap', 'off');
  }

  _tick = () => {
    if (!this.running) return;
    this._t = setTimeout(this._tick, 16);
    if (this.ctx.state !== 'running') return;
    // both buffers end at the last rendered sample, whose position the audio clock gives
    const total = Math.round(this.ctx.currentTime * this.ctx.sampleRate);
    this.an.getFloatTimeDomainData(this.hbuf);
    this.full.getFloatTimeDomainData(this.fbuf);
    let fs = 0;
    for (let i = BUF - LEVEL; i < BUF; i++) fs += this.fbuf[i] * this.fbuf[i];
    this.level = clamp(Math.sqrt(fs / LEVEL) * 6, 0, 1);
    this.emit('level', this.level);

    const outs = this.cs.process(this.hbuf, this.fbuf, total, {
      sens: settings.get('clapSens') ?? 0.55,
      paused: !settings.get('clap') || this.muted || quiet.active || document.hidden,
      strict: !document.hasFocus(), // the user works in another app, perhaps typing
    });
    for (const out of outs) this.emit(out); // 'clap' or 'double'
  };
}

export const clap = new Clap();
