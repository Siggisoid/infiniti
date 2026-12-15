// Dark ambient background (used when no camera picture is available): slow, soft light fields.
import { reducedMotion } from './anim.js';

export class Ambient {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.running = false;
    this.t0 = performance.now();
    this.blobs = [
      { hue: [10, 132, 255], r: 0.55, ax: 0.32, ay: 0.38, fx: 0.071, fy: 0.053, px: 0.3, py: 1.1 },
      { hue: [94, 92, 230], r: 0.5, ax: 0.62, ay: 0.58, fx: 0.049, fy: 0.067, px: 2.1, py: 0.4 },
      { hue: [100, 210, 255], r: 0.35, ax: 0.5, ay: 0.3, fx: 0.083, fy: 0.041, px: 4.2, py: 2.7 },
      { hue: [191, 90, 242], r: 0.42, ax: 0.28, ay: 0.72, fx: 0.037, fy: 0.059, px: 1.4, py: 3.3 },
    ];
    this._size();
    addEventListener('resize', () => this._size());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.running) this._loop();
    });
  }

  _size() {
    // render at low resolution; CSS scales it up smoothly
    const s = 1 / 10;
    this.c.width = Math.max(32, Math.round(innerWidth * s));
    this.c.height = Math.max(24, Math.round(innerHeight * s));
    if (!this.running) this._draw(performance.now());
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.c.classList.add('on');
    this._loop();
  }

  stop() {
    this.running = false;
    this.c.classList.remove('on');
  }

  _loop = () => {
    if (!this.running || document.hidden) return;
    const now = performance.now();
    if (!this.last || now - this.last > 40) {
      this.last = now;
      this._draw(now);
    }
    requestAnimationFrame(this._loop);
  };

  _draw(now) {
    const { g, c } = this;
    const W = c.width, H = c.height;
    const t = reducedMotion() ? 0 : (now - this.t0) / 1000;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#020204';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    const m = Math.max(W, H);
    for (const b of this.blobs) {
      const x = (b.ax + Math.sin(t * b.fx * 2 * Math.PI * 0.5 + b.px) * 0.16) * W;
      const y = (b.ay + Math.cos(t * b.fy * 2 * Math.PI * 0.5 + b.py) * 0.14) * H;
      const r = b.r * m * (0.9 + 0.1 * Math.sin(t * 0.21 + b.px));
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      const [R, G, B] = b.hue;
      grd.addColorStop(0, `rgba(${R},${G},${B},0.30)`);
      grd.addColorStop(0.45, `rgba(${R},${G},${B},0.10)`);
      grd.addColorStop(1, `rgba(${R},${G},${B},0)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, W, H);
    }
    g.globalCompositeOperation = 'source-over';
  }
}
