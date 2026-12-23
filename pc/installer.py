"""Programme installieren: Suche in Microsofts winget-Katalog, Rückfrage, Installation mit winget; Ollama samt Modell.

Sicherheit: Nur Pakete aus dem offiziellen winget-Katalog, nur bei eindeutigem Namen und nie ohne Zustimmung. winget
prüft die Prüfsumme jedes Installationsprogramms; Administratorrechte fragt Windows selbst ab."""
import json
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import quote

from core import DATA_DIR, IS_WIN

CATALOG_URL = "https://cdn.winget.microsoft.com/cache/source2.msix"
CATALOG = DATA_DIR / "winget.db"
OLLAMA = "http://localhost:11434"
OLLAMA_MODEL = "infiniti-ki"        # Qwen 3.5 mit größerem Kontext, sonst passen die Werkzeuge kaum hinein
ALIASES = {"firefox": "Mozilla.Firefox.de", "python": "Python.Python.3.14", "epicgames": "EpicGames.EpicGamesLauncher",
           "epic": "EpicGames.EpicGamesLauncher", "adobereader": "Adobe.Acrobat.Reader.64-bit",
           "acrobatreader": "Adobe.Acrobat.Reader.64-bit", "node": "OpenJS.NodeJS"}
VARIANT = re.compile(r"arm64|x86\b|beta|alpha|pre-?release|nightly|insider|canary|preview|\bdev\b|lts|portable|unstable|msix",
                     re.I)
DONE = {0, 0x8A15002B, 0x8A150061, 0x8A15010D, 0x8A15010E, 0x8A150109, 0x8A15010B}      # Programm ist danach da
ERRORS = {  # Rückgabewerte von winget
    0x8A15002B: "ist schon installiert und aktuell.", 0x8A150061: "ist schon installiert.",
    0x8A15010D: "ist schon in einer anderen Version installiert.", 0x8A15010E: "ist schon in einer neueren Version installiert.",
    0x8A150109: "ist installiert. Starte den PC einmal neu, dann ist alles fertig.",
    0x8A15010B: "ist installiert, der PC startet dafür neu.",
    0x8A15010A: "braucht erst einen Neustart des PCs. Danach sag es mir noch mal.",
    0x8A150010: "gibt es nicht für diesen PC.", 0x8A150113: "gibt es nicht für diesen PC.",
    0x8A150014: "finde ich im Katalog nicht mehr.",
    0x8A150101: "läuft gerade. Schließ es und sag es mir noch mal.", 0x8A150103: "läuft gerade. Schließ es und sag es mir noch mal.",
    0x8A150102: "muss warten: Es läuft schon eine andere Installation.",
    0x8A150105: "passt nicht mehr auf die Festplatte.", 0x8A150107: "braucht Internet, und das fehlt gerade.",
    0x8A15010C: "wurde nicht installiert, du hast abgebrochen.", 0x8A15010F: "darf auf diesem PC nicht installiert werden (Richtlinie).",
}


def norm(s):
    return re.sub(r"[^a-z0-9+#]", "", s.lower())


# ---------- Katalog ----------

def load_catalog():
    """Katalog laden (höchstens einmal am Tag). Ohne Internet gilt der letzte."""
    import httpx2 as httpx
    if CATALOG.exists() and time.time() - CATALOG.stat().st_mtime < 86400:
        return
    try:
        pack = CATALOG.with_suffix(".msix")
        with httpx.stream("GET", CATALOG_URL, timeout=60, follow_redirects=True) as r:
            r.raise_for_status()
            with open(pack, "wb") as f:
                for chunk in r.iter_bytes(1 << 20):
                    f.write(chunk)
        with zipfile.ZipFile(pack) as z:
            CATALOG.with_suffix(".neu").write_bytes(z.read("Public/index.db"))
        os.replace(CATALOG.with_suffix(".neu"), CATALOG)
        pack.unlink()
    except Exception:
        if not CATALOG.exists():
            raise
        logging.warning("Programmkatalog nicht aktualisiert, nutze den letzten", exc_info=True)


