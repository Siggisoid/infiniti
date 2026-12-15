// Speech output: Claude voices inside claude.ai (tts capability), otherwise the system voice (German).
import { Emitter } from '../core/util.js';
import { settings } from '../core/store.js';
import { inClaude, cap } from '../core/platform.js';

const synth = window.speechSynthesis || null;

function pickGermanVoice() {
  if (!synth) return null;
  const vs = synth.getVoices().filter((v) => /^de(-|_|$)/i.test(v.lang));
  if (!vs.length) return null;
  const pref = settings.get('sysVoice');
  if (pref) {
    const p = vs.find((v) => v.voiceURI === pref || v.name === pref);
    if (p) return p;
  }
  // prefer natural / premium voices
  const score = (v) =>
    (/premium|enhanced|natural|neural|siri/i.test(v.name) ? 6 : 0) +
    (/google/i.test(v.name) ? 3 : 0) +
    (/anna|helena|petra|markus|yannick|katja|conrad|amala/i.test(v.name) ? 2 : 0) +
    (v.localService ? 1 : 0) +
    (/de-DE/i.test(v.lang) ? 1 : 0);
  return vs.sort((a, b) => score(b) - score(a))[0];
}

class TTS extends Emitter {
  constructor() {
    super();
    this.speaking = false;
    this.claude = null;
    this.ready = false;
    if (synth) synth.addEventListener?.('voiceschanged', () => this.emit('voices'));
  }

  async init() {
    if (inClaude()) {
      this.claude = await cap('tts');
      if (this.claude) {
        try {
          this.claude.onState?.(({ state }) => {
            const sp = state === 'speaking';
            if (sp !== this.speaking) {
              this.speaking = sp;
              this.emit(sp ? 'start' : 'end');
            }
          });
        } catch {}
      }
    }
    this.ready = true;
    return this;
  }

  get available() {
    return !!this.claude || !!synth;
  }

  voices() {
    if (this.claude) return [];
    return synth ? synth.getVoices().filter((v) => /^de(-|_|$)/i.test(v.lang)) : [];
  }

  /** Prime speech synthesis inside a real user gesture (iOS needs this once). */
  unlock() {
    if (this._unlocked || !synth || this.claude) return;
    this._unlocked = true;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      synth.speak(u);
    } catch {}
  }

  /** Speak text; resolves when finished (never rejects). */
  speak(text) {
    text = String(text || '').replace(/[*_#`>]+/g, '').replace(/\s+/g, ' ').trim();
    if (!text || !settings.get('speak')) return Promise.resolve(false);
    this.stop();
    if (this.claude) return this._speakClaude(text);
    if (synth) return this._speakSystem(text);
    return Promise.resolve(false);
  }

  async _speakClaude(text) {
    this._start();
    try {
      await this.claude.speak(text.slice(0, 2000), {
        voice: settings.get('voice') || 'glassy',
        rate: Math.min(1.5, Math.max(0.7, settings.get('rate') || 1)),
        language: 'de',
      });
      return true;
    } catch (e) {
      if (e?.code === 'not_granted') this.claude = null;
      return false;
    } finally {
      this._end();
    }
  }

  _speakSystem(text) {
    return new Promise((resolve) => {
      // long texts: split into sentences (Safari cuts long utterances)
      const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
      const voice = pickGermanVoice();
      let i = 0;
      let finished = false;
      const fin = (ok) => {
        if (finished) return;
        finished = true;
        clearInterval(this._keep);
        this._end();
        resolve(ok);
      };
      this._cancel = () => fin(false);
      const next = () => {
        if (finished) return;
        if (i >= parts.length) return fin(true);
        const u = new SpeechSynthesisUtterance(parts[i++].trim());
        u.lang = voice?.lang || 'de-DE';
        if (voice) u.voice = voice;
        u.rate = Math.min(1.6, Math.max(0.6, settings.get('rate') || 1));
        u.volume = Math.min(1, Math.max(0, settings.get('volume') ?? 0.9));
        u.onend = next;
        u.onerror = () => fin(false);
        u.onboundary = () => this.emit('boundary');
        synth.speak(u);
      };
      this._start();
      next();
      // Chrome stops long speech after ~15 s unless nudged
      clearInterval(this._keep);
      this._keep = setInterval(() => {
        if (!synth.speaking) return;
        synth.pause();
        synth.resume();
      }, 10000);
    });
  }

  _start() {
    if (!this.speaking) {
      this.speaking = true;
      this.emit('start');
    }
  }
  _end() {
    if (this.speaking) {
      this.speaking = false;
      this.emit('end');
    }
  }

  stop() {
    if (this.claude) {
      try {
        this.claude.stop?.();
      } catch {}
    }
    if (synth && (synth.speaking || synth.pending)) {
      const c = this._cancel;
      this._cancel = null;
      synth.cancel();
      c?.();
    }
    this._end();
  }
}

export const tts = new TTS();
