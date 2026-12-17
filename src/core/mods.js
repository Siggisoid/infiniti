// Modifications ("Anpassungen") written by Claude: CSS and JavaScript that change INFINITI.
// They are stored in this browser and run in the page. Open the app with #safe to skip them all.
import { Emitter, h, uid } from './util.js';
import { store, settings } from './store.js';

const SAFE_KEYS = new Set(['accent', 'camLook', 'iconStyle', 'dim', 'sounds', 'reduceMotion', 'showSkeleton', 'magnet', 'reach', 'smoothing', 'speak', 'volume', 'rate', 'gestureHints', 'mirror', 'cameraOn', 'listen']);

export const MOD_GUIDE = `You are extending INFINITI, a browser app (plain JavaScript in the page, no build step) that shows the camera full-screen and is controlled with hand gestures, voice, mouse and touch. The interface is black and graphite "liquid glass" in an Apple-like style: smoked glass, white and silver highlights, color only where it means something (the accent color, red for delete). Write one modification ("Anpassung") that fulfils the user's wish.

Return JSON with:
- name: short German name (max 40 characters)
- summary: one German sentence that says what changes
- css: CSS to inject (may be ""). Available variables: --accent (white by default), --on-accent (text and icons on an --accent surface), --silver, --graphite (dark tile gradient), --t1 (text), --t2, --t3, --t4, --font, --spring (easing). Classes: .glass (glass panel), .lq (glass button surface), .win (window, border-radius 34px), .whead (window header), .btn, .btn.primary, .rb (round button), .chip, .tile (app icon), .row/.group (settings lists). IDs: #wheel (half-circle app menu), #cc (control center), #as (assistant overlay), #toasts. Never hide #cam (camera) or #cur (hand cursor) unless asked.
- js: the BODY of a function that receives the API object INFINITI (also window.INFINITI). Modern JavaScript, no import statements, no network requests, no eval, no localStorage access. It may return a cleanup function. Keep it under about 250 lines.

API (INFINITI):
- registerApp({ id, name, color, hint, icon, w, h, build(el, win) }): adds an app to the menu wheel. id: lowercase letters, digits and dashes, unique. color: hex. icon: optional SVG inner markup for viewBox 0 0 64 64 (a bright glossy glyph, drawn on a dark tile). build fills the window body el (a flex column, give it padding) and may return a cleanup function. win.setTitle(text), win.close().
- openApp(id), closeApp(id). Built-in ids: photos, draw, studio, assistant, music, notes, timer, gestures, customize, settings, tutorial.
- toast(text), speak(text)
- h(tag, attrs, ...children): element helper. tag like 'div.card' or 'button.btn.primary'; attrs: { text, html, style: {...}, onclick: fn, ... }.
- ui.button(text, onClick, variant = 'lq' | 'primary'), ui.toggle({ checked, onChange, label }), ui.slider({ value, min, max, step, onInput }), ui.segmented([{ value, label }], value, onChange)
- addStyle(css) returns a remove function
- every(ms, fn): interval, cleared automatically
- on(event, fn): app events, removed automatically. Events: 'pose' (name: point|pinch|mpinch|fist|palm|victory|thumbsUp|open), 'swipe' ('left'|'right'), 'hold' ('palm'|'victory'|'thumbsUp'), 'pinch' ({x, y}), 'assistantOpen', 'assistantClose', 'windowOpen' (appId), 'windowClose' (appId)
- hand(): the hand cursor { x, y, visible, pose }
- settings.get(key), settings.set(key, value). Keys: accent (hex), camLook (color|muted|mono), iconStyle (mono|color), dim (0..0.8), sounds, reduceMotion, showSkeleton, magnet (0..1), reach (1..2.2), speak, volume (0..1)
- notes.add(text), timer.start(seconds, label), photo(), studio.add(shape, color, count) with shape cube|sphere|cylinder|torus|cone|pyramid, studio.clear()
- loadThree(): Promise of the three.js module
- layer: an element above the camera for overlays. It has pointer-events: none; set pointer-events: auto on interactive children.

Rules: clickable things must be <button> elements or have the attribute data-t (the hand cursor snaps to them). Minimum 44px touch targets. All visible text in German. Animate things in and out (CSS transitions or element.animate). Registered apps, styles, intervals and events are removed automatically when the modification is switched off; undo everything else in the returned cleanup function.`;

