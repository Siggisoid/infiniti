"""Fähigkeiten des Agenten auf dem PC und im Netz: Dateien, Webseiten, Wikipedia, Wetter, Python, Maus, Ollama.

Sicherheit: Der Agent liest fremde Inhalte (Webseiten, Dateien), darin können falsche Anweisungen stehen. Deshalb fragt
Infiniti den Nutzer vor dem ersten Lesen eines Ordners, vor jedem Überschreiben, vor Python und vor der Maussteuerung."""
import base64
import html
import ipaddress
import logging
import re
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import urljoin, urlparse

FILLER = set("""der die das den dem ein eine einen ist sind war waren wird werden hat haben hoch groß alt lang es im in am an von
vom zu und oder denn eigentlich man so viel viele kann""".split())
UA = {"User-Agent": "Infiniti-Assistent/2.7 (privater Desktop-Assistent)"}
MAX_TEXT = 60_000
WEATHER = {0: "klar", 1: "überwiegend klar", 2: "teils bewölkt", 3: "bedeckt", 45: "neblig", 48: "Nebel mit Reif",
           51: "leichter Niesel", 53: "Niesel", 55: "starker Niesel", 61: "leichter Regen", 63: "Regen",
           65: "starker Regen", 66: "gefrierender Regen", 67: "gefrierender Regen", 71: "leichter Schneefall",
           73: "Schneefall", 75: "starker Schneefall", 77: "Schneegriesel", 80: "leichte Schauer", 81: "Schauer",
           82: "heftige Schauer", 85: "Schneeschauer", 86: "starke Schneeschauer", 95: "Gewitter",
           96: "Gewitter mit Hagel", 99: "Gewitter mit Hagel"}


def _get(url, **kw):
    import httpx2 as httpx
    for wait in (1, 3, 0):
        r = httpx.get(url, headers=UA, timeout=15, **kw)
        if r.status_code != 429 or not wait:
            break
        time.sleep(wait)                                          # Dienst ist gerade überlastet
    r.raise_for_status()
    return r


# ---------- Wissen ----------

def wikipedia(query, chars=1500):
    """(Titel, Einleitung) des besten deutschen Artikels oder None."""
    data = _get("https://de.wikipedia.org/w/api.php", params={
        "action": "query", "generator": "search", "gsrsearch": query, "gsrlimit": 1, "prop": "extracts", "explaintext": 1,
        "exintro": 1, "format": "json"}).json()
    page = next(iter(data.get("query", {}).get("pages", {}).values()), {})
    text = page.get("extract", "").strip()
    return (page["title"], text[:chars]) if text else None


def sentences(text, limit=320):
    """Ganze Sätze bis etwa limit Zeichen; Klammern raus (liest sich vorgelesen schrecklich)."""
    text = re.sub(r"\s+", " ", text)
    while re.search(r"\([^()]*\)|\[[^\[\]]*\]", text):
        text = re.sub(r"\s*(\([^()]*\)|\[[^\[\]]*\])", "", text)
    out = ""
    for s in re.split(r"(?<=[a-zäöüß”“\")]{2}[.!?]) (?=[A-ZÄÖÜ„])", text):
        if out and len(out) + len(s) > limit:
            break
        out += (" " if out else "") + s
    return out


