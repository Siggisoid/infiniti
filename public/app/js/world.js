// Alles in 3D: Unendlich-Zeichen, Gedächtnis aus Punkten, 3D-Studio. Eine WebGL-Fläche wandert zwischen den Ansichten.
import * as THREE from "three";
import { RoomEnvironment } from "../lib/RoomEnvironment.js";
import { RoundedBoxGeometry } from "../lib/RoundedBoxGeometry.js";
import { KINDS, words } from "./store.js";

const CORAL = new THREE.Color("#e85d4a"), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const still = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Drehen, Zoomen, Antippen ----------
class Orbit {
  constructor(o) { Object.assign(this, { yaw: .5, pitch: .15, dist: 3.4, min: 1, max: 12, pmin: -1.4, pmax: 1.4, target: new THREE.Vector3(), auto: 0 }, o); }
  place(cam) {
    const c = Math.cos(this.pitch);
    cam.position.set(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c).multiplyScalar(this.dist).add(this.target);
    cam.lookAt(this.target);
  }
}

// ---------- Unendlich-Zeichen ----------
class Home {
  constructor(env) {
    this.scene = new THREE.Scene(); this.scene.environment = env; this.scene.environmentIntensity = .75;
    this.cam = new THREE.PerspectiveCamera(32, 1, .1, 50); this.cam.position.set(0, .35, 7.4); this.cam.lookAt(0, 0, 0);
    class Loop extends THREE.Curve {
      getPoint(u, out = new THREE.Vector3()) {
        const a = u * 2 * Math.PI, d = 1 + Math.sin(a) ** 2;
        return out.set(1.32 * Math.cos(a) / d, 1.5 * Math.sin(a) * Math.cos(a) / d, .3 * Math.sin(a));
      }
    }
    this.mesh = new THREE.Mesh(new THREE.TubeGeometry(new Loop(), 220, .205, 28, true),
      new THREE.MeshPhysicalMaterial({ color: "#e8503c", roughness: .28, clearcoat: .8, clearcoatRoughness: .25 }));
    const key = new THREE.DirectionalLight("#fff4ee", 2.2); key.position.set(-3, 4, 4);
    this.scene.add(this.mesh, key); this.state = "idle"; this.spin = 0; this.e = 0;
  }
  update(dt, t) {
    const goal = { idle: .25, listening: .7, thinking: 2.6, speaking: .9 }[this.state] ?? .25;
    this.e += (goal - this.e) * Math.min(1, dt * 4); this.spin += dt * this.e;
    const m = this.mesh, beat = this.state === "speaking" ? .05 * Math.sin(t * 9) * Math.sin(t * 3.1) : this.state === "listening" ? .035 * Math.sin(t * 4) : 0;
    m.rotation.set(.12 * Math.sin(this.spin * .9), this.state === "thinking" ? this.spin : .5 * Math.sin(this.spin), .04 * Math.sin(this.spin * .7));
    m.scale.setScalar(1 + beat);
  }
}

// ---------- Gedächtnis ----------
const PLACE = `
uniform float t,u,dist,k,dpr; attribute vec3 from; attribute float omega,wind,ring,lit;
vec3 place(vec3 p){ float a=omega*t,c=cos(a),s=sin(a); p=vec3(p.x*c+p.z*s,p.y,-p.x*s+p.z*c);
  p.x+=wind*sin(t*1.2+p.z*2.); p.z+=wind*cos(t*.9+p.x*2.); return p; }
vec4 view(vec3 p){ vec3 q=mix(from,place(p),u); return ring>.5 ? modelViewMatrix*vec4(0.,0.,0.,1.)+vec4(q.xy,0.,0.) : modelViewMatrix*vec4(q,1.); }`;
const VERT = PLACE + `
attribute vec3 nrm; attribute float size,kind; varying float vA,vL,vK,vR;
void main(){ vec4 mv=view(position); gl_Position=projectionMatrix*mv; float a=omega*t,c=cos(a),s=sin(a);
  vec3 n=normalMatrix*vec3(nrm.x*c+nrm.z*s,nrm.y,-nrm.x*s+nrm.z*c); bool back=dot(n,normalize(mv.xyz))>.15;
  float near=clamp(.5+(mv.z+dist)*.5,0.,1.), r;
  if(kind<.5){ r=.85+.5*near; vA=back?0.:mix(.3,.82,near); }
  else if(kind<1.5){ r=1.7+1.2*near; vA=back?.32:mix(.62,1.,near); }
  else { r=size*(.65+.6*near); vA=back?.5:1.; }
  if(lit>.5) vA=1.; vL=lit; vK=kind; vR=r*k*dpr; float g=kind>1.5?(lit>.5?4.5:1.5)*dpr:1.; gl_PointSize=2.*(vR+g)+2.; }`;
