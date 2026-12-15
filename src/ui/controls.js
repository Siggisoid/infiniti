// Reusable liquid-glass controls (image 1): toggle, slider, segmented control, rows.
import { h, clamp } from '../core/util.js';
import { input } from '../core/input.js';
import { settings } from '../core/store.js';
import { ic } from './icons.js';
import { sfx } from './sfx.js';

/** Subscribe to a setting for as long as the element lives (auto-unsubscribes once detached). */
export function watchSetting(el, key, fn) {
  const born = performance.now();
  const off = settings.on('change:' + key, (v) => {
    if (!el.isConnected && performance.now() - born > 3000) {
      off();
      return;
    }
    fn(v);
  });
  return off;
}

/** iOS-style switch. opts: { checked, onChange(v), label } */
export function toggle({ checked = false, onChange, label = '' } = {}) {
  const b = h('button.tg', { role: 'switch', 'aria-checked': String(!!checked), 'aria-label': label });
  b.addEventListener('click', () => {
    const v = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(v));
    sfx.play('tick');
    onChange?.(v);
  });
  b.set = (v) => b.setAttribute('aria-checked', String(!!v));
  return b;
}

/** Toggle bound to a boolean setting. */
export function settingToggle(key, label, after) {
  const t = toggle({ checked: settings.get(key), label, onChange: (v) => { settings.set(key, v); after?.(v); } });
  watchSetting(t, key, (v) => t.set(v));
  return t;
}

/**
 * Slider with a glass knob that grows into a lens while dragged.
 * opts: { value, min, max, step, rainbow, label, onInput(v), onChange(v), format(v) }
 */
export function slider(opts = {}) {
  const { min = 0, max = 1, step = 0, rainbow = false, label = '' } = opts;
  let value = clamp(opts.value ?? min, min, max);
  const kn = h('div.kn');
  const el = h('div.sl' + (rainbow ? '.rainbow' : ''), { role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max },
    h('div.tr', h('div.fi')), kn);
  const KW = 40;
  const norm = (v) => (max === min ? 0 : (v - min) / (max - min));
  const render = () => {
    el.style.setProperty('--v', norm(value).toFixed(4));
    el.setAttribute('aria-valuenow', String(value));
    if (opts.format) el.setAttribute('aria-valuetext', opts.format(value));
  };
  const setFromX = (x) => {
    const r = el.getBoundingClientRect();
    let t = clamp((x - r.left - KW / 2) / Math.max(1, r.width - KW), 0, 1);
    let v = min + t * (max - min);
    if (step) v = Math.round(v / step) * step;
    v = clamp(+v.toFixed(6), min, max);
    if (v !== value) {
      const prevTick = step ? Math.round(value / step) : null;
      value = v;
      render();
      if (step && Math.round(v / step) !== prevTick && (max - min) / step <= 24) sfx.play('tick');
      opts.onInput?.(value);
    }
  };
  input.bind(el, {
    down: (p) => {
      el.classList.add('drag');
      setFromX(p.x);
    },
    move: (p) => setFromX(p.x),
    up: () => {
      el.classList.remove('drag');
      opts.onChange?.(value);
    },
    cancel: () => el.classList.remove('drag'),
  });
  el.addEventListener('keydown', (e) => {
    const d = step || (max - min) / 20;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') value = clamp(value + d, min, max);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') value = clamp(value - d, min, max);
    else return;
    e.preventDefault();
    render();
    opts.onInput?.(value);
    opts.onChange?.(value);
  });
  el.set = (v) => {
    value = clamp(v, min, max);
    render();
  };
  el.get = () => value;
  render();
  return el;
}

/** Slider bound to a numeric setting. */
export function settingSlider(key, opts = {}) {
  const s = slider({ ...opts, value: settings.get(key), onInput: (v) => { settings.set(key, v); opts.onInput?.(v); } });
  watchSetting(s, key, (v) => s.set(v));
  return s;
}

/** Segmented control. options: [{value, label, icon}] */
export function segmented(options, value, onChange, label = '') {
  const el = h('div.seg', { role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) => {
    const b = h('button', { role: 'radio', 'aria-checked': String(o.value === value), 'data-v': String(o.value) });
    if (o.icon) b.insertAdjacentHTML('beforeend', ic[o.icon] || '');
    if (o.label) b.append(h('span', { text: o.label }));
    if (o.title) b.setAttribute('aria-label', o.title);
    b.classList.toggle('on', o.value === value);
    b.addEventListener('click', () => {
      el.set(o.value);
      sfx.play('tick');
      onChange?.(o.value);
    });
    return b;
  });
  el.append(...btns);
  el.set = (v) => {
    value = v;
    options.forEach((o, i) => {
      btns[i].classList.toggle('on', o.value === v);
      btns[i].setAttribute('aria-checked', String(o.value === v));
    });
  };
  el.get = () => value;
  return el;
}

/** Segmented control bound to a setting. */
export function settingSeg(key, options, label) {
  const s = segmented(options, settings.get(key), (v) => settings.set(key, v), label);
  watchSetting(s, key, (v) => s.set(v));
  return s;
}

/** A settings-style row: icon, title, subtitle and a trailing control. */
export function row({ icon, color = 'var(--accent)', title, sub, control, onClick } = {}) {
  const r = h('div.row');
  if (icon) r.append(h('span.ico', { style: { background: color }, html: ic[icon] || '' }));
  const lbl = h('div.lbl', h('b', { text: title || '' }));
  if (sub) lbl.append(h('small', { text: sub }));
  r.append(lbl);
  if (control) r.append(control);
  if (onClick) {
    r.setAttribute('data-t', '');
    r.setAttribute('role', 'button');
    r.classList.add('tap');
    r.addEventListener('click', onClick);
  }
  return r;
}

/** Row with a full-width slider under the title. */
export function sliderRow({ icon, color, title, sub, slider: s }) {
  const r = row({ icon, color, title, sub });
  r.classList.add('col');
  r.append(h('div.slwrap', s));
  return r;
}

/** Round icon button. */
export function roundBtn(icon, label, onClick, cls = '') {
  const b = h('button.rb.lq' + (cls ? '.' + cls : ''), { 'aria-label': label, title: label, html: ic[icon] || icon });
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/** Pill button. */
export function btn(text, onClick, cls = 'lq', icon = null) {
  const b = h('button.btn' + (cls ? '.' + cls.split(' ').join('.') : ''));
  if (icon) b.insertAdjacentHTML('afterbegin', ic[icon] || '');
  b.append(h('span', { text }));
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
