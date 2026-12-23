// Handsteuerung: Kamera -> 21 Punkte je Hand -> Zeigen, Klicken (Daumen und Zeigefinger), Scrollen, eigene Zeichen.
import { ls } from "./store.js";

const TIP = [8, 12, 16, 20], PIP = [6, 10, 14, 18], PALM = [0, 5, 9, 13, 17];
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const CALIB = { left: .2, right: .8, top: .25, bottom: .75, on: .32, off: .48 };

export function measure(a) {                                // reach: ein klickender Zeigefinger ragt heraus (echte Hände 0,63–0,75), in der Faust nicht (0,39–0,46)
  const palm = Math.max(dist(a[0], a[9]), 1e-6), ext = TIP.map((t, i) => dist(a[0], a[t]) / Math.max(dist(a[0], a[PIP[i]]), 1e-6));
  return { ext, pinch: dist(a[4], a[8]) / palm, reach: dist(a[8], a[5]) / palm, pose: ext.every(e => e < .9) ? "fist" : ext[0] > 1.1 && ext[1] > 1.1 && ext[2] < .9 && ext[3] < .9 ? "two" : "open" };
}
export function features(a, left) {                         // Lage und Größe herausgerechnet: Grundlage für eigene Zeichen
  const s = Math.max(dist(a[9], a[0]), 1e-6);
  return a.slice(1).flatMap(p => [(p[0] - a[0][0]) * (left ? -1 : 1) / s, (p[1] - a[0][1]) / s, (p[2] - a[0][2]) * .5 / s]);
}
export function matchSign(signs, f, tol = .24) {             // nächstes Zeichen, nur wenn eindeutig
  const d = signs.map(s => [Math.min(...s.samples.map(q => Math.sqrt(q.reduce((n, v, i) => n + (v - f[i]) ** 2, 0) / 20))), s]).sort((a, b) => a[0] - b[0]);
  return d[0] && d[0][0] < tol && (d.length < 2 || d[0][0] < .75 * d[1][0]) ? d[0][1] : null;
}
class OneEuro {                                             // ruhig bei langsamer, direkt bei schneller Bewegung
  constructor(c = 1.1, b = 7) { this.c = c; this.b = b; this.t = null; }
  f(v, t) {
    if (this.t === null) { this.x = v; this.dx = v.map(() => 0); this.t = t; return v; }
    const dt = Math.max((t - this.t) / 1000, .001), al = c => 1 / (1 + 1 / (2 * Math.PI * c * dt)); this.t = t;
    this.dx = this.dx.map((d, i) => d + al(1) * ((v[i] - this.x[i]) / dt - d));
    const a = al(this.c + this.b * Math.hypot(...this.dx)); return this.x = this.x.map((x, i) => x + a * (v[i] - x));
  }
}

let model = null;
const FILES = window.infinitiFiles, got = r => { if (!r.ok) throw new Error("HTTP " + r.status); return r; };   // auf GitHub liegen Modell und wasm als eigene Dateien, im Artefakt als JSON
const loadModel = () => model ??= (FILES ? fetch(FILES.model).then(r => got(r).arrayBuffer()) : fetch("data/hand.json").then(r => got(r).json()).then(j => Uint8Array.from(atob(j.b64), c => c.charCodeAt(0)).buffer)).catch(e => { model = null; throw e; });

