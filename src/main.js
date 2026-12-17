// INFINITI – the camera is the screen. Hands, voice, touch and Claude control everything.
import '@fontsource-variable/inter';
import './styles/base.css';
import './styles/cursor.css';
import './styles/wheel.css';
import './styles/cc.css';
import './styles/windows.css';
import './styles/assistant.css';
import './styles/apps.css';
import './styles/tutorial.css';

import { h, clamp, Emitter, norm } from './core/util.js';
import { settings, DEFAULTS } from './core/store.js';
import { status } from './core/status.js';
import { camera } from './core/camera.js';
import { tracker } from './core/tracker.js';
import { input } from './core/input.js';
import { inClaude, coarsePointer, motionQuery } from './core/platform.js';
import { mods } from './core/mods.js';
import { Wheel } from './ui/wheel.js';
import { ControlCenter } from './ui/cc.js';
import { wm } from './ui/windows.js';
import { Ambient } from './ui/ambient.js';
import { sfx } from './ui/sfx.js';
import { toast } from './ui/toast.js';
import { appTile } from './ui/icons.js';
import { btn, toggle, slider, segmented } from './ui/controls.js';
import { assistant } from './assistant/assistant.js';
import { voice } from './assistant/voice.js';
import { clap } from './assistant/clap.js';
import { tts } from './assistant/tts.js';
import { ai } from './assistant/ai.js';
import { findColor } from './assistant/intents.js';
import { apps } from './apps/registry.js';
import { notes, noteTitle } from './apps/notesdb.js';
import { timers } from './apps/timers.js';
import { capturePhoto } from './apps/capture.js';
import { tutorial } from './tutorial/tutorial.js';

// ---------------------------------------------------------------- DOM layers
const video = h('video#cam', { muted: '', playsinline: '', autoplay: '' });
const ambCanvas = h('canvas#ambient');
const imm = h('div#imm');
const wins = h('div#wins');
const scrim = h('div#wscrim');
const modLayer = h('div#modlayer');
const ui = h('div#layer-ui', scrim, modLayer);
const hint = h('div#hint.glass.off', { 'aria-live': 'polite' });
const pdots = h('div#pdots', h('i.cam'), h('i.mic'));
const root = h('div#app', h('div#bg', video, ambCanvas, h('div#dim')), imm, wins, ui, hint, pdots);
document.body.append(root);

camera.attach(video);
input.init(root);
wm.init(wins, imm);
const wheel = new Wheel(ui);
input.wheel = wheel;
const ambient = new Ambient(ambCanvas);

/** App-wide events (tutorial, modifications). */
const events = new Emitter();

// ---------------------------------------------------------------- shared context for apps
let installPrompt = null;
const ctx = {
  input, wm, apps, settings, toast, sfx, camera, tracker, assistant, timers, notes, events, mods,
  capturePhoto: (o) => capturePhoto(o),
  openMenu: (x, y) => openMenu(x ?? innerWidth / 2, y ?? innerHeight / 2, 'sticky'),
  startTutorial: () => tutorial.start(),
  canInstall: () => !!installPrompt,
  install: async () => {
    if (!installPrompt) return false;
    installPrompt.prompt();
    const r = await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    return r?.outcome === 'accepted';
  },
};
apps.setContext(ctx);

// ---------------------------------------------------------------- control center + wheel
const cc = new ControlCenter(ui, {
  openApp: (id, opts) => apps.open(id, null, opts || {}),
  openAssistant: () => assistant.open({ via: 'menu', fromClick: true }),
  closeMenu: () => wheel.close(),
});
cc.onListenChip = () => {
  voice.kick();
  startClap();
};
// narrow screens (iPad in Split View): the control center sits at the bottom (cc.css), the wheel opens above it
wheel.floor = () => (innerWidth <= 760 ? cc.panel.offsetTop - 12 : innerHeight);

function wheelItems() {
  return apps.all().map((a) => ({
    id: a.id,
    name: a.name,
    hint: a.hint,
    tile: appTile(a.id, a.color, a.glyph),
    action: (rect) => apps.open(a.id, rect),
  }));
}
wheel.setItems(wheelItems());
apps.on('change', () => {
  wheel.setItems(wheelItems());
  assistant.apps = apps.vocab();
  ai.setTools(makeTools());
});

let menuOpens = 0;
function openMenu(x, y, mode = 'sticky', pointerId = null) {
  if (assistant.isOpen || tutorial.blocking) return;
  wheel.open(x, y, mode, pointerId);
}
wheel.on('open', (mode) => {
  scrim.classList.add('on');
  cc.show(mode === 'sticky');
  hideHint(++menuOpens >= 3);
  events.emit('wheel:open', mode);
});
wheel.on('sticky', () => cc.setInteractive(true));
wheel.on('select', (it) => events.emit('wheel:select', it.id));
wheel.on('close', () => {
  scrim.classList.remove('on');
  cc.hide();
  events.emit('wheel:close');
});
scrim.addEventListener('pointerdown', (e) => {
  if (wheel.isOpen && !wheel.tracking) {
    e.preventDefault();
    wheel.close();
  }
});

