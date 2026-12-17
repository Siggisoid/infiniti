// Synthetic hand model -> classifier sanity tests. Run: node tests/gestures.test.mjs
import { readFileSync } from 'node:fs';
import { features, classify, GestureEngine } from '../src/core/gestures.js';

const ASPECT = 4 / 3;
const rad = (d) => (d * Math.PI) / 180;
// isotropic units (video height), y down, z toward camera negative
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
function hand({ idx = [0, 0, 0], mid = [0, 0, 0], rin = [0, 0, 0], pin = [0, 0, 0], thumb = 'out', thumbTip = null, spread = 1 }) {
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
  let t1, t2, t3, t4;
  if (thumbTip) {
    t1 = cmc;
    t4 = thumbTip;
    const mid1 = { x: cmc.x - 0.03, y: (cmc.y + t4.y) / 2 + 0.01, z: (cmc.z + t4.z) / 2 - 0.01 };
    t2 = { x: (cmc.x + mid1.x) / 2, y: (cmc.y + mid1.y) / 2, z: (cmc.z + mid1.z) / 2 };
    t3 = { x: (mid1.x + t4.x) / 2, y: (mid1.y + t4.y) / 2, z: (mid1.z + t4.z) / 2 };
  } else if (thumb === 'out') {
    t1 = cmc; t2 = { x: -0.065, y: -0.06, z: -0.012 }; t3 = { x: -0.095, y: -0.08, z: -0.014 }; t4 = { x: -0.12, y: -0.095, z: -0.016 };
  } else if (thumb === 'up') {
    t1 = cmc; t2 = { x: -0.05, y: -0.08, z: -0.01 }; t3 = { x: -0.052, y: -0.14, z: -0.01 }; t4 = { x: -0.054, y: -0.2, z: -0.01 };
  } else { // tucked across the fingers
    t1 = cmc; t2 = { x: -0.045, y: -0.07, z: -0.03 }; t3 = { x: -0.02, y: -0.1, z: -0.05 }; t4 = { x: 0.005, y: -0.11, z: -0.055 };
  }
  const iso = [W, t1, t2, t3, t4, mcp.index, ...F.index, mcp.middle, ...F.middle, mcp.ring, ...F.ring, mcp.pinky, ...F.pinky];
  // to normalized video coords centered in frame
  return iso.map((p) => ({ x: 0.5 + p.x / ASPECT, y: 0.75 + p.y, z: p.z / ASPECT }));
}
const CUR = [85, 100, 65];
const tipOf = (lm, i) => ({ x: (lm[i].x - 0.5) * ASPECT, y: lm[i].y - 0.75, z: lm[i].z * ASPECT });

