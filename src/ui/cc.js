// Control center: clock and status (top left), quick toggles and sliders (top right),
// open windows as tabs (bottom). Appears together with the menu wheel.
import { h } from '../core/util.js';
import { settings } from '../core/store.js';
import { status } from '../core/status.js';
import { input } from '../core/input.js';
import { ic } from './icons.js';
import { wm } from './windows.js';
import { slider } from './controls.js';
import { sfx } from './sfx.js';

const fmtTime = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtDate = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

export class ControlCenter {
  constructor(root, { openApp, openAssistant, closeMenu }) {
    this.openApp = openApp;
    this.openAssistant = openAssistant;
    this.closeMenu = closeMenu;
    this.shown = false;

    this.time = h('div.cc-time');
    this.date = h('div.cc-date');
    this.chips = h('div.cc-chips');
    this.status = h('div.cc-status', this.time, this.date, this.chips);

    // quick toggles
    const tg = (key, icon, iconOff, label, apply) => {
      const b = h('button.cc-t', { 'data-k': key, 'aria-label': label },
        h('span.cc-ti', { html: ic[icon] }),
        h('small', { text: label }));
      b._icon = icon;
      b._iconOff = iconOff;
      b.addEventListener('click', () => {
        const v = !settings.get(key);
        settings.set(key, v);
        apply?.(v);
        sfx.play('tick');
      });
      return b;
    };
    this.toggles = [
      tg('listen', 'mic', 'micOff', 'Zuhören'),
      tg('cameraOn', 'camera', 'cameraOff', 'Kamera'),
      tg('handControl', 'hand', 'hand', 'Hand'),
      tg('sounds', 'volume', 'volume', 'Töne'),
    ];
    const grid = h('div.cc-grid', ...this.toggles);

    this.dimSl = slider({ min: 0, max: 0.8, value: settings.get('dim'), label: 'Kamerabild abdunkeln', onInput: (v) => settings.set('dim', v) });
    this.volSl = slider({ min: 0, max: 1, value: settings.get('volume'), label: 'Lautstärke', onInput: (v) => settings.set('volume', v) });
    const sl = (icon, s) => h('div.cc-sl', h('span.cc-si', { html: ic[icon] }), s);

    const ask = h('button.btn.primary.cc-ask', { 'data-primary': '' });
    ask.insertAdjacentHTML('afterbegin', ic.sparkle);
    ask.append(h('span', { text: 'Assistent' }));
    ask.addEventListener('click', () => {
      this.closeMenu?.();
      this.openAssistant?.();
    });
    const set = h('button.rb.s.lq', { 'aria-label': 'Einstellungen', html: ic.gear });
    set.addEventListener('click', () => {
      this.closeMenu?.();
      this.openApp?.('settings');
    });
    this.panel = h('div.cc-panel.glass', grid, sl('sun', this.dimSl), sl('volume', this.volSl), h('div.cc-row', ask, set));

    this.tabsList = h('div.cc-tabl');
    this.tabs = h('div.cc-tabs.glass', this.tabsList);

    this.el = h('div#cc', { inert: '' }, this.status, this.panel, this.tabs);
    root.append(this.el);

    settings.on('change', (k) => {
      if (k === 'dim') this.dimSl.set(settings.get('dim'));
      if (k === 'volume') this.volSl.set(settings.get('volume'));
      if (this.shown) this.refresh();
    });
    status.on('change', () => this.shown && this.refresh());
    wm.on('change', () => this.shown && this.renderTabs());
  }

  show(interactive) {
    this.shown = true;
    this.el.classList.add('on');
    this.setInteractive(interactive);
    this.refresh();
    this.renderTabs();
    clearInterval(this.clockT);
    this.clockT = setInterval(() => this.tick(), 10000);
  }

  setInteractive(v) {
    this.interactive = v;
    if (v) this.el.removeAttribute('inert');
    else this.el.setAttribute('inert', '');
    this.el.classList.toggle('live', v);
    input.invalidate();
  }

  hide() {
    if (!this.shown) return;
    this.shown = false;
    this.el.classList.remove('on', 'live');
    this.el.setAttribute('inert', '');
    clearInterval(this.clockT);
    input.invalidate();
  }

  tick() {
    const d = new Date();
    this.time.textContent = fmtTime.format(d);
    this.date.textContent = fmtDate.format(d);
  }