def search(query):
    """(eindeutiges Paket oder None, ähnliche Pakete) – Paket = (id, name, version)."""
    load_catalog()
    db = sqlite3.connect(CATALOG)
    try:
        rows = db.execute("select id, name, coalesce(moniker, ''), latest_version from packages").fetchall()
    finally:
        db.close()
    k = norm(query)
    if not k:
        return None, []
    alias, hits = ALIASES.get(k, "").lower(), []
    for pid, name, moniker, version in rows:
        nn, last, publisher = norm(name), norm(pid.split(".", 1)[-1]), norm(pid.split(".")[0])
        if pid.lower() == query.strip().lower() or pid.lower() == alias:
            score = 9
        elif norm(moniker) == k:
            score = 5
        elif k in (last, publisher + last):
            score = 4
        elif nn == k:
            score = 3.5
        else:
            score = 2 if nn.startswith(k) else 1 if k in nn or k in norm(pid) else 0
        if score:
            if score < 9:                                        # Original vor Sonderausgaben und Sprachpaketen
                score += (nn == k and score >= 3.5) - 1.5 * bool(VARIANT.search(f"{pid} {name}")) - .3 * max(0, pid.count(".") - 1)
            hits.append((-score, len(name), pid, name, version))
    hits.sort()
    packs = [h[2:] for h in hits]
    return (packs[0] if hits and -hits[0][0] >= 3.5 else None), packs[:3]


# ---------- Ollama ----------

def pick_model(ram_gb, vram_gb):
    """Größtes Qwen-3.5-Modell, das auf diesem PC noch flüssig läuft: (Name, Download in GB)."""
    if vram_gb >= 20:
        return "qwen3.5:27b", 17.5
    if vram_gb >= 7.5:
        return "qwen3.5:9b", 6.6
    if vram_gb >= 5 or ram_gb >= 15:
        return "qwen3.5:4b", 3.3
    return "qwen3.5:2b", 2.7


def hardware():
    import psutil
    vram = 0
    try:                             # shortcut: erkennt nur NVIDIA-Karten, bei AMD/Intel entscheidet der Arbeitsspeicher
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"], capture_output=True,
                             text=True, timeout=10, creationflags=0x08000000 if IS_WIN else 0).stdout
        vram = max([float(x) / 1024 for x in out.split()] or [0])
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return psutil.virtual_memory().total / 1e9, vram


def ollama_running():
    import httpx2 as httpx
    try:
        return httpx.get(OLLAMA + "/api/version", timeout=2).status_code == 200
    except Exception:
        return False


def start_ollama(wait=90):
    """Startet Ollama, falls es nicht läuft."""
    end, tried = time.monotonic() + wait, False
    while not ollama_running():
        if time.monotonic() > end:
            raise RuntimeError("Ollama startet nicht. Öffne es einmal von Hand und sag mir dann noch mal: Installiere Ollama.")
        if not tried and time.monotonic() > end - wait + 6:      # der Installer startet es meist selbst
            tried = True
            exe = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs/Ollama/ollama app.exe"
            cmd = [str(exe)] if exe.exists() else [shutil.which("ollama") or "ollama", "serve"]
            try:
                subprocess.Popen(cmd, creationflags=0x08000000 if IS_WIN else 0)
            except OSError:
                logging.exception("Ollama starten")
        time.sleep(1.5)


def pull_model(model, size_gb, progress):
    """Lädt das Modell über Ollama (setzt abgebrochene Downloads fort) und legt infiniti-ki an."""
    import httpx2 as httpx
    limits = httpx.Timeout(30, read=600)
    parts, told = {}, 0
    with httpx.stream("POST", OLLAMA + "/api/pull", json={"model": model}, timeout=limits) as r:
        r.raise_for_status()
        for line in r.iter_lines():
            if not line.strip():
                continue
            d = json.loads(line)
            if d.get("error"):
                raise RuntimeError(d["error"])
            if d.get("total"):
                parts[d["digest"]] = d.get("completed", 0), d["total"]
                done, total = (sum(x) for x in zip(*parts.values()))
                total = max(total, size_gb * 1e9)                 # Ollama nennt die Teile erst nach und nach
                step = int(done / total * 10) * 10
                if step > told:
                    told = step
                    progress(f"KI-Modell: {step} % von {total / 1e9:.1f} GB geladen")
    r = httpx.post(OLLAMA + "/api/create", timeout=limits, json={
        "model": OLLAMA_MODEL, "from": model, "parameters": {"num_ctx": 16384}, "stream": False})
    r.raise_for_status()


# ---------- Ablauf ----------

