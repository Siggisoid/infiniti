// Countdown timers that keep running when the Timer window is closed (and survive reloads).
import { Emitter, uid, fmtTime } from '../core/util.js';
import { store } from '../core/store.js';
import { sfx } from '../ui/sfx.js';

class Timers extends Emitter {
  constructor() {
    super();
    const saved = store.get('timers', []) || [];
    // drop timers that ran out long ago while the app was closed
    this.list = saved.filter((t) => t && t.total > 0 && (t.paused || t.end > Date.now() - 60000));
    this._tick = this._tick.bind(this);
    this._schedule();
  }

  _save() {
    store.set('timers', this.list);
  }

  remaining(t, now = Date.now()) {
    return t.paused ? t.left : Math.max(0, (t.end - now) / 1000);
  }

  start(seconds, label = '') {
    seconds = Math.max(1, Math.min(24 * 3600, Math.round(seconds)));
    const t = { id: uid('t'), total: seconds, end: Date.now() + seconds * 1000, paused: false, left: seconds, label: String(label || '').slice(0, 40) };
    this.list.push(t);
    this._save();
    this.emit('change');
    this._schedule();
    return t;
  }

  pause(id) {
    const t = this.list.find((x) => x.id === id);
    if (!t || t.paused) return;
    t.left = this.remaining(t);
    t.paused = true;
    this._save();
    this.emit('change');
  }

  resume(id) {
    const t = this.list.find((x) => x.id === id);
    if (!t || !t.paused) return;
    t.end = Date.now() + t.left * 1000;
    t.paused = false;
    this._save();
    this.emit('change');
    this._schedule();
  }

  cancel(id) {
    this.list = this.list.filter((x) => x.id !== id);
    this._save();
    this.emit('change');
  }

  _schedule() {
    if (this._raf) return;
    if (!this.list.some((t) => !t.paused)) return;
    this._raf = setInterval(this._tick, 250);
  }

  _tick() {
    const now = Date.now();
    let changed = false;
    for (const t of [...this.list]) {
      if (t.paused) continue;
      if (t.end <= now) {
        this.list = this.list.filter((x) => x !== t);
        changed = true;
        this._ring(t);
      }
    }
    if (changed) {
      this._save();
      this.emit('change');
    }
    this.emit('tick', now);
    if (!this.list.some((t) => !t.paused)) {
      clearInterval(this._raf);
      this._raf = null;
    }
  }

  _ring(t) {
    let n = 0;
    // the alarm is heard even with interface sounds switched off
    const ring = () => {
      sfx.play('done', true);
      if (++n < 4) setTimeout(ring, 650);
    };
    ring();
    this.emit('done', t);
  }

  describe(t) {
    return (t.label ? t.label + ': ' : '') + fmtTime(this.remaining(t));
  }
}

export const timers = new Timers();
