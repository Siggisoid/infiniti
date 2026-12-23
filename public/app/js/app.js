// Verbindet alles: Oberfläche, Gespräch, Ansichten, Timer, Einstellungen.
import { List, Memory, KINDS, hm, dayOf, rid, ls } from "./store.js";
import { World } from "./world.js";
import { Brain, Voice, Ears, sentences, duration, spoken } from "./brain.js";
import { Hands, Cursor, CALIB } from "./hands.js";
import { Devices } from "./devices.js";

const LOCAL = window.infinitiLocal, LINK = LOCAL ? LOCAL.link : "https://claude.ai/artifact/VWWcKW6tCDiLozwmobEh4f";   // LOCAL: Fassung für GitHub, siehe github.js
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.flat().filter(k => k !== null && k !== undefined)); return e; };
const QUESTION = /\?["“)]*(?:\s+[^?]{0,45})?$/, DEFAULTS = { vorlesen: true, stimme: "claude", ki: "schnell", weiter: true };

const app = {
  settings: { ...DEFAULTS }, view: "home", state: "idle", photo: null, ctl: null, spokenText: "", hushed: false, byVoice: false, links: [],
  memory: new Memory(), timers: new List("timers"), scenes: new List("scenes"), cfg: new List("cfg"), signs: new List("signs"),

  // ---------- Ansichten ----------
  show(view, form) {
    this.view = view;
    for (const s of $$("main>section")) s.classList.toggle("on", s.id === view);
    for (const b of $$("nav button")) b.dataset.view === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
    if (view === "home") { this.world?.show("home", $("#disc")); this.scrollChat(); }
    if (view === "mem") { this.world?.show("mem", $("#memstage")); this.buildMemory(form === undefined ? this.world?.mem.form : form); return "Hier ist dein Gedächtnis."; }
    if (view === "studio") { this.world?.show("studio", $("#studiostage")); return "Hier ist das 3D-Studio."; }
    if (view === "dev") { this.renderDevices(); return "Hier sind deine Geräte."; }
    return "Okay.";
  },
  setState(s) {
    this.state = s; $("#disc").dataset.s = s; if (this.world) this.world.home.state = s;
    const mic = this.ears?.on, sub = s === "idle" ? mic ? "Sag „Infiniti“ und deinen Wunsch" : "Tippe auf das Mikrofon oder schreib mir" : s === "listening" ? "Ich höre dir zu" : "";
    $("#state").replaceChildren({ idle: "Bereit", listening: "Sprich jetzt", thinking: this.busyText || "Denkt nach …", speaking: "Spricht" }[s], h("small", {}, sub));
    $("#stop").hidden = !(this.ctl || s === "speaking"); $("#send").hidden = !$("#stop").hidden;
  },
  status(t) { this.busyText = t; if (this.state === "thinking") this.setState("thinking"); },
  toast(t, ms = 9000) { const el = $("#toast"); el.textContent = t; el.hidden = !t; clearTimeout(this.tt); if (ms) this.tt = setTimeout(() => el.hidden = true, ms); },
  confirm(text, yes = "Ja") {
    return new Promise(res => { const d = this.dialog(h("h2", {}, text), h("div", { className: "row" }, h("button", { onclick: () => d.close() }, "Abbrechen"), h("button", { className: "go", onclick: () => { d.returnValue = "ja"; d.close("ja"); } }, yes))); d.addEventListener("close", () => res(d.returnValue === "ja"), { once: true }); });
  },
  dialog(...kids) { const d = $("#dlg"); if (d.open) d.close(); d.returnValue = ""; d.replaceChildren(h("div", { className: "g" }, ...kids)); d.showModal(); return d; },

  // ---------- Gespräch ----------
  async submit(text, { voice = false, images } = {}) {
    text = String(text).trim(); if (!text && !images?.length) return;
    if (/^(stopp?|ruhe|sei still|halt)[.!]?$/i.test(text) && (this.ctl || this.state === "speaking")) return this.halt();
    this.halt(); this.byVoice = voice; this.hushed = false; this.spokenText = ""; this.links = [];
    if (!text) text = "Was siehst du auf dem Bild?";
    this.memory.log("Du", text + (images?.length ? " (mit Bild)" : ""));
    if (this.hands.on && !images && /was siehst du|schau (mal|dir)|siehst du (das|mich)/i.test(text)) images = [await this.hands.photo()];
    const quick = images ? null : this.brain.rules(text);
    if (quick !== null && quick !== undefined) return this.reply(quick);
    if (!this.brain.sample) {
      const m = text.match(/^(?:bitte )?merke? dir,? (?:dass )?(.+)/i);
      if (m) { this.memory.remember(m[1].split(/\s+/).slice(0, 5).join(" "), m[1]); return this.reply("Gemerkt."); }
      return this.reply(this.connecting ? "Einen Moment, ich verbinde mich noch mit Claude." : LOCAL ? "Dafür brauche ich Claude. Trag in den Einstellungen deinen Claude-Schlüssel ein. Handsteuerung, Uhrzeit, Timer, Rechnen und Gedächtnis gehen auch so." : "Dafür brauche ich Claude. Öffne Infiniti über den Link auf claude.ai und melde dich dort an. Uhrzeit, Timer, Rechnen und Gedächtnis gehen auch so.");
    }
    const ctl = this.ctl = new AbortController(); this.status("Denkt nach …"); this.setState("thinking");
    try {
      const r = await this.brain.claude(text, { images, signal: ctl.signal, onText: t => { if (ctl !== this.ctl) return; this.live(t); this.speak(sentences(t)); } });
      if (ctl !== this.ctl) return;
      this.links = r.links; this.reply(r.text.trim());
    } catch (e) {
      if (ctl !== this.ctl || e.code === "cancelled") return;
      console.error(e); this.reply(e.text && e.code !== "refused" ? e.text + " … (abgebrochen)" : this.brain.explain(e)); if (e.code !== "refused") this.memory.log("Problem", "KI: " + (e.code || e.message));
    } finally { if (ctl === this.ctl) { this.ctl = null; this.live(null); this.setState(this.voice.open ? "speaking" : this.state === "thinking" ? "idle" : this.state); } }
  },
  reply(text) {
    this.live(null); this.memory.log("Infiniti", text); const said = this.speak(text); this.spokenText = "";
    if (this.view !== "home") this.toast(text, Math.max(6000, text.length * 70));
    this.asked = QUESTION.test(spoken(text)); if (!said && !this.voice.open) this.afterSpeech();
  },
  speak(text) {                                            // spricht nur, was von dieser Antwort noch nicht gesprochen wurde
    const fresh = text.startsWith(this.spokenText) ? text.slice(this.spokenText.length) : text;
    if (!fresh.trim() || this.hushed) return false; this.spokenText = text; return this.voice.say(fresh);
  },
  afterSpeech() {                                          // nach einer Rückfrage ohne „Infiniti“ weiter zuhören, höchstens 2 Minuten
    if (this.ctl) return this.setState("thinking");
    if (this.asked && this.settings.weiter && this.ears.on) this.ears.expect(120);
    this.asked = false; this.setState(this.ears.on && this.ears.open ? "listening" : "idle");
  },
  halt() { this.hushed = true; const c = this.ctl; this.ctl = null; c?.abort(); this.live(null); this.voice.stop(); this.setState(this.ears.on && this.ears.open ? "listening" : "idle"); },
  live(t) {
    let el = $("#live"); if (t === null) { el?.remove(); return; }
    if (!el) { el = h("div", { id: "live", className: "m" }); $("#chat").append(el); }
    el.textContent = spokenKeep(t); if (this.view !== "home") this.toast(spokenKeep(t), 0); this.scrollChat();
  },
  scrollChat() { const c = $("#chat"); c.scrollTop = c.scrollHeight; },
  renderChat() {
    const c = $("#chat"), ls = this.memory.lines(dayOf(new Date())).filter(l => l.w === "Du" || l.w === "Infiniti").slice(-60), key = ls.length + "|" + ls.at(-1)?.t + "|" + this.links.length; if (key === this.chatKey) return; this.chatKey = key;
    const me = this.devices.me.name;
    const kids = ls.map(l => h("div", { className: "m" + (l.w === "Du" ? " du" : "") }, spokenKeep(l.x), l.d && l.d !== me && l.w === "Du" ? h("small", {}, `${hm(l.t)} · ${l.d}`) : null));
    if (!kids.length) kids.push(h("div", { className: "m" }, "Hallo, ich bin Infiniti. Frag mich etwas oder probier einen Vorschlag:"), h("div", { className: "tips" }, ...["Was kannst du alles?", "Bau mir einen Roboter, der winkt", "Erinnere mich in 10 Minuten an die Pizza", "Wie wird das Wetter morgen?"].map(t => h("button", { onclick: () => this.submit(t) }, t))));
    if (this.links.length) kids.push(h("div", { className: "m" }, ...this.links.map(l => h("a", { href: l.url, target: "_blank", rel: "noopener" }, l.title))));
    const live = $("#live"); c.replaceChildren(...kids); if (live) c.append(live); this.scrollChat();
  },

  // ---------- Timer: klingeln auf jedem offenen Gerät ----------
  addTimer(sec, label) {
    if (!(sec > 0)) throw new Error("Die Zeit fehlt."); const at = Date.now() + sec * 1000; this.timers.set(rid(), { at, label: String(label || "").slice(0, 60) });
    return `Timer gestellt: ${duration(sec)}${label ? ` für ${label}` : ""}. Es klingelt um ${hm(at)} Uhr.`;
  },
  clearTimers() { const n = this.timers.items.size; for (const id of [...this.timers.items.keys()]) this.timers.del(id); return n ? "Alle Timer sind gelöscht." : "Es läuft kein Timer."; },
  timerText() { return [...this.timers.items.values()].map(t => `${t.label || "ohne Namen"} um ${hm(t.at)}`).join(", ") || "keine"; },
  tick() {
    const el = $("#timers"), now = Date.now(), list = [...this.timers.items].sort((a, b) => a[1].at - b[1].at);
    if (el.children.length !== list.length || list.some(([id], i) => el.children[i].dataset.id !== id)) el.replaceChildren(...list.map(([id, t]) => { const s = h("span", {}, h("span", { style: "all:unset" }), h("button", { onclick: () => this.timers.del(id), ariaLabel: "Timer löschen" }, "Löschen")); s.dataset.id = id; return s; }));
    list.forEach(([id, t], i) => {
      const left = (t.at - now) / 1000; el.children[i].firstChild.textContent = `${t.label || "Timer"} ${left > 0 ? duration(Math.ceil(left)) : "fertig"}`;
      if (left > 0 || this.rung.has(id)) { if (left < -90) this.timers.del(id); return; }
      this.rung.add(id); const text = left < -90 ? `Verpasst um ${hm(t.at)} Uhr: ${t.label || "Timer"}.` : `${t.label ? `Zeit für ${t.label}` : "Der Timer ist fertig"}.`;
      this.chime(); this.toast(text, 30000); this.voice.say(text); if (left < -90) this.timers.del(id);
    });
  },
  rung: new Set(),
  chime() {
    try { const a = this.audio ??= new AudioContext(); a.resume(); [0, .22, .44, .9, 1.12, 1.34].forEach((d, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = [660, 880, 1175][i % 3]; g.gain.setValueAtTime(.0001, a.currentTime + d); g.gain.exponentialRampToValueAtTime(.25, a.currentTime + d + .02); g.gain.exponentialRampToValueAtTime(.0001, a.currentTime + d + .5); o.connect(g).connect(a.destination); o.start(a.currentTime + d); o.stop(a.currentTime + d + .55); }); } catch { /* kein Ton möglich */ }
  },

  // ---------- Gedächtnis ----------
  async buildMemory(form) {
    const w = this.world; if (!w || this.view !== "mem") return;
    for (const b of $$("#forms button")) b.setAttribute("aria-pressed", b.dataset.form === (form || ""));
    const keep = w.mem.sel !== null ? w.mem.nodes[w.mem.sel]?.title : null, g = this.memory.graph();
    try { await w.mem.build(g, form || null); } catch (e) { this.toast("Diese Form konnte nicht geladen werden."); return; }
    if (keep) { const i = g.nodes.findIndex(n => n.title === keep); w.mem.select(i < 0 ? null : i); if (i >= 0) this.openNote(g.nodes[i]); else $("#note").hidden = true; }
    $("#count").textContent = `${w.mem.count} Punkte. Groß sind Notizen, klein die Wörter darin.`;
  },
  openNote(n) {
    const s = $("#note"); s.hidden = !n; if (!n) return; this.note = n;
    s.querySelector("h3").textContent = n.title; s.querySelector(".meta").textContent = `${n.day ? "Verlauf" : KINDS[n.kind] || "Mitgeschrieben"}${n.c ? ", " + new Date(n.c).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" }) : ""}`;
    s.querySelector(".body").textContent = n.text || "Noch leer. Erzähl mir etwas dazu.";
    const m = this.world.mem, i = m.nodes.indexOf(n), near = [...new Set(m.edges.flatMap(([a, b]) => a === i ? [b] : b === i ? [a] : []))].slice(0, 30);
    s.querySelector(".links").replaceChildren(...near.map(j => h("button", { onclick: () => { m.select(j); this.openNote(m.nodes[j]); } }, m.nodes[j].title.slice(0, 40)))); $("#notedel").hidden = !(n.id || n.day);
  },
  newNote() {
    const t = h("input", { id: "nt", maxLength: 80, required: true }), x = h("textarea", { id: "nx" }), l = h("input", { id: "nl", placeholder: "mit Komma trennen" }), k = h("select", { id: "nk" }, ...Object.entries(KINDS).map(([v, n]) => h("option", { value: v }, n)));
    const f = h("form", { onsubmit: e => { e.preventDefault(); this.memory.remember(t.value, x.value, l.value.split(","), k.value); d.close(); } }, h("h2", {}, "Neue Notiz"), h("label", {}, "Titel", t), h("label", {}, "Text", x), h("label", {}, "Bereich", k), h("label", {}, "Verbunden mit", l), h("div", { className: "row" }, h("button", { type: "button", onclick: () => d.close() }, "Abbrechen"), h("button", { className: "go" }, "Speichern"))), d = this.dialog(f); t.focus();
  },

  // ---------- 3D-Studio ----------
  showScene(s, save = true) { this.show("studio"); this.world?.studio.set(s); $("#empty").hidden = !!s; if (s && save) this.scenes.set(this.sceneId = s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || rid(), { name: s.name, data: JSON.stringify(s), t: Date.now() }); this.renderScenes(); },
  renderScenes() { const l = [...this.scenes.items].sort((a, b) => b[1].t - a[1].t), s = $("#scenes"); s.replaceChildren(h("option", { value: "" }, l.length ? "Modell wählen" : "Noch kein Modell"), ...l.map(([id, d]) => h("option", { value: id }, d.name))); s.value = this.sceneId && this.scenes.items.has(this.sceneId) ? this.sceneId : ""; for (const id of ["#glb", "#scenedel", "#fit", "#play"]) $(id).disabled = !this.world?.studio.data; },
  async saveFile(name, blob) {
    const dl = await window.claude?.use("downloads"); if (!dl) return this.toast("Speichern geht hier nicht. Öffne Infiniti dafür im Browser auf claude.ai.");
    await dl.save({ filename: name, data: blob }).catch(e => { if (!/declin|cancel|dismiss/.test(e.code)) this.toast("Das Speichern hat nicht geklappt."); });
  },

  // ---------- Geräte ----------
  received(m, from) {
    if (m.kind === "befehl") { this.toast(`Von ${from}: ${m.text}`); this.submit(m.text); return; }
    this.memory.log("Gerät", `${from}: ${m.text}`); this.chime(); const link = /^https:\/\/\S+$/.test(m.text);
    const d = this.dialog(h("h2", {}, `Von ${from}`), link ? h("a", { href: m.text, target: "_blank", rel: "noopener", style: "color:var(--ct);overflow-wrap:anywhere" }, m.text) : h("p", { style: "white-space:pre-line;overflow-wrap:anywhere" }, m.text), h("div", { className: "row" }, h("button", { onclick: () => navigator.clipboard?.writeText(m.text).catch(() => {}) }, "Kopieren"), h("button", { className: "go", onclick: () => d.close() }, "Okay")));
  },
  renderDevices() {
    const o = this.devices.others(), live = !!this.devices.room; if (document.activeElement !== $("#devname")) $("#devname").value = this.devices.me.name;
    $("#devs").replaceChildren(...o.map(d => h("div", { className: "dev" }, h("span", { className: "dot" + (d.online ? " on" : "") }), h("div", {}, h("h3", {}, d.name), h("p", { className: "hint" }, d.online ? "online" : "zuletzt " + new Date(d.seen).toLocaleDateString("de-DE", { day: "numeric", month: "short" }) + ", " + hm(d.seen))), h("button", { onclick: () => this.sendTo(d) }, "Schicken"), d.online ? h("button", { onclick: () => this.touchpad(d) }, "Fernsteuern") : h("button", { onclick: () => this.devices.list.del(d.id) }, "Entfernen"))));
    $("#devhint").textContent = o.length ? "Gespräch, Gedächtnis, Timer und 3D-Modelle gleichen sich auf allen Geräten ab." : this.connecting ? "Verbinde …" : live ? "Noch kein anderes Gerät. Öffne Infiniti auf dem iPad oder Handy, dann erscheint es hier." : LOCAL ? "Die Geräteverbindung ist aus." : "Verbinden geht, sobald du bei Claude angemeldet bist und Infiniti über den Link öffnest.";
    const s = $("#sink"), v = s.value; s.replaceChildren(h("option", { value: "" }, "Steuert dieses Gerät"), ...o.filter(d => d.online).map(d => h("option", { value: d.id }, "Steuert " + d.name))); s.value = [...s.options].some(x => x.value === v) ? v : ""; if (s.value !== v) s.onchange();
  },
  sendTo(dev) {
    const x = h("textarea", { id: "sx", placeholder: "Text, Link oder Befehl" }), go = kind => { if (!x.value.trim()) return x.focus(); d.close(); this.toast(this.devices.send(dev, kind, x.value)); };
    const d = this.dialog(h("h2", {}, "An " + dev.name), x, h("p", { className: "hint" }, "„Ausführen“ lässt Infiniti den Text dort als Befehl ausführen, zum Beispiel „Zeig das Gedächtnis als Gehirn“."), h("div", { className: "row" }, h("button", { onclick: () => d.close() }, "Abbrechen"), h("button", { onclick: () => go("befehl") }, "Ausführen"), h("button", { className: "go", onclick: () => go("text") }, "Schicken"))); x.focus();
  },
  touchpad(dev) {
    const dv = this.devices, pad = h("div", { id: "pad" }, "Wischen bewegt den Zeiger, Tippen klickt. Mit zwei Fingern scrollst du, gedrückt halten zieht."), pts = new Map(); let t0, moved, hold;
    dv.aim(dev.id);
    pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); t0 = performance.now(); moved = 0; clearTimeout(hold); if (pts.size === 1) hold = setTimeout(() => { if (moved < 8) { navigator.vibrate?.(20); dv.drive({ dn: true }); } }, 420); };
    pad.onpointermove = e => { const o = pts.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.hypot(dx, dy); if (pts.size > 1) return dv.drive({ sc: dv.ptr.sc - dy * 1.5 }); const k = 1.9 / pad.clientWidth, c = v => Math.min(1, Math.max(0, v)); dv.drive({ x: c(dv.ptr.x + dx * k), y: c(dv.ptr.y + dy * k * 1.3) }); };
    pad.onpointerup = pad.onpointercancel = e => { clearTimeout(hold); if (!pts.delete(e.pointerId) || pts.size) return; if (dv.ptr?.dn) dv.drive({ dn: false }); else if (moved < 8 && performance.now() - t0 < 420) dv.drive({ n: dv.ptr.n + 1 }); };
    const d = this.dialog(h("h2", {}, dev.name + " steuern"), pad, h("div", { className: "row" }, h("button", { className: "go", onclick: () => d.close() }, "Fertig"))); d.addEventListener("close", () => { if (!$("#sink").value) dv.aim(null); }, { once: true });
  },

  // ---------- Handsteuerung ----------
  handControl(on = !this.hands.on) {
    if (!on) { this.hands.stop(); return "Handsteuerung ist aus."; }
    if (this.hands.on) return "Handsteuerung ist schon an.";
    if (!ls.get("handok")) {                                // Kamera erst nach ausdrücklicher Zustimmung
      const d = this.dialog(h("h2", {}, "Handsteuerung einschalten?"), h("p", {}, "Infiniti nutzt dafür die Kamera. Die Bilder werden nur auf diesem Gerät ausgewertet und nicht gespeichert. Beim ersten Mal lädt die Erkennung etwa 25 MB."), h("p", {}, "Offene Hand zeigt, Daumen und Zeigefinger zusammen klickt oder zieht, zwei Finger scrollen, die Faust macht Pause."), h("div", { className: "row" }, h("button", { onclick: () => d.close() }, "Abbrechen"), h("button", { className: "go", onclick: () => { ls.set("handok", 1); d.close(); this.startHands(); } }, "Einschalten")));
      return "Bestätige bitte noch die Kamera.";
    }
    this.startHands(); return "Handsteuerung geht an.";
  },
  async startHands() {
    $("#cam").hidden = false; $("#hand").setAttribute("aria-pressed", "true"); this.renderDevices();
    try { await this.hands.start($("#cam video"), $("#cam canvas")); }
    catch (e) { this.hands.stop(); const m = { NotAllowedError: "Die Kamera ist hier nicht erlaubt. Hast du eben zugestimmt, tippe noch mal auf die Hand. " + (LOCAL ? "Sonst erlaube die Kamera in den Einstellungen des Browsers für diese Seite." : "In der Claude-App geht die Kamera nicht: Öffne Infiniti dann in Safari oder Chrome."), NotFoundError: "Ich finde keine Kamera.", NotReadableError: "Die Kamera wird gerade von einer anderen App benutzt." }[e.name] || "Die Handerkennung konnte nicht starten: " + e.message; this.toast(m, 15000); this.memory.log("Problem", m); }
  },
  calibrate() {
    const el = $("#calib"), dot = el.querySelector("b"), pos = [[.12, .15], [.88, .15], [.88, .85], [.12, .85]], got = []; el.hidden = false; this.hands.mode = "calib"; el.querySelector("h2").textContent = "Zeig auf den Kreis und drück Daumen und Zeigefinger zusammen"; el.querySelector(".hint").textContent = "Viermal, in jeder Ecke einmal.";
    const at = i => { dot.style.left = pos[i][0] * 100 + "%"; dot.style.top = pos[i][1] * 100 + "%"; }, end = () => { el.hidden = true; this.hands.mode = "run"; this.sampler = null; }; at(0); el.querySelector("button").onclick = end;
    this.sampler = s => {
      if (!s.pinch) return; got.push(s.an); if (got.length < 4) return at(got.length); end();
      const m = (a, b, c) => (got[a][c] + got[b][c]) / 2, l = m(0, 3, 0), r = m(1, 2, 0), t = m(0, 1, 1), b = m(2, 3, 1); if (r - l < .12 || b - t < .1) return this.toast("Die Ecken lagen zu nah beieinander. Versuch es noch mal mit größeren Bewegungen.");
      const kx = (r - l) / .76, ky = (b - t) / .7; Object.assign(this.hands.calib, { left: l - .12 * kx, right: r + .12 * kx, top: t - .15 * ky, bottom: b + .15 * ky }); ls.set("calib", this.hands.calib); this.toast("Fertig eingerichtet.");
    };
  },
  recordSign() {
    if (!this.hands.on) return this.toast("Schalte zuerst die Handsteuerung ein.");
    const n = h("input", { id: "zn", maxLength: 30, required: true, placeholder: "z. B. Daumen hoch" }), c = h("input", { id: "zc", maxLength: 200, required: true, placeholder: "z. B. Zeig das Gedächtnis als Gehirn" }), p = h("p", { className: "hint" }, "Halte danach das Zeichen 3 Sekunden in die Kamera.");
    const f = h("form", { onsubmit: e => {
      e.preventDefault(); const got = []; b.disabled = true; this.hands.mode = "record"; let k = 3; p.textContent = "Mach dich bereit: 3"; const iv = setInterval(() => { p.textContent = --k > 0 ? "Mach dich bereit: " + k : "Halten …"; if (k === 0) this.sampler = s => got.push(s.f); if (k > -3) return; stop(); if (got.length < 10) { p.textContent = "Ich habe keine Hand gesehen. Versuch es noch mal."; b.disabled = false; return; } const st = Math.ceil(got.length / 8); this.signs.set(rid(), { name: n.value, cmd: c.value, samples: got.filter((_, i) => i % st === 0).map(x => JSON.stringify(x.map(v => +v.toFixed(3)))) }); d.close(); this.toast(`Zeichen „${n.value}“ gespeichert.`); }, 1000);
      const stop = this.stopRec = () => { clearInterval(iv); this.sampler = null; this.hands.mode = "run"; };
    } }, h("h2", {}, "Eigenes Zeichen"), h("label", {}, "Name", n), h("label", {}, "Was soll passieren?", c), p), b = h("button", { className: "go" }, "Aufnehmen"); f.append(h("div", { className: "row" }, h("button", { type: "button", onclick: () => d.close() }, "Abbrechen"), b)); const d = this.dialog(f); d.addEventListener("close", () => this.stopRec?.(), { once: true });
  },

  // ---------- Einstellungen ----------
  openSettings() {
    const s = this.settings, save = () => { this.cfg.set("main", { ...s }); }, C = (k, t) => h("label", { className: "c" }, t, h("input", { type: "checkbox", id: "s-" + k, checked: s[k], onchange: e => { s[k] = e.target.checked; save(); if (k === "vorlesen" && !s[k]) this.voice.stop(); } }));
    const Sel = (k, t, o) => { const e = h("select", { id: "s-" + k, onchange: () => { s[k] = e.value; save(); if (k === "stimme") { this.voice.stop(); this.voice.say("So klinge ich jetzt."); } } }, ...o.map(([v, n]) => h("option", { value: v }, n))); e.value = s[k]; return h("label", {}, t, e); };
    const signs = [...this.signs.items].map(([id, z]) => h("div", { className: "sign" }, h("span", {}, h("b", {}, z.name), h("br"), z.cmd), h("button", { onclick: e => { this.signs.del(id); e.target.parentElement.remove(); } }, "Löschen")));
    const share = LOCAL ? null : h("claude-share"); const d = this.dialog(h("h2", {}, "Einstellungen"), C("vorlesen", "Antworten vorlesen"), C("weiter", "Nach Rückfragen weiter zuhören"),
      LOCAL ? null : Sel("stimme", "Stimme", [["claude", "Claude"], ["rounded", "Claude, rund"], ["buttery", "Claude, weich"], ["glassy", "Claude, klar"], ["airy", "Claude, leicht"], ["geraet", "Stimme vom Gerät, tief"]]), Sel("ki", "KI", [["schnell", "Schnell"], ["stark", "Stark: Claude Opus 5.6, langsamer"]]),
      ...LOCAL ? LOCAL.settings(this, h) : [], LOCAL ? null : h("p", { className: "hint" }, this.brain.sample ? "Claude ist verbunden. Antworten zählen zu deinem Claude-Kontingent." : "Claude ist hier nicht verbunden. Es gehen nur die Grundbefehle."),
      h("h3", {}, "Eigene Handzeichen"), ...signs, h("button", { onclick: () => this.recordSign() }, "Neues Zeichen"),
      h("h3", {}, "Gedächtnis"), h("p", { className: "hint" }, `Alles, was du mit Infiniti sprichst, wird mitgeschrieben und liegt ${LOCAL ? "nur auf deinen Geräten" : "privat in deinem Konto"}. Passende Zeilen gehen mit deiner Frage an Claude. Passwörter macht Infiniti unkenntlich, soweit es sie erkennt.`),
      h("div", { className: "row" }, h("button", { onclick: () => this.exportAll() }, "Alles sichern"), h("button", { onclick: () => this.wipe() }, "Alles löschen")), h("div", { className: "row" }, share, h("button", { className: "go", onclick: () => d.close() }, "Fertig")));
  },
  exportAll() {
    const g = this.memory.graph().nodes.filter(n => n.id || n.day); if (!g.length) return this.toast("Das Gedächtnis ist noch leer.");
    this.saveFile(`Infiniti-Gedaechtnis-${dayOf(new Date())}.md`, new Blob([g.map(n => `# ${n.title}\n\n${n.text}\n\n${n.links.map(l => `[[${l}]]`).join(" ")}\n`).join("\n")], { type: "text/markdown" }));
  },
  async wipe() { if (!await this.confirm("Das ganze Gedächtnis löschen? Das gilt für alle Geräte und lässt sich nicht rückgängig machen.", "Alles löschen")) return; const m = this.memory; m.part++; for (const l of [m.notes, m.logs]) for (const id of [...l.items.keys()]) l.del(id); this.toast("Das Gedächtnis ist leer."); },
};
const spokenKeep = t => t.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+ /gm, "").replace(/`/g, "");      // Reste von Markdown, Zeilen bleiben

// ---------- Start ----------
app.brain = new Brain(app); app.voice = new Voice(app.settings, on => { app.ears.pause(on); if (on) { if (!app.ctl) app.setState("speaking"); } else app.afterSpeech(); });
app.ears = new Ears({
  command: t => app.submit(t, { voice: true }), live: t => { const i = $("#text"); if (!i.value) i.placeholder = t || "Schreib oder sag etwas"; },
  change: () => { const m = $("#mic"); m.setAttribute("aria-pressed", app.ears?.on ?? false); if (app.ears && ["idle", "listening"].includes(app.state)) app.setState(app.ears.on && app.ears.open ? "listening" : "idle"); },
  blocked: () => app.toast("Zuhören geht hier nicht. Hast du eben zugestimmt, tippe noch mal auf das Mikrofon. Sonst öffne Infiniti in Safari oder Chrome, oder diktiere mit der Mikrofontaste deiner Tastatur.", 14000),
});
app.cursor = new Cursor($("#cur")); app.devices = new Devices(app); app.memory.device = app.devices.me.name;
app.hands = new Hands({
  move: (u, v) => app.devices.ptr && $("#sink").value ? app.devices.drive({ x: u, y: v }) : app.cursor.move(u, v), down: d => app.devices?.ptr && $("#sink").value ? app.devices.drive({ dn: d }) : app.cursor.down(d),
  scroll: d => app.devices.ptr && $("#sink").value ? app.devices.drive({ sc: app.devices.ptr.sc + d }) : app.cursor.scroll(d),
  sign: s => { app.toast(`Zeichen: ${s.name}`); if (app.devices.ptr && $("#sink").value) app.devices.drive({ sg: { n: Date.now(), x: s.cmd } }); else app.submit(s.cmd); }, sample: s => app.sampler?.(s),
  info: (t, p = 0, f = 0) => { $("#cam p").textContent = t + (f ? `, ${Math.round(f)} fps` : ""); $("#cam i").style.width = p * 100 + "%"; }, stopped: () => { $("#cam").hidden = true; $("#calib").hidden = true; $("#hand").setAttribute("aria-pressed", "false"); app.cursor.el.hidden = true; if ($("#sink").value) { $("#sink").value = ""; app.devices.aim(null); } },
});
try { app.world = new World($("#labels")); app.world.mem.onselect = n => app.openNote(n); } catch (e) { console.error(e); app.toast("3D geht auf diesem Gerät nicht (WebGL fehlt). Alles andere funktioniert."); }
window.infiniti = app;

let timer; const later = fn => { clearTimeout(timer); timer = setTimeout(fn, 400); };
app.memory.logs.on(() => { app.renderChat(); if (app.view === "mem" && $("#note").hidden) later(() => app.buildMemory(app.world?.mem.form)); });
app.memory.notes.on(() => { if (app.view === "mem") later(() => app.buildMemory(app.world?.mem.form)); });
app.scenes.on(() => app.renderScenes()); app.devices.subs.push(() => app.renderDevices());
app.cfg.on(l => { const s = l.items.get("main"); if (s) Object.assign(app.settings, s); });
app.signs.on(l => app.hands.signs = [...l.items.values()].map(z => ({ ...z, samples: z.samples.map(x => typeof x === "string" ? JSON.parse(x) : x) })));
setInterval(() => app.tick(), 500);

document.addEventListener("pointerdown", () => app.voice.unlock(), { capture: true });
for (const b of $$("nav button")) b.onclick = () => app.show(b.dataset.view);
$("#composer").onsubmit = e => { e.preventDefault(); const i = $("#text"), images = app.photo ? [app.photo] : undefined; app.submit(i.value, { images }); i.value = ""; setPhoto(null); };
$("#stop").onclick = () => app.halt(); $("#mic").onclick = () => { if (app.ears.on) app.ears.stop(); else { if (app.state === "speaking") app.halt(); app.ears.start(); } };
const setPhoto = f => { app.photo = f; const p = $("#pic"), img = p.querySelector("img"); if (img.src) URL.revokeObjectURL(img.src); p.hidden = !f; if (f) img.src = URL.createObjectURL(f); };
$("#attach").onclick = () => $("#file").click(); $("#file").onchange = e => { setPhoto(e.target.files[0] || null); e.target.value = ""; $("#text").focus(); }; $("#pic button").onclick = () => setPhoto(null);
$("#gear").onclick = () => app.openSettings(); $("#hand").onclick = () => app.handControl();
for (const b of $$("#forms button")) b.onclick = () => app.buildMemory(b.dataset.form);
$("#find").oninput = e => { if (app.world) { app.world.mem.filter = e.target.value.trim(); app.world.mem.light(); } };
$("#find").onkeydown = e => { const m = app.world?.mem; if (e.key === "Enter" && m?.on?.size) { const i = [...m.on][0]; m.select(i); app.openNote(m.nodes[i]); } };
$("#add").onclick = () => app.newNote(); $("#noteclose").onclick = () => { $("#note").hidden = true; app.world.mem.select(null); };
$("#notedel").onclick = async () => { const n = app.note; if (!await app.confirm(`„${n.title}“ löschen?`, "Löschen")) return; $("#note").hidden = true; app.world.mem.select(null); if (n.day) app.memory.deleteDay(n.day); else app.memory.notes.del(n.id); };
$("#scenes").onchange = e => { const d = app.scenes.items.get(e.target.value); if (d) { app.sceneId = e.target.value; app.showScene(JSON.parse(d.data), false); } };
$("#play").onclick = e => { const s = app.world.studio; s.playing = !s.playing; e.currentTarget.setAttribute("aria-pressed", s.playing); }; $("#fit").onclick = () => app.world.studio.fit();
$("#glb").onclick = async () => { const s = app.world.studio; app.saveFile(s.data.name.replace(/[^\p{L}\d _-]/gu, "") + ".glb", await s.glb()); };
$("#scenedel").onclick = async () => { if (!app.sceneId || !await app.confirm("Dieses Modell löschen?", "Löschen")) return; app.scenes.del(app.sceneId); app.sceneId = null; app.showScene(null, false); };
document.addEventListener("click", e => { const t = e.target.closest?.("[data-say]"); if (t) app.submit(t.dataset.say); });
$("#devname").onchange = e => { app.devices.rename(e.target.value); app.memory.device = app.devices.me.name; app.renderDevices(); };
$("#copy").onclick = e => { const b = e.currentTarget; navigator.clipboard.writeText(LINK).then(() => b.textContent = "Kopiert", () => app.toast(LINK, 20000)); setTimeout(() => b.textContent = "Link kopieren", 2500); };
$("#camoff").onclick = () => app.hands.stop(); $("#cal").onclick = () => app.calibrate(); $("#mini").onclick = e => { const m = $("#cam").classList.toggle("mini"); e.currentTarget.textContent = m ? "Groß" : "Klein"; };
$("#cam .v").ondblclick = () => $("#cam").classList.remove("mini"); $("#sink").onchange = () => app.devices.aim($("#sink").value || null);
{ const c = $("#cam"); let o = null; c.onpointerdown = e => { if (e.target.closest("button,select") || e.pointerId === 77) return; const b = c.getBoundingClientRect(); o = [e.clientX - b.left, e.clientY - b.top, e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); };
  c.onpointermove = e => { if (!o) return; c.style.right = "auto"; c.style.left = Math.min(innerWidth - c.offsetWidth, Math.max(0, e.clientX - o[0])) + "px"; c.style.top = Math.min(innerHeight - c.offsetHeight, Math.max(0, e.clientY - o[1])) + "px"; }; c.onpointerup = e => { if (o && c.classList.contains("mini") && Math.hypot(e.clientX - o[2], e.clientY - o[3]) < 6) $("#mini").click(); o = null; }; }

{ const kind = app.devices.me.name + navigator.userAgent, steps = /iPad|iPhone/.test(kind) || (/Macintosh/.test(kind) && navigator.maxTouchPoints > 1) ? ["Öffne den Link in Safari.", "Tippe auf das Teilen-Symbol.", "Wähle „Zum Home-Bildschirm“ und „Hinzufügen“."] : /Android/.test(kind) ? ["Öffne den Link in Chrome.", "Tippe oben rechts auf die drei Punkte.", "Wähle „Zum Startbildschirm hinzufügen“."] : ["Öffne den Link in Chrome oder Edge.", "Klicke im Menü auf „Streamen, speichern und teilen“ oder „Apps“.", "Wähle „Seite als App installieren“ oder „Verknüpfung erstellen“."];
  $("#install").append(h("ol", {}, ...steps.map(t => h("li", {}, t))), LOCAL ? "" : h("p", { className: "hint", style: "margin-top:10px" }, "Beim ersten Öffnen fragt Claude einmal nach deiner Anmeldung.")); }
if (LINK) { const q = window.qrcode(0, "M"); q.addData(LINK); q.make(); const n = q.getModuleCount(); let d = ""; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path"); s.setAttribute("viewBox", `0 0 ${n} ${n}`); p.setAttribute("d", d); s.append(p); $("#qr").append(s); }
{ const hot = window.claude?.hot; hot?.snapshot?.(() => ({ text: $("#text").value, view: app.view })); hot?.ready?.(d => { if (d?.text) $("#text").value = d.text; if (d?.view && d.view !== "home") app.show(d.view); }); }

LOCAL?.ready(app, h, $("#qr").parentElement);
if (app.view === "home") app.show("home"); app.setState("idle"); app.renderChat(); app.renderScenes(); app.connecting = true;
const claude = window.claude;
app.brain.connect(claude).finally(() => app.connecting = false); app.voice.connect(claude); app.ears.connect(claude);
(async () => {
  const [db, user] = await Promise.all([claude?.use("db").catch(() => null), claude?.use("user").catch(() => null)]), id = db && await user?.id().catch(() => null);
  for (const l of [app.memory.notes, app.memory.logs, app.timers, app.scenes, app.cfg, app.signs, app.devices.list, app.devices.inbox]) l.bind(id ? db : null, `data/users/${id}`);
  app.devices.hello(); await app.devices.connect(claude); app.renderDevices();
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - (app.devices.list.items.get(app.devices.me.id)?.seen || 0) > 6e5) app.devices.hello(); });
})();
