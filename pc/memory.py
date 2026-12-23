"""Gedächtnis als Obsidian-kompatibler Vault: jede Information ist eine Markdown-Notiz, [[Links]] sind Verbindungen."""
import re
import threading
import time
from datetime import datetime

from core import DATA_DIR

VAULT = DATA_DIR / "Gedaechtnis"
LINK = re.compile(r"\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]")
WORD = re.compile(r"[\wäöüß]{3,}", re.I)
LOGS = ("verlauf", "befehl", "problem")        # selbst mitgeschriebene Notizen
PROBLEM = re.compile(r"nicht geklappt|nicht hinbekommen|^Ich (?:finde kein|erreiche|habe kein.*gefunden)|ließ sich nicht|schiefgegangen|abgelehnt\.|"
                     r"fehlgeschlagen")
SECRET = re.compile(r"((?:passwor[dt]|kennwort|\bpin|\btan|schlüssel|api[- ]?key)\w*[^\w]{1,3}(?:(?:ist|lautet|heißt|für \w+ ist)\s+)?)"
                    r"(?!ist\b|lautet\b|heißt\b)(\S*\d\S*|(?<=ist )\S+|(?<=lautet )\S+|(?<=: )\S+)|\bsk-[\w-]{8,}", re.I)


def redact(text):
    """Passwörter, PINs und Schlüssel nie aufschreiben."""
    return SECRET.sub(lambda m: (m[1] or "") + "•••", text)


def safe_name(title):
    return re.sub(r'[\\/:*?"<>|\n\r\t]', " ", title).strip()[:80] or "Notiz"