const FRAG = `
uniform vec3 coral,bg; uniform float dpr; varying float vA,vL,vK,vR;
void main(){ if(vA<.01) discard; float g=vK>1.5?(vL>.5?4.5:1.5)*dpr:1.; float d=length(gl_PointCoord-.5)*(2.*(vR+g)+2.);
  float a=clamp(vR-d+.5,0.,1.); vec3 c=vL>.5&&vK<1.5?coral:vec3(.03,.035,.045);
  if(vK>1.5){ float o=clamp(vR+g-d+.5,0.,1.); vec3 rim=vL>.5&&d>vR+2.*dpr?coral:bg; gl_FragColor=vec4(mix(rim,c,a),o*vA); }
  else gl_FragColor=vec4(c,a*vA); if(gl_FragColor.a<.01) discard; }`;

const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let forms = null;
const loadForms = () => forms ??= fetch("data/forms.json").then(r => r.json()).then(all => {
  for (const f of Object.values(all)) {                // Datei: y nach unten, z nach hinten. Hier andersherum.
    const P = new Int16Array(bytes(f.P).buffer), N = new Int8Array(bytes(f.N).buffer);
    f.P = Float32Array.from(P, (v, i) => v / 10000 * (i % 3 ? -1 : 1)); f.N = Float32Array.from(N, (v, i) => v / 127 * (i % 3 ? -1 : 1));
    f.core = bytes(f.core);
    for (const k of ["omega", "wind"]) f[k] = f[k] ? new Float32Array(bytes(f[k]).buffer) : null;
    for (const a of Object.values(f.anchors)) { a[1] *= -1; a[2] *= -1; }
  }
  return all;
});
const ball = (n, r, c = [0, 0, 0]) => Array.from({ length: n }, (_, k) => {
  const y = 1 - 2 * (k + .5) / n, s = Math.sqrt(1 - y * y), a = k * 2.39996;
  return [c[0] + Math.cos(a) * s * r, c[1] + y * r, c[2] + Math.sin(a) * s * r];
});
function layout(n, edges) {                              // Verbundenes zieht sich an, alles andere stößt sich ab
  const p = Float32Array.from({ length: n * 3 }, (_, i) => Math.sin(i * 127.1 + 3) * 1.2), f = new Float32Array(n * 3);
  const steps = Math.max(14, Math.round(150 * Math.min(1, (200 / Math.max(n, 1)) ** 2)));
  for (let s = 0; s < steps; s++) {
    f.fill(0);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const x = p[i * 3] - p[j * 3], y = p[i * 3 + 1] - p[j * 3 + 1], z = p[i * 3 + 2] - p[j * 3 + 2], q = .6 / (x * x + y * y + z * z + .01);
      f[i * 3] += x * q; f[i * 3 + 1] += y * q; f[i * 3 + 2] += z * q; f[j * 3] -= x * q; f[j * 3 + 1] -= y * q; f[j * 3 + 2] -= z * q;
    }
    for (const [a, b] of edges) {
      const d = [0, 1, 2].map(c => p[b * 3 + c] - p[a * 3 + c]), l = Math.hypot(...d) + 1e-6, q = (l - .6) / l * .9;
      for (let c = 0; c < 3; c++) { f[a * 3 + c] += d[c] * q; f[b * 3 + c] -= d[c] * q; }
    }
    const al = .1 * (1 - s / steps) + .01;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] += clamp(f[i * 3 + c] - p[i * 3 + c] * .35, -4, 4) * al;
  }
  let m = 1e-6; for (const v of p) m = Math.max(m, Math.abs(v));
  return Array.from({ length: n }, (_, i) => [p[i * 3] / m, p[i * 3 + 1] / m, p[i * 3 + 2] / m]);
}