def weather(place, day=0):
    """Vorhersage von Open-Meteo (kostenlos, ohne Schlüssel). day: 0 = heute, 1 = morgen …"""
    geo = _get("https://geocoding-api.open-meteo.com/v1/search", params={"name": place, "count": 1, "language": "de"})
    hit = (geo.json().get("results") or [None])[0]
    if not hit:
        return f"Den Ort {place} finde ich nicht."
    d = _get("https://api.open-meteo.com/v1/forecast", params={
        "latitude": hit["latitude"], "longitude": hit["longitude"], "timezone": "auto", "current": "temperature_2m",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"}).json()
    q, day = d["daily"], max(0, min(int(day), 6))
    when = ("Heute", "Morgen", "Übermorgen")[day] if day < 3 else f"Am {date.fromisoformat(q['time'][day]):%d.%m.}"
    now = f" Gerade sind es {d['current']['temperature_2m']:.0f} Grad." if day == 0 else ""
    return (f"{when} in {hit['name']}: {WEATHER.get(q['weather_code'][day], 'wechselhaft')}, "
            f"{q['temperature_2m_min'][day]:.0f} bis {q['temperature_2m_max'][day]:.0f} Grad, "
            f"Regenrisiko {q['precipitation_probability_max'][day] or 0} Prozent.{now}")


def fetch_url(url):
    """Öffentliche Webseite als Text. Adressen im eigenen Netz (Router, localhost) sind gesperrt, auch per Umleitung."""
    import httpx2 as httpx
    for _ in range(5):
        u = urlparse(url)
        if u.scheme not in ("http", "https") or not u.hostname:
            raise ValueError("Nur http- und https-Adressen.")
        for info in socket.getaddrinfo(u.hostname, None):
            if not ipaddress.ip_address(info[4][0].split("%")[0]).is_global:
                raise ValueError("Adressen im eigenen Netz sind gesperrt.")
        r = httpx.get(url, headers=UA, timeout=20, follow_redirects=False)
        if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
            url = urljoin(url, r.headers["location"])
            continue
        r.raise_for_status()
        text = r.text
        if "html" in r.headers.get("content-type", "html"):
            text = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer)\b.*?</\1>", " ", text)
            text = html.unescape(re.sub(r"(?s)<[^>]+>", " ", re.sub(r"(?i)<(br|/p|/h\d|/li|/tr|/div)[^>]*>", "\n", text)))
        return re.sub(r"[ \t]+", " ", re.sub(r"\s*\n\s*", "\n", text)).strip()[:MAX_TEXT]
    raise ValueError("Zu viele Umleitungen.")


def ollama_models():
    """Installierte Ollama-Modelle, größtes zuerst (leere Liste, wenn Ollama nicht läuft)."""
    import httpx2 as httpx
    try:
        data = httpx.get("http://localhost:11434/api/tags", timeout=1.5).json()["models"]
        return [m["name"] for m in sorted(data, key=lambda m: -m.get("size", 0)) if "embed" not in m["name"]]
    except Exception:
        return []


# ---------- Dateien ----------

def read_document(path):
    """Text aus Textdatei, Word oder PDF; Bilder als {"image", "text"}."""
    ext = path.suffix.lower()
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".bmp"):
        import cv2
        import numpy as np
        img = cv2.imdecode(np.fromfile(str(path), np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("Bild nicht lesbar.")
        k = min(1.0, 1568 / max(img.shape[:2]))
        buf = cv2.imencode(".jpg", cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA))[1]
        return {"image": base64.b64encode(buf.tobytes()).decode(), "text": path.name}
    if ext == ".docx":
        with zipfile.ZipFile(path) as z:
            xml = z.read("word/document.xml").decode("utf-8")
        text = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"</w:p>|<w:br/>", "\n", xml)))
    elif ext == ".pdf":
        from PySide6.QtPdf import QPdfDocument
        doc = QPdfDocument(None)
        if doc.load(str(path)) != QPdfDocument.Error.None_:
            raise ValueError("PDF nicht lesbar (geschützt oder beschädigt).")
        text = "\n".join(doc.getAllText(i).text() for i in range(min(doc.pageCount(), 200)))
    else:
        raw = path.read_bytes()[:MAX_TEXT * 4]
        if b"\0" in raw[:4000]:
            raise ValueError("Das ist keine Textdatei.")
        text = raw.decode("utf-8", errors="replace")
    return text[:MAX_TEXT] + ("\n… (gekürzt)" if len(text) > MAX_TEXT else "") or "(leer)"