class Mods extends Emitter {
  constructor() {
    super();
    this.list = (store.get('mods', []) || []).filter((m) => m && m.id);
    this.running = new Map();
    this.safe = /(^|[#&])safe\b/i.test(location.hash);
    this.base = null;
  }

  _save() {
    store.set('mods', this.list.map(({ id, name, summary, css, js, enabled, t, error }) => ({ id, name, summary, css, js, enabled, t, error })));
    this.emit('change');
  }

  /** base: the services a modification may use (from main.js). */
  init(base) {
    this.base = base;
    window.INFINITI = this._api(null);
    if (this.safe) return;
    if (!settings.get('modsEnabled')) return;
    for (const m of this.list) if (m.enabled) this._run(m, true);
  }

  get(id) {
    return this.list.find((m) => m.id === id) || null;
  }

  add(m, replaceId = null) {
    const mod = { id: uid('m'), name: String(m.name || 'Anpassung').slice(0, 60), summary: String(m.summary || ''), css: String(m.css || ''), js: String(m.js || ''), enabled: true, t: Date.now(), error: '' };
    if (replaceId && this.get(replaceId)) {
      this._stop(replaceId);
      const i = this.list.findIndex((x) => x.id === replaceId);
      mod.id = replaceId;
      this.list[i] = mod;
    } else this.list.unshift(mod);
    if (!settings.get('modsEnabled')) settings.set('modsEnabled', true);
    const ok = this.safe ? true : this._run(mod);
    this._save();
    return ok ? mod : null;
  }

  remove(id) {
    this._stop(id);
    this.list = this.list.filter((m) => m.id !== id);
    this._save();
  }

  setEnabled(id, v) {
    const m = this.get(id);
    if (!m) return;
    m.enabled = !!v;
    if (v) {
      if (!settings.get('modsEnabled')) settings.set('modsEnabled', true);
      if (!this.safe) this._run(m);
    } else this._stop(id);
    this._save();
  }

  disableAll() {
    for (const m of this.list) {
      this._stop(m.id);
      m.enabled = false;
    }
    this._save();
  }

  _run(m, quiet = false) {
    this._stop(m.id);
    const rec = { styles: [], apps: [], timers: [], offs: [], cleanups: [] };
    this.running.set(m.id, rec);
    try {
      if (m.css) rec.styles.push(this._style(m.css, m.id));
      if (m.js) {
        // eslint-disable-next-line no-new-func
        const fn = new Function('INFINITI', '"use strict";\n' + m.js);
        const ret = fn(this._api(rec));
        if (typeof ret === 'function') rec.cleanups.push(ret);
        else if (ret && typeof ret.then === 'function') ret.then((f) => typeof f === 'function' && rec.cleanups.push(f)).catch((e) => this._fail(m, e));
      }
      m.error = '';
      return true;
    } catch (e) {
      this._fail(m, e, quiet);
      return false;
    }
  }

  _fail(m, e, quiet = false) {
    console.error('[mods]', m.name, e);
    this._stop(m.id);
    m.error = String(e?.message || e).slice(0, 300);
    m.enabled = false;
    this._save();
    if (!quiet) this.base?.toast?.(`„${m.name}“ hatte einen Fehler und wurde ausgeschaltet.`);
  }

  _stop(id) {
    const rec = this.running.get(id);
    if (!rec) return;
    this.running.delete(id);
    for (const f of rec.cleanups.reverse()) {
      try {
        f();
      } catch (e) {
        console.warn('[mods] cleanup', e);
      }
    }
    for (const s of rec.styles) s.remove();
    for (const t of rec.timers) clearInterval(t);
    for (const off of rec.offs) off();
    for (const a of rec.apps) this.base?.apps.unregister(a);
  }

  _style(css, id) {
    const st = document.createElement('style');
    st.dataset.mod = id || '';
    st.textContent = css;
    document.head.append(st);
    return st;
  }

  /** The API object handed to a modification (rec collects what must be undone). */
  _api(rec) {
    const b = () => this.base || {};
    const track = (kind, v) => {
      rec?.[kind].push(v);
      return v;
    };
    return Object.freeze({
      version: 1,
      h,
      registerApp: (def) => {
        if (!def || !/^[a-z0-9-]{2,30}$/.test(def.id || '')) throw new Error('registerApp: ungültige id');
        if (b().apps.get(def.id) && !b().apps.custom.has(def.id)) throw new Error('registerApp: id ist schon vergeben');
        const mod = {
          spec: { w: def.w || 520, h: def.h || 520, minW: def.minW || 320, minH: def.minH || 280 },
          build: (win) => {
            const el = h('div.mod-app');
            try {
              const r = def.build?.(el, win);
              if (typeof r === 'function') win.onClose(r);
            } catch (e) {
              console.error('[mods] app build', e);
              el.append(h('div.wempty', h('b', { text: 'Diese App hat einen Fehler.' }), h('small', { text: String(e?.message || e) })));
            }
            return el;
          },
        };
        b().apps.register({ id: def.id, name: String(def.name || def.id).slice(0, 30), color: def.color || '#0a84ff', hint: def.hint || '', words: [String(def.name || def.id).toLowerCase()], glyph: def.icon || null, module: mod, custom: true });
        track('apps', def.id);
      },
      openApp: (id) => b().apps.open(id),
      closeApp: (id) => b().wm.close(id),
      toast: (t) => b().toast?.(String(t)),
      speak: (t) => b().speak?.(String(t)),
      ui: b().ui,
      addStyle: (css) => {
        const st = track('styles', this._style(css, 'x'));
        return () => st.remove();
      },
      every: (ms, fn) => track('timers', setInterval(() => {
        try {
          fn();
        } catch (e) {
          console.warn('[mods] every', e);
        }
      }, Math.max(16, ms | 0))),
      on: (ev, fn) => {
        const off = b().events?.on(ev, fn) || (() => {});
        track('offs', off);
        return off;
      },
      hand: () => b().hand?.() || { x: 0, y: 0, visible: false, pose: 'open' },
      settings: {
        get: (k) => (SAFE_KEYS.has(k) ? settings.get(k) : undefined),
        set: (k, v) => {
          if (!SAFE_KEYS.has(k)) throw new Error('Diese Einstellung ist geschützt: ' + k);
          settings.set(k, v);
        },
      },
      notes: { add: (t) => b().notes?.add(String(t)) },
      timer: { start: (s, l) => b().timers?.start(+s, l) },
      photo: () => b().photo?.(),
      studio: { add: (s, c, n) => b().studio?.add(s, c, n), clear: () => b().studio?.clear() },
      loadThree: () => import('three'),
      get layer() {
        return b().layer;
      },
    });
  }
}

export const mods = new Mods();