// ---------------------------------------------------------------- assistant
assistant.init(ui);
assistant.apps = apps.vocab();
assistant.run = runIntent;
assistant.on('open', (via) => {
  wheel.close();
  events.emit('assistant:open', via);
});
assistant.on('close', () => events.emit('assistant:close'));
assistant.on('connect', () => apps.open('settings', null, { section: 'claude' }));
apps.launchers.assistant = () => assistant.open({ via: 'menu', fromClick: true });
apps.launchers.tutorial = () => tutorial.start();

// ---------------------------------------------------------------- gestures, pointer, keyboard
input.on('menuDown', (x, y) => {
  if (assistant.isOpen || tutorial.blocking) return;
  if (wheel.isOpen && !wheel.tracking) {
    wheel.close();
    return;
  }
  openMenu(x, y, 'track');
});
// the fingers move while they part: choose the app the hand rested on just before letting go
input.on('menuUp', (at) => wheel.release({ at, lookback: 120, dwell: 150 }));
input.on('bgHold', (x, y, id) => openMenu(x, y, 'track', id));
input.on('context', (x, y) => {
  if (assistant.isOpen) return;
  if (wheel.isOpen) wheel.close();
  else openMenu(x, y, 'sticky');
});
input.on('twoFingerTap', () => !tutorial.blocking && assistant.toggle({ via: 'touch', fromClick: true }));
input.on('pose', (to, from) => events.emit('pose', to, from));
let grabbed = null; // 'window' or the id of the immersive app
input.on('grab', (on) => events.emit('grab', on, grabbed));
input.on('handPress', (pt) => {
  events.emit('pinch', pt);
  if (wheel.isOpen && !wheel.tracking) {
    const t = input.hand.target;
    if (!t || !(wheel.el.contains(t) || cc.el.contains(t))) wheel.close();
    return;
  }
  const w = wm.windowAt(pt.x, pt.y, 0);
  if (w) wm.focus(w);
});
input.on('swipe', (dir) => {
  events.emit('swipe', dir);
  if (assistant.isOpen || wheel.isOpen) return;
  if (tutorial.onSwipe(dir)) return;
  if (wm.focused?.spec.onSwipe?.(dir)) return;
  wm.cycle(dir === 'left' ? 1 : -1);
});
input.on('holdDone', (kind) => {
  events.emit('hold', kind);
  if (tutorial.onHold(kind)) return;
  const f = wm.focused;
  if (f?.spec.onHold?.(kind)) return;
  if (kind === 'victory') {
    if (assistant.isOpen) assistant.close();
    wheel.close();
    capturePhoto();
  } else if (kind === 'thumbsUp') confirmPrimary();
});

/** Thumbs-up: press the main button of whatever is in front. */
function confirmPrimary() {
  if (wheel.isOpen && wheel.hovered >= 0) {
    wheel.enter();
    return true;
  }
  const scopes = [
    tutorial.active ? tutorial.el : null,
    assistant.isOpen ? assistant.el : null,
    wheel.isOpen ? cc.el : null,
    wm.focused?.wrap,
  ];
  for (const s of scopes) {
    if (!s) continue;
    const b = [...s.querySelectorAll('[data-primary]')].find((el) => !el.disabled && !el.closest('[hidden], [inert]') && el.getClientRects().length);
    if (b) {
      b.animate?.([{ transform: 'scale(0.9)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.9,.25,1.2)' });
      b.click();
      return true;
    }
  }
  sfx.play('error');
  return false;
}

input.grabProvider = (cx, cy) => {
  if (assistant.isOpen || wheel.isOpen || tutorial.blocking) return null;
  const w = wm.windowAt(cx, cy);
  if (w) {
    grabbed = 'window';
    return wm.grabHandler(w);
  }
  const im = wm.immersive;
  if (im?.api?.grab) {
    grabbed = im.app;
    return im.api.grab(cx, cy);
  }
  return null;
};
input.zoomProvider = (z) => {
  if (assistant.isOpen || wheel.isOpen || tutorial.blocking) return null;
  events.emit('zoom');
  const c = z?.center;
  const w = c ? wm.windowAt(c.x, c.y) : null;
  if (w) {
    wm.focus(w);
    return wm.zoomHandler();
  }
  const im = wm.immersive;
  if (im?.api?.zoom) return im.api.zoom(z);
  // two hands may zoom the window in front from anywhere; two fingers only what lies between them
  return z?.src === 'touch' ? null : wm.zoomHandler();
};

const isEditable = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset)$/i.test(el.type)) || el.isContentEditable);
let mouse = { x: innerWidth / 2, y: innerHeight * 0.6 };
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') mouse = { x: e.clientX, y: e.clientY };
}, { passive: true });

