// Small notification pills at the top of the screen (animate in and out).
import { h, animateIn, animateOut } from '../core/util.js';
import { ic } from './icons.js';

let box = null;

function ensure() {
  if (box && box.isConnected) return box;
  box = h('div#toasts', { 'aria-live': 'polite' });
  // inside #app so the hand cursor can target toast buttons
  (document.getElementById('app') || document.body).append(box);
  return box;
}

/**
 * toast('Gespeichert', { icon: 'check', ms: 2600, action: { label: 'Rückgängig', fn } })
 * Returns a function that removes the toast.
 */
export function toast(text, opts = {}) {
  const root = ensure();
  const { icon = 'info', ms = 2800, action = null, tone = '' } = opts;
  const el = h('div.toast.glass' + (tone ? '.' + tone : ''), { role: 'status' });
  el.insertAdjacentHTML('afterbegin', ic[icon] || ic.info);
  el.append(h('span.tx', { text: String(text) }));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    animateOut(el);
  };
  if (action) {
    const b = h('button.btn.s.lq', { text: action.label });
    b.addEventListener('click', () => {
      try {
        action.fn();
      } finally {
        close();
      }
    });
    el.append(b);
  }
  // keep at most 3 toasts
  while (root.children.length >= 3) root.firstElementChild.remove();
  root.append(el);
  animateIn(el);
  if (ms > 0) setTimeout(close, ms);
  return close;
}