class MemoryView {
  constructor(labels) {
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(40, 1, .05, 60);
    this.orbit = new Orbit({ yaw: -.6, pitch: .1, dist: 3.3, min: 1.1, max: 9, auto: .12 });
    this.un = { t: { value: 0 }, u: { value: 1 }, dist: { value: 3 }, k: { value: 1 }, dpr: { value: 1 }, coral: { value: CORAL }, bg: { value: new THREE.Color("#e6e9ef") }, la: { value: .16 } };
    const mat = { uniforms: this.un, transparent: true, depthTest: false, depthWrite: false };
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ ...mat, vertexShader: VERT, fragmentShader: FRAG }));
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ ...mat,
      vertexShader: PLACE + "varying float vL; void main(){ vL=lit; gl_Position=projectionMatrix*view(position); }",
      fragmentShader: "uniform vec3 coral; uniform float la; varying float vL; void main(){ gl_FragColor=vL>.5?vec4(coral,.9):vec4(vec3(.1),la); }" }));
    this.lines.renderOrder = -1; this.points.frustumCulled = this.lines.frustumCulled = false;
    this.scene.add(this.lines, this.points);
    this.form = null; this.sel = null; this.filter = ""; this.labels = labels; this.pool = []; this.nodes = []; this.hub = []; this.born = 0;
  }
  async build(graph, form = this.form) {
    const F = form ? (await loadForms())[form] : null;
    const same = form === this.form && !!this.rows;           // nur neue Einträge: Punkte nicht neu einfliegen lassen
    if (!same) this.orbit.dist = { human: 3.9, tree: 3.7, planets: 4.6, spiral: 3.6 }[form] || 3.5;
    this.form = form;
    const { nodes, edges } = graph, H = nodes.length, deg = new Array(H).fill(0);
    for (const [a, b] of edges) { deg[a]++; deg[b]++; }
    let budget = 5200;
    const atoms = nodes.map(n => {
      if (n.words === false) return [];
      const seen = new Set([n.title.toLowerCase()]), out = [];
      for (const w of words(n.text)) { const l = w.toLowerCase(); if (!seen.has(l)) { seen.add(l); out.push(w); } if (out.length >= Math.min(300, budget)) break; }
      budget -= out.length; return out;
    });
    // freies Netz: Verbundenes in der Mitte, Unverbundenes auf dem Ring
    const linked = nodes.map((_, i) => i).filter(i => deg[i]), idx = new Map(linked.map((i, k) => [i, k]));
    const net = layout(linked.length, edges.map(([a, b]) => [idx.get(a), idx.get(b)])), alone = nodes.map((_, i) => i).filter(i => !deg[i]);
    const hub = [], ring = new Uint8Array(H);
    linked.forEach((i, k) => hub[i] = net[k].map(v => v * .8));
    alone.forEach((i, k) => { const a = 2 * Math.PI * k / alone.length, r = 1.12 + .05 * (k * 7 % 3 - 1); hub[i] = [Math.cos(a) * r, Math.sin(a) * r, 0]; ring[i] = 1; });
    const netAtoms = atoms.map((ws, i) => ball(ws.length, .05 + .024 * Math.sqrt(ws.length), hub[i]).map((p, j) => p.map((v, c) => hub[i][c] + (v - hub[i][c]) * (.6 + .4 * (j * .618 % 1)))));
    const rows = [];                                     // {p, from, n, o, w, kind, size, ring, owner}
    let hubs, own = [];
    if (!F) {
      atoms.forEach((ws, i) => ws.forEach((w, j) => own.push({ p: netAtoms[i][j], kind: 1, ring: ring[i], owner: i, word: w })));
      hubs = nodes.map((_, i) => ({ p: hub[i], kind: 2, ring: ring[i], owner: i }));
    } else {
      const S = F.P, n = F.n, free = new Uint8Array(n).fill(1), d = new Float32Array(n);
      const take = (at, count) => {                      // die nächsten freien Plätze, echte Plätze zuerst
        for (let i = 0; i < n; i++) d[i] = free[i] ? (S[i * 3] - at[0]) ** 2 + (S[i * 3 + 1] - at[1]) ** 2 + (S[i * 3 + 2] - at[2]) ** 2 + (F.core[i] ? 0 : 50) : 1e9;
        let lim = .01, c = [];
        while (lim < 1e8) { c = []; for (let i = 0; i < n; i++) if (d[i] < lim) c.push(i); if (c.length >= count) break; lim *= 3; }
        c.sort((a, b) => d[a] - d[b]); c = c.slice(0, count); for (const i of c) free[i] = 0; return c;
      };
      const row = (i, o) => ({ p: [S[i * 3], S[i * 3 + 1], S[i * 3 + 2]], n: [F.N[i * 3], F.N[i * 3 + 1], F.N[i * 3 + 2]], o: F.omega?.[i] || 0, w: F.wind?.[i] || 0, ...o });
      hubs = new Array(H);
      const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].c - nodes[b].c);
      order.forEach((i, rank) => {
        const v = (rank + .5) / H, a = v * 8 * Math.PI;
        const at = form === "spiral" ? [Math.cos(a) * .85, -(.95 - 1.9 * v), -Math.sin(a) * .85] : F.anchors[nodes[i].kind] || F.anchors.extra;
        const [slot] = take(at, 1); if (slot === undefined) { hubs[i] = { p: hub[i], kind: 2, owner: i }; return; }
        hubs[i] = row(slot, { kind: 2, owner: i });
        take(hubs[i].p, atoms[i].length).forEach((s, j) => own.push(row(s, { kind: 1, owner: i, word: atoms[i][j], from: netAtoms[i][j] })));
        hubs[i].from = hub[i];
      });
      for (let i = 0; i < n; i++) if (free[i]) rows.push(row(i, { kind: 0, owner: -1 }));
    }
    hubs.forEach((h, i) => h.size = 4.4 + .3 * Math.sqrt(atoms[i].length) + .8 * Math.sqrt(deg[i]));
    rows.push(...own, ...hubs); this.first = rows.length - H; this.rows = rows; this.nodes = nodes; this.edges = edges; this.deg = deg;
    this.count = own.length + H; this.atomRows = rows.length - H - own.length;
    const buf = (n, f) => { const a = new Float32Array(rows.length * n); rows.forEach((r, i) => { const v = f(r); if (n === 1) a[i] = v || 0; else a.set(v || [0, 0, 0], i * n); }); return new THREE.BufferAttribute(a, n); };
    const g = new THREE.BufferGeometry(), rnd = () => [Math.random() - .5, Math.random() - .5, Math.random() - .5].map(v => v * 2.4);
    g.setAttribute("position", buf(3, r => r.p)); g.setAttribute("from", buf(3, r => r.from || (r.kind ? r.p : rnd()))); g.setAttribute("nrm", buf(3, r => r.n));
    for (const [k, f] of [["omega", r => r.o], ["wind", r => r.w], ["ring", r => r.ring], ["lit", () => 0], ["size", r => r.size], ["kind", r => r.kind]]) g.setAttribute(k, buf(1, f));
    this.points.geometry.dispose(); this.points.geometry = g;
    // Linien: Verbindungen und gleiche Begriffe in zwei Notizen
    const pairs = edges.map(([a, b]) => [this.first + a, this.first + b]), seen = new Map(), base = rows.length - H - own.length;
    own.forEach((r, i) => { const l = r.word.toLowerCase(), o = seen.get(l); if (o === undefined) seen.set(l, i); else if (own[o].owner !== r.owner && pairs.length < 2500) pairs.push([base + o, base + i]); });
    this.pairs = pairs;
    const lg = new THREE.BufferGeometry();
    for (const k of ["position", "from", "omega", "wind", "ring", "lit"]) {
      const s = g.attributes[k], a = new Float32Array(pairs.length * 2 * s.itemSize);
      pairs.flat().forEach((r, i) => { for (let c = 0; c < s.itemSize; c++) a[i * s.itemSize + c] = s.array[r * s.itemSize + c]; });
      lg.setAttribute(k, new THREE.BufferAttribute(a, s.itemSize));
    }
    this.lines.geometry.dispose(); this.lines.geometry = lg; this.un.la.value = form ? .07 : .17;
    this.born = same ? this.born : performance.now(); if (this.sel !== null && !nodes[this.sel]) this.sel = null;
    this.light();
  }
  light() {
    const g = this.points.geometry, lit = g.attributes.lit; if (!lit) return;
    const on = new Set(), f = this.filter.toLowerCase();
    if (this.sel !== null) { on.add(this.sel); for (const [a, b] of this.edges) { if (a === this.sel) on.add(b); if (b === this.sel) on.add(a); } }
    if (f) this.nodes.forEach((n, i) => { if (n.title.toLowerCase().includes(f) || n.text.toLowerCase().includes(f)) on.add(i); });
    this.on = on;
    this.rows.forEach((r, i) => lit.array[i] = r.kind && (r.kind === 2 ? on.has(r.owner) : r.owner === this.sel || (f && r.word.toLowerCase().includes(f))) ? 1 : 0);
    lit.needsUpdate = true;
    const l = this.lines.geometry.attributes.lit;
    this.pairs.forEach(([a, b], i) => l.array[i * 2] = l.array[i * 2 + 1] = lit.array[a] && lit.array[b] ? 1 : 0); l.needsUpdate = true;
  }
  screen(i, w, h, v = new THREE.Vector3()) {              // wo ein Punkt gerade auf dem Bildschirm liegt
    const r = this.rows[i], a = (r.o || 0) * this.un.t.value, c = Math.cos(a), s = Math.sin(a), [x, y, z] = r.p;
    if (r.ring) v.set(0, 0, 0).applyMatrix4(this.cam.matrixWorldInverse).add(new THREE.Vector3(x, y, 0)).applyMatrix4(this.cam.projectionMatrix);
    else v.set(x * c + z * s, y, -x * s + z * c).project(this.cam);
    return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h, v.z];
  }
  tap(x, y, w, h) {
    let best = null, bd = 26;
    this.nodes.forEach((_, i) => { const p = this.screen(this.first + i, w, h), d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = i; } });
    if (best === null) { bd = 16; for (let i = this.atomRows; i < this.first; i++) { const p = this.screen(i, w, h), d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = this.rows[i].owner; } } }
    this.select(best); this.onselect?.(best === null ? null : this.nodes[best]);
  }
  select(i) { this.sel = i; this.light(); }
  update(dt, t, w, h, dpr) {
    if (this.orbit.auto && !this.orbit.held && !still.matches) this.orbit.yaw += dt * this.orbit.auto;
    this.orbit.place(this.cam); this.cam.updateMatrixWorld();
    const u = clamp((performance.now() - this.born) / 1600, 0, 1);
    Object.assign(this.un.t, { value: still.matches ? 0 : t }); this.un.u.value = 1 - (1 - u) ** 3; this.un.dist.value = this.orbit.dist; this.un.k.value = clamp(Math.min(w, h) / 700, .75, 1.6); this.un.dpr.value = dpr;
    // Beschriftung: Bereiche in den Formen, sonst die wichtigsten Notizen; nichts überlappt
    if (!this.rows) return;
    let want = [];
    if (this.form && this.form !== "spiral") {
      const seen = new Set();
      this.nodes.forEach((n, i) => { const k = n.kind; if (!seen.has(k)) { seen.add(k); want.push([this.first + i, KINDS[k] || "Verlauf", 1]); } });
    } else want = this.nodes.map((n, i) => [i, this.deg[i] * 2 + (n.kind === "extra" ? 0 : 4)]).sort((a, b) => b[1] - a[1]).slice(0, w < 600 ? 9 : 15).map(([i]) => [this.first + i, this.nodes[i].title]);
    if (this.sel !== null) want.unshift([this.first + this.sel, this.nodes[this.sel].title]);
    const boxes = []; let n = 0;
    for (const [r, text, bold] of want) {
      const [x, y] = this.screen(r, w, h), s = text.length > 30 ? text.slice(0, 28) + "…" : text, bw = s.length * 7 + 20;
      if (x < 0 || x > w || y < 0 || y > h - 20 || boxes.some(b => Math.abs(b[0] - x) < (b[2] + bw) / 2 && Math.abs(b[1] - y) < 25)) continue;
      boxes.push([x, y, bw]);
      const el = this.pool[n] ??= this.labels.appendChild(document.createElement("span")); n++;
      if (el.textContent !== s) el.textContent = s;
      el.className = bold ? "b" : ""; el.style.transform = `translate(${x.toFixed(1)}px,${(y + 9).toFixed(1)}px) translateX(-50%)`; el.hidden = false;
    }
    for (; n < this.pool.length; n++) this.pool[n].hidden = true;
  }
}