addEventListener('keydown', (e) => {
  if (e.isTrusted) unlock();
  if (e.defaultPrevented || e.isComposing) return;
  const editing = isEditable(e.target);
  if (e.key === 'Escape') {
    if (tutorial.onEscape()) return;
    if (assistant.isOpen) return assistant.close();
    if (wheel.isOpen) return wheel.close();
    if (wm.focused?.spec.onKey?.(e)) return;
    // the first Esc leaves a text field, the next one closes the window in front (like the open hand)
    if (editing) return void e.target.blur();
    const f = wm.focused;
    if (f?.spec.onBack?.()) return;
    if (f) wm.close(f);
    return;
  }
  if (editing || e.altKey || tutorial.blocking) return;
  if (wheel.isOpen) {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown') return void (e.preventDefault(), wheel.step(1));
    if (k === 'ArrowLeft' || k === 'ArrowUp') return void (e.preventDefault(), wheel.step(-1));
    if (k === 'Enter' && wheel.hovered >= 0) return void (e.preventDefault(), wheel.enter());
  }
  // the app in front gets the key first (undo, delete, arrows ...)
  if (!assistant.isOpen && !wheel.isOpen && wm.focused?.spec.onKey?.(e)) return e.preventDefault();
  if (e.ctrlKey || e.metaKey) return;
  // space on a focused button presses it, as usual
  if (e.key === ' ' && e.target?.closest?.('button, [role=switch], a, .sl')) return;
  switch (e.key) {
    case ' ':
    case 'm':
    case 'M':
      e.preventDefault();
      if (assistant.isOpen) return;
      if (wheel.isOpen) wheel.close();
      else openMenu(mouse.x, mouse.y, 'sticky');
      break;
    case 'a':
    case 'A':
      e.preventDefault();
      assistant.toggle({ via: 'key', fromClick: true });
      break;
    case 'f':
    case 'F':
      toggleFullscreen();
      break;
  }
});

function toggleFullscreen() {
  const d = document, el = d.documentElement;
  try {
    // Safari on iPad only knows the prefixed versions before iPadOS 16.4
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen)?.call(d)?.catch?.(() => {});
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' })?.catch?.(() => {});
  } catch {}
}

// ---------------------------------------------------------------- touch screens (iPad)
// Safari's own pinch zoom must never scale the page: two fingers belong to the app (windows, drawings, 3D objects)
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
// the on-screen keyboard covers the lower part of the screen: --kb lifts what sits at the bottom (the assistant's input bar)
if (window.visualViewport) {
  const vv = window.visualViewport;
  const root = document.documentElement;
  let kbPx = 0;
  const onViewport = () => {
    const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    const px = kb > 40 && vv.scale < 1.05 ? kb : 0;
    if (px === kbPx) return;
    kbPx = px;
    root.style.setProperty('--kb', px + 'px');
    root.classList.toggle('kb', px > 0);
  };
  vv.addEventListener('resize', onViewport);
  vv.addEventListener('scroll', onViewport);
}
// browsers without overflow: clip can still scroll the root to show a focused field: snap it back
root.addEventListener('scroll', () => { if (root.scrollTop || root.scrollLeft) root.scrollTo(0, 0); });
// Safari scrolls the page to show a focused field and does not always scroll it back
document.addEventListener('focusout', () => setTimeout(() => {
  if (!isEditable(document.activeElement) && (scrollX || scrollY)) scrollTo(0, 0);
}, 80));

// ---------------------------------------------------------------- unlocking audio and speech
let unlocked = false;
const unlockPill = h('button.unlock.glass', { hidden: true, 'aria-label': 'Ton und Sprache aktivieren' },
  h('span.dot'), h('span', { text: coarsePointer ? 'Einmal tippen, um Ton und Sprache zu aktivieren' : 'Einmal klicken, um Ton und Sprache zu aktivieren' }));
ui.append(unlockPill);
/** Browsers only allow audio, speech and the microphone after a real click or key press. */
function unlock() {
  if (unlocked) {
    // the system may have suspended audio since (iPadOS after the background, a call): the next gesture resumes it
    if (!sfx.unlocked) sfx.unlock();
    return;
  }
  unlocked = true;
  sfx.unlock();
  tts.unlock();
  voice.kick();
  startClap();
  if (!unlockPill.hidden) {
    unlockPill.classList.add('gone');
    setTimeout(() => (unlockPill.hidden = true), 500);
  }
}
// iPad and iPhone accept the end of a touch (touchend, click) as such a gesture, but not the moment a finger
// lands: touches therefore unlock when the finger lifts, mouse and pen right away.
const unlockOn = (e) => {
  if (!e.isTrusted || (e.type === 'pointerdown' && e.pointerType === 'touch')) return;
  unlock();
};
for (const type of ['pointerdown', 'touchend', 'click']) document.addEventListener(type, unlockOn, { capture: true, passive: true });

// ---------------------------------------------------------------- camera, hands, listening
async function startCamera() {
  if (!settings.get('cameraOn')) {
    camera.stop();
    tracker.stop();
    syncHandStatus();
    return;
  }
  const ok = await camera.start();
  if (!ok && camera.error && settings.get('cameraOn')) toast(camera.errorText(), { icon: 'cameraOff', ms: 7000 });
  syncHand();
}
function syncHand() {
  if (settings.get('handControl') && camera.active) tracker.start().then(syncHandStatus);
  else tracker.stop();
  syncHandStatus();
}
function syncHandStatus() {
  let s;
  if (!settings.get('handControl')) s = 'off';
  else if (!camera.active) s = 'nocam';
  else if (tracker.status === 'running') s = tracker.engine.present ? 'visible' : 'ready';
  else if (tracker.status === 'ready') s = 'ready';
  else if (tracker.status === 'error') s = 'error';
  else s = 'loading';
  status.set('hand', s);
  updateHint();
}
tracker.on('status', (s, p) => {
  status.set('handProgress', p || 0);
  syncHandStatus();
});
tracker.engine.on('found', syncHandStatus);
tracker.engine.on('lost', syncHandStatus);
camera.on('state', () => {
  status.set('camera', camera.active ? 'on' : camera.error || 'off');
  pdots.querySelector('.cam').classList.toggle('on', camera.active);
  if (camera.active) ambient.stop();
  else ambient.start();
  syncHandStatus();
});