class Installer:
    """confirm(titel, text) -> bool wartet auf den Nutzer; report(text, fertig) meldet Zwischenstand und Ergebnis."""

    def __init__(self, confirm, report, open_url):
        self.confirm, self.report, self.open_url = confirm, report, open_url
        self.on_ollama = lambda: None          # setzt der Agent: neues Modell sofort benutzen
        self.lock, self.busy = threading.Lock(), set()

    def install(self, name):
        """Fragt nach und startet die Installation im Hintergrund. Liefert sofort eine Antwort."""
        if norm(name) == "ollama":
            return self._ollama()
        if not IS_WIN:
            return "Programme installieren kann ich bisher nur unter Windows."
        pack, similar = search(name)
        if pack is None:
            self.open_url("ms-windows-store://search/?query=" + quote(name))
            return (f"Im Katalog finde ich kein eindeutiges {name}, und bei Installationen rate ich nicht."
                    + (" Ähnlich heißen: " + ", ".join(p[1] for p in similar) + "." if similar else "")
                    + " Ich hab dir die Suche im Microsoft Store geöffnet.")
        return self._ask(pack[1], self._describe(pack), lambda: self._winget(pack)[1])

    @staticmethod
    def _describe(pack):
        pid, name, version = pack
        info = "https://github.com/microsoft/winget-pkgs/tree/master/manifests/" + "/".join([pid[0].lower(), *pid.split(".")])
        return (f"{name}, Version {version}\nPaket: {pid}\nQuelle: winget, der Programmkatalog von Microsoft\n"
                f"Lizenz und Herkunft: {info}")

    def _ask(self, name, details, job):
        if name in self.busy:
            return f"{name} wird gerade schon installiert."
        if not self.confirm(f"{name} installieren?", f"{details}\n\nMit „Ausführen“ stimmst du den Lizenzbedingungen des "
                                                     "Herstellers zu. Windows fragt eventuell noch nach deiner Erlaubnis."):
            return f"Okay, {name} wird nicht installiert."
        self.busy.add(name)

        def run():
            try:
                with self.lock:                                  # immer nur eine Installation gleichzeitig
                    text = job()
            except Exception as e:
                logging.exception("Installation %s", name)
                text = f"Das hat nicht geklappt: {name}. {e}"
            finally:
                self.busy.discard(name)
            self.report(text, True)
        threading.Thread(target=run, name="Installation", daemon=True).start()
        return f"{name} wird im Hintergrund installiert. Ich sag Bescheid, wenn es so weit ist."

    def _winget(self, pack):
        """(Programm ist da?, Meldung)"""
        pid, name, _ = pack
        self.report(f"Installiere {name} …", False)
        try:
            r = subprocess.run(["winget", "install", "--id", pid, "--exact", "--source", "winget", "--silent",
                                "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=3600,
                               stdin=subprocess.DEVNULL, creationflags=0x08000000)
        except FileNotFoundError:
            self.open_url("ms-windows-store://pdp/?ProductId=9NBLGGH4NNS1")
            return False, ("Auf diesem PC fehlt winget. Installiere im geöffneten Store den „App-Installer“ und sag es "
                           "mir dann noch mal.")
        except subprocess.TimeoutExpired:
            return False, f"{name} hat über eine Stunde gebraucht, ich habe abgebrochen."
        code = r.returncode & 0xFFFFFFFF
        logging.info("winget %s: 0x%08X\n%s", pid, code, r.stdout[-1500:])
        return code in DONE, f"{name} " + ERRORS.get(code, "ist installiert." if code == 0 else f"ließ sich nicht installieren (Fehler 0x{code:08X}). Details stehen im Protokoll.")

    def _ollama(self):
        running = ollama_running()
        if not IS_WIN and not running:
            self.open_url("https://ollama.com/download")
            return "Hier kann ich Ollama nicht selbst installieren. Ich hab dir die Download-Seite geöffnet; danach richte ich es ein."
        model, size = pick_model(*hardware())
        disk = Path(os.environ.get("OLLAMA_MODELS") or Path.home())
        free = shutil.disk_usage(disk if disk.exists() else Path.home()).free / 1e9
        need = size + (1 if running else 8)                       # Ollama selbst belegt mit Installer mehrere GB
        if free < need:
            return f"Dafür ist zu wenig Platz: Ich brauche etwa {need:.0f} GB, frei sind {free:.0f} GB."
        details = f"KI-Modell: {model} (läuft auf diesem PC, ohne Internet, kostenlos)\nDownload: etwa {size:.1f} GB"
        pack = None
        if not running:
            pack = search("ollama")[0]
            if pack is None:
                return "Ollama finde ich gerade nicht im Katalog. Du bekommst es auf ollama.com."
            details = self._describe(pack) + "\nDownload: etwa 2 GB\n\n" + details

        def job():
            if pack:
                ok, text = self._winget(pack)
                if not ok:
                    return text
                self.report(text, False)
            start_ollama()
            self.report(f"Lade das KI-Modell {model} …", False)
            pull_model(model, size, lambda t: self.report(t, False))
            self.on_ollama()
            return f"Ollama ist startklar. Ich denke jetzt mit {model}, direkt auf deinem PC."
        return self._ask("Ollama", details, job)