// ---------- 3D-Studio ----------
const SHAPES = { box: 1, sphere: 1, cylinder: 1, cone: 1, torus: 1, pyramid: 1, plane: 1 }, ALIAS = { cube: "box", würfel: "box", kugel: "sphere", ball: "sphere", zylinder: "cylinder", kegel: "cone", ring: "torus", donut: "torus", pyramide: "pyramid", ebene: "plane" };
const ANIM = { spin: [60, 0], bounce: [1, .3], float: [1, .15], pulse: [1, .1], swing: [1, 30], orbit: [60, 1] };
const num = (v, d, a, b) => Number.isFinite(+v) && v !== null && v !== "" ? clamp(+v, a, b) : d, vec = (v, d, a = -1000, b = 1000) => d.map((x, i) => num(v?.[i], x, a, b));

export function cleanScene(data) {                         // kommt von der KI: alles prüfen und begrenzen
  if (typeof data === "string") data = JSON.parse(data);
  if (typeof data?.parts === "string") data = { ...data, parts: JSON.parse(data.parts) };
  if (!Array.isArray(data?.parts) || !data.parts.length) throw new Error("Die Szene braucht mindestens ein Bauteil in parts.");
  const names = new Set(), parts = data.parts.slice(0, 300).filter(p => p && typeof p === "object").map((p, i) => {
    let s = String(p.shape || "box").toLowerCase(); s = ALIAS[s] || s; if (!SHAPES[s]) s = "box";
    let name = String(p.name || "Teil " + (i + 1)).slice(0, 40); while (names.has(name)) name += "'"; names.add(name);
    const out = { name, shape: s, pos: vec(p.pos, [0, 0, 0]), size: vec(p.size, [1, 1, 1], .001, 500), rot: vec(p.rot, [0, 0, 0], -36000, 36000), offset: vec(p.offset, [0, 0, 0]),
      color: /^#[0-9a-f]{3,6}$/i.test(p.color) ? p.color : "#d9dde5", parent: p.parent ? String(p.parent).slice(0, 40) : null, mat: ["metall", "glas", "leuchtet"].includes(p.mat) ? p.mat : "matt",
      anim: (Array.isArray(p.anim) ? p.anim : []).slice(0, 6).filter(a => ANIM[a?.type]).map(a => ({ type: a.type, axis: ["x", "y", "z"].includes(a.axis) ? a.axis : "y", speed: num(a.speed, ANIM[a.type][0], -2000, 2000), amount: num(a.amount, ANIM[a.type][1], -100, 100), phase: num(a.phase, 0, -100, 100) })),
      keys: (Array.isArray(p.keys) ? p.keys : []).slice(0, 50).filter(k => k && typeof k === "object").map(k => ({ t: num(k.t, 0, 0, 600), ...Object.fromEntries(["pos", "rot", "scale"].filter(f => k[f]).map(f => [f, vec(k[f], f === "scale" ? [1, 1, 1] : [0, 0, 0])])) })).sort((a, b) => a.t - b.t) };
    return out;
  });
  const by = new Map(parts.map(p => [p.name, p]));
  for (const p of parts) for (let q = p, seen = new Set([p.name]); q.parent;) { if (!by.has(q.parent) || seen.has(q.parent)) { q.parent = null; break; } seen.add(q.parent); q = by.get(q.parent); }
  return { name: String(data.name || "Modell").slice(0, 60), duration: Math.max(num(data.duration, 4, .5, 600), ...parts.flatMap(p => p.keys.map(k => k.t))), parts };
}
const geos = new Map();
function geometry(p) {
  const key = p.shape === "box" ? "box" + p.size : p.shape; let g = geos.get(key);
  if (g) return g;
  if (p.shape === "box") { const m = Math.min(...p.size); g = new RoundedBoxGeometry(...p.size, 3, m * .09); g.scale(...p.size.map(v => 1 / v)); }
  else if (p.shape === "sphere") g = new THREE.SphereGeometry(.5, 36, 24);
  else if (p.shape === "cylinder") g = new THREE.CylinderGeometry(.5, .5, 1, 40);
  else if (p.shape === "cone") g = new THREE.ConeGeometry(.5, 1, 40);
  else if (p.shape === "torus") g = new THREE.TorusGeometry(.375, .125, 18, 44).rotateX(Math.PI / 2).scale(1, 4, 1);
  else if (p.shape === "pyramid") g = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).toNonIndexed(), g.computeVertexNormals();
  else g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  geos.set(key, g); return g;
}
const MATS = { matt: { roughness: .55 }, metall: { roughness: .25, metalness: .9 }, glas: { roughness: .05, transparent: true, opacity: .38 }, leuchtet: { roughness: .6 } };

