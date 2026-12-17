// The assistant's face (image 3): light reflecting inside a dark ring forms a caustic –
// two glowing arms meeting at a bright cusp. Rendered by tracing reflected rays additively,
// in three slightly shifted color passes for a soft prismatic edge.
import { clamp, lerp } from '../core/util.js';
import { reducedMotion } from '../ui/anim.js';

const TAU = Math.PI * 2;

export class Caustic {
  constructor(main, glow) {
    this.c = main;
    this.gc = glow;
    this.g = main.getContext('2d');
    this.gg = glow.getContext('2d');
    this.state = 'idle';
    this.level = 0;
    this.lv = 0;
    this.running = false;
    this.t0 = performance.now();
    // animated parameters (current values ease towards targets)
    this.p = { phi: Math.PI / 2, bright: 0.2, ripple: 0, spin: 0, radius: 0.36, sparkle: 0.4 };
    this.phiTarget = Math.PI / 2;
    this.dust = Array.from({ length: 70 }, () => this._mote(true));
    this._ro = new ResizeObserver(() => this._size());
    this._ro.observe(main);
  }

  _mote(initial) {
    return {
      a: Math.random() * TAU,
      r: 0.12 + Math.random() * 0.4,
      y: initial ? Math.random() : 1,
      v: 0.012 + Math.random() * 0.03,
      s: 0.5 + Math.random() * 1.4,
      tw: Math.random() * TAU,
    };
  }

  _size() {
    const r = this.c.getBoundingClientRect();
    const d = Math.min(devicePixelRatio || 1, 1.5);
    this.W = Math.max(64, Math.round(r.width * d));
    this.H = Math.max(64, Math.round(r.height * d));
    this.c.width = this.W;
    this.c.height = this.H;
    this.gc.width = Math.max(32, Math.round(this.W / 3));
    this.gc.height = Math.max(32, Math.round(this.H / 3));
    this.dpr = d;
  }

  setState(s) {
    this.state = s;
  }
  setLevel(v) {
    this.level = clamp(v, 0, 1);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._size();
    this.last = performance.now();
    requestAnimationFrame(this._loop);
  }
  stop() {
    this.running = false;
  }

  _targets(t) {
    const st = this.state;
    const T = { bright: 0.55, ripple: 0, spin: 0, radius: 0.36, sparkle: 0.5 };
    if (st === 'listening') {
      T.bright = 0.62 + this.lv * 0.55;
      T.ripple = 0.002 + this.lv * 0.006;
      T.radius = 0.36 + this.lv * 0.012;
      this.phiTarget = Math.PI / 2 + Math.sin(t * 0.6) * 0.09;
    } else if (st === 'thinking') {
      T.bright = 0.6 + Math.sin(t * 2.4) * 0.12;
      T.spin = 1;
      T.ripple = 0.0015;
      T.sparkle = 0.9;
    } else if (st === 'speaking') {
      const env = 0.45 + 0.35 * Math.abs(Math.sin(t * 7.1)) * Math.abs(Math.sin(t * 2.3 + 0.7)) + 0.2 * this.lv;
      T.bright = 0.7 + env * 0.55;
      T.ripple = 0.003 + env * 0.007;
      T.radius = 0.365 + env * 0.01;
      this.phiTarget = Math.PI / 2 + Math.sin(t * 0.8) * 0.12;
      T.sparkle = 0.7;
    } else {
      T.bright = 0.38 + Math.sin(t * 0.9) * 0.05;
      this.phiTarget = Math.PI / 2 + Math.sin(t * 0.35) * 0.1;
      T.sparkle = 0.35;
    }
    return T;
  }

  _loop = (now) => {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    this.last = now;
    const t = (now - this.t0) / 1000;
    this.lv = lerp(this.lv, this.level, Math.min(1, dt * 12));
    const T = this._targets(t);
    const p = this.p;
    const k = Math.min(1, dt * 3.2);
    p.bright = lerp(p.bright, T.bright, Math.min(1, dt * 6));
    p.ripple = lerp(p.ripple, T.ripple, k);
    p.radius = lerp(p.radius, T.radius, k);
    p.sparkle = lerp(p.sparkle, T.sparkle, k);
    p.spin = lerp(p.spin, T.spin, Math.min(1, dt * 1.6));
    if (p.spin > 0.02) {
      p.phi += dt * 1.15 * p.spin;
    } else {
      // ease back to the resting light direction along the shortest way
      let d = ((this.phiTarget - p.phi + Math.PI) % TAU + TAU) % TAU - Math.PI;
      p.phi += d * Math.min(1, dt * 2.4);
    }
    if (reducedMotion()) p.ripple = 0;
    this._draw(t, dt);
    requestAnimationFrame(this._loop);
  };

