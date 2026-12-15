// Line-art hand illustrations for the gesture guide and the tutorial,
// drawn from the same synthetic hand model the gesture tests use.

const rad = (d) => (d * Math.PI) / 180;

function finger(base, splay, lens, angles) {
  const pts = [];
  let p = { ...base };
  let a = 0;
  for (let i = 0; i < 3; i++) {
    a += angles[i];
    const dir = { x: Math.sin(rad(splay)) * Math.cos(rad(a)), y: -Math.cos(rad(splay)) * Math.cos(rad(a)), z: -Math.sin(rad(a)) };
    p = { x: p.x + dir.x * lens[i], y: p.y + dir.y * lens[i], z: p.z + dir.z * lens[i] };
    pts.push(p);
  }
  return pts;
}

/** 21 landmarks (x right, y down, z toward the camera negative) of a right hand seen in a mirror. */
export function handModel({ idx = [0, 0, 0], mid = [0, 0, 0], rin = [0, 0, 0], pin = [0, 0, 0], thumb = 'out', thumbTip = null, spread = 1 } = {}) {
  const W = { x: 0, y: 0, z: 0 };
  const mcp = {
    index: { x: -0.032, y: -0.14, z: 0 }, middle: { x: 0, y: -0.15, z: 0 },
    ring: { x: 0.03, y: -0.14, z: 0 }, pinky: { x: 0.056, y: -0.12, z: 0 },
  };
  const L = { index: [0.045, 0.027, 0.022], middle: [0.05, 0.031, 0.024], ring: [0.046, 0.029, 0.023], pinky: [0.036, 0.021, 0.02] };
  const sp = { index: -12 * spread, middle: 0, ring: 10 * spread, pinky: 22 * spread };
  const F = {
    index: finger(mcp.index, sp.index, L.index, idx), middle: finger(mcp.middle, sp.middle, L.middle, mid),
    ring: finger(mcp.ring, sp.ring, L.ring, rin), pinky: finger(mcp.pinky, sp.pinky, L.pinky, pin),
  };
  const cmc = { x: -0.03, y: -0.03, z: -0.01 };
  let t2, t3, t4;
  if (thumbTip) {
    t4 = thumbTip;
    const m1 = { x: cmc.x - 0.03, y: (cmc.y + t4.y) / 2 + 0.01, z: (cmc.z + t4.z) / 2 - 0.01 };
    t2 = { x: (cmc.x + m1.x) / 2, y: (cmc.y + m1.y) / 2, z: (cmc.z + m1.z) / 2 };
    t3 = { x: (m1.x + t4.x) / 2, y: (m1.y + t4.y) / 2, z: (m1.z + t4.z) / 2 };
  } else if (thumb === 'up') {
    t2 = { x: -0.05, y: -0.08, z: -0.01 }; t3 = { x: -0.052, y: -0.14, z: -0.01 }; t4 = { x: -0.054, y: -0.2, z: -0.01 };
  } else if (thumb === 'tuck') {
    t2 = { x: -0.045, y: -0.07, z: -0.03 }; t3 = { x: -0.02, y: -0.1, z: -0.05 }; t4 = { x: 0.005, y: -0.11, z: -0.055 };
  } else {
    t2 = { x: -0.065, y: -0.06, z: -0.012 }; t3 = { x: -0.095, y: -0.08, z: -0.014 }; t4 = { x: -0.12, y: -0.095, z: -0.016 };
  }
  return [W, cmc, t2, t3, t4, mcp.index, ...F.index, mcp.middle, ...F.middle, mcp.ring, ...F.ring, mcp.pinky, ...F.pinky];
}

const CUR = [85, 100, 65];
const near = (p, dx = -0.012, dy = 0.008) => ({ x: p.x + dx, y: p.y + dy, z: p.z });

