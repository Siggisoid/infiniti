// Speicher: jede Liste liegt privat beim Nutzer (Claude-Konto) und gleicht sich zwischen seinen Geräten ab.
// Ohne Anmeldung bleibt alles auf diesem Gerät (localStorage) und wird beim nächsten Mal mit Anmeldung nachgetragen.

const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("inf." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("inf." + k, JSON.stringify(v)); } catch { /* voll oder gesperrt */ } },
  del(k) { try { localStorage.removeItem("inf." + k); } catch { /* gesperrt */ } },
};
export { ls };

export const rid = () => Math.random().toString(36).slice(2, 10);
export const pad = n => String(n).padStart(2, "0");
export const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export class List {
  constructor(name, { merge, limit } = {}) {
    this.name = name; this.merge = merge; this.limit = limit;
    this.items = new Map(Object.entries(ls.get(name, {})));
    this.waiting = new Map([...this.items]);        // noch nicht beim Server: erst nach dem ersten echten Stand schreiben
    this.busy = new Set(); this.subs = []; this.col = null; this.ready = false; this.error = null;
  }
  on(fn) { this.subs.push(fn); fn(this); }
  emit() { for (const f of this.subs) f(this); }

  bind(db, base) {
    if (!db) { this.local = true; this.ready = true; this.emit(); return; }
    this.col = db.collection(`${base}/lists/${this.name}`);
    const q = this.limit ? this.col.orderBy("day", "desc").limit(this.limit) : this.col;
    q.onSnapshot(snap => {
      const next = new Map(snap.docs.map(d => [d.id, d.data()]));
      for (const [id, mine] of this.waiting) {
        const theirs = next.get(id);
        if (mine === null) next.delete(id);
        else next.set(id, !this.ready && theirs && this.merge ? this.merge(theirs, mine) : mine);
      }
      this.items = next;
      if (!snap.metadata.fromCache && !this.ready) {
        this.ready = true; ls.del(this.name);
        for (const id of [...this.waiting.keys()]) { if (this.waiting.get(id)) this.waiting.set(id, next.get(id)); this.push(id); }
      }
      this.emit();
    }, e => { this.error = e.code; this.emit(); });
  }
  set(id, data) { this.items.set(id, data); this.save(id, data); }
  del(id) { this.items.delete(id); this.save(id, null); }
  save(id, data) {
    if (this.local) ls.set(this.name, Object.fromEntries(this.items));
    else { this.waiting.set(id, data); if (this.ready) this.push(id); }
    this.emit();
  }
  async push(id) {                                   // immer nur ein Schreibvorgang je Dokument
    if (this.busy.has(id)) return;
    this.busy.add(id);
    let tries = 0;
    while (this.waiting.has(id)) {
      const data = this.waiting.get(id);
      try {
        if (data === null) await this.col.doc(id).delete(); else await this.col.doc(id).set(data);
        if (this.waiting.get(id) === data) this.waiting.delete(id);
      } catch (e) {
        if (e.code === "unavailable" && tries++ < 3) { await new Promise(r => setTimeout(r, 800 + Math.random() * 1500)); continue; }
        this.error = e.code; this.emit(); break;
      }
    }
    this.busy.delete(id);
  }
}

// ---------- Gedächtnis ----------
const SECRET = /((?:passwor[dt]|kennwort|\bpin|\btan|api[- ]?key|schlüssel)\w*\W{1,3}(?:(?:ist|lautet|heißt)\s+)?)(\S*\d\S*|(?<=(?:ist|lautet) )\S+|(?<=: )\S+)|\bsk-[\w-]{8,}/gi;
export const redact = t => t.replace(SECRET, (_, a) => (a || "") + "•••");

const STOP = new Set(`der die das den dem des ein eine einer eines einem einen und oder aber ich du er sie es wir ihr mein meine meinen
meinem dein deine sein seine ist sind war waren bin bist hat haben habe hatte mit von für auf aus bei nach zu zum zur im in am an als auch
nicht noch nur sehr gern gerne dass wenn weil wie was wer wo so schon dann denn mal immer ganz viel viele mehr kann können will wird werden
wurde doch sich mich mir dir dich uns euch ihm ihn ihre dieser diese dieses jetzt hier da oft gibt etwas alles über unter vor durch ohne
gegen bis seit beim vom infiniti bitte`.split(/\s+/));
export const words = t => (t.match(/[\p{L}\d-]{3,}/gu) || []).filter(w => !STOP.has(w.toLowerCase()) && !/^\d+$/.test(w));
export const COMMAND = /^(?:bitte )?(?:öffne|starte|stell|stelle|zeig|zeige|mach|mache|bau|baue|erstelle|merk|merke|erinnere?|weck|schick|schicke|sende|such|suche|spiel|spiele|lösche|vergiss|schreib|schreibe|schließe?|geh|gehe|wechsle|animiere?|male?|zeichne)\b/i;
export const PROBLEM = /nicht geklappt|nicht hinbekommen|^Ich (?:finde kein|erreiche)|nicht möglich|abgelehnt|fehlgeschlagen/i;
export const KINDS = { info: "Wissen", person: "Personen", ort: "Orte", projekt: "Projekte", vorliebe: "Vorlieben", termin: "Termine", ziel: "Ziele" };

const slug = t => t.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || rid();
const joinText = (a, b) => !b || a.includes(b) ? a : a ? a + "\n" + b : b;

