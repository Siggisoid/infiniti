// Fotos: everything taken with INFINITI (camera picture plus 3D objects and drawings).
import { h } from '../core/util.js';
import { photos, store } from '../core/store.js';
import { roundBtn, btn } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { sfx } from '../ui/sfx.js';
import { springAnimate } from '../ui/anim.js';
import { capturePhoto, exportPhoto, shots } from './capture.js';

export const spec = { w: 880, h: 640, minW: 360, minH: 420 };

const fmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export function build(win, ctx, opts = {}) {
  const urls = new Map(); // id -> object URL
  let list = [];
  let idx = -1; // photo shown in the viewer
  let selfTimer = !!store.get('photos.timer', false);
  const url = (p) => {
    if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.blob));
    return urls.get(p.id);
  };

  // ---------- grid ----------
  const grid = h('div.ph-grid');
  const empty = h('div.ph-empty',
    h('span.ph-empty-ico', { html: '<svg viewBox="0 0 64 64"><rect x="8" y="14" width="48" height="38" rx="9"/><circle cx="32" cy="33" r="10"/><path d="M22 14l4-6h12l4 6"/></svg>' }),
    h('b', { text: 'Noch keine Fotos' }),
    h('small', { text: 'Zeig das Victory-Zeichen und halte kurz still, sag „Infiniti, mach ein Foto“ oder tippe auf den Auslöser.' }),
  );
  const scroller = h('div.ph-scroll.scroll', grid, empty);

  // ---------- viewer ----------
  const img = h('img.ph-img', { alt: '', draggable: 'false' });
  const meta = h('div.ph-meta', h('b'), h('small'));
  const prev = roundBtn('chevL', 'Vorheriges Foto', () => step(-1));
  const next = roundBtn('chevR', 'Nächstes Foto', () => step(1));
  const back = roundBtn('grid', 'Alle Fotos', () => closeViewer(), 's');
  const share = roundBtn('download', 'Sichern oder teilen', () => list[idx] && exportPhoto(list[idx]), 's');
  const del = roundBtn('trash', 'Foto löschen', () => remove(idx), 's');
  const viewer = h('div.ph-view', { hidden: true },
    h('div.ph-stage', img, h('div.ph-nav.l', prev), h('div.ph-nav.r', next)),
    h('div.ph-bar', back, meta, share, del),
  );
  const root = h('div.ph', scroller, viewer);

  // ---------- header ----------
  const timerBtn = roundBtn('timer', 'Selbstauslöser (3 Sekunden)', () => {
    selfTimer = !selfTimer;
    store.set('photos.timer', selfTimer);
    timerBtn.classList.toggle('on', selfTimer);
    toast(selfTimer ? 'Selbstauslöser: 3 Sekunden' : 'Selbstauslöser aus', { icon: 'timer', ms: 1600 });
  }, 's');
  timerBtn.classList.toggle('on', selfTimer);
  const shutter = roundBtn('camera', 'Foto aufnehmen', () => capturePhoto({ countdown: selfTimer ? 3 : 0 }), 's');
  shutter.classList.add('ph-shutter');
  shutter.setAttribute('data-primary', '');
  win.addAction(timerBtn);
  win.addAction(shutter);

  function thumb(p, i) {
    const b = h('button.ph-th', { 'aria-label': 'Foto vom ' + fmt.format(p.t) });
    const im = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false', src: url(p) });
    b.append(im);
    b.addEventListener('click', () => openViewer(i, b));
    return b;
  }

  function render() {
    grid.replaceChildren(...list.map(thumb));
    empty.hidden = list.length > 0;
    win.setTitle(list.length ? `Fotos · ${list.length}` : 'Fotos');
    ctx.input.invalidate();
  }

  function openViewer(i, fromEl) {
    if (!list[i]) return;
    idx = i;
    viewer.hidden = false;
    showCurrent();
    const r = fromEl?.getBoundingClientRect();
    const v = viewer.getBoundingClientRect();
    if (r && v.width) {
      const s = r.width / v.width;
      springAnimate(img, [{ transform: `translate(${r.left + r.width / 2 - (v.left + v.width / 2)}px, ${r.top + r.height / 2 - (v.top + v.height / 2)}px) scale(${s})`, opacity: 0.6 }, { transform: 'none', opacity: 1 }], { stiffness: 260, damping: 26 });
    }
    viewer.animate?.([{ backgroundColor: 'rgba(0,0,0,0)' }, { backgroundColor: 'rgba(0,0,0,0.55)' }], { duration: 260, fill: 'none' });
    ctx.input.invalidate();
  }
  function closeViewer() {
    if (viewer.hidden) return;
    const anim = viewer.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in' });
    const fin = () => {
      viewer.hidden = true;
      idx = -1;
      ctx.input.invalidate();
    };
    if (anim) anim.onfinish = fin;
    else fin();
  }
  function showCurrent() {
    const p = list[idx];
    if (!p) return closeViewer();
    img.src = url(p);
    meta.firstChild.textContent = fmt.format(p.t);
    meta.lastChild.textContent = `${idx + 1} von ${list.length} · ${p.w} × ${p.h}`;
    prev.disabled = idx <= 0;
    next.disabled = idx >= list.length - 1;
  }
  function step(d) {
    if (idx < 0) return false;
    const n = idx + d;
    if (n < 0 || n >= list.length) {
      springAnimate(img, [{ transform: `translateX(${-d * 18}px)` }, { transform: 'none' }], { stiffness: 380, damping: 14 });
      return true;
    }
    idx = n;
    showCurrent();
    springAnimate(img, [{ transform: `translateX(${d * 60}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], { stiffness: 260, damping: 26 });
    sfx.play('tick');
    return true;
  }
  async function remove(i) {
    const p = list[i];
    if (!p) return;
    list.splice(i, 1);
    await photos.del(p.id);
    render();
    if (!list.length) closeViewer();
    else {
      idx = Math.min(i, list.length - 1);
      showCurrent();
    }
    sfx.play('close');
    toast('Foto gelöscht', {
      icon: 'trash',
      ms: 5000,
      action: {
        label: 'Rückgängig',
        fn: async () => {
          await photos.put(p);
          list.push(p);
          list.sort((a, b) => b.t - a.t);
          render();
        },
      },
    });
  }

  const offNew = shots.on('new', (p) => {
    list.unshift(p);
    if (idx >= 0) idx++;
    render();
    const first = grid.firstElementChild;
    if (first) springAnimate(first, [{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { stiffness: 240, damping: 20 });
  });

  // swipe left/right flips through photos while one is open
  win.spec.onSwipe = (dir) => (idx >= 0 ? step(dir === 'left' ? 1 : -1) : false);
  win.spec.onKey = (e) => {
    if (idx < 0) return false;
    if (e.key === 'ArrowRight') return step(1);
    if (e.key === 'ArrowLeft') return step(-1);
    if (e.key === 'Escape') {
      closeViewer();
      return true;
    }
    return false;
  };
  win.spec.onBack = () => {
    if (idx < 0) return false;
    closeViewer();
    return true;
  };
  win.onClose(() => {
    offNew();
    for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear();
  });

  photos.all().then((all) => {
    if (win.closed) return;
    list = all;
    render();
    if (opts.latest && list.length) openViewer(0);
  });
  render();
  return root;
}