class Memory:
    def __init__(self, root=VAULT):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()           # für nodes und edges
        self.files = threading.RLock()         # für Schreibzugriffe auf die Dateien
        self.last_problem = ("", 0.0)
        self.version = 0           # steigt bei jeder Änderung (Ansichten bauen dann neu)
        self.reload()

    @staticmethod
    def _read(f):
        """Eine Notiz-Datei -> (Knoten, Verbindungen)."""
        text = f.read_text(encoding="utf-8")
        m = re.search(r"^erstellt:\s*(\d{4}-\d\d-\d\d[ T]\d\d:\d\d)", text, re.M)
        created = datetime.fromisoformat(m[1].replace(" ", "T")).timestamp() if m else f.stat().st_mtime
        body = re.sub(r"^(# .*|erstellt:.*|typ:.*)$", "", text, flags=re.M | re.I).strip()
        kind = (re.search(r"^typ:\s*(\w+)", text, re.M | re.I) or [None, "info"])[1].lower()
        # Zeilen nur aus [[Links]] sind Verbindungen, kein Text
        body = "\n".join(x for x in body.splitlines() if not x.strip() or LINK.sub("", x).strip())
        node = {"text": LINK.sub(r"\1", body).strip(), "created": created, "kind": kind, "ghost": False}
        return node, {tuple(sorted((f.stem, safe_name(x)))) for x in LINK.findall(text) if safe_name(x) != f.stem}

    def _refresh(self, f):
        """Nur eine geänderte Notiz neu einlesen (alle wäre bei vielen Notizen langsam)."""
        node, edges = self._read(f)
        with self.lock:
            self.nodes[f.stem] = node
            for t in {t for e in edges for t in e} - set(self.nodes):
                self.nodes[t] = {"text": "", "created": time.time(), "kind": "info", "ghost": True}
            self.edges |= edges
            self.version += 1

    def reload(self):
        nodes, edges = {}, set()
        for f in self.root.glob("*.md"):
            try:
                nodes[f.stem], e = self._read(f)
                edges |= e
            except OSError:
                continue
        for a, b in edges:                       # verlinkte, aber noch leere Notizen (wie in Obsidian)
            for t in (a, b):
                nodes.setdefault(t, {"text": "", "created": time.time(), "kind": "info", "ghost": True})
        with self.lock:
            self.nodes, self.edges = nodes, edges
            self.version += 1

    def add(self, title, text="", links=(), kind="info"):
        """Notiz anlegen oder ergänzen. Liefert den Dateinamen-Titel."""
        title = safe_name(title)
        path = self.root / f"{title}.md"
        links = [safe_name(x) for x in links if x and safe_name(x) != title]
        with self.files:
            if path.exists():
                old = path.read_text(encoding="utf-8")
                add = ""
                if text and text not in old:
                    add += f"\n{text}"
                new_links = [x for x in links if f"[[{x}]]" not in old]
                if new_links:
                    add += "\n" + " ".join(f"[[{x}]]" for x in new_links)
                if add:
                    path.write_text(old.rstrip() + "\n" + add.strip() + "\n", encoding="utf-8")
            else:
                body = text + ("\n\n" + " ".join(f"[[{x}]]" for x in links) if links else "")
                path.write_text(f"# {title}\nerstellt: {datetime.now():%Y-%m-%d %H:%M}\ntyp: {kind}\n\n{body}\n",
                                encoding="utf-8")
            self._refresh(path)
        return title

    def log(self, who, text):
        """Jedes Wort, jede Aktion und jedes Problem mitschreiben: eine Notiz pro Tag, dazu ein Punkt je Befehl und Problem."""
        from brain import COMMAND_START
        text, now = redact(re.sub(r"\s+", " ", text)).replace("[[", "[").strip(), datetime.now()
        if not text or who == "Problem" and self.last_problem[0] == text and time.time() - self.last_problem[1] < 60:
            return                                        # dieselbe Störung nicht im Sekundentakt aufschreiben
        day = f"Verlauf {now:%Y-%m-%d}"
        path, line = self.root / f"{day}.md", f"- {now:%H:%M} {who}: {text}"
        with self.files:
            if path.exists() and day in self.nodes:
                with open(path, "a", encoding="utf-8") as f:
                    f.write(line + "\n")
                with self.lock:
                    self.nodes[day]["text"] += "\n" + line
            else:
                self.add(day, line, kind="verlauf")
        kind = "Problem" if who == "Problem" or who == "Infiniti" and PROBLEM.search(text) else \
            "Befehl" if who == "Du" and COMMAND_START.match(re.sub(r"^bitte ", "", text.lower())) else None
        if kind == "Problem":
            self.last_problem = text, time.time()
        if kind:
            self.add(f"{kind} {text[:60]}", f"{now:%d.%m.%Y %H:%M}: {text}", [day], kind.lower())

    def day(self, date, who=None):
        """Mitgeschriebene Zeilen eines Tages, auf Wunsch nur von „Du“, „Problem“ …"""
        text = self.nodes.get(f"Verlauf {date:%Y-%m-%d}", {"text": ""})["text"]
        return [x[2:] for x in text.splitlines() if x.startswith("- ") and (who is None or x[8:].startswith(who + ":"))]

    def recall(self, query, k=6):
        """Früher Gesagtes, das zur Frage passt, Neuestes zuerst."""
        from agent import STOP
        words = {w.lower() for w in WORD.findall(query) if len(w) > 3} - STOP
        with self.lock:
            days = sorted(((t, n["text"]) for t, n in self.nodes.items() if n["kind"] == "verlauf"), reverse=True)
        hits = []
        for t, text in days if words else ():
            for x in reversed(text.splitlines()):
                score = sum(len(w) for w in words if w in x.lower())          # lange Wörter sagen mehr aus
                if score * 2 >= sum(map(len, words)) and not x.endswith(": " + query.strip()):       # nicht die Frage selbst
                    hits.append((-score, len(hits), f"{t[8:]} {x[2:]}"))
        return [h[2] for h in sorted(hits)[:k]]

    def delete(self, title):
        with self.files:
            (self.root / f"{safe_name(title)}.md").unlink(missing_ok=True)
            self.reload()

    def neighbors(self, title):
        with self.lock:
            return sorted({b if a == title else a for a, b in self.edges if title in (a, b)})

    def search(self, query, k=8):
        words = {w.lower() for w in WORD.findall(query)}
        if not words:
            return []
        with self.lock:
            scored = []
            for t, n in self.nodes.items():
                hay = f"{t} {n['text']}".lower()
                score = sum(3 if w in t.lower() else 1 for w in words if w in hay)
                if score:
                    scored.append((score, t))
        return [t for _, t in sorted(scored, reverse=True)[:k]]

    def context(self, query):
        """Passende Notizen + Nachbarn und früher Gesagtes als Text für die KI."""
        hits = [t for t in self.search(query, 20) if self.nodes.get(t, {}).get("kind") not in LOGS][:8]
        lines = []
        for t in hits:
            n = self.nodes.get(t, {})
            rel = ", ".join(self.neighbors(t)[:6])
            lines.append(f"- {t}: {n.get('text', '')[:200]}" + (f" (verbunden mit: {rel})" if rel else ""))
        return "\n".join(lines + ["- Früher, " + x[:200] for x in self.recall(query)])