function startListening() {
  if (settings.get('listen')) voice.start();
  else voice.stop();
  startClap();
}
function startClap() {
  if (settings.get('listen') && settings.get('clap') && clap.supported) clap.start();
  else clap.stop();
}
// ---------------------------------------------------------------- back from the background
// iPadOS ends camera and microphone while INFINITI is in the background or another app takes them (other
// systems sometimes do the same). As soon as INFINITI is visible again, everything that should run returns.
let reviveT = 0;
function revive() {
  if (document.hidden) return;
  if (settings.get('cameraOn')) {
    if (camera.active) camera.resume();
    else if (!camera.starting) startCamera();
  }
  if (settings.get('listen') && settings.get('clap') && !clap.running) startClap();
  if (settings.get('listen')) voice.kick();
}
const reviveSoon = () => {
  clearTimeout(reviveT);
  reviveT = setTimeout(revive, 600);
};
document.addEventListener('visibilitychange', reviveSoon);
addEventListener('pageshow', (e) => e.persisted && reviveSoon());
camera.on('lost', reviveSoon);
clap.on('lost', reviveSoon);

const syncMicDot = () => pdots.querySelector('.mic').classList.toggle('on', voice.state === 'on' || status.get('clap') === 'on');
voice.on('state', syncMicDot);
status.on('change:clap', syncMicDot);

