// The assistant overlay: black, quiet, a living caustic of light (image 3).
// Opens on "Infiniti", a double clap, the menu, two-finger tap or the A key.
import { Emitter, h, sleep } from '../core/util.js';
import { settings } from '../core/store.js';
import { status } from '../core/status.js';
import { inClaude } from '../core/platform.js';
import { input } from '../core/input.js';
import { ic } from '../ui/icons.js';
import { sfx } from '../ui/sfx.js';
import { Caustic } from './caustic.js';
import { voice } from './voice.js';
import { clap } from './clap.js';
import { tts } from './tts.js';
import { ai } from './ai.js';
import { parseLocal } from './intents.js';

const STATUS = {
  listening: 'Ich höre zu …',
  thinking: 'Einen Moment …',
  speaking: '',
  idle: 'Sag etwas oder tippe deine Frage',
};

class Assistant extends Emitter {
  constructor() {
    super();
    this.isOpen = false;
    this.state = 'closed';
    this.ctl = null;
    this.busy = false;
    this.apps = []; // [{id, name, words}]
    this.run = null; // fn(intent) -> reply text (executes local intents)
  }

  init(root) {
    this.main = h('canvas.as-main');
    this.glow = h('canvas.as-glow');
    this.statusEl = h('div.as-status');
    this.userEl = h('div.as-user');
    this.replyEl = h('div.as-reply', { 'aria-live': 'polite' });
    this.chipsEl = h('div.as-chips');
    this.connectEl = h('div.as-connect');
    this.mic = h('button.rb.as-mic', { 'aria-label': 'Sprechen', html: ic.mic });
    this.field = h('input.field.as-in', { type: 'text', placeholder: 'Frag INFINITI …', enterkeyhint: 'send', autocomplete: 'off', 'aria-label': 'Frage an INFINITI' });
    this.send = h('button.rb.as-send', { 'aria-label': 'Senden', html: ic.send });
    this.xBtn = h('button.rb.lq.as-x', { 'aria-label': 'Assistent schließen', html: ic.close });
    this.el = h('div#as', { 'aria-hidden': 'true', inert: '' },
      h('div.as-bg'), h('div.as-grain'), h('div.as-edge'),
      h('div.as-stage',
        h('div.as-vis', this.glow, this.main),
        h('div.as-text', this.statusEl, this.userEl, this.replyEl, this.chipsEl, this.connectEl)),
      h('div.as-bar.glass', this.mic, this.field, this.send),
      this.xBtn);
    root.append(this.el);
    this.caustic = new Caustic(this.main, this.glow);

    this.xBtn.addEventListener('click', () => this.close());
    this.send.addEventListener('click', () => this._submitField());
    this.field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._submitField();
      } else if (e.key === 'Escape') this.close();
    });
    this.mic.addEventListener('click', () => this._micClick());

    // voice events
    voice.on('wake', (rest) => {
      if (!settings.get('wakeWord') && !this.isOpen) return;
      if (!this.isOpen) this.open({ via: 'voice' });
      else if (this.state === 'speaking' || this.state === 'thinking') this.interrupt();
      else this._setState('listening');
      if (!rest) this._listenWindow();
    });
    voice.on('partial', (t) => {
      if (!this.isOpen || this.busy) return;
      this._showUser(t, true);
      this._setState('listening');
      clearTimeout(this.idleT);
    });
    voice.on('final', (t) => {
      if (!this.isOpen) return;
      if (this.busy) {
        // "stopp" while thinking
        const it = parseLocal(t, this.apps);
        if (it?.type === 'dismiss') this.close();
        return;
      }
      this.process(t);
    });
    clap.on('double', () => {
      if (!settings.get('clap')) return;
      if (this.isOpen) {
        if (this.state === 'speaking') this.interrupt();
        return;
      }
      this.open({ via: 'clap' });
    });
    clap.on('level', (v) => this.isOpen && this.state === 'listening' && this.caustic.setLevel(v));
    tts.on('start', () => {
      voice.suspend(true);
      clap.muted = true;
      if (this.isOpen) this._setState('speaking');
    });
    tts.on('end', () => {
      setTimeout(() => {
        voice.suspend(false);
        clap.muted = false;
      }, 350);
      if (this.isOpen && this.state === 'speaking') this._afterReply();
    });

    // artifact dictation
    this._dictState = 'idle';
  }

  /** Install the dictation callbacks once the capability is resolved (claude.ai). */
  bindDictation(d) {
    if (!d || this._dictBound) return;
    this._dictBound = true;
    this.dict = d;
    let acc = '';
    d.onPartial?.(({ text }) => {
      if (!this.isOpen) return;
      this._showUser((acc ? acc + ' ' : '') + text, true);
    });
    d.onFinal?.(({ text }) => {
      acc = (acc ? acc + ' ' : '') + text;
      this._showUser(acc, true);
    });
    d.onState?.(({ state }) => {
      this._dictState = state;
      this.mic.classList.toggle('on', state === 'listening');
      if (state === 'listening') this._setState('listening');
      if (state === 'idle') {
        const t = acc.trim();
        acc = '';
        if (t && this.isOpen) this.process(t);
        else if (this.isOpen && this.state === 'listening') this._setState('idle');
      }
    });
  }

  get canListen() {
    return voice.supported && settings.get('listen') && voice.state === 'on';
  }

  /** opts: { via, text, fromClick } */
  open(opts = {}) {
    if (this.isOpen) {
      if (opts.text) this.process(opts.text);
      return;
    }
    this.isOpen = true;
    this.el.classList.add('on');
    this.el.removeAttribute('inert');
    this.el.setAttribute('aria-hidden', 'false');
    document.getElementById('cam')?.classList.add('as-dark');
    this.caustic.start();
    this.userEl.textContent = '';
    this.replyEl.replaceChildren();
    this.chipsEl.replaceChildren();
    this.connectEl.replaceChildren();
    sfx.play('wake');
    try { navigator.vibrate?.(12); } catch {}
    voice.setMode('command');
    status.set('assistant', 'listening');
    this.emit('open', opts.via);
    input.invalidate();

    if (opts.text) {
      this.process(opts.text);
    } else if (this.canListen) {
      this._setState('listening');
      this._listenWindow();
    } else {
      // claude.ai: dictation must start right inside the click
      if (opts.fromClick && this.dict && settings.get('listen') !== false) this._startDictation();
      else this._setState('idle');
      if (!opts.fromClick && !voice.supported) setTimeout(() => this.isOpen && !this.busy && this.field.focus({ preventScroll: true }), 450);
    }
    if (!ai.connected) this._showConnectHint();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._after = null;
    this.ctl?.abort();
    this.ctl = null;
    this.busy = false;
    tts.stop();
    try {
      if (this._dictState === 'listening') this.dict?.stop();
    } catch {}
    clearTimeout(this.idleT);
    voice.setMode('wake');
    this.el.classList.remove('on');
    this.el.setAttribute('inert', '');
    this.el.setAttribute('aria-hidden', 'true');
    document.getElementById('cam')?.classList.remove('as-dark');
    this.field.blur();
    this.state = 'closed';
    status.set('assistant', 'closed');
    sfx.play('sleep');
    setTimeout(() => !this.isOpen && this.caustic.stop(), 900);
    this.emit('close');
    input.invalidate();
  }

  toggle(opts) {
    if (this.isOpen) this.close();
    else this.open(opts);
  }

  /** Stop speaking / thinking and listen again. */
  interrupt() {
    this.ctl?.abort();
    this.ctl = null;
    this.busy = false;
    tts.stop();
    this._setState(this.canListen ? 'listening' : 'idle');
    if (this.canListen) this._listenWindow();
  }

  _setState(s) {
    this.state = s;
    this.el.dataset.state = s;
    this.caustic.setState(s === 'idle' ? 'idle' : s);
    if (s !== 'listening') this.caustic.setLevel(0);
    this.statusEl.textContent = STATUS[s] ?? '';
    status.set('assistant', s);
  }

  _listenWindow() {
    clearTimeout(this.idleT);
    // no speech for a while: show the hint, later close quietly
    this.idleT = setTimeout(() => {
      if (!this.isOpen || this.busy || this.state !== 'listening') return;
      this._setState('idle');
      this.idleT = setTimeout(() => {
        if (this.isOpen && !this.busy && this.state === 'idle' && document.activeElement !== this.field && !this.field.value) this.close();
      }, 16000);
    }, 9000);
  }

  _micClick() {
    sfx.unlock();
    if (this.dict) {
      if (this._dictState === 'listening') this.dict.stop().catch(() => {});
      else this._startDictation();
      return;
    }
    if (!voice.supported) {
      this.field.focus();
      this._flash('Spracheingabe ist hier nicht verfügbar – tippe deine Frage.');
      return;
    }
    if (!settings.get('listen')) settings.set('listen', true);
    voice.kick();
    if (this.busy || this.state === 'speaking') this.interrupt();
    else {
      this._setState('listening');
      this._listenWindow();
    }
  }

  _startDictation() {
    tts.stop();
    try {
      const p = this.dict.start();
      p?.catch?.((e) => {
        if (e?.code === 'not_granted') {
          this.dict = null;
          this.mic.hidden = true;
        }
        this._setState('idle');
      });
      this._setState('listening');
    } catch {
      this._setState('idle');
    }
  }

  _submitField() {
    const t = this.field.value.trim();
    if (!t) return;
    this.field.value = '';
    this.process(t);
  }

  _showUser(t, live = false) {
    this.userEl.textContent = t;
    this.userEl.classList.toggle('live', live);
  }

  _flash(t) {
    this.statusEl.textContent = t;
  }

  _showConnectHint() {
    const b = h('button.btn.s.lq', { text: 'Claude verbinden' });
    b.addEventListener('click', () => {
      this.close();
      this.emit('connect');
    });
    this.connectEl.replaceChildren(h('p', { text: 'Ohne Claude verstehe ich einfache Befehle wie „Öffne Notizen“ oder „Timer 5 Minuten“. Für alles andere verbinde dein Claude-Konto.' }), b);
  }

  /** Show reply text word by word (streaming friendly). */
  _setReply(text) {
    const words = String(text).split(/(\s+)/).filter((x) => x !== '');
    const kids = this.replyEl.children;
    let wi = 0;
    for (const w of words) {
      if (/^\s+$/.test(w)) continue;
      if (wi < kids.length) {
        if (kids[wi].textContent !== w) kids[wi].textContent = w;
      } else {
        const sp = h('span.w', { text: w });
        sp.style.animationDelay = Math.min(600, (wi - kids.length) * 28) + 'ms';
        // real spaces between the words, so copying and screen readers get proper text
        this.replyEl.append(sp, ' ');
      }
      wi++;
    }
    while (kids.length > wi) {
      const last = kids[kids.length - 1];
      if (last.nextSibling?.nodeType === 3) last.nextSibling.remove();
      last.remove();
    }
    this.replyEl.classList.toggle('long', wi > 40);
  }

  chip(label, icon = 'check') {
    if (!this.isOpen) return;
    const c = h('span.as-chip.glass');
    c.insertAdjacentHTML('afterbegin', ic[icon] || ic.check);
    c.append(h('span', { text: label }));
    this.chipsEl.append(c);
  }

  async process(text) {
    text = String(text || '').trim();
    if (!text) return;
    if (!this.isOpen) this.open({ via: 'text' });
    clearTimeout(this.idleT);
    this.ctl?.abort();
    tts.stop();
    this._after = null;
    this._showUser(text);
    this._setReply('');
    this.chipsEl.replaceChildren();
    this.connectEl.replaceChildren();
    this.busy = true;
    this._setState('thinking');
    this.emit('ask', text);

    let reply = '';
    const intent = parseLocal(text, this.apps);
    if (intent?.type === 'dismiss') {
      this.busy = false;
      this.close();
      return;
    }
    if (intent && this.run) {
      try {
        reply = (await this.run(intent)) || '';
      } catch (e) {
        console.warn('[assistant] intent failed', e);
        reply = '';
      }
    }
    if (!reply) {
      if (!ai.connected) {
        reply = intent ? 'Erledigt.' : 'Das kann ich ohne Claude noch nicht beantworten. Verbinde dein Claude-Konto in den Einstellungen.';
        if (!intent) this._showConnectHint();
      } else {
        const ctl = (this.ctl = new AbortController());
        const res = await ai.ask(text, {
          signal: ctl.signal,
          onText: (t) => {
            if (this.ctl !== ctl) return;
            if (this.state === 'thinking') this._setState('speaking');
            this._setReply(t);
          },
        });
        if (this.ctl !== ctl || res.cancelled) return; // interrupted or closed
        this.ctl = null;
        reply = res.text || (res.error ? 'Das hat nicht geklappt.' : 'Erledigt.');
        if (res.offline) this._showConnectHint();
      }
    }
    if (!this.isOpen) return;
    this.busy = false;
    this._setReply(reply);
    this.emit('reply', reply);
    if (settings.get('speak') && tts.available) {
      this._setState('speaking');
      // speaking also covers the claude.ai voice (resolves when done)
      const spoke = await tts.speak(reply);
      if (!spoke && this.isOpen && this.state === 'speaking') this._afterReply();
    } else {
      this._setState('speaking');
      await sleep(Math.min(6000, 1200 + reply.length * 35));
      if (this.isOpen && this.state === 'speaking') this._afterReply();
    }
  }

  /**
   * Run fn once the current reply has been shown and spoken (used by actions that need the
   * screen, like opening an app or taking a photo). close: hide the assistant first.
   */
  afterReply(fn = null, { close = true } = {}) {
    this._after = { fn, close };
  }

  _afterReply() {
    if (!this.isOpen) return;
    const a = this._after;
    if (a) {
      this._after = null;
      if (a.close) this.close();
      if (a.fn) {
        setTimeout(() => {
          try {
            a.fn();
          } catch (e) {
            console.error('[assistant] after reply', e);
          }
        }, a.close ? 280 : 0);
      }
      return;
    }
    if (this.canListen) {
      this._setState('listening');
      this._listenWindow();
    } else this._setState('idle');
  }
}

export const assistant = new Assistant();
