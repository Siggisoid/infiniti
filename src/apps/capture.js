// Taking photos: exactly what is on screen (camera picture plus 3D objects and drawings).
import { Emitter, h, uid, sleep } from '../core/util.js';
import { camera } from '../core/camera.js';
import { photos, settings } from '../core/store.js';
import { inClaude, cap } from '../core/platform.js';
import { sfx } from '../ui/sfx.js';
import { toast } from '../ui/toast.js';

export const shots = new Emitter();
const layers = new Set();
let busy = false;

/** Register something drawn on top of photos: fn(ctx2d, screenW, screenH) in screen coordinates. */
export function addCaptureLayer(fn) {
  layers.add(fn);
  return () => layers.delete(fn);
}

function overlayRoot() {
  return document.getElementById('layer-ui') || document.body;
}

async function countdown(n) {
  const el = h('div.countdown', { 'aria-live': 'assertive' });
  overlayRoot().append(el);
  for (let i = n; i > 0; i--) {
    el.replaceChildren(h('span', { text: String(i) }));
    sfx.play('tick');
    await sleep(900);
  }
  el.remove();
}

function flash() {
  const f = h('div.flash');
  overlayRoot().append(f);
  setTimeout(() => f.remove(), 700);
}

function compose() {
  const v = camera.video;
  if (!camera.active || !v?.videoWidth) return null;
  const sw = innerWidth, sh = innerHeight;
  const vw = v.videoWidth, vh = v.videoHeight;
  const s = Math.max(sw / vw, sh / vh); // screen px per video px (cover)
  let k = Math.max(1, 1 / s); // keep the camera's own resolution
  k = Math.min(k, 2560 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k);
  c.height = Math.round(sh * k);
  const g = c.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  g.save();
  if (settings.get('mirror')) {
    g.translate(sw, 0);
    g.scale(-1, 1);
  }
  g.drawImage(v, (sw - vw * s) / 2, (sh - vh * s) / 2, vw * s, vh * s);
  g.restore();
  for (const fn of layers) {
    try {
      g.save();
      fn(g, sw, sh);
      g.restore();
    } catch (e) {
      console.warn('[capture] layer', e);
    }
  }
  return c;
}

/** Take a photo. opts: { countdown: seconds } */
export async function capturePhoto(opts = {}) {
  if (busy) return null;
  if (!camera.active) {
    toast('Für Fotos muss die Kamera eingeschaltet sein.', { icon: 'cameraOff' });
    sfx.play('error');
    return null;
  }
  busy = true;
  try {
    if (opts.countdown) await countdown(opts.countdown);
    const c = compose();
    if (!c) return null;
    flash();
    sfx.play('shutter', true);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    if (!blob) throw new Error('toBlob failed');
    const p = { id: uid('p'), t: Date.now(), blob, w: c.width, h: c.height };
    await photos.put(p);
    shots.emit('new', p);
    toast('Foto gespeichert', { icon: 'image' });
    return p;
  } catch (e) {
    console.error('[capture]', e);
    toast('Das Foto konnte nicht gespeichert werden.', { icon: 'info' });
    return null;
  } finally {
    busy = false;
  }
}

/** Save a photo as a file (claude.ai download, share sheet on iPad, or a normal download). */
export async function exportPhoto(p) {
  const d = new Date(p.t);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}-${String(d.getSeconds()).padStart(2, '0')}`;
  const filename = `INFINITI_${stamp}.jpg`;
  if (inClaude()) {
    const dl = await cap('downloads', 1500);
    if (dl) {
      try {
        await dl.save({ filename, data: p.blob });
        return true;
      } catch {
        toast('Download abgebrochen.');
        return false;
      }
    }
  }
  try {
    const file = new File([p.blob], filename, { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'INFINITI' });
      return true;
    }
  } catch (e) {
    if (e?.name === 'AbortError') return false;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(p.blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