export class Memory {
  constructor() {
    this.notes = new List("notes", { merge: (s, m) => ({ ...s, x: joinText(s.x || "", m.x || ""), l: [...new Set([...(s.l || []), ...(m.l || [])])] }) });
    this.logs = new List("log", { limit: 90 });
    this.sid = rid(); this.part = 0; this.last = "";
  }
  log(w, x) {
    x = redact(String(x).replace(/\s+/g, " ").trim()).slice(0, 2000);
    if (!x || (w === "Problem" && x === this.last)) return;
    this.last = x;
    const day = dayOf(new Date()), line = { t: Date.now(), w, x, d: this.device || "" };
    let id = `${day}_${this.sid}_${this.part}`, doc = this.logs.items.get(id);
    if (doc && JSON.stringify(doc).length > 100000) { this.part++; id = `${day}_${this.sid}_${this.part}`; doc = null; }
    this.logs.set(id, { day, lines: [...(doc?.lines || []), line] });
  }
  lines(day) {                                        // alle Geräte zusammen, nach Zeit
    const out = [];
    for (const d of this.logs.items.values()) if (!day || d.day === day) out.push(...(d.lines || []));
    return out.sort((a, b) => a.t - b.t);
  }
  remember(title, text = "", links = [], kind) {
    title = String(title).trim().slice(0, 80);
    if (!title) throw new Error("Titel fehlt");
    const id = slug(title), old = this.notes.items.get(id);
    links = links.map(l => String(l).trim().slice(0, 80)).filter(l => l && l !== title);
    this.notes.set(id, { t: old?.t || title, x: joinText(old?.x || "", redact(String(text).trim()).slice(0, 4000)),
      l: [...new Set([...(old?.l || []), ...links])], k: KINDS[kind] ? kind : old?.k || "info", c: old?.c || Date.now() });
    return title;
  }
  forget(title) {
    const id = slug(title);
    if (!this.notes.items.has(id)) return false;
    this.notes.del(id); return true;
  }
  search(q, n = 8) {
    const ws = words(q).map(w => w.toLowerCase());
    return [...this.notes.items.values()].map(v => {
      const t = v.t.toLowerCase(), x = (v.x || "").toLowerCase();
      return [ws.reduce((s, w) => s + (t.includes(w) ? 3 : 0) + (x.includes(w) ? 1 : 0), 0), v];
    }).filter(a => a[0]).sort((a, b) => b[0] - a[0]).slice(0, n).map(a => a[1]);
  }
  recall(q, n = 6) {                                   // früher Gesagtes, lange Wörter zählen mehr
    const ws = words(q).filter(w => w.length > 3).map(w => w.toLowerCase()), all = ws.reduce((s, w) => s + w.length, 0);
    if (!all) return [];
    return this.lines().reverse().map((l, i) => [ws.reduce((s, w) => s + (l.x.toLowerCase().includes(w) ? w.length : 0), 0), i, l])
      .filter(a => a[0] * 2 >= all && a[2].x !== q).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, n).map(a => a[2]);
  }
  context(q) {
    const out = this.search(q).map(v => `- ${v.t} (${KINDS[v.k] || "Wissen"}): ${(v.x || "").slice(0, 240)}${v.l?.length ? " [verbunden: " + v.l.slice(0, 6).join(", ") + "]" : ""}`);
    for (const l of this.recall(q)) out.push(`- Früher, ${dayOf(new Date(l.t))} ${hm(l.t)} ${l.w}: ${l.x.slice(0, 200)}`);
    return out.join("\n");
  }
  // Knoten und Verbindungen für die 3D-Ansichten: Notizen, Tage, Befehle, Probleme
  graph() {
    const nodes = [], at = new Map(), edges = [];
    const add = n => { at.set(n.title.toLowerCase(), nodes.length); nodes.push(n); };
    for (const [id, v] of this.notes.items) add({ id, title: v.t, text: v.x || "", kind: v.k || "info", c: v.c || 0, links: v.l || [] });
    const days = [...new Set([...this.logs.items.values()].map(d => d.day))].sort().slice(-60), extra = new Map();
    days.forEach((day, i) => {
      const ls = this.lines(day), title = "Verlauf " + day;
      add({ title, day, kind: "extra", c: ls[0]?.t || 0, links: i ? ["Verlauf " + days[i - 1]] : [], words: i >= days.length - 7,
        text: ls.map(l => `${hm(l.t)} ${l.w}: ${l.x}`).join("\n") });
      for (const l of ls) {
        const k = l.w === "Problem" || (l.w === "Infiniti" && PROBLEM.test(l.x)) ? "Problem" : l.w === "Du" && COMMAND.test(l.x) ? "Befehl" : null;
        if (!k) continue;
        const name = `${k}: ${l.x.slice(0, 60)}`, e = extra.get(name) || { title: name, kind: "extra", c: l.t, links: [], text: "", words: false };
        e.text = `${day} ${hm(l.t)}\n${e.text}`; if (!e.links.includes(title)) e.links.push(title);
        extra.delete(name); extra.set(name, e);
      }
    });
    for (const e of [...extra.values()].slice(-200)) add(e);
    for (let i = 0, n = nodes.length; i < n; i++) for (const l of nodes[i].links) {
      let j = at.get(l.toLowerCase());
      if (j === undefined) { add({ title: l, text: "", kind: "info", c: nodes[i].c, links: [], ghost: true }); j = nodes.length - 1; }
      if (j !== i) edges.push([i, j]);
    }
    return { nodes, edges };
  }
  deleteDay(day) { for (const [id, d] of [...this.logs.items]) if (d.day === day) { if (id.includes(this.sid)) this.part++; this.logs.del(id); } }
}