class Studio {
  constructor(env) {
    this.scene = new THREE.Scene(); this.scene.environment = env; this.scene.environmentIntensity = .55;
    this.cam = new THREE.PerspectiveCamera(38, 1, .05, 3000); this.orbit = new Orbit({ yaw: .6, pitch: .34, dist: 7, max: 2000, pmin: -.1, pmax: 1.5 });
    this.sun = new THREE.DirectionalLight("#fff6ef", 2.6); this.sun.castShadow = true; this.sun.shadow.mapSize.set(1024, 1024); this.sun.shadow.radius = 4; this.sun.shadow.blurSamples = 8; this.sun.shadow.bias = -.0006;
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: .22 })); this.ground.receiveShadow = true;
    this.root = new THREE.Group(); this.scene.add(this.sun, this.sun.target, this.ground, this.root); this.time = 0; this.playing = true; this.data = null;
  }
  set(data) {
    this.root.traverse(o => o.material?.dispose()); this.root.clear(); this.data = data; this.objs = []; this.time = 0;
    if (!data) return;
    const by = new Map();
    for (const p of data.parts) {
      const g = new THREE.Group(); g.rotation.order = "ZYX"; g.name = p.name;
      const m = new THREE.Mesh(geometry(p), new THREE.MeshStandardMaterial({ color: p.color, ...MATS[p.mat], ...(p.mat === "leuchtet" ? { emissive: p.color, emissiveIntensity: .9 } : {}), side: p.shape === "plane" ? THREE.DoubleSide : THREE.FrontSide }));
      m.castShadow = p.mat !== "glas"; m.receiveShadow = true; g.add(m); by.set(p.name, g); this.objs.push([p, g, m]);
    }
    for (const [p, g] of this.objs) (by.get(p.parent) || this.root).add(g);
    this.moves = data.parts.some(p => p.anim.length || p.keys.length); this.pose(0); this.root.updateMatrixWorld(true); this.fit();
  }
  fit() {
    const box = new THREE.Box3().setFromObject(this.root), size = box.getSize(new THREE.Vector3()).length() || 2, c = box.getCenter(new THREE.Vector3());
    this.orbit.target.copy(c); this.orbit.dist = Math.max(1.2, size * 1.5); this.orbit.min = size * .3; this.orbit.yaw = .6; this.orbit.pitch = .34;
    this.ground.position.y = Math.min(0, box.min.y) - .002; this.ground.scale.setScalar(size * 3);
    this.sun.position.copy(c).add(new THREE.Vector3(-.5, 1, .6).multiplyScalar(size * 1.6)); this.sun.target.position.copy(c);
    this.sun.shadow.needsUpdate = true; const s = this.sun.shadow.camera; s.left = s.bottom = -size; s.right = s.top = size; s.near = size * .1; s.far = size * 5; s.updateProjectionMatrix();
  }
  pose(t) {
    const dur = this.data.duration, key = (p, f, d) => {
      const ks = p.keys.filter(k => k[f]), tk = t % dur; if (!ks.length) return [...d]; if (tk <= ks[0].t) return [...ks[0][f]];
      for (let i = 1; i < ks.length; i++) if (tk <= ks[i].t) { const a = ks[i - 1], b = ks[i]; let u = (tk - a.t) / Math.max(b.t - a.t, 1e-6); u = u * u * (3 - 2 * u); return a[f].map((v, j) => v * (1 - u) + b[f][j] * u); }
      return [...ks.at(-1)[f]];
    };
    for (const [p, g, m] of this.objs) {
      const pos = key(p, "pos", p.pos), rot = key(p, "rot", p.rot); let sc = key(p, "scale", [1, 1, 1]);
      for (const a of p.anim) {
        const i = "xyz".indexOf(a.axis), w = Math.sin(2 * Math.PI * a.speed * t + a.phase);
        if (a.type === "spin") rot[i] += a.speed * t; else if (a.type === "bounce") pos[1] += a.amount * Math.abs(Math.sin(Math.PI * a.speed * t + a.phase));
        else if (a.type === "float") pos[1] += a.amount * w; else if (a.type === "pulse") sc = sc.map(v => v * (1 + a.amount * w)); else if (a.type === "swing") rot[i] += a.amount * w;
        else { const q = a.speed * t * Math.PI / 180 + a.phase; pos[0] += a.amount * Math.cos(q); pos[2] += a.amount * Math.sin(q); }
      }
      g.position.set(...pos); g.rotation.set(...rot.map(v => v * Math.PI / 180));
      m.scale.set(p.size[0] * sc[0], p.size[1] * sc[1], p.size[2] * sc[2]); m.position.set(...p.offset.map((v, i) => v * sc[i]));
    }
  }
  tap() {}
  update(dt) {                                              // Schatten nur neu rechnen, wenn sich etwas bewegt
    const live = this.sun.shadow.autoUpdate = !!this.data && this.playing && this.moves;
    if (live) { this.time += dt; this.pose(this.time); } this.orbit.place(this.cam);
  }
  async glb() {
    const { GLTFExporter } = await import("../lib/GLTFExporter.js");
    return new Blob([await new GLTFExporter().parseAsync(this.root, { binary: true })], { type: "model/gltf-binary" });
  }
}