  refresh() {
    this.tick();
    for (const b of this.toggles) {
      const k = b.dataset.k;
      const on = !!settings.get(k);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.firstElementChild.innerHTML = ic[on ? b._icon : b._iconOff];
    }
    this.renderChips();
  }

  renderChips() {
    const chips = [];
    const L = status.get('listen');
    const listen = {
      on: ['mic', 'Hört zu · „Infiniti“', 'ok'],
      paused: ['mic', 'Zuhören pausiert', ''],
      gesture: ['mic', 'Tippen, um Zuhören zu starten', 'warn'],
      blocked: ['micOff', 'Mikrofon blockiert', 'warn'],
      unsupported: ['micOff', 'Spracherkennung nicht verfügbar', ''],
      off: ['micOff', 'Zuhören aus', ''],
    }[L] || ['micOff', 'Zuhören aus', ''];
    chips.push({ k: 'listen', icon: listen[0], text: listen[1], tone: listen[2] });
    const H = status.get('hand');
    const pct = Math.round((status.get('handProgress') || 0) * 100);
    const hand = {
      visible: ['hand', 'Hand erkannt', 'ok'],
      ready: ['hand', 'Hand in die Kamera halten', ''],
      loading: ['hand', `Handerkennung lädt ${pct} %`, ''],
      nocam: ['cameraOff', 'Ohne Kamera: Touch & Maus', ''],
      error: ['hand', 'Handerkennung nicht verfügbar', 'warn'],
      off: ['hand', 'Handsteuerung aus', ''],
    }[H] || ['hand', 'Handsteuerung aus', ''];
    chips.push({ k: 'hand', icon: hand[0], text: hand[1], tone: hand[2] });
    const C = status.get('claude');
    chips.push({
      k: 'claude', icon: 'sparkle',
      text: C === 'claude' ? 'Claude verbunden' : C === 'api' ? 'Claude verbunden (API)' : C === 'checking' ? 'Claude wird geprüft …' : 'Claude verbinden',
      // Claude is optional, so "not connected" is an invitation, not a warning
      tone: C === 'claude' || C === 'api' ? 'ok' : '',
    });
    // update in place so a chip under the hand cursor keeps its identity
    this.chipEls ||= {};
    for (const c of chips) {
      let b = this.chipEls[c.k];
      if (!b) {
        b = this.chipEls[c.k] = h('button.chip.glass.cc-chip', { 'data-k': c.k }, h('span.ci'), h('span.ct'));
        b.addEventListener('click', () => this.chipAction(c.k));
        this.chips.append(b);
      }
      const sig = c.icon + '|' + c.text + '|' + c.tone;
      if (b._sig === sig) continue;
      b._sig = sig;
      b.classList.remove('ok', 'warn');
      if (c.tone) b.classList.add(c.tone);
      b.firstElementChild.innerHTML = ic[c.icon];
      b.lastElementChild.textContent = c.text;
    }
  }

  chipAction(k) {
    if (k === 'listen') {
      settings.set('listen', true);
      this.onListenChip?.();
    } else if (k === 'claude') {
      this.closeMenu?.();
      this.openApp?.('settings', { section: 'claude' });
    } else if (k === 'hand') {
      this.closeMenu?.();
      this.openApp?.('gestures');
    }
  }

  renderTabs() {
    const ws = wm.list;
    const items = ws.map((w) => {
      const tab = h('button.cc-tab' + (wm.focused === w ? '.cur' : ''), { 'aria-label': w.title + ' anzeigen' },
        h('span.cc-tt', { html: w.tile }), h('span.cc-tn', { text: w.title }));
      tab.addEventListener('click', () => {
        this.closeMenu?.();
        wm.focus(w, true);
        w.pulse();
      });
      const x = h('button.cc-tabx', { 'aria-label': w.title + ' schließen', html: ic.close });
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        wm.close(w);
      });
      return h('div.cc-tabw', tab, x);
    });
    if (!items.length) items.push(h('div.cc-none', { text: 'Keine offenen Fenster – wähle eine App im Rad' }));
    if (ws.length > 1) {
      const all = h('button.btn.s.lq.cc-all', { text: 'Alle schließen' });
      all.addEventListener('click', () => wm.closeAll());
      items.push(all);
    }
    this.tabsList.replaceChildren(...items);
    input.invalidate();
  }
}