export class Hands {
  constructor(h) { this.h = h; this.signs = []; this.calib = { ...CALIB, ...ls.get("calib", {}) }; this.on = false; this.mode = "run"; this.reset(); }
  reset() { this.filter = new OneEuro(); this.pin = false; this.cnt = 0; this.sy = null; this.sign = null; this.h.down?.(false); }
  async start(video, canvas) {
    if (this.on) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: "NotAllowedError" });
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } } });
    this.on = true; this.video = video; this.canvas = canvas; video.srcObject = this.stream; video.muted = true; video.setAttribute("playsinline", ""); await video.play();
    this.h.info("Lädt Handerkennung …");
    try {
      const buf = await loadModel(); if (!this.on) return;
      const w = this.worker = new Worker("js/hand-worker.js");
      await new Promise((ok, no) => {
        w.onmessage = ({ data }) => data.ready ? ok(data.ready) : data.error && no(new Error(data.error)); w.onerror = e => no(new Error(e.message || "Worker"));
        w.postMessage({ model: buf, base: new URL(FILES?.wasm ?? "lib/", document.baseURI).href, gpu: !/iPad|iPhone|Macintosh.*Safari(?!.*Chrome)/.test(navigator.userAgent) });
      });
      if (!this.on) return;
      w.onmessage = ({ data }) => { this.busy = false; if (data.hands) this.process(data.hands[0], data.ts); };
    } catch (e) { this.stop(); throw e; }
    this.fps = 0; this.busy = false; this.loop();
  }
  stop() { this.on = false; this.worker?.terminate(); this.worker = null; this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; if (this.video) this.video.srcObject = null; this.reset(); this.h.stopped?.(); }
  loop() {
    if (!this.on) return;
    const next = () => this.loop(), v = this.video;
    v.requestVideoFrameCallback ? v.requestVideoFrameCallback(next) : requestAnimationFrame(next);
    const ts = Math.round(performance.now()); if ((this.busy && ts - this.sent < 3000) || v.readyState < 2 || document.hidden) return;   // ein verlorenes Bild hält die Erkennung nicht an
    this.busy = true; this.sent = ts;
    createImageBitmap(v).then(bmp => this.worker ? this.worker.postMessage({ bmp, ts }, [bmp]) : bmp.close(), () => this.busy = false);
  }
  async photo() { const c = document.createElement("canvas"); c.width = this.video.videoWidth; c.height = this.video.videoHeight; c.getContext("2d").drawImage(this.video, 0, 0); return new Promise(r => c.toBlob(r, "image/jpeg", .85)); }
  draw(hand, hot) {
    const c = this.canvas, g = c.getContext("2d"), w = c.width = c.clientWidth * 2, h = c.height = c.clientHeight * 2; if (!hand || !w) return;
    const P = hand.lm.map(p => [p[0] * w, p[1] * h]); g.lineWidth = 5; g.lineCap = "round"; g.strokeStyle = hot ? "#e85d4a" : "#fff";
    g.beginPath(); for (const [a, b] of BONES) { g.moveTo(...P[a]); g.lineTo(...P[b]); } g.stroke(); g.fillStyle = "#e85d4a"; for (const p of P) { g.beginPath(); g.arc(p[0], p[1], 6, 0, 7); g.fill(); }
  }
  process(hand, t) {
    this.fps += (1000 / Math.max(t - (this.pt || t - 33), 1) - this.fps) * .1; this.pt = t;
    if (!hand) { this.draw(null); this.reset(); return this.h.info("Keine Hand", 0, this.fps); }
    const asp = (this.video?.videoWidth / this.video?.videoHeight) || 4 / 3, a = hand.lm.map(p => [p[0] * asp, p[1], p[2] * asp]), m = measure(a), f = features(a, hand.left);
    const an = [0, 1].map(c => PALM.reduce((s, i) => s + hand.lm[i][c], 0) / 5); let info = "", prog = 0;
    const c = this.calib;
    // 2 Bilder in Folge: kein Fehlklick durch Ausreißer
    const pinch = this.pin ? m.pinch < c.off : (this.cnt = m.pinch < c.on && m.reach > .52 ? this.cnt + 1 : 0) >= 2;
    if (this.mode !== "run") { this.h.down(false); this.draw(hand, pinch); this.h.sample({ an, pinch: pinch && !this.pin, f }); this.pin = pinch; return this.h.info(this.mode === "calib" ? "Einrichten" : "Aufnahme", 0, this.fps); }
    const s = matchSign(this.signs, f);
    if (s) {
      if (this.sign?.s !== s) this.sign = { s, t, done: false };
      prog = Math.min((t - this.sign.t) / 700, 1); info = `Zeichen: ${s.name}`; this.h.down(false); this.pin = false;
      if (prog >= 1 && !this.sign.done) { this.sign.done = true; this.h.sign(s); }
    } else {
      this.sign = null;
      const u = clamp((an[0] - c.left) / (c.right - c.left), 0, 1), v = clamp((an[1] - c.top) / (c.bottom - c.top), 0, 1);
      if (m.pose === "fist" && !(pinch && m.reach > (this.pin ? .44 : .52))) { this.h.down(false); this.pin = false; this.sy = null; info = "Pause (Faust)"; }
      else if (m.pose === "two") { this.h.down(false); this.pin = false; if (this.sy !== null) this.h.scroll((this.sy - an[1]) / (c.bottom - c.top) * 1400); this.sy = an[1]; info = "Scrollen"; }
      else {
        this.sy = null; let p = this.filter.f([u, v], t);
        if (pinch !== this.pin) this.lock = { p, t };         // beim Drücken und Loslassen bleibt der Zeiger kurz stehen
        if (this.lock) { if (t - this.lock.t < 300 && Math.hypot(p[0] - this.lock.p[0], p[1] - this.lock.p[1]) < .03) p = this.lock.p; else this.lock = null; }
        this.h.move(p[0], p[1]); if (pinch !== this.pin) this.h.down(pinch); this.pin = pinch; info = pinch ? "Klick oder Ziehen" : "Zeigen";
      }
    }
    this.draw(hand, this.pin || !!s); this.h.info(info, prog, this.fps);
  }
}