// ---------- eine Fläche für alles ----------
export class World {
  constructor(labels) {
    this.canvas = document.createElement("canvas"); this.canvas.className = "gl"; this.canvas.setAttribute("aria-hidden", "true");
    this.r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.r.shadowMap.enabled = true; this.r.shadowMap.type = THREE.VSMShadowMap; this.r.toneMapping = THREE.NoToneMapping;
    const pm = new THREE.PMREMGenerator(this.r), env = pm.fromScene(new RoomEnvironment(), .04).texture;
    this.home = new Home(env); this.mem = new MemoryView(labels); this.studio = new Studio(env); this.view = this.home; this.fps = 60;
    new ResizeObserver(() => this.resize()).observe(this.canvas); this.input();
    let last = performance.now();
    const loop = now => {
      requestAnimationFrame(loop);
      const dt = Math.min(.1, (now - last) / 1000); last = now; this.fps += (1 / Math.max(dt, .001) - this.fps) * .05;
      if (document.hidden || !this.w || !this.canvas.isConnected) return;
      this.view.update(dt, now / 1000, this.w, this.h, this.dpr); this.r.render(this.view.scene, this.view.cam);
    };
    requestAnimationFrame(loop);
  }
  show(name, host) { this.view = this[name]; host.prepend(this.canvas); this.canvas.style.touchAction = this.view.orbit ? "none" : "auto"; this.resize(); if (name === "mem") this.mem.born = performance.now(); }
  resize() {
    const b = this.canvas.parentElement?.getBoundingClientRect(); if (!b?.width || !b.height) return;
    this.w = b.width; this.h = b.height; this.dpr = Math.min(devicePixelRatio || 1, 2); this.r.setPixelRatio(this.dpr); this.r.setSize(this.w, this.h, false);
    for (const v of [this.home, this.mem, this.studio]) { v.cam.aspect = this.w / this.h; v.cam.updateProjectionMatrix(); }
  }
  input() {
    const c = this.canvas, pts = new Map(); let start = null, gap = 0;
    const at = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.addEventListener("pointerdown", e => {
      const o = this.view.orbit; if (!o) return; try { c.setPointerCapture(e.pointerId); } catch { /* Handzeiger */ }
      pts.set(e.pointerId, at(e)); start = { p: at(e), t: performance.now(), moved: false }; o.held = true; gap = 0;
    });
    c.addEventListener("pointermove", e => {
      const o = this.view.orbit, old = pts.get(e.pointerId); if (!o || !old) return;
      const p = at(e); pts.set(e.pointerId, p);
      if (pts.size > 1) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) o.dist = clamp(o.dist * gap / d, o.min, o.max); gap = d; start.moved = true; return; }
      if (Math.hypot(p[0] - start.p[0], p[1] - start.p[1]) > 8) start.moved = true;
      o.yaw -= (p[0] - old[0]) * .008; o.pitch = clamp(o.pitch + (p[1] - old[1]) * .006, o.pmin, o.pmax);
    });
    const up = e => {
      if (!pts.delete(e.pointerId)) return; gap = 0;
      if (!pts.size) { this.view.orbit.held = false; if (e.type === "pointerup" && !start.moved && performance.now() - start.t < 600) this.view.tap(...at(e), this.w, this.h); }
    };
    c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", e => { const o = this.view.orbit; if (o) { e.preventDefault(); o.dist = clamp(o.dist * 1.0012 ** e.deltaY, o.min, o.max); } }, { passive: false });
  }
}