class PC:
    """Dateien, Python und Maus – mit Rückfragen. confirm(titel, text) -> bool wartet auf den Nutzer."""

    def __init__(self, confirm):
        self.confirm = confirm
        self.allowed, self.mouse_ok, self.shot = set(), False, None

    def _path(self, path):
        p = Path(path).expanduser()
        names = {"schreibtisch": "Desktop", "desktop": "Desktop", "dokumente": "Documents", "bilder": "Pictures",
                 "downloads": "Downloads", "musik": "Music", "videos": "Videos"}
        if not p.is_absolute():
            first, *rest = p.parts or ("Desktop",)
            p = Path.home() / names.get(first.lower(), first) / Path(*rest)
        return p.resolve()

    def _may_read(self, folder):
        if any(folder == a or a in folder.parents for a in self.allowed):
            return
        if not self.confirm("Ordner freigeben?", f"Infiniti möchte in diesem Ordner lesen:\n\n{folder}\n\nDer Inhalt geht "
                                                 "an die verbundene KI. Gilt bis zum Beenden der App."):
            raise PermissionError("Der Nutzer hat den Zugriff auf diesen Ordner abgelehnt.")
        self.allowed.add(folder)

    def list_files(self, folder="Desktop", pattern="*", recursive=False):
        d = self._path(folder)
        self._may_read(d)
        out = []
        for p in (d.rglob if recursive else d.glob)(pattern):
            out.append(f"{p.relative_to(d)}{'/' if p.is_dir() else f'  ({p.stat().st_size} Bytes)'}")
            if len(out) >= 300:
                out.append("… (weitere ausgelassen)")
                break
        return f"{d}\n" + ("\n".join(out) or "(nichts gefunden)")

    def read_file(self, path):
        p = self._path(path)
        self._may_read(p.parent)
        if not p.exists():
            return f"{p} gibt es nicht. Zum Anlegen write_file benutzen."
        return read_document(p)

    def write_file(self, path, content):
        p = self._path(path)
        if not self.confirm("Datei überschreiben?" if p.exists() else "Datei anlegen?",
                            f"{p}\n\n{content[:600]}{' …' if len(content) > 600 else ''}"):
            return "Der Nutzer hat das Speichern abgelehnt."
        p.parent.mkdir(parents=True, exist_ok=True)
        if p.exists():                                            # alte Fassung bleibt als Sicherung liegen
            p.replace(p.with_name(p.name + ".bak"))
        p.write_text(content, encoding="utf-8")
        return f"Gespeichert: {p}"

    def run_python(self, code, reason=""):
        if not self.confirm("Python-Programm ausführen?", f"Grund: {reason or '–'}\n\n{code[:3000]}"
                            + ("\n… (gekürzt, vollständiger Code ist länger!)" if len(code) > 3000 else "")):
            return "Der Nutzer hat das Programm abgelehnt."
        with tempfile.TemporaryDirectory(prefix="infiniti_") as d:
            f = Path(d) / "aufgabe.py"
            f.write_text(code, encoding="utf-8")
            try:
                r = subprocess.run([sys.executable.replace("pythonw", "python"), "-X", "utf8", str(f)], capture_output=True,
                                   text=True, encoding="utf-8", errors="replace", timeout=120, cwd=d,
                                   creationflags=0x08000000 if sys.platform == "win32" else 0)
            except subprocess.TimeoutExpired:
                return "Abgebrochen: Das Programm lief länger als 2 Minuten."
        return f"Exit-Code {r.returncode}\n{(r.stdout + r.stderr)[-8000:] or '(keine Ausgabe)'}"

    def mouse(self, x, y, action="click"):
        """x, y in Pixeln des letzten Bildschirmfotos."""
        if not self.shot:
            raise ValueError("Zuerst look_at_screen benutzen.")
        if not self.mouse_ok:
            if not self.confirm("Maus freigeben?", "Infiniti möchte die Maus bewegen und klicken, um die Aufgabe zu "
                                                   "erledigen. Gilt bis zum Beenden der App."):
                return "Der Nutzer hat die Maussteuerung abgelehnt."
            self.mouse_ok = True
        from pynput.mouse import Button, Controller
        scale, left, top = self.shot
        m = Controller()
        m.position = (int(left + x * scale), int(top + y * scale))
        if action == "scroll_down" or action == "scroll_up":
            m.scroll(0, -5 if action == "scroll_down" else 5)
        elif action != "move":
            m.click(Button.right if action == "right_click" else Button.left, 2 if action == "double_click" else 1)
        return f"{action} bei {x}, {y}. Prüfe das Ergebnis mit look_at_screen."


def _tool(name, description, props, required=()):
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": props, "required": list(required)}}