// ---------- Zeiger in der App: gesteuert von der Hand oder von einem anderen Gerät ----------
export class Cursor {
  constructor(el) { this.el = el; if (el.showPopover) el.popover = "manual"; this.isDown = false; this.x = this.y = 0; this.tx = this.ty = 0; const f = () => { requestAnimationFrame(f); this.glide(); }; requestAnimationFrame(f); }
  move(u, v) { this.tx = u * (innerWidth - 1); this.ty = v * (innerHeight - 1); if (this.el.hidden) { this.x = this.tx; this.y = this.ty; this.el.hidden = false; this.over = undefined; }
    const d = document.querySelector("dialog[open]"); if (d !== this.over && this.el.showPopover) { this.over = d; this.el.hidePopover(); this.el.showPopover(); }   // sonst liegt der Zeiger unter dem Dialog
    clearTimeout(this.t); this.t = setTimeout(() => { this.down(false); this.el.hidden = true; }, 2500); }
  glide() {
    if (this.el.hidden) return; this.x += (this.tx - this.x) * .4; this.y += (this.ty - this.y) * .4;
    this.el.style.transform = `translate(${this.x}px,${this.y}px)`; if (this.isDown) this.fire(this.grab, "pointermove");
  }
  under() { let e = document.elementFromPoint(this.x, this.y); while (e && !(e instanceof HTMLElement)) e = e.parentElement; return e || document.body; }   // Symbole (svg) in Knöpfen kennen kein click()
  fire(el, type) { el?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: this.x, clientY: this.y, pointerId: 77, pointerType: "touch", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 })); }
  down(d) {
    if (d === this.isDown || (d && this.el.hidden)) return; this.isDown = d; this.el.classList.toggle("on", d);
    if (d) { this.x = this.tx; this.y = this.ty; this.grab = this.under(); this.sx = this.x; this.sy = this.y; this.fire(this.grab, "pointerdown"); return; }
    this.fire(this.grab, "pointerup");
    if (Math.hypot(this.x - this.sx, this.y - this.sy) < 24 && this.grab?.isConnected) { const f = this.grab.closest("input,textarea,select"); if (f) f.focus(); this.grab.click?.(); if (f?.tagName === "SELECT" && f.options.length) { f.selectedIndex = (f.selectedIndex + 1) % f.options.length; f.dispatchEvent(new Event("change", { bubbles: true })); } }   // Auswahllisten klappen nur bei echten Fingern auf: hier blättert jeder Klick weiter
    this.grab = null;
  }
  scroll(d) {
    for (let el = this.under(); el; el = el.parentElement) {
      if (el.tagName === "CANVAS") return void el.dispatchEvent(new WheelEvent("wheel", { deltaY: d, cancelable: true }));
      if (el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return void el.scrollBy(0, d);
    }
  }
}