// ---------------------------------------------------------------- settings that change the whole app
// the camera picture behind the app; the same three filters in every look, so a change fades smoothly
const CAM_LOOKS = {
  color: 'saturate(1) brightness(1) contrast(1)',
  muted: 'saturate(0.3) brightness(0.86) contrast(1.05)',
  mono: 'saturate(0) brightness(0.84) contrast(1.1)',
};
/** Relative luminance (0 black … 1 white) of a #rrggbb color. */
function luminance(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  if (!Number.isFinite(n)) return 0;
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
function applyLook() {
  const root = document.documentElement;
  const rs = root.style;
  const accent = /^#[0-9a-f]{6}$/i.test(settings.get('accent')) ? settings.get('accent') : DEFAULTS.accent;
  // light accents (white, silver, orange, light blue) carry dark text and a neutral text selection
  const light = luminance(accent) > 0.36;
  rs.setProperty('--accent', accent);
  rs.setProperty('--on-accent', light ? '#111' : '#fff');
  rs.setProperty('--sel', light ? 'rgba(255, 255, 255, 0.26)' : `color-mix(in srgb, ${accent} 55%, transparent)`);
  rs.setProperty('--dim', String(settings.get('dim')));
  rs.setProperty('--cam-f', CAM_LOOKS[settings.get('camLook')] || CAM_LOOKS.mono);
  root.classList.toggle('mono-ic', settings.get('iconStyle') !== 'color');
  root.classList.toggle('reduce', !!settings.get('reduceMotion') || motionQuery.matches);
}
motionQuery.addEventListener?.('change', applyLook);
const LOOK_KEYS = new Set(['accent', 'dim', 'camLook', 'iconStyle', 'reduceMotion', '*']);
settings.on('change', (k) => {
  if (LOOK_KEYS.has(k)) applyLook();
  if (k === 'cameraOn' || k === '*') startCamera();
  if (k === 'cameraId' && settings.get('cameraOn')) {
    camera.stop();
    tracker.stop();
    startCamera();
  }
  if (k === 'handControl') syncHand();
  if (k === 'listen' || k === '*') startListening();
  if (k === 'clap') startClap();
});

// ---------------------------------------------------------------- start hint
let hintGone = false;
function updateHint() {
  if (hintGone) return;
  const handOn = status.get('hand') === 'visible' || status.get('hand') === 'ready';
  const html = coarsePointer
    ? handOn
      ? '<b>Lange drücken</b> oder <b>Daumen + Mittelfinger</b> öffnet das Menü'
      : '<b>Lange auf den Hintergrund drücken</b> öffnet das Menü'
    : handOn
      ? '<b>Daumen + Mittelfinger</b> zusammen öffnet das Menü'
      : '<b>Rechtsklick</b> oder <b>Leertaste</b> öffnet das Menü';
  if (hint._html !== html) {
    hint._html = html;
    hint.innerHTML = appTile('gestures', '#64d2ff') + `<span>${html}</span>`;
  }
}
function showHint() {
  if (hintGone || settings.get('hintsDone') || !settings.get('tutorialDone')) return;
  updateHint();
  setTimeout(() => !hintGone && !tutorial.active && hint.classList.remove('off'), 1200);
  setTimeout(() => hideHint(), 18000);
}
function hideHint(forever = false) {
  hint.classList.add('off');
  hintGone = true;
  if (forever) settings.set('hintsDone', true);
}

// ---------------------------------------------------------------- timers that end anywhere in the app
timers.on('done', (t) => {
  const what = t.label ? `„${t.label}“` : 'Dein Timer';
  toast(`${what} ist abgelaufen`, { icon: 'timer', ms: 9000, action: { label: 'OK', fn: () => {} } });
  if (!assistant.isOpen) tts.speak(`${what} ist abgelaufen.`);
});

// ---------------------------------------------------------------- what the assistant can do
// [singular, plural, grammatical gender]
const SHAPE_NAMES = {
  cube: ['Würfel', 'Würfel', 'm'],
  sphere: ['Kugel', 'Kugeln', 'f'],
  cylinder: ['Zylinder', 'Zylinder', 'm'],
  torus: ['Ring', 'Ringe', 'm'],
  cone: ['Kegel', 'Kegel', 'm'],
  pyramid: ['Pyramide', 'Pyramiden', 'f'],
};
const SETTING_INFO = {
  cameraOn: ['boolean', 'Kamera'], listen: ['boolean', 'Zuhören'], sounds: ['boolean', 'Töne'], speak: ['boolean', 'Antworten vorlesen'],
  showSkeleton: ['boolean', 'Hand-Skelett'], handControl: ['boolean', 'Handsteuerung'], clap: ['boolean', 'Klatschen'], wakeWord: ['boolean', 'Weckwort'],
  reduceMotion: ['boolean', 'Bewegung reduzieren'], mirror: ['boolean', 'Spiegeln'], gestureHints: ['boolean', 'Gestenhinweise'],
  dim: ['number', 'Abdunkeln', 0, 0.8], volume: ['number', 'Lautstärke', 0, 1], reach: ['number', 'Reichweite', 1, 2.2],
  magnet: ['number', 'Magnet', 0, 1], rate: ['number', 'Sprechtempo', 0.7, 1.4],
  accent: ['color', 'Akzentfarbe'], model: ['model', 'Modell'], aiMode: ['mode', 'Antwortmodus'], hand: ['hand', 'Steuerhand'],
  camLook: ['camlook', 'Kamerabild'], iconStyle: ['icons', 'App-Symbole'],
};
const MODEL_IDS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const appName = (id) => apps.get(id)?.name || id;
const fmtClock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function durText(s) {
  s = Math.round(s);
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const parts = [];
  if (hh) parts.push(hh === 1 ? 'eine Stunde' : hh + ' Stunden');
  if (m) parts.push(m === 1 ? 'eine Minute' : m + ' Minuten');
  if (sec) parts.push(sec === 1 ? 'eine Sekunde' : sec + ' Sekunden');
  return parts.join(' und ') || '0 Sekunden';
}

async function studioAdd(shape, color, count = 1) {
  const w = await apps.open('studio');
  if (!w) return 0;
  const mod = await import('./apps/studio.js');
  return mod.active?.add(shape, color || null, count) || 0;
}
async function studioClear() {
  const mod = await import('./apps/studio.js');
  if (!mod.active) return false;
  mod.active.clear();
  return true;
}
function shapeReply(shape, n) {
  const [one, many, g] = SHAPE_NAMES[shape] || ['Form', 'Formen', 'f'];
  if (n > 1) return `Hier sind ${n} ${many}. Greif sie mit der Faust.`;
  return `Hier ist ${g === 'f' ? 'deine neue' : 'dein neuer'} ${one}. Greif ${g === 'f' ? 'sie' : 'ihn'} mit der Faust.`;
}

function setSetting(key, value) {
  const info = SETTING_INFO[key];
  if (!info) throw new Error('Unbekannte Einstellung');
  const [type, label, min, max] = info;
  let v = value;
  if (type === 'boolean') v = value === true || value === 'true' || value === 'an' || value === 1;
  else if (type === 'number') {
    v = clamp(+value, min, max);
    if (!Number.isFinite(v)) throw new Error('Zahl erwartet');
  } else if (type === 'color') {
    v = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : findColor(norm(String(value)));
    if (!v) throw new Error('Unbekannte Farbe');
  } else if (type === 'model' && !MODEL_IDS.includes(value)) throw new Error('Unbekanntes Modell');
  else if (type === 'mode' && !['fast', 'smart'].includes(value)) throw new Error('fast oder smart erwartet');
  else if (type === 'hand' && !['left', 'right', 'auto'].includes(value)) throw new Error('left, right oder auto erwartet');
  else if (type === 'camlook' && !Object.hasOwn(CAM_LOOKS, value)) throw new Error('color, muted oder mono erwartet');
  else if (type === 'icons' && !['mono', 'color'].includes(value)) throw new Error('mono oder color erwartet');
  settings.set(key, v);
  return type === 'boolean' ? `${label} ist ${v ? 'an' : 'aus'}.` : `${label} ist eingestellt.`;
}

/** Local intents (no Claude needed). Returns the spoken reply, or '' to let Claude answer. */
async function runIntent(it) {
  switch (it.type) {
    case 'time':
      return `Es ist ${fmtClock.format(new Date())} Uhr.`;
    case 'date':
      return `Heute ist ${fmtDay.format(new Date())}.`;
    case 'timer':
      timers.start(it.seconds);
      assistant.chip('Timer ' + durText(it.seconds), 'timer');
      return `Dein Timer für ${durText(it.seconds)} läuft.`;
    case 'open': {
      if (it.app === 'assistant') return 'Ich bin schon da. Was kann ich tun?';
      if (it.app === 'tutorial') {
        assistant.afterReply(() => tutorial.start());
        return 'Ich starte das Tutorial.';
      }
      if (!apps.get(it.app)) return '';
      await apps.open(it.app);
      assistant.afterReply();
      return `${appName(it.app)} ist offen.`;
    }
    case 'photo':
      if (!camera.active) return 'Die Kamera ist aus. Schalte sie ein, dann mache ich ein Foto.';
      assistant.afterReply(() => capturePhoto({ countdown: 3 }));
      return 'Bitte lächeln!';
    case 'note': {
      const n = notes.add(it.text);
      assistant.chip('Notiz gespeichert', 'note');
      return `Notiert: ${noteTitle(n)}`;
    }
    case 'studio': {
      const n = await studioAdd(it.shape, it.color, it.count);
      if (!n) return 'Im Studio ist gerade kein Platz mehr.';
      assistant.afterReply();
      return shapeReply(it.shape, n);
    }
    case 'closeAll':
      if (!wm.list.length) return 'Es ist kein Fenster offen.';
      wm.closeAll();
      return 'Alle Fenster sind zu.';
    case 'close':
      if (it.app === 'assistant') {
        setTimeout(() => assistant.close(), 200);
        return 'Bis gleich.';
      }
      return wm.close(it.app) ? `${appName(it.app)} ist zu.` : `${appName(it.app)} ist gar nicht offen.`;
    case 'closeTop': {
      const f = wm.focused;
      if (!f) return 'Es ist kein Fenster offen.';
      wm.close(f);
      return `${f.title} ist zu.`;
    }
    case 'set':
      return setSetting(it.key, it.value);
    case 'tutorial':
      assistant.afterReply(() => tutorial.start());
      return 'Ich starte das Tutorial.';
    case 'menu':
      assistant.afterReply(() => openMenu(innerWidth / 2, innerHeight * 0.62, 'sticky'));
      return 'Hier ist das Menü.';
    default:
      return '';
  }
}

function makeTools() {
  const ids = apps.all().map((a) => a.id);
  const str = (v, max = 4000) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  return [
    {
      name: 'open_app',
      description: 'Öffnet eine App oder holt sie nach vorn. Für settings kann section direkt einen Bereich zeigen. Der Assistent schließt sich nach der Antwort, damit der Nutzer die App sieht.',
      input_schema: {
        type: 'object',
        properties: {
          app: { type: 'string', enum: ids },
          section: { type: 'string', enum: ['claude', 'hand', 'camera', 'voice', 'look', 'data'], description: 'Nur für app=settings' },
        },
        required: ['app'],
      },
      validate: (i) => (ids.includes(i?.app) ? null : 'app muss eine dieser IDs sein: ' + ids.join(', ')),
      execute: async ({ app, section }) => {
        if (app === 'assistant') return 'Der Assistent ist bereits offen.';
        if (app === 'tutorial') {
          assistant.afterReply(() => tutorial.start());
          return 'Das Tutorial startet nach deiner Antwort.';
        }
        await apps.open(app, null, section ? { section } : {});
        assistant.afterReply();
        return `${appName(app)} ist offen.`;
      },
    },
    {
      name: 'close_app',
      description: 'Schließt eine App oder alle Fenster (app = "all").',
      input_schema: { type: 'object', properties: { app: { type: 'string', description: 'App-ID oder "all"' } }, required: ['app'] },
      validate: (i) => (i?.app === 'all' || ids.includes(i?.app) ? null : 'Unbekannte App'),
      execute: ({ app }) => {
        if (app === 'all') {
          wm.closeAll();
          return 'Alle Fenster geschlossen.';
        }
        return wm.close(app) ? `${appName(app)} geschlossen.` : `${appName(app)} war nicht offen.`;
      },
    },
    {
      name: 'create_note',
      description: 'Speichert eine neue Notiz. Die erste Zeile wird der Titel.',
      input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      validate: (i) => (str(i?.text, 20000) ? null : 'text fehlt'),
      execute: ({ text }) => {
        const n = notes.add(text.trim());
        assistant.chip('Notiz gespeichert', 'note');
        return `Notiz „${noteTitle(n)}“ gespeichert.`;
      },
    },
    {
      name: 'list_notes',
      description: 'Liest die neuesten Notizen (Titel und Anfang).',
      input_schema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } } },
      validate: (i) => (i?.limit === undefined || (Number.isInteger(i.limit) && i.limit >= 1 && i.limit <= 20) ? null : 'limit muss 1 bis 20 sein'),
      execute: ({ limit = 8 }) => {
        const l = notes.list().slice(0, limit);
        if (!l.length) return 'Es gibt keine Notizen.';
        return l.map((n) => `- ${noteTitle(n)}: ${n.text.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n');
      },
    },
    {
      name: 'set_timer',
      description: 'Startet einen Timer.',
      input_schema: {
        type: 'object',
        properties: { seconds: { type: 'integer', minimum: 1, maximum: 86400 }, label: { type: 'string', description: 'Optionaler kurzer Name, z. B. „Pizza“' } },
        required: ['seconds'],
      },
      validate: (i) => (Number.isInteger(i?.seconds) && i.seconds >= 1 && i.seconds <= 86400 ? null : 'seconds muss eine ganze Zahl von 1 bis 86400 sein'),
      execute: ({ seconds, label }) => {
        timers.start(seconds, typeof label === 'string' ? label : '');
        assistant.chip('Timer ' + durText(seconds), 'timer');
        return `Timer über ${durText(seconds)} läuft.`;
      },
    },
    {
      name: 'take_photo',
      description: 'Macht nach deiner Antwort ein Foto vom Bildschirm (Kamerabild mit 3D-Objekten und Zeichnungen). Der Assistent schließt sich dafür.',
      input_schema: { type: 'object', properties: { countdown: { type: 'integer', minimum: 0, maximum: 10, description: 'Sekunden Countdown, Standard 3' } } },
      validate: (i) => (i?.countdown === undefined || (Number.isInteger(i.countdown) && i.countdown >= 0 && i.countdown <= 10) ? null : 'countdown muss 0 bis 10 sein'),
      execute: ({ countdown = 3 }) => {
        if (!camera.active) return 'Die Kamera ist aus, darum geht gerade kein Foto.';
        assistant.afterReply(() => capturePhoto({ countdown }));
        return `Das Foto wird nach deiner Antwort mit ${countdown} Sekunden Countdown aufgenommen.`;
      },
    },
    {
      name: 'studio_add',
      description: 'Erstellt 3D-Formen im 3D Studio (öffnet es dazu). Der Nutzer greift sie mit der Faust.',
      input_schema: {
        type: 'object',
        properties: {
          shape: { type: 'string', enum: Object.keys(SHAPE_NAMES) },
          color: { type: 'string', description: 'Hex-Farbe wie #ff453a oder ein deutscher Farbname' },
          count: { type: 'integer', minimum: 1, maximum: 12 },
        },
        required: ['shape'],
      },
      validate: (i) => {
        if (!SHAPE_NAMES[i?.shape]) return 'shape muss cube, sphere, cylinder, torus, cone oder pyramid sein';
        if (i.count !== undefined && !(Number.isInteger(i.count) && i.count >= 1 && i.count <= 12)) return 'count muss 1 bis 12 sein';
        return null;
      },
      execute: async ({ shape, color, count = 1 }) => {
        const c = typeof color === 'string' ? (/^#[0-9a-f]{6}$/i.test(color) ? color : findColor(norm(color))) : null;
        const n = await studioAdd(shape, c, count);
        if (n) assistant.afterReply();
        return n ? `${n} × ${SHAPE_NAMES[shape][0]} erstellt.` : 'Das Studio ist voll (höchstens 40 Objekte).';
      },
    },
    {
      name: 'studio_clear',
      description: 'Entfernt alle Objekte aus dem 3D Studio.',
      input_schema: { type: 'object', properties: {} },
      validate: () => null,
      execute: async () => ((await studioClear()) ? 'Das Studio ist leer.' : 'Das 3D Studio ist nicht offen.'),
    },
    {
      name: 'set_setting',
      description:
        'Ändert eine Einstellung. Schlüssel: ' +
        Object.entries(SETTING_INFO).map(([k, v]) => `${k} (${v[1]}, ${v[0]}${v[0] === 'number' ? ' ' + v[2] + '–' + v[3] : ''})`).join(', ') +
        '. model: ' + MODEL_IDS.join(' | ') + '. aiMode: fast | smart. hand: left | right | auto. camLook: color | muted | mono (Kamerabild farbig, gedämpft, schwarzweiß). iconStyle: mono (graphitgraue Symbole) | color. color: Hex wie #f2f2f7 (Weiß, Standard) oder #0a84ff.',
      input_schema: {
        type: 'object',
        properties: {
          key: { type: 'string', enum: Object.keys(SETTING_INFO) },
          value: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
        },
        required: ['key', 'value'],
      },
      validate: (i) => (SETTING_INFO[i?.key] && i.value !== undefined && i.value !== null ? null : 'key oder value ungültig'),
      execute: ({ key, value }) => setSetting(key, value),
    },
    {
      name: 'start_tutorial',
      description: 'Startet nach deiner Antwort die Schritt-für-Schritt-Einführung (der Assistent schließt sich).',
      input_schema: { type: 'object', properties: {} },
      validate: () => null,
      execute: () => {
        assistant.afterReply(() => tutorial.start());
        return 'Das Tutorial startet nach deiner Antwort.';
      },
    },
    {
      name: 'customize_app',
      description:
        'Verändert INFINITI selbst: Aussehen, neues Verhalten oder eine neue App. Öffnet „Anpassen“; dort schreibt Claude den Code, und der Nutzer bestätigt ihn mit „Installieren“.',
      input_schema: { type: 'object', properties: { request: { type: 'string', description: 'Genaue Beschreibung des Wunsches auf Deutsch' } }, required: ['request'] },
      validate: (i) => (str(i?.request, 2000) ? null : 'request fehlt'),
      execute: async ({ request }) => {
        await apps.open('customize', null, { prompt: request, auto: true });
        assistant.afterReply();
        return 'Die Anpassung wird in „Anpassen“ erstellt. Der Nutzer muss sie danach mit „Installieren“ bestätigen.';
      },
    },
  ];
}
ai.setTools(makeTools());
ai.setContext(() => {
  const d = new Date();
  const lines = [
    `Zeit: ${fmtDay.format(d)}, ${fmtClock.format(d)} Uhr`,
    `Offene Fenster: ${wm.list.map((w) => w.title + (w === wm.focused ? ' (vorn)' : '')).join(', ') || 'keine'}`,
    `Apps: ${apps.all().map((a) => `${a.id} (${a.name})`).join(', ')}`,
    `Kamera: ${camera.active ? 'an' : 'aus'} · Hand: ${status.get('hand')} · Zuhören: ${status.get('listen')}`,
  ];
  if (timers.list.length) lines.push('Timer: ' + timers.list.map((t) => timers.describe(t) + (t.paused ? ' (pausiert)' : '')).join(', '));
  lines.push(`Notizen: ${notes.items.length}`);
  const on = mods.list.filter((m) => m.enabled);
  if (on.length) lines.push('Installierte Anpassungen: ' + on.map((m) => m.name).join(', '));
  return lines.join('\n');
});

// ---------------------------------------------------------------- events for modifications
const modEvents = new Emitter();
events.on('pose', (p) => modEvents.emit('pose', p));
events.on('swipe', (d) => modEvents.emit('swipe', d));
events.on('hold', (k) => modEvents.emit('hold', k));
events.on('pinch', (p) => modEvents.emit('pinch', { x: p.x, y: p.y }));
events.on('assistant:open', () => modEvents.emit('assistantOpen'));
events.on('assistant:close', () => modEvents.emit('assistantClose'));
wm.on('open', (w) => {
  modEvents.emit('windowOpen', w.app);
  events.emit('app:open', w.app);
});
wm.on('close', (w) => {
  modEvents.emit('windowClose', w.app);
  events.emit('app:close', w.app);
});

// ---------------------------------------------------------------- install (PWA) and offline support
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
});
addEventListener('appinstalled', () => {
  installPrompt = null;
  toast('INFINITI ist installiert.', { icon: 'check' });
});
if ('serviceWorker' in navigator && import.meta.env.PROD && !inClaude() && /^https?:$/.test(location.protocol)) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[sw]', e)));
}

// ---------------------------------------------------------------- pairing (npm run ipad)
// The QR code of `npm run ipad` opens the app with #pair=<code>: from then on Claude runs through the proxy on
// that computer and its sign-in. The device keeps only this code, which works nowhere else.
function takePairing() {
  const m = /^#(?:.*&)?pair=([\w-]{32,})(?:&|$)/.exec(location.hash);
  if (!m) return false;
  settings.set('pairToken', m[1]);
  settings.set('proxyUrl', new URL('./claude', location.href).href);
  settings.set('claudeVia', 'proxy');
  // the code does not belong in the address bar, bookmarks or the home screen icon
  history.replaceState(history.state, '', location.pathname + location.search);
  return true;
}

// ---------------------------------------------------------------- boot
async function boot() {
  const paired = takePairing();
  applyLook();
  ambient.start();
  tutorial.init(ui, ctx);
  await Promise.all([ai.init().catch((e) => console.warn('[ai]', e)), tts.init().catch(() => {})]);
  if (paired) toast('Mit dem Computer gekoppelt: Claude nutzt dessen Anmeldung', { icon: 'link', ms: 5000 });
  mods.init({
    apps, wm, toast,
    speak: (t) => tts.speak(t),
    ui: {
      button: (text, onClick, variant = 'lq') => btn(text, onClick, variant === 'primary' ? 'primary' : 'lq'),
      toggle: (o) => toggle(o),
      slider: (o) => slider(o),
      segmented: (opts, v, fn) => segmented(opts, v, fn),
    },
    events: modEvents,
    hand: () => ({ x: input.hand.x, y: input.hand.y, visible: input.handActive, pose: input.hand.pose }),
    notes,
    timers,
    photo: () => capturePhoto(),
    studio: { add: (s, c, n) => studioAdd(s, c, n), clear: () => studioClear() },
    layer: modLayer,
  });
  if (mods.safe) toast('Sicherer Modus: Anpassungen sind ausgeschaltet.', { icon: 'info', ms: 5000 });

  const begin = () => {
    startCamera();
    startListening();
    showHint();
    // without one real click, audio and speech stay silent: ask for it
    setTimeout(() => {
      if (!unlocked && (settings.get('sounds') || settings.get('speak'))) {
        unlockPill.hidden = false;
        unlockPill.classList.remove('gone');
      }
    }, 2500);
  };
  if (!settings.get('welcomed')) {
    // first start: the welcome screen asks, its click starts camera, microphone and sound
    tutorial.welcome({
      onStart: (withTutorial) => {
        unlock();
        settings.set('welcomed', true);
        if (!withTutorial) settings.set('tutorialDone', true);
        begin();
        if (withTutorial) setTimeout(() => tutorial.start(), 650);
      },
    });
  } else begin();
  requestAnimationFrame(() => document.documentElement.classList.add('ready'));
  // a device that was too slow for the blurred glass once starts without it (see Input._fps)
  try {
    if (localStorage.getItem('infiniti.lite')) document.documentElement.classList.add('lite');
  } catch {}
  const bootEl = document.getElementById('boot');
  if (bootEl) {
    bootEl.style.opacity = '0';
    setTimeout(() => bootEl.remove(), 700);
  }
}

addEventListener('error', (e) => console.error('[infiniti]', e.error || e.message));
addEventListener('unhandledrejection', (e) => console.error('[infiniti] promise', e.reason));
boot();