S, I = {"type": "string"}, {"type": "integer"}
TOOLS = [
    _tool("list_files", "Zeigt oder sucht Dateien in einem Ordner. folder: 'Desktop', 'Dokumente', 'Downloads' oder voller "
          "Pfad; pattern z. B. '*.pdf' oder '*rechnung*'.", {"folder": S, "pattern": S, "recursive": {"type": "boolean"}},
          ["folder"]),
    _tool("read_file", "Liest eine Datei: Text, Code, CSV, PDF, Word (.docx) oder Bild.", {"path": S}, ["path"]),
    _tool("write_file", "Speichert eine Textdatei, z. B. .txt, .md, .html, .csv, .py. Lange Ergebnisse (Aufsätze, Webseiten, "
          "Programme) so liefern statt vorzulesen. Schöne Dokumente als .html.", {"path": S, "content": S},
          ["path", "content"]),
    _tool("fetch_url", "Lädt eine öffentliche Webseite und gibt ihren Text zurück.", {"url": S}, ["url"]),
    _tool("wikipedia", "Schlägt ein Thema in der deutschen Wikipedia nach.", {"query": S}, ["query"]),
    _tool("weather", "Wettervorhersage für einen Ort. day: 0 heute, 1 morgen … 6.", {"place": S, "day": I}, ["place"]),
    _tool("run_python", "Führt ein Python-Programm aus und liefert die Ausgabe: rechnen, Daten auswerten, Dateien umwandeln. "
          "Verfügbar: Standardbibliothek, numpy, matplotlib, Pillow, cv2. Der Nutzer bestätigt jedes Programm.",
          {"code": S, "reason": S}, ["code", "reason"]),
    _tool("mouse", "Bewegt die Maus zu Pixel x, y des letzten Bildschirmfotos (look_at_screen) und klickt.",
          {"x": I, "y": I, "action": {"type": "string", "enum": ["click", "double_click", "right_click", "move",
                                                               "scroll_up", "scroll_down"]}}, ["x", "y"]),
]


def knowledge(text):
    """Antwort auf eine Wissens- oder Wetterfrage aus geprüften Quellen, sonst None. Liefert (Antwort, Rohtext)."""
    t = text.strip().rstrip("?!. ")
    try:
        m = re.search(r"\b[Ww]etter\b.*?\b(?:in|für)\s+([A-ZÄÖÜ][\wäöüß .-]+?)(?:\s+(heute|morgen|übermorgen))?$", t)
        if m:
            day = 2 if "übermorgen" in t.lower() else 1 if re.search(r"\bmorgen\b", t.lower()) else 0
            return weather(m[1], day), None
        if re.search(r"\bwetter\b|regnet es|brauche ich einen (regen)?schirm", t.lower()):
            return "Für welchen Ort? Sag zum Beispiel: Wie wird das Wetter morgen in Hamburg?", None
        m = re.match(r"(?:wer|was) (?:ist|war|sind|waren|bedeutet|heißt)\s+(?:eine?n?\s+|der\s+|die\s+|das\s+)?(.+)$", t, re.I)
        w = re.match(r"(?:(?:erklär\w*|sag) (?:mir )?(?:bitte |mal |kurz )*,?\s*)?(warum|wieso|weshalb|wie|wann|wo|wer|was|"
                     r"welche\w*|woher)\s+(.+)$", t, re.I) or re.match(r"(erklär\w*)(?: mir)?(?: bitte| mal| kurz)*\s+(.+)$", t, re.I)
        if not m and not w or re.search(r"\b(ich|mein\w*|mir|mich|du|dein\w*|dir|dich)\b", (m[1] if m else w[2]).lower()):
            return None
        topic = (m or w)[1 if m else 2]
        query = " ".join(x for x in re.findall(r"[\wäöüßÄÖÜ-]+", topic) if x.lower() not in FILLER) or topic
        hit = wikipedia(query)
        if not hit:
            return None
        words = [x for x in re.findall(r"[\wäöüß]{4,}", query.lower())]
        if words and not any(x[:5] in (hit[0] + hit[1]).lower() for x in words):
            return None                                           # Treffer hat nichts mit der Frage zu tun
        intro = "" if m else "Dazu steht in der Wikipedia: "
        return f"{intro}{sentences(hit[1], 320 if m else 520)} (Quelle: Wikipedia, {hit[0]})", hit[1]
    except Exception as e:
        logging.warning("Nachschlagen nicht möglich: %s", e)
        return ("Der Wetterdienst antwortet gerade nicht. Versuch es gleich noch mal.", None) if "wetter" in t.lower() else None
