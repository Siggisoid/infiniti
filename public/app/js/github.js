// Infiniti ohne claude.ai: stellt app.js dieselben Dienste bereit, die dort die Plattform liefert.
// sample = Claude über den eigenen Schlüssel, db = Speicher in diesem Browser, room = eigene Geräte (nur wenn eingeschaltet).
(() => {
  if (window.claude) return;
  const BASE = "data/users/ich", DEV = `${BASE}/lists/dev/`;
  const get = k => { try { return JSON.parse(localStorage.getItem("inf." + k)); } catch { return null; } };
  const put = (k, v) => v === null ? localStorage.removeItem("inf." + k) : localStorage.setItem("inf." + k, JSON.stringify(v));
  const fail = (say, code = "api") => Object.assign(new Error(say), { say, code });

  // ---------- Claude mit eigenem Schlüssel ----------
  async function jpeg(blob) {
    try {
      const b = await createImageBitmap(blob), k = Math.min(1, 1568 / Math.max(b.width, b.height)), c = document.createElement("canvas");
      c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext("2d").drawImage(b, 0, 0, c.width, c.height);
      return { type: "image", source: { type: "base64", media_type: "image/jpeg", data: c.toDataURL("image/jpeg", .85).split(",")[1] } };
    } catch { throw fail("Mit diesem Bild komme ich nicht klar. Nimm bitte ein JPG oder PNG.", "image_rejected"); }
  }
  function problem(status, msg) {
    if (status === 401) return fail("Dein Claude-Schlüssel stimmt nicht. Trag ihn in den Einstellungen neu ein.");
    if (/credit balance|billing/i.test(msg)) return fail("Das Guthaben für deinen Claude-Schlüssel ist aufgebraucht. Aufladen kannst du es in der Claude Console.");
    if (status === 429) return fail("Das waren gerade zu viele Anfragen. Versuch es in einer Minute noch mal.", "rate_limited");
    if (status >= 500) return fail("Claude ist gerade überlastet. Versuch es gleich noch mal.");
    return fail("Claude hat die Anfrage abgelehnt: " + (msg || "Fehler " + status));
  }
  async function stream(body, signal, onText) {             // eine Antwort lesen, während sie entsteht
    const msg = { content: [], stop: null }, text = () => msg.content.filter(b => b?.type === "text").map(b => b.text).join("");
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal, headers: { "content-type": "application/json", "x-api-key": get("claudekey"), "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }, body: JSON.stringify({ ...body, stream: true }) });
      if (!r.ok) throw problem(r.status, (await r.json().catch(() => null))?.error?.message || "");
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        const parts = (buf += dec.decode(value, { stream: true })).split("\n\n"); buf = parts.pop();
        for (const p of parts) {
          const line = p.split("\n").find(l => l.startsWith("data:")); if (!line) continue;
          const e = JSON.parse(line.slice(5)), b = msg.content[e.index], d = e.delta;
          if (e.type === "error") throw problem(e.error?.type === "overloaded_error" ? 529 : 400, e.error?.message);
          if (e.type === "content_block_start") msg.content[e.index] = { ...e.content_block };
          else if (e.type === "content_block_delta") {
            if (d.type === "text_delta") { b.text += d.text; onText?.(text()); }
            else if (d.type === "input_json_delta") b.json = (b.json || "") + d.partial_json;
            else if (d.type === "thinking_delta") b.thinking += d.thinking;
            else if (d.type === "signature_delta") b.signature = (b.signature || "") + d.signature;
          } else if (e.type === "content_block_stop" && b.json !== undefined) { const j = b.json; delete b.json; try { b.input = JSON.parse(j || "{}"); } catch { b.input = {}; b.cut = true; } }
          else if (e.type === "message_delta") msg.stop = d.stop_reason;
        }
      }
      if (!msg.stop) throw fail("Die Verbindung zu Claude ist abgebrochen. Versuch es bitte noch mal.");
    } catch (e) {
      if (signal?.aborted) throw fail("", "cancelled");
      throw Object.assign(e.say ? e : fail("Ich erreiche Claude gerade nicht. Prüf bitte die Internetverbindung."), { text: text() });
    }
    return { ...msg, text: text() };
  }
  async function sample(input, o = {}) {
    const messages = (typeof input === "string" ? [{ role: "user", content: input }] : input).map(m => ({ role: m.role, content: m.content }));
    if (o.images?.length) { const m = messages.at(-1); m.content = [...await Promise.all(o.images.map(jpeg)), { type: "text", text: m.content }]; }
    const tools = o.webSearch ? [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }] : (o.tools || []).map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const sources = []; let said = "";
    for (let round = 0; round < 12; round++) {
      const msg = await stream({ model: o.model || "claude-sonnet-5-6", max_tokens: 20000, messages, ...(tools.length && { tools }), ...(o.effort && { output_config: { effort: o.effort } }) }, o.signal, t => o.onText?.({ text: said + t }));
      for (const b of msg.content) if (b.type === "web_search_tool_result" && Array.isArray(b.content)) sources.push(...b.content.map(s => ({ url: s.url, title: s.title })));
      said += msg.text.trim() ? msg.text.trimEnd() + "\n\n" : "";
      if (msg.stop === "refusal") throw fail("Dabei kann ich nicht helfen.", "refused");
      if (msg.stop !== "tool_use" && msg.stop !== "pause_turn") return { text: said.trim(), truncated: msg.stop === "max_tokens", sources };
      const calls = msg.content.filter(b => b.type === "tool_use").map(({ cut, ...b }) => [b, cut]);
      messages.push({ role: "assistant", content: msg.content.filter(b => b.type !== "text" || b.text).map(({ cut, ...b }) => b) });
      if (msg.stop === "tool_use") messages.push({ role: "user", content: await Promise.all(calls.map(async ([b, cut]) => {
        const res = (content, is_error) => ({ type: "tool_result", tool_use_id: b.id, content: String(content ?? "ok"), ...(is_error && { is_error }) }), t = o.tools?.find(t => t.name === b.name);
        if (!t || cut) return res(cut ? "Die Eingabe kam unvollständig an." : "Dieses Werkzeug gibt es nicht.", true);
        try { return res(await t.execute(b.input)); } catch (e) { return res(e?.message || e?.code || e, true); }
      })) });
    }
    return { text: said.trim(), truncated: true, sources };
  }
  sample.limits = async () => ({ tools: { maxCount: 32 }, images: { maxCount: 4 }, webSearch: true });

  // ---------- Speicher: je Eintrag gilt der neueste Stand, gelöschte bleiben 30 Tage als Vermerk ----------
  const docs = new Map(), subs = new Set(); let link = null;
  const idb = new Promise((ok, no) => { const r = indexedDB.open("infiniti", 1); r.onupgradeneeded = () => r.result.createObjectStore("docs"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const loaded = idb.then(db => new Promise((ok, no) => {
    const s = db.transaction("docs").objectStore("docs"), k = s.getAllKeys(), v = s.getAll();
    s.transaction.oncomplete = () => { k.result.forEach((p, i) => { if (v.result[i].d !== null || v.result[i].t > Date.now() - 30 * 864e5) docs.set(p, v.result[i]); }); navigator.storage?.persist?.().catch(() => {}); ok(); };
    s.transaction.onerror = () => no(s.transaction.error);
  }));
  loaded.catch(() => {});
  async function apply(list, from) {                        // [Pfad, Daten oder null, Zeit]
    const news = list.filter(([p, d, t]) => typeof p === "string" && p.startsWith(BASE + "/") && Number.isFinite(t) && (d === null || typeof d === "object") && !(docs.get(p)?.t >= t));
    if (!news.length) return;
    for (const [p, d, t] of news) docs.set(p, { d, t });
    link?.tell({ k: "docs", l: news }, from);
    const cols = new Set(news.map(([p]) => p.slice(0, p.lastIndexOf("/")))); for (const s of subs) if (cols.has(s.p)) s.f();
    const tx = (await idb).transaction("docs", "readwrite"), s = tx.objectStore("docs"); for (const [p, d, t] of news) s.put({ d, t }, p);
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(Object.assign(new Error("Speicher voll"), { code: "quota" })); });
  }
  const write = (p, d) => apply([[p, d === null ? null : JSON.parse(JSON.stringify(d)), Math.max(Date.now(), (docs.get(p)?.t || 0) + 1)]]);
  const coll = (p, o = {}) => ({
    doc: id => ({ set: d => write(`${p}/${id}`, d), delete: () => write(`${p}/${id}`, null) }),
    orderBy: (by, dir) => coll(p, { ...o, by, dir }), limit: n => coll(p, { ...o, n }),
    onSnapshot(fn) {
      const s = { p, f() {
        let l = [...docs].filter(([k, v]) => v.d !== null && k.startsWith(p + "/")).map(([k, v]) => ({ id: k.slice(p.length + 1), data: () => v.d }));
        if (o.by) l.sort((a, b) => (a.data()[o.by] < b.data()[o.by] ? -1 : 1) * (o.dir === "desc" ? -1 : 1));
        fn({ docs: o.n ? l.slice(0, o.n) : l, metadata: { fromCache: false } });
      } };
      subs.add(s); queueMicrotask(s.f); return () => subs.delete(s);
    },
  });

  // ---------- Geräte: direkt von Gerät zu Gerät (WebRTC), zusätzlich mit dem Code aus dem QR-Bild verschlüsselt ----------
  // Der Vermittler (PeerJS) bringt die Geräte zusammen. Er kennt weder den Code noch die Inhalte.
  const sha = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  class Link {
    constructor({ code, ids = [] }, me) { Object.assign(this, { code, ids, me, conns: new Map(), tried: new Map(), pres: new Map(), mine: {}, fns: new Set() }); }
    async start() {
      this.key = await crypto.subtle.importKey("raw", await sha("inhalt " + this.code), "AES-GCM", false, ["encrypt", "decrypt"]);
      this.room = "inf-" + [...(await sha("raum " + this.code)).slice(0, 12)].map(b => b.toString(16).padStart(2, "0")).join("") + "-";
      this.tick(); setInterval(() => this.tick(), 10000); document.addEventListener("visibilitychange", () => document.hidden || this.tick()); addEventListener("online", () => this.tick());
    }
    tick() {                                                // ein Takt für alles: anmelden, wiederverbinden, tote Verbindungen lösen
      const p = this.peer, now = Date.now();
      for (const c of this.conns.values()) if (now - c.seen > 45000) this.drop(c, true); else this.send(c, { k: "da" });
      if (!p || p.destroyed) return this.open(); if (p.disconnected) return p.reconnect(); if (p.open) this.dial();
    }
    open() {
      const p = this.peer = new window.peerjs.Peer(this.room + this.me, window.infinitiBroker);
      p.on("open", () => this.dial()); p.on("connection", c => this.take(c));
      p.on("error", e => { if (e.type !== "peer-unavailable") console.warn("[geräte]", e.type); });
    }
    dial() {
      const known = new Set([...this.ids, ...[...docs].filter(([k, v]) => v.d && k.startsWith(DEV)).map(([k]) => k.slice(DEV.length))]);
      for (const id of known) if (id !== this.me && !this.conns.has(id) && Date.now() - (this.tried.get(id) || 0) > 9000) { this.tried.set(id, Date.now()); const c = this.peer.connect(this.room + id, { reliable: true }); if (c) this.take(c); }
    }
    take(c) {
      const id = c.peer.slice(this.room.length); if (!c.peer.startsWith(this.room)) return c.close();
      c.on("open", () => { c.id = id; c.seen = Date.now(); this.send(c, { k: "stand", v: Object.fromEntries([...docs].map(([p, v]) => [p, v.t])) }); this.send(c, { k: "pr", v: this.mine }); });
      c.on("data", x => { c.inq = (c.inq || Promise.resolve()).then(() => this.hear(c, x)); }); c.on("close", () => this.drop(c)); c.on("error", () => this.drop(c, true));
    }
    drop(c, close) { if (close) c.close(); if (c.id && this.conns.get(c.id) === c) { this.conns.delete(c.id); this.pres.delete(c.id); this.changed(); } }
    send(c, m) {                                            // der Reihe nach, sonst überholen sich verschlüsselte Nachrichten
      c.outq = (c.outq || Promise.resolve()).then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12)), x = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, new TextEncoder().encode(JSON.stringify(m)))), out = new Uint8Array(12 + x.length);
        out.set(iv); out.set(x, 12); if (c.open) c.send(out);
      }).catch(e => console.warn("[geräte] senden", e));
    }
    tell(m, except) { for (const c of this.conns.values()) if (c !== except) this.send(c, m); }
    async hear(c, x) {
      let m; try { x = ArrayBuffer.isView(x) ? x : new Uint8Array(x); m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: x.subarray(0, 12) }, this.key, x.subarray(12)))); } catch { return this.drop(c, true); }   // falscher Code: raus
      c.seen = Date.now(); if (this.conns.get(c.id) !== c) { this.conns.set(c.id, c); this.changed(); }   // zählt erst, wenn es den Code kennt
      if (m.k === "stand") { const l = [...docs].filter(([p, v]) => !(m.v[p] >= v.t)).map(([p, v]) => [p, v.d, v.t]); if (l.length) this.send(c, { k: "docs", l }); }
      if (m.k === "docs" && Array.isArray(m.l)) await apply(m.l, c).catch(e => console.warn("[geräte] speichern", e));
      if (m.k === "pr") { this.pres.set(c.id, m.v || {}); this.changed(); }
    }
    changed() { const peers = [...this.conns.keys()].map(id => ({ peer: id, isMe: true, sameTab: false, presence: this.pres.get(id) || {} })); for (const f of this.fns) f({ peers }); }
    async presence(p) { this.mine = { ...this.mine, ...p }; this.tell({ k: "pr", v: this.mine }); }
    onPeers(f) { this.fns.add(f); this.changed(); return () => this.fns.delete(f); }
  }

  // ---------- so findet app.js die Dienste ----------
  const ns = {
    sample: () => get("claudekey") ? sample : null, user: () => ({ id: async () => "ich" }), db: () => loaded.then(() => ({ collection: p => coll(p) })),
    downloads: () => ({ save: async ({ filename, data }) => { const a = document.createElement("a"); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); } }),
    room: async () => { const l = get("link"); if (!l) return null; await loaded; if (!link) { link = new Link(l, get("devid")); await link.start(); } return link; },
  };
  window.claude = { use: async n => await ns[n]?.() ?? null };
  window.infinitiFiles = { model: "../models/hand_landmarker.task", wasm: "../mediapipe/" };

  const here = location.origin + location.pathname, parse = t => /verbinden=([0-9a-f]{32})\.([a-z0-9]{1,12})/.exec(t);
  const restart = l => { put("link", l); sessionStorage.setItem("inf.view", "dev"); location.reload(); };
  const join = async (app, m) => {
    if (get("link")?.code === m[1]) return app.toast("Dieses Gerät ist schon verbunden.");
    if (m[2] === get("devid")) return app.toast("Das ist der Link von diesem Gerät. Öffne ihn auf dem anderen.");
    if (await app.confirm("Mit dem anderen Gerät verbinden? Gespräche, Gedächtnis, Timer und 3D-Modelle gleichen sich dann ab. Verbinde nur deine eigenen Geräte.", "Verbinden")) restart({ code: m[1], ids: [m[2]] });
  };
  window.infinitiLocal = {
    get link() { const l = get("link"); return l ? `${here}#verbinden=${l.code}.${get("devid")}` : null; },
    ready(app, h, card) {
      if (sessionStorage.getItem("inf.view")) { sessionStorage.removeItem("inf.view"); app.show("dev"); }
      const m = parse(location.hash); if (m) { history.replaceState(null, "", here); join(app, m); }
      if (get("link")) {
        card.querySelector("p").textContent = "Scanne den Code mit der Kamera des anderen Geräts oder öffne dort den Link. Zeig ihn sonst niemandem: Wer ihn hat, kann dein Gedächtnis lesen.";
        card.append(h("button", { onclick: async () => { if (await app.confirm("Dieses Gerät trennen? Was schon abgeglichen ist, bleibt auf beiden Geräten.", "Trennen")) restart(null); } }, "Verbindung trennen")); return;
      }
      const i = h("input", { id: "joinlink", placeholder: "Link vom anderen Gerät" });
      card.replaceChildren(h("h2", {}, "Geräte verbinden"), h("p", {}, "Damit gleichen deine Geräte Gespräche, Gedächtnis und Timer ab und steuern sich gegenseitig."),
        h("p", { className: "hint" }, "Die Daten gehen verschlüsselt direkt von Gerät zu Gerät. Damit sie sich finden, hilft der kostenlose Dienst PeerJS. Er sieht deine Internetadresse, aber keine Inhalte."),
        h("button", { className: "go", id: "linkon", onclick: () => { restart({ code: [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""), ids: [] }); } }, "Verbindung einschalten"),
        h("label", {}, "Schon auf einem anderen Gerät an?", i), h("button", { onclick: () => { const m = parse(i.value); if (m) join(app, m); else app.toast("Das ist kein Link von Infiniti. Kopiere ihn auf dem anderen Gerät unter „Geräte“."); } }, "Mit Link verbinden"));
    },
    settings(app, h) {
      const has = get("claudekey"), i = h("input", { type: "password", id: "claudekey", autocomplete: "off", placeholder: has ? "Schlüssel ist gespeichert" : "sk-ant-…" });
      const p = h("p", { className: "hint", role: "status" }, "Den Schlüssel erstellst du unter platform.claude.com. Er bleibt nur in diesem Browser. Jede Frage rechnet Anthropic darüber ab, setz dir dort am besten ein Limit.");
      const save = async () => {
        const v = i.value.trim(); if (!/^sk-ant-\S{10,}$/.test(v)) { p.textContent = "Der Schlüssel beginnt mit „sk-ant-“."; return i.focus(); }
        put("claudekey", v); p.textContent = "Prüfe …"; b.disabled = true;
        try { await sample("Antworte nur mit: Ja", { effort: "low" }); await app.brain.connect(window.claude); i.value = ""; p.textContent = "Claude ist verbunden."; } catch (e) { put("claudekey", has); p.textContent = e.say; } b.disabled = false;
      };
      const b = h("button", { className: "go", onclick: save }, "Verbinden");
      return [h("h3", {}, "Claude"), h("label", {}, "Dein Claude-Schlüssel", i), p, h("div", { className: "row" }, has ? h("button", { onclick: async () => { put("claudekey", null); await app.brain.connect(window.claude); p.textContent = "Der Schlüssel ist gelöscht."; } }, "Schlüssel löschen") : null, b)];
    },
  };
})();