function run(name, lm, expect, frames = 6) {
  const st = {};
  let pose;
  for (let i = 0; i < frames; i++) pose = classify(features(lm, ASPECT), st, 0.5);
  const f = features(lm, ASPECT);
  const ok = pose === expect;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: got ${pose}, expected ${expect}  flex=${JSON.stringify(Object.fromEntries(Object.entries(f.flex).map(([k, v]) => [k, Math.round(v)])))} dI=${f.dI.toFixed(2)} dM=${f.dM.toFixed(2)} spread=${f.spread.toFixed(2)}`);
  return ok;
}

let pass = 0, total = 0;
const T = (...a) => { total++; if (run(...a)) pass++; };

T('open palm', hand({ spread: 1.6 }), 'palm');
T('relaxed open (fingers together)', hand({ spread: 0.2, idx: [10, 15, 5], mid: [10, 15, 5], rin: [10, 15, 5], pin: [10, 15, 5] }), 'open');
T('fist (thumb tucked)', hand({ idx: CUR, mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' }), 'fist');
T('point', hand({ mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' }), 'point');
T('victory', hand({ rin: CUR, pin: CUR, thumb: 'tuck', spread: 1.4 }), 'victory');
T('thumbs up', hand({ idx: CUR, mid: CUR, rin: CUR, pin: CUR, thumb: 'up' }), 'thumbsUp');
{
  const base = hand({ idx: [35, 45, 20], mid: [30, 40, 20], rin: [40, 60, 30], pin: [40, 60, 30] });
  const tip = tipOf(base, 8);
  T('index pinch', hand({ idx: [35, 45, 20], mid: [30, 40, 20], rin: [40, 60, 30], pin: [40, 60, 30], thumbTip: { x: tip.x - 0.012, y: tip.y + 0.008, z: tip.z } }), 'pinch');
}
{
  const base = hand({ mid: [40, 50, 25], rin: [40, 60, 30], pin: [40, 60, 30] });
  const tip = tipOf(base, 12);
  T('middle pinch (index extended)', hand({ mid: [40, 50, 25], rin: [40, 60, 30], pin: [40, 60, 30], thumbTip: { x: tip.x - 0.012, y: tip.y + 0.008, z: tip.z } }), 'mpinch');
}
{
  const base = hand({ idx: [35, 45, 20], mid: CUR, rin: CUR, pin: CUR });
  const tip = tipOf(base, 8);
  T('pinch with other fingers curled', hand({ idx: [35, 45, 20], mid: CUR, rin: CUR, pin: CUR, thumbTip: { x: tip.x - 0.01, y: tip.y + 0.006, z: tip.z } }), 'pinch');
}

// engine smoke test: pose events and cursor
const eng = new GestureEngine();
eng.setView({ vw: 640, vh: 480, sw: 1280, sh: 800 });
const events = [];
for (const ev of ['press', 'release', 'mdown', 'mup', 'fistStart', 'fistEnd', 'holdDone', 'swipe']) eng.on(ev, () => events.push(ev));
const lmPoint = hand({ mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' });
const pinchBase = hand({ idx: [35, 45, 20], mid: [30, 40, 20], rin: [40, 60, 30], pin: [40, 60, 30] });
const pt = tipOf(pinchBase, 8);
const lmPinch = hand({ idx: [35, 45, 20], mid: [30, 40, 20], rin: [40, 60, 30], pin: [40, 60, 30], thumbTip: { x: pt.x - 0.012, y: pt.y + 0.008, z: pt.z } });
const lmFist = hand({ idx: CUR, mid: CUR, rin: CUR, pin: CUR, thumb: 'tuck' });
const res = (lm) => ({ landmarks: [lm], handedness: [[{ categoryName: 'Right', score: 0.98 }]] });
let t = 0;
const feed = (lm, n) => { for (let i = 0; i < n; i++) { t += 33; eng.process(res(lm), t); } };
feed(lmPoint, 5); feed(lmPinch, 3); feed(lmPoint, 3); feed(lmFist, 4); feed(lmPoint, 3);
feed(hand({ spread: 1.6 }), 32);
// the open hand held still at the end must not fire a hold (it closes nothing anymore)
const want = ['press', 'release', 'fistStart', 'fistEnd'];
const okE = JSON.stringify(events) === JSON.stringify(want);
total++; if (okE) pass++;
console.log(`${okE ? 'PASS' : 'FAIL'} engine events: ${JSON.stringify(events)}`);
const c = eng.hands.get('right').cursor;
console.log('cursor', Math.round(c.x), Math.round(c.y));
// one hand whose left/right label flickers must stay one hand and keep its pinch
{
  const e2 = new GestureEngine();
  e2.setView({ vw: 640, vh: 480, sw: 1280, sh: 800 });
  const ev = [];
  for (const k of ['press', 'release', 'lost']) e2.on(k, () => ev.push(k));
  let t2 = 0;
  const lab = (lm, name) => ({ landmarks: [lm], handedness: [[{ categoryName: name, score: 0.9 }]] });
  for (let i = 0; i < 5; i++) e2.process(lab(lmPoint, 'Right'), (t2 += 33));
  for (let i = 0; i < 12; i++) e2.process(lab(lmPinch, i % 2 ? 'Left' : 'Right'), (t2 += 33));
  const ok = e2.hands.size === 1 && e2.hands.has('right') && JSON.stringify(ev) === '["press"]';
  total++; if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} flickering label keeps one hand: hands=${[...e2.hands.keys()]} events=${JSON.stringify(ev)}`);
}
{
  // real MediaPipe frames: the OK sign is a tap; pointing hands and fists that, turned or blurred, have a fingertip
  // next to the thumb are not (they opened the menu and clicked before)
  const real = JSON.parse(readFileSync(new URL('./fixtures/real-hands.json', import.meta.url)));
  const seq = (a) => { const lm = a.map(([x, y, z]) => ({ x, y, z })), st = {}; return Array.from({ length: 6 }, () => classify(features(lm, ASPECT), st, 0.5)); };
  const ok = real.ok.every((a) => seq(a).at(-1) === 'pinch');
  const noMenu = real.notMenu.every((a) => !seq(a).includes('mpinch'));
  const noClick = real.notClick.every((a) => !seq(a).includes('pinch'));
  total++; if (ok && noMenu && noClick) pass++;
  console.log(`${ok && noMenu && noClick ? 'PASS' : 'FAIL'} real hands: OK sign taps=${ok}, turned pointing hand no menu=${noMenu}, fist no tap=${noClick}`);
}
{
  // one misread pinch frame is no tap; a pinch-shaped hand swinging fast is none either, until it is calm
  const mk = () => { const e = new GestureEngine(); e.setView({ vw: 640, vh: 480, sw: 1280, sh: 800 }); const ev = []; e.on('press', () => ev.push('press')); return [e, ev]; };
  const at = (lm, dx) => lm.map((p) => ({ ...p, x: p.x + dx }));
  let [e, ev] = mk(), tt = 0;
  for (const lm of [lmPoint, lmPoint, lmPoint, lmPinch, lmPoint, lmPoint, lmPoint]) e.process(res(lm), (tt += 33));
  const glitch = ev.length === 0;
  [e, ev] = mk(); tt = 0;
  for (let i = 0; i < 4; i++) e.process(res(lmPoint), (tt += 33));
  for (let i = 0; i < 6; i++) e.process(res(at(lmPinch, -0.15 + i * 0.05)), (tt += 33)); // ~13 palm lengths per second
  const fastNone = ev.length === 0;
  for (let i = 0; i < 6; i++) e.process(res(at(lmPinch, 0.15)), (tt += 33));
  const calmTap = ev.length === 1;
  const ok = glitch && fastNone && calmTap;
  total++; if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} no tap from a misread frame (${glitch}) or a swinging hand (${fastNone}), tap once calm (${calmTap})`);
}
{
  // closing the fingers moves the index fingertip toward the thumb: the cursor must stay where it was aimed
  const e = new GestureEngine();
  e.setView({ vw: 640, vh: 480, sw: 1280, sh: 800 });
  let tt = 0;
  const mix = (a, b, s) => a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * s, y: p.y + (b[i].y - p.y) * s, z: p.z + (b[i].z - p.z) * s }));
  for (let i = 0; i < 8; i++) e.process(res(lmPoint), (tt += 33));
  const c0 = { ...e.hands.get('right').cursor };
  for (let i = 1; i <= 6; i++) e.process(res(mix(lmPoint, lmPinch, i / 6)), (tt += 33));
  for (let i = 0; i < 4; i++) e.process(res(lmPinch), (tt += 33));
  const c1 = e.hands.get('right').cursor;
  const tip = Math.hypot(e.toScreen(lmPinch[8]).x - e.toScreen(lmPoint[8]).x, e.toScreen(lmPinch[8]).y - e.toScreen(lmPoint[8]).y);
  const drift = Math.hypot(c1.x - c0.x, c1.y - c0.y);
  const ok = drift < tip * 0.3;
  total++; if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} cursor holds while pinching: moved ${Math.round(drift)} px, fingertip ${Math.round(tip)} px`);
}
{
  // a second skeleton the landmarker puts on the same hand is no second hand
  const e = new GestureEngine();
  e.setView({ vw: 640, vh: 480, sw: 1280, sh: 800 });
  const dup = lmPoint.map((p) => ({ ...p, x: p.x + 0.01 }));
  for (let i = 0; i < 4; i++) e.process({ landmarks: [lmPoint, dup], handedness: [[{ categoryName: 'Right', score: 0.9 }], [{ categoryName: 'Left', score: 0.95 }]] }, 33 * (i + 1));
  const ok = e.hands.size === 1;
  total++; if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} duplicate skeleton is one hand: hands=${[...e.hands.keys()]}`);
}
{
  // Duo: single-hand landmarker for the frames, two-hand one every 10th; two hands → two-hand one takes over
  const { Duo } = await import('../src/core/duo.js');
  let seen = 1; const calls = [];
  const fake = (name) => ({ detectForVideo: () => (calls.push(name), { landmarks: Array(name === 'two' ? seen : Math.min(seen, 1)).fill([]) }) });
  const d = new Duo(fake('one')); d.two = fake('two');
  for (let i = 0; i < 20; i++) d.detectForVideo(null, i);
  const sparse = calls.filter((c) => c === 'two').length === 2;
  seen = 2; calls.length = 0;
  for (let i = 0; i < 20; i++) d.detectForVideo(null, i);
  const took = calls.slice(-5).every((c) => c === 'two');
  seen = 1; calls.length = 0;
  for (let i = 0; i < 20; i++) d.detectForVideo(null, i);
  const back = calls.slice(-10).filter((c) => c === 'two').length <= 1;
  const ok = sparse && took && back;
  total++; if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'} one-hand tracking, second hand found and dropped: sparse=${sparse} took=${took} back=${back}`);
}
console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