const POSES = {
  point: () => handModel({ mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' }),
  pinch: () => {
    const o = { idx: [35, 45, 20], mid: [30, 40, 20], rin: [40, 60, 30], pin: [40, 60, 30] };
    return handModel({ ...o, thumbTip: near(handModel(o)[8]) });
  },
  mpinch: () => {
    const o = { mid: [40, 50, 25], rin: [40, 60, 30], pin: [40, 60, 30] };
    return handModel({ ...o, thumbTip: near(handModel(o)[12]) });
  },
  fist: () => handModel({ idx: CUR, mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' }),
  palm: () => handModel({ spread: 1.6 }),
  victory: () => handModel({ rin: CUR, pin: CUR, thumb: 'tuck', spread: 1.5 }),
  thumbsUp: () => handModel({ idx: CUR, mid: CUR, rin: CUR, pin: CUR, thumb: 'up' }),
  open: () => handModel({ spread: 0.4, idx: [10, 15, 5], mid: [10, 15, 5], rin: [10, 15, 5], pin: [10, 15, 5] }),
};

const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20], [0, 5], [5, 9], [9, 13], [13, 17], [0, 17]];
const HOT = { pinch: [4, 8], mpinch: [4, 12], point: [8], victory: [8, 12], thumbsUp: [4] };
// shared frame so all hands are drawn at the same size
const VB = { x: -0.145, y: -0.28, w: 0.27, h: 0.305 };

let gid = 0;
/** SVG markup of a hand pose. extra: 'swipe' | 'hold' | null */
export function handSVG(pose, { extra = null, scale = 1 } = {}) {
  const P = (POSES[pose] || POSES.open)();
  const id = 'hg' + ++gid;
  const f = (v) => +v.toFixed(4);
  const hot = new Set(HOT[pose] || []);
  const sw = 0.0062 * scale;
  let s = `<svg viewBox="${VB.x} ${VB.y} ${VB.w} ${VB.h}" aria-hidden="true" class="handart">`;
  s += `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.004"/></filter></defs>`;
  const palm = [0, 1, 5, 9, 13, 17].map((i) => `${f(P[i].x)},${f(P[i].y)}`).join(' ');
  s += `<polygon points="${palm}" fill="currentColor" opacity="0.1"/>`;
  // bones: nearer (more negative z) = brighter
  for (const [a, b] of BONES) {
    const z = (P[a].z + P[b].z) / 2;
    const op = Math.max(0.35, Math.min(1, 0.75 - z * 6));
    s += `<line x1="${f(P[a].x)}" y1="${f(P[a].y)}" x2="${f(P[b].x)}" y2="${f(P[b].y)}" stroke="currentColor" stroke-width="${f(sw)}" stroke-linecap="round" opacity="${op.toFixed(2)}"/>`;
  }
  for (let i = 0; i < 21; i++) {
    const r = hot.has(i) ? 0.0085 : i % 4 === 0 && i ? 0.0052 : 0.0042;
    if (hot.has(i)) s += `<circle cx="${f(P[i].x)}" cy="${f(P[i].y)}" r="0.02" fill="var(--hot, #64d2ff)" opacity="0.55" filter="url(#${id})"/>`;
    s += `<circle cx="${f(P[i].x)}" cy="${f(P[i].y)}" r="${r}" fill="${hot.has(i) ? 'var(--hot, #64d2ff)' : 'currentColor'}"/>`;
  }
  if (extra === 'swipe') {
    for (let k = 0; k < 3; k++) {
      const y = -0.2 + k * 0.05;
      s += `<path d="M${f(0.09)} ${f(y)} h${f(0.035 - k * 0.006)}" stroke="var(--hot, #64d2ff)" stroke-width="${f(sw * 0.9)}" stroke-linecap="round" opacity="${(0.9 - k * 0.2).toFixed(2)}"/>`;
    }
  }
  if (extra === 'hold') {
    s += `<circle cx="-0.01" cy="-0.125" r="0.133" fill="none" stroke="var(--hot, #64d2ff)" stroke-width="${f(sw * 0.8)}" stroke-dasharray="0.6 0.3" stroke-linecap="round" pathLength="1" opacity="0.8"/>`;
  }
  return s + '</svg>';
}

/** Two pinching hands (zoom gesture). */
export function twoHandsSVG() {
  const a = handSVG('pinch');
  const inner = a.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  return `<svg viewBox="-0.3 -0.27 0.6 0.3" aria-hidden="true" class="handart"><g transform="translate(0.13 0) scale(-1 1)">${inner}</g><g transform="translate(-0.13 0)">${inner}</g>` +
    `<path d="M-0.05 -0.235 h0.1 M-0.05 -0.235 l0.018 -0.012 M-0.05 -0.235 l0.018 0.012 M0.05 -0.235 l-0.018 -0.012 M0.05 -0.235 l-0.018 0.012" stroke="var(--hot, #64d2ff)" stroke-width="0.006" stroke-linecap="round" fill="none"/></svg>`;
}
