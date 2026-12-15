// Always-on speech recognition with the wake word "Infiniti" (Web Speech API, de-DE).
// Inside claude.ai the browser blocks the microphone; there the dictation capability is used on a tap.
import { Emitter, norm, levenshtein } from '../core/util.js';
import { status } from '../core/status.js';
import { inClaude, cap } from '../core/platform.js';
import { quiet } from '../core/quiet.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const WAKE = ['infiniti', 'infinity', 'infinite', 'infiniti', 'infinitie', 'infinti', 'infinitiy'];

/** Find the wake word in a transcript. Returns { end } (char index after it) or null. */
export function findWake(text) {
  const raw = String(text || '');
  const n = norm(raw);
  if (!n) return null;
  const words = n.split(' ');
  for (let i = 0; i < words.length; i++) {
    const cands = [words[i], words[i] + (words[i + 1] || ''), words[i] + (words[i + 1] || '') + (words[i + 2] || '')];
    for (let k = 0; k < cands.length; k++) {
      const w = cands[k];
      if (w.length < 6 || w.length > 12) continue;
      const best = Math.min(...WAKE.map((x) => levenshtein(w, x)));
      if (best <= (w.length >= 8 ? 2 : 1) && w.startsWith('in')) {
        const used = k + 1;
        // map back to the raw text: the command starts after the matched words
        const after = words.slice(i + used).join(' ');
        return { index: i, after: restOfRaw(raw, i + used) || after };
      }
    }
  }
  return null;
}

// returns the raw (un-normalized) text after the n-th word
function restOfRaw(raw, n) {
  const parts = raw.trim().split(/\s+/);
  return parts.slice(n).join(' ').replace(/^[,.!?;:\s]+/, '').trim();
}

class Voice extends Emitter {
  constructor() {
    super();
    this.supported = !!SR && !inClaude();
    this.want = false;
    this.running = false;
    this.mode = 'wake'; // wake | command
    this.suspended = false;
    this.wakeIdx = -1;
    this.fails = 0;
    this.rec = null;
    this.dict = null; // claude.ai dictation namespace
  }

  /** Resolve the claude.ai dictation capability (artifact mode). */
  async initDictation() {
    if (!inClaude()) return null;
    this.dict = await cap('dictation');
    return this.dict;
  }

  _state(s) {
    this.state = s;
    status.set('listen', s);
    this.emit('state', s);
  }

  setMode(m) {
    this.mode = m;
    if (m === 'wake') this.wakeIdx = -1;
  }

  /** Ignore what the microphone hears (while INFINITI itself speaks). The wake word still interrupts. */
  suspend(v) {
    if (this.suspended === v) return;
    this.suspended = v;
    if (!v && this.rec && this.running) {
      // drop anything heard during speech output
      this._flush = true;
      try {
        this.rec.abort();
      } catch {}
    }
  }

  start() {
    if (!this.supported) {
      this._state(inClaude() ? 'unsupported' : SR ? 'off' : 'unsupported');
      return false;
    }
    this.want = true;
    if (!this.running) this._start();
    return true;
  }

  stop() {
    this.want = false;
    clearTimeout(this._rt);
    if (this.rec) {
      try {
        this.rec.abort();
      } catch {}
    }
    this.running = false;
    this._state('off');
  }

  /** Call from a real user gesture after a 'gesture' state to retry. */
  kick() {
    if (this.want && !this.running) {
      this.fails = 0;
      this._start();
    }
  }

  _make() {
    const r = new SR();
    r.lang = 'de-DE';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onstart = () => {
      this.running = true;
      this.wakeIdx = -1;
      this.fails = 0;
      this._state(this.suspended ? 'paused' : 'on');
    };
    r.onresult = (e) => this._onResult(e);
    r.onerror = (e) => {
      const err = e.error;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        this.blocked = true;
        this._state(navigator.userActivation && !navigator.userActivation.hasBeenActive ? 'gesture' : 'blocked');
      } else if (err === 'audio-capture') {
        this.blocked = true;
        this._state('blocked');
      } else if (err !== 'no-speech' && err !== 'aborted') {
        this.fails++;
      }
    };
    r.onend = () => {
      this.running = false;
      if (!this.want) return;
      if (this.blocked) {
        this.blocked = false;
        return; // wait for kick() from a user gesture
      }
      const delay = this._flush ? 60 : Math.min(8000, 250 * Math.pow(2, Math.min(this.fails, 5)));
      this._flush = false;
      clearTimeout(this._rt);
      this._rt = setTimeout(() => this.want && !this.running && this._start(), delay);
    };
    return r;
  }

  _start() {
    if (!this.rec) this.rec = this._make();
    try {
      this.rec.start();
    } catch (e) {
      // InvalidStateError: already started
      if (e?.name !== 'InvalidStateError') {
        this._state(navigator.userActivation && !navigator.userActivation.hasBeenActive ? 'gesture' : 'blocked');
      }
    }
  }

  /**
   * Route recognized speech to a handler (dictation into a note) instead of the assistant.
   * fn(text, isFinal). Returns a release function.
   */
  capture(fn) {
    this.captureFn = fn;
    this.emit('capture', true);
    return () => {
      if (this.captureFn === fn) {
        this.captureFn = null;
        this.emit('capture', false);
      }
    };
  }

  _onResult(e) {
    quiet.mark(800); // someone speaks: their plosives are no claps
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const alts = Array.from(res, (a) => a.transcript || '');
      const txt = alts[0] || '';
      if (this.captureFn && !this.suspended) {
        this.captureFn(txt.trim(), res.isFinal);
        continue;
      }
      if (this.mode === 'wake' || this.suspended) {
        let hit = null;
        for (const a of alts) if ((hit = findWake(a))) break;
        if (hit) {
          this.wakeIdx = i;
          this.mode = 'command';
          this.emit('wake', hit.after);
          if (res.isFinal) {
            if (hit.after.length > 1) this.emit('final', hit.after);
            this.wakeIdx = -2; // consumed
          }
          continue;
        }
        if (this.suspended) continue;
        if (this.mode === 'wake') continue;
      }
      // command mode
      let cmd = txt;
      if (i === this.wakeIdx) {
        const hit = findWake(txt);
        cmd = hit ? hit.after : txt;
      }
      cmd = cmd.trim();
      if (res.isFinal) {
        if (i === this.wakeIdx) this.wakeIdx = -2;
        if (cmd.length > 1) this.emit('final', cmd);
      } else if (cmd) this.emit('partial', cmd);
    }
  }
}

export const voice = new Voice();