  _draw(t, dt) {
    const { g, W, H } = this;
    const p = this.p;
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * p.radius;
    // soft persistence: fade the last frame towards transparent instead of clearing it
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,0.42)';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';

    const dx = Math.cos(p.phi), dy = Math.sin(p.phi); // light travel direction
    const N = Math.round(clamp((W * H) / 4200, 160, 300));
    const passes = [
      { col: '178,170,164', dr: 0.996 },
      { col: '164,166,168', dr: 1.0 },
      { col: '152,160,174', dr: 1.004 },
    ];
    const lw = Math.max(1, 1.15 * this.dpr);
    g.lineWidth = lw;
    const alpha = clamp(0.022 + p.bright * 0.04, 0.01, 0.09);
    const base = Math.atan2(dy, dx); // the far wall faces the light direction
    const jitter = (t * 0.37) % 1;
    for (const pass of passes) {
      g.strokeStyle = `rgba(${pass.col},${alpha.toFixed(4)})`;
      g.beginPath();
      for (let i = 0; i < N; i++) {
        // impact angle across the lit half of the wall
        const s = (i + jitter) / N;
        const a = base + (s - 0.5) * Math.PI * 0.985;
        const ca = Math.cos(a), sa = Math.sin(a);
        const wob = p.ripple * Math.sin(a * 7 + t * 5.3) + p.ripple * 0.6 * Math.sin(a * 11 - t * 3.7);
        const slope = p.ripple * 7 * Math.cos(a * 7 + t * 5.3) + p.ripple * 6.6 * Math.cos(a * 11 - t * 3.7);
        const rr = R * pass.dr * (1 + wob);
        const px = cx + ca * rr, py = cy + sa * rr;
        // inward normal, tilted by the wall's ripple slope
        let nx = -ca + slope * -sa, ny = -sa + slope * ca;
        const nl = Math.hypot(nx, ny);
        nx /= nl;
        ny /= nl;
        const dn = dx * nx + dy * ny;
        let rx = dx - 2 * dn * nx, ry = dy - 2 * dn * ny;
        // travel until the reflected ray meets the wall again
        const L = Math.max(0, -2 * (rx * (px - cx) + ry * (py - cy)));
        g.moveTo(px, py);
        g.lineTo(px + rx * L, py + ry * L);
      }
      g.stroke();
    }

    // the cusp: a hot core where the arms meet
    const fx = cx + dx * R * 0.5, fy = cy + dy * R * 0.5;
    const core = g.createRadialGradient(fx, fy, 0, fx, fy, R * 0.32);
    const cb = clamp(0.18 + p.bright * 0.32, 0, 0.6);
    core.addColorStop(0, `rgba(255,255,255,${cb.toFixed(3)})`);
    core.addColorStop(0.18, `rgba(222,224,230,${(cb * 0.35).toFixed(3)})`);
    core.addColorStop(1, 'rgba(170,170,178,0)');
    g.fillStyle = core;
    g.fillRect(fx - R * 0.4, fy - R * 0.4, R * 0.8, R * 0.8);

    // a faint rim where the light touches the wall
    g.lineWidth = lw * 1.4;
    g.strokeStyle = `rgba(214,216,222,${(0.035 + p.bright * 0.03).toFixed(3)})`;
    g.beginPath();
    g.arc(cx, cy, R, base - Math.PI / 2, base + Math.PI / 2);
    g.stroke();

    // drifting dust motes
    const sp = p.sparkle;
    for (const m of this.dust) {
      m.y -= m.v * dt * (0.6 + sp);
      if (m.y < 0) Object.assign(m, this._mote(false));
      const rr = m.r * Math.min(W, H);
      const x = cx + Math.cos(m.a + t * 0.05) * rr;
      const y = cy + (m.y - 0.5) * H * 0.9;
      const tw = 0.5 + 0.5 * Math.sin(t * 2.2 + m.tw);
      const a = (0.05 + 0.25 * tw) * sp * Math.sin(Math.PI * clamp(m.y, 0, 1));
      g.fillStyle = `rgba(232,232,238,${a.toFixed(3)})`;
      g.fillRect(x, y, m.s * this.dpr, m.s * this.dpr);
    }
    g.globalCompositeOperation = 'source-over';

    // bloom: a small blurred copy (CSS blur on the glow canvas)
    const gg = this.gg;
    gg.globalCompositeOperation = 'copy';
    gg.drawImage(this.c, 0, 0, this.gc.width, this.gc.height);
  }
}
