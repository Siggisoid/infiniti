// Geräte verbinden: Alle Geräte mit demselben Claude-Konto finden sich von selbst.
// Befehle laufen über den privaten Speicher, der Fernzeiger live über den gemeinsamen Raum.
import { List, ls, rid } from "./store.js";

export function guess() {
  const u = navigator.userAgent, touch = navigator.maxTouchPoints > 1;
  if (/iPad/.test(u) || (/Macintosh/.test(u) && touch)) return ["iPad", "tablet"];
  if (/iPhone/.test(u)) return ["iPhone", "handy"];
  if (/Android/.test(u)) return /Mobile/.test(u) ? ["Android-Handy", "handy"] : ["Android-Tablet", "tablet"];
  if (/Windows/.test(u)) return ["Windows-PC", "pc"];
  return /Macintosh/.test(u) ? ["Mac", "pc"] : ["Computer", "pc"];
}
const WORDS = { handy: "handy", telefon: "handy", smartphone: "handy", tablet: "tablet", pc: "pc", computer: "pc", rechner: "pc", laptop: "pc" };

export class Devices {
  constructor(app) {
    this.app = app; this.list = new List("dev"); this.inbox = new List("inbox"); this.done = new Set(ls.get("done", [])); this.online = new Set(); this.subs = [];
    let id = ls.get("devid"); if (!id) ls.set("devid", id = rid());
    const [name, kind] = guess(); this.me = { id, name: ls.get("devname", name), kind }; this.ptr = null;
    this.list.on(() => this.changed()); this.inbox.on(() => this.receive());
  }
  changed() { for (const f of this.subs) f(); }
  hello() { this.list.set(this.me.id, { name: this.me.name, kind: this.me.kind, seen: Date.now() }); }
  rename(name) { name = name.trim().slice(0, 30); if (!name) return; this.me.name = name; ls.set("devname", name); this.hello(); }
  others() { return [...this.list.items].filter(([id]) => id !== this.me.id).map(([id, d]) => ({ id, ...d, online: this.online.has(id) })).sort((a, b) => b.online - a.online || b.seen - a.seen); }
  find(q) {
    q = String(q).toLowerCase().replace(/^(das|dem|den|mein\w*|alle[ns]?) (?=\S)/, m => m.startsWith("alle") ? "alle " : "").trim(); const o = this.others();
    if (/^(alle|allen|alle geräte|allen geräten|überall)$/.test(q)) return o.length ? { id: "*", name: "alle Geräte", online: true } : null;
    return o.find(d => d.name.toLowerCase() === q) || o.find(d => WORDS[q] === d.kind) || (q.length > 2 ? o.find(d => d.name.toLowerCase().includes(q)) : null) || null;
  }
  send(dev, kind, text) {
    text = String(text).trim().slice(0, 4000); if (!text) return "Was soll ich schicken?";
    this.inbox.set(rid() + rid(), { to: dev.id, from: this.me.id, kind, text, t: Date.now() });
    return `Geht an ${dev.name}.${dev.online ? "" : " Es ist gerade offline und bekommt es, sobald Infiniti dort offen ist."}`;
  }
  receive() {                                               // shortcut: zwei offene Tabs auf einem Gerät führen einen Befehl beide aus
    if (!this.inbox.ready) return;
    for (const [id, m] of [...this.inbox.items]) {
      const old = Date.now() - m.t;
      if (old > 7 * 864e5 || (m.to === "*" && old > 36e5)) { this.inbox.del(id); continue; }
      if (m.from === this.me.id || (m.to !== "*" && m.to !== this.me.id) || this.done.has(id)) continue;
      this.done.add(id); ls.set("done", [...this.done].slice(-100)); if (m.to !== "*") this.inbox.del(id);
      this.app.received(m, this.list.items.get(m.from)?.name || "einem anderen Gerät");
    }
  }
  async connect(claude) {
    const room = this.room = await claude?.use("room").catch(() => null) || null; if (!room) return;
    room.presence({ d: this.me.id }).catch(() => {});
    const seen = new Map();
    room.onPeers(({ peers }) => {
      // isMe bestätigt die Plattform: fremde Besucher können weder Zeiger noch Namen schicken
      const mine = peers.filter(p => p.isMe && !p.sameTab && typeof p.presence.d === "string");
      const now = new Set(mine.map(p => p.presence.d)); if ([...now].sort().join() !== [...this.online].sort().join()) { this.online = now; this.changed(); }
      for (const p of mine) {
        const r = p.presence.ptr; if (r?.to !== this.me.id) { seen.delete(p.peer); continue; }
        const old = seen.get(p.peer), c = this.app.cursor; if (old === r) continue; seen.set(p.peer, r);
        c.move(+r.x || 0, +r.y || 0); if (old) { if (r.sc !== old.sc) c.scroll(r.sc - old.sc); if (r.n !== old.n && !r.dn) { c.down(true); c.down(false); } } c.down(!!r.dn);
        if (r.sg && r.sg.n !== (old?.sg?.n ?? 0) && old) this.app.submit(String(r.sg.x).slice(0, 300));
      }
    }, () => { this.online = new Set(); this.changed(); });
  }
  // Fernzeiger: dieses Gerät steuert ein anderes
  aim(id) { this.ptr = id ? { to: id, x: .5, y: .5, dn: false, n: 0, sc: 0, sg: null } : null; this.room?.presence({ ptr: this.ptr }).catch(() => {}); }
  drive(patch) { if (!this.ptr) return; this.ptr = { ...this.ptr, ...patch }; this.room?.presence({ ptr: this.ptr }).catch(() => {}); }
}
