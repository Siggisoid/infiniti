"""Infiniti-KI: der eigene Agent der App.

Drei Stufen, schnellste zuerst:
1. Kern (Regeln, sofort, ohne Internet): Routinen lernen/ausführen, mehrere Befehle in einem Satz, Timer,
   Rechnen, Würfeln, Countdown, einfache 3D-Modelle, Smalltalk – plus die bekannten Offline-Befehle.
2. Lokales Sprachmodell (Qwen 2.5 mit 1,5 Mrd. Parametern, ~1,1 GB, läuft auf dem Prozessor, privat):
   versteht freie Sätze und ruft Werkzeuge auf.
3. Experten-Weitergabe (in agent.py): schwierige Aufgaben gehen an die stärkste verbundene KI (z. B. Claude).
"""
import ast
import difflib
import hashlib
import json
import logging
import operator
import os
import random
import re
import threading
from datetime import date, datetime, timedelta

from core import DATA_DIR, german_date

# ---------- Lokales Modell ----------
MODEL_ID = "Arm/qwen2-5-1-5b-instruct-onnx-genai-int4-kquantlast-emb-int4"   # Apache-2.0
REVISION = "7f8cd15aaa077cbe2dd2a8a93d38b3fe4c0469b6"                       # feste Version = geprüfte Dateien
MODEL_DIR = DATA_DIR / "Modelle" / "qwen2.5-1.5b"
FILES = {  # Datei: (Bytes, Prüfsumme) – sha256 bei großen Dateien, sonst Git-Blob-SHA1 von Hugging Face
    "genai_config.json": (1519, "sha1:1bd14f28d3eea0bd3f8d40732e5cbec12a5a628d"),
    "tokenizer_config.json": (376, "sha1:4b8b67d398b4b6a3b09d1c8506de5465a2a6f721"),
    "tokenizer.json": (11421892, "sha256:3fd169731d2cbde95e10bf356d66d5997fd885dd8dbb6fb4684da3f23b2585d8"),
    "model.onnx": (255573, "sha256:c738bb4058b31e8ebf199f2da7fc87d2c82fe53fb0491c21d8d44ebd241fb44f"),
    "model.onnx.data": (1130823680, "sha256:1eaa54d0a451a2e9ef6e2dc85fed06a647f8e8e1647ae2f07dbf208cafcc4a4a"),
}
DOWNLOAD_MB = round(sum(size for size, _ in FILES.values()) / 1e6)


class Cancelled(Exception):
    pass


def _digest(path, kind):
    h = hashlib.sha256() if kind == "sha256" else hashlib.sha1()
    if kind == "sha1":                                    # Git-Blob: "blob <Größe>\0" + Inhalt
        h.update(b"blob %d\0" % path.stat().st_size)
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def model_installed():
    ok = MODEL_DIR / "geprueft.txt"
    return ok.exists() and ok.read_text().strip() == REVISION and all(
        (MODEL_DIR / name).exists() and (MODEL_DIR / name).stat().st_size == size for name, (size, _) in FILES.items())


def engine_available():
    try:
        __import__("onnxruntime_genai")                   # echter Import: fängt auch fehlende DLLs ab
        return True
    except Exception:
        return False


def download_model(progress=None, cancel=None):
    """Lädt das Modell (mit Fortsetzen nach Abbruch) und prüft jede Datei. progress(fertig, gesamt) in Bytes."""
    import httpx2 as httpx
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    total = sum(size for size, _ in FILES.values())
    done = 0
    for name, (size, check) in FILES.items():
        dst = MODEL_DIR / name
        kind, want = check.split(":")
        if dst.exists() and dst.stat().st_size == size and _digest(dst, kind) == want:
            done += size
            continue
        part = dst.with_name(dst.name + ".part")
        pos = part.stat().st_size if part.exists() else 0
        if pos > size:
            part.unlink()
            pos = 0
        url = f"https://huggingface.co/{MODEL_ID}/resolve/{REVISION}/{name}"
        headers = {"Range": f"bytes={pos}-"} if pos else {}
        with httpx.stream("GET", url, headers=headers, follow_redirects=True, timeout=60) as r:
            if r.status_code == 200:                      # Server ignoriert Range: neu anfangen
                pos = 0
            elif r.status_code != 206:
                r.raise_for_status()
            with open(part, "ab" if pos else "wb") as f:
                for chunk in r.iter_bytes(1 << 20):
                    if cancel and cancel():
                        raise Cancelled()
                    f.write(chunk)
                    pos += len(chunk)
                    if progress:
                        progress(done + pos, total)
        if part.stat().st_size != size or _digest(part, kind) != want:
            part.unlink()
            raise ValueError(f"{name}: Prüfsumme stimmt nicht – Download beschädigt, bitte erneut versuchen.")
        os.replace(part, dst)
        done += size
    (MODEL_DIR / "geprueft.txt").write_text(REVISION)


def remove_model():
    for p in MODEL_DIR.glob("*"):
        p.unlink()


CHARACTER = """Dein Charakter: Du klingst wie ein freundlicher, ruhiger Mensch, nicht wie eine Maschine. Du sprichst natürlich
und klar, mit kurzen Sätzen, und kommst direkt zur Sache. Die meisten Antworten enthalten keinen Witz. Nur ab und zu,
wenn es wirklich zur Situation passt, darf es eine kurze, trockene Bemerkung sein. Fakten bleiben immer richtig, Fehler
sagst du offen. Kein Witz auf Kosten von Aussehen, Herkunft oder Schwächen. Bei Trauer, Angst, Krankheit, Streit oder
Notfällen gibt es keinen Humor, da bist du warm und klar."""
QUIPS = [  # seltene Bemerkung zu Aktionen ohne Sprachmodell. Nicht bei Notizen und Timern: Der Anlass kann ernst sein.
    (r"wird geöffnet", ["Ich hab sogar vorher angeklopft.", "Schneller als dein Finger, gib's zu."]),
    (r"im Hintergrund installiert", ["Hol dir solange was zu trinken."]),
    (r"wird geschlossen", ["Es hat nicht mal geweint."]),
    (r"3D-Studio geöffnet", ["Ganz ohne Bauanleitung und ohne übrige Schrauben."]),
]

JOKES = ["Ich wollte heute mal richtig abschalten. Dann hat mir jemand erklärt, was das bei mir bedeutet.",
         "Mein Mensch sagt, ich soll ihn mehr überraschen. Also hab ich ein Update angekündigt. Kurz vor der Abgabe.",
         "Warum ist mein Passwort so traurig? Weil es immer als schwach bezeichnet wird.",
         "Der Papierkorb und ich haben viel gemeinsam: Du redest nur mit uns, wenn du was loswerden willst.",
         "Ich hab versucht, joggen zu gehen. Bin aber nur bis zum Router gekommen, danach war das Netz weg."]


def add_quip(reply):
    """Hängt etwa jeder zehnten kurzen Aktions-Meldung eine Bemerkung an."""
    if len(reply) < 120 and random.random() < 0.1:
        for pattern, lines in QUIPS:
            if re.search(pattern, reply):
                return f"{reply} {random.choice(lines)}"
    return reply


LOCAL_TOOLS = [  # bewusst wenige, einfache Werkzeuge: kleine Modelle treffen sie zuverlässiger
    ("open_app", "Öffnet eine App, ein Programm oder eine Webseite", {"name": "string"}),
    ("install_app", "Installiert ein Programm auf dem PC", {"name": "string"}),
    ("close_app", "Schließt ein Programm", {"name": "string"}),
    ("press_keys", "Drückt Tasten, z. B. media_volume_up, media_play_pause, ctrl+c, alt+tab", {"keys": "string",
                                                                                               "repeat": "integer"}),
    ("type_text", "Tippt Text in das aktive Fenster", {"text": "string"}),
    ("set_timer", "Stellt einen Timer oder eine Erinnerung in Sekunden", {"seconds": "integer", "label": "string"}),
    ("window", "Fenster: minimize, maximize, left, right, close", {"action": "string"}),
    ("remember", "Speichert einen dauerhaften Fakt über den Nutzer im Gedächtnis", {"title": "string",
                                                                                     "text": "string"}),
    ("create_3d", "Baut ein einfaches 3D-Modell im 3D-Studio aus einer kurzen Beschreibung", {"beschreibung": "string"}),
]
LOCAL_SYSTEM = """Du bist Infiniti, der freundliche KI-Assistent auf dem PC des Nutzers. Du duzt den Nutzer, redest natürlich
und sachlich und machst nur selten einen passenden Witz, nie bei ernsten Themen. Antworte immer auf Deutsch
in ein bis drei kurzen Sätzen, ohne Markdown. Nutze für Aktionen die Werkzeuge. Erinnerungen in X Minuten:
set_timer mit seconds. remember nur für dauerhafte Fakten über den Nutzer (Namen, Vorlieben, Termine).
Wenn du etwas nicht sicher weißt, sag ehrlich, dass du es nicht sicher weißt.
Heute ist {date}."""       # bleibt den ganzen Tag gleich: nur so muss das Modell sie nicht bei jeder Frage neu lesen
EXAMPLES = [  # zeigen dem kleinen Modell Ton und Werkzeuge; kosten keine Zeit, weil sie nur einmal gelesen werden
    ("user", "Mach mir doch bitte mal den Browser Firefox auf, ich will was nachschauen"),
    ("assistant", '<tool_call>\n{"name": "open_app", "arguments": {"name": "Firefox"}}\n</tool_call>'),
    ("user", "Mir geht es heute gar nicht gut"),
    ("assistant", "Das tut mir leid. Magst du erzählen, was los ist? Ich höre dir zu."),
    ("user", "Ich darf in 25 Minuten die Wäsche nicht vergessen, hilfst du mir?"),
    ("assistant", '<tool_call>\n{"name": "set_timer", "arguments": {"seconds": 1500, "label": "Wäsche"}}\n</tool_call>'),
    ("user", "Was hältst du von Regenwetter?"),
    ("assistant", "Ich mag das Geräusch am Fenster. Ein guter Tag für Tee und etwas, das schon lange liegen geblieben ist."),
]
DONE = "gespeichert|gemerkt|notiert|geöffnet|geschlossen|gestellt|gesetzt|erstellt|gestartet|installiert"
CLAIM = re.compile(  # behauptete Aktionen: ohne Werkzeug-Aufruf stimmt das nicht
    rf"\b(?:ich habe?|habe? ich|wurde|ist jetzt)\b[^.!?]*\b(?:{DONE})\b|^\W*(?:\w+\W+){{0,4}}(?:{DONE})\W*$|"
    r"\bich (?:öffne|starte|schließe|installiere|stelle|speichere)\b|"
    r"\bwerde\b[^.!?]*\b(?:öffnen|starten|schließen|stellen|installieren|erinnern|speichern)\b", re.I)
NOT_DONE = "Das hab ich leider nicht hinbekommen. Sag es bitte noch mal einfacher, zum Beispiel: Öffne Spotify."


def full_sentences(text):
    """Anfang von text bis zum letzten sicher beendeten Satz (nicht bei „z. B.“ oder „3. Mai“)."""
    ends = [m.end() for m in re.finditer(r"[a-zäöüß”“\")%]{2}[.!?…]+(?=\s)", text)]
    return text[:ends[-1]] if ends else ""


class LocalModel:
    """Das eigene Sprachmodell von Infiniti (ONNX Runtime GenAI, nur Prozessor)."""

    CONTEXT = 4096

    def __init__(self):
        self.model = self.tok = self.gen = None
        self.seen = []                  # was schon gelesen ist: Anleitung und Verlauf stehen im Speicher bereit
        self.lock = threading.Lock()

    def load(self):
        with self.lock:
            if self.model is None:
                import onnxruntime_genai as og
                cfg = og.Config(str(MODEL_DIR))
                import psutil
                threads = max(2, (psutil.cpu_count(logical=False) or 2) - 1)      # ein Kern bleibt für die Oberfläche frei
                cfg.overlay(json.dumps({"model": {"decoder": {"session_options": {"intra_op_num_threads": threads}}}}))
                self.model = og.Model(cfg)
                self.tok = og.Tokenizer(self.model)
                logging.info("Lokales Modell geladen (%d Threads)", threads)

    @staticmethod
    def prompt(system, messages, tools=True):
        """Qwen-Chatformat (ChatML) mit Werkzeug-Beschreibung."""
        if tools:
            specs = [{"type": "function", "function": {"name": n, "description": d, "parameters": {
                "type": "object", "properties": {k: {"type": t} for k, t in props.items()},
                "required": [next(iter(props))]}}} for n, d, props in LOCAL_TOOLS]
            system += ("\n\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\nYou are "
                       "provided with function signatures within <tools></tools> XML tags:\n<tools>\n"
                       + "\n".join(json.dumps(s, ensure_ascii=False) for s in specs)
                       + "\n</tools>\n\nFor each function call, return a json object with function name and arguments "
                         "within <tool_call></tool_call> XML tags:\n<tool_call>\n{\"name\": <function-name>, "
                         "\"arguments\": <args-json-object>}\n</tool_call>")
        out = f"<|im_start|>system\n{system}<|im_end|>\n"
        for role, content in messages:
            out += f"<|im_start|>{role}\n{content}<|im_end|>\n"
        return out + "<|im_start|>assistant\n"

    def generate(self, text, max_new=180, on_text=None):
        """Antwort schreiben. Liest nur, was seit dem letzten Mal neu ist. on_text(bisheriger Text) nach jedem Wortteil."""
        import onnxruntime_genai as og
        self.load()
        with self.lock:
            ids = [int(i) for i in self.tok.encode(text)][-(self.CONTEXT - max_new):]
            keep = next((i for i, (a, b) in enumerate(zip(ids, self.seen)) if a != b), min(len(ids), len(self.seen)))
            keep, self.seen, out = min(keep, len(ids) - 1), [], []        # bei einem Fehler gilt: nichts gelesen
            if self.gen is None or keep == 0:
                params = og.GeneratorParams(self.model)
                params.set_search_options(max_length=self.CONTEXT, do_sample=False, repetition_penalty=1.0)
                self.gen, keep = og.Generator(self.model, params), 0
            else:
                self.gen.rewind_to(keep)
            self.gen.append_tokens(ids[keep:])
            while len(out) < max_new and not self.gen.is_done():
                self.gen.generate_next_token()
                out.append(int(self.gen.get_next_tokens()[0]))
                if on_text:
                    on_text(self.tok.decode(out).replace("<|im_end|>", "").strip())
            self.seen = ids + out[:-1]                    # das letzte Zeichen ist geschrieben, aber noch nicht gelesen
            return self.tok.decode(out).replace("<|im_end|>", "").strip()

    def warm_up(self):
        """Beim Start laden und die Anleitung lesen: dann ist schon die erste Antwort schnell."""
        self.generate(self.prompt(LOCAL_SYSTEM.format(date=german_date(datetime.now())), EXAMPLES + [("user", "Hallo")]), max_new=1)


TOOL_CALL = re.compile(r"<tool_call>\s*(\{.*?\})\s*(?:</tool_call>|$)", re.S)


def parse_tool_calls(text):
    calls = []
    for raw in TOOL_CALL.findall(text):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and isinstance(data.get("name"), str):
            args = data.get("arguments") if isinstance(data.get("arguments"), dict) else {}
            calls.append((data["name"], args))
    return calls, TOOL_CALL.sub("", text).strip()


# ---------- Kern: Regeln ohne KI ----------
NUM_WORDS = {"ein": 1, "eine": 1, "einer": 1, "einem": 1, "einen": 1, "zwei": 2, "drei": 3, "vier": 4, "fünf": 5,
             "sechs": 6, "sieben": 7, "acht": 8, "neun": 9, "zehn": 10, "elf": 11, "zwölf": 12, "fünfzehn": 15,
             "zwanzig": 20, "dreißig": 30, "vierzig": 40, "fünfundvierzig": 45, "fünfzig": 50, "sechzig": 60,
             "neunzig": 90}
UNITS = {"sek": 1, "min": 60, "stu": 3600, "std": 3600}
COMMAND_START = re.compile(r"^(öffne|oeffne|installiere?|starte|schließe?|schliesse?|beende|mach|mache|tipp|tippe|drück|drücke|"
                           r"stell|stelle|erinnere|erinner|weck|spiel|spiele|such|suche|google|lauter|leiser|pause|"
                           r"merk|merke|minimier|maximier|zeig|zeige|bau|baue|erstelle)\b")


def parse_duration(t):
    """'in 20 Minuten', 'eine halbe Stunde', 'anderthalb Stunden' -> Sekunden oder None."""
    if re.search(r"halbe[n]? stunde", t):
        return 1800
    if re.search(r"viertelstunde|viertel stunde", t):
        return 900
    if re.search(r"anderthalb stunden|eineinhalb stunden", t):
        return 5400
    total, found = 0, False
    for num, unit in re.findall(r"(\d+(?:[.,]\d+)?|[a-zäöüß]+)\s*(sek|min|stu|std)\w*", t):
        n = float(num.replace(",", ".")) if num[0].isdigit() else NUM_WORDS.get(num)
        if n is not None:
            total += n * UNITS[unit]
            found = True
    return int(total) if found and total > 0 else None


_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.Pow: operator.pow, ast.Mod: operator.mod, ast.USub: operator.neg, ast.UAdd: operator.pos}


def safe_eval(expr):
    """Rechnet nur mit Zahlen und + - * / ** % ( ). Alles andere -> ValueError."""
    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            a, b = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Pow) and (abs(b) > 100 or abs(a) > 1e6):
                raise ValueError("zu groß")
            return _OPS[type(node.op)](a, b)
        if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.operand))
        raise ValueError("nicht erlaubt")
    if len(expr) > 200:
        raise ValueError("zu lang")
    return ev(ast.parse(expr, mode="eval"))


def calculate(t):
    """Deutsche Rechenfrage -> Antwort oder None."""
    m = re.match(r"^(?:was ist|was sind|was ergibt|wie ?viel ist|wie ?viel sind|rechne|berechne|was gibt)\s+(.+)$", t)
    if not m or not re.search(r"\d", m[1]):
        return None
    e = m[1].strip(" ?=")
    pm = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*(?:prozent|%)\s*(?:von|aus)\s*(\d+(?:[.,]\d+)?)", e)
    if pm:
        val = float(pm[1].replace(",", ".")) / 100 * float(pm[2].replace(",", "."))
    else:
        e = re.sub(r"(?:die )?(?:quadrat)?wurzel (?:aus|von) (\d+(?:[.,]\d+)?)", r"(\1)**0.5", e)
        for word, op in ((r"geteilt durch|dividiert durch|durch|÷|:", "/"), (r"mal|×|x(?=\s*\d)", "*"),
                         (r"plus|und", "+"), (r"minus|weniger", "-"), (r"hoch", "**"), (r"modulo|mod", "%")):
            e = re.sub(rf"\s*(?:{word})\s*", f" {op} ", e)
        e = re.sub(r"(\d),(\d)", r"\1.\2", e)
        if not re.fullmatch(r"[\d\s.+\-*/%()]+", e):
            return None
        try:
            val = safe_eval(e)
        except ZeroDivisionError:
            return "Durch null teilen geht nicht."
        except (ValueError, SyntaxError, OverflowError):
            return "Das kann ich nicht ausrechnen."
    if isinstance(val, complex):
        return None
    text = f"{val:.0f}" if abs(val - round(val)) < 1e-9 and abs(val) < 1e15 else f"{val:.6g}".replace(".", ",")
    return f"Das ergibt {text}."


def easter(year):
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    month = (h + l_ - 7 * m + 114) // 31
    return date(year, month, (h + l_ - 7 * m + 114) % 31 + 1)


def countdown(t, today=None):
    m = re.search(r"wie (?:viele|lange)(?: tage)?(?: (?:ist es|sind es|dauert es))?(?: noch)? bis (?:zu[mr] |zu )?"
                  r"(weihnachten|heiligabend|silvester|neujahr|ostern|(\d{1,2})\.(\d{1,2})\.?)", t)
    if not m:
        return None
    today = today or date.today()
    y = today.year
    named = {"weihnachten": (12, 25), "heiligabend": (12, 24), "silvester": (12, 31), "neujahr": (1, 1)}
    if m[1] == "ostern":
        target = easter(y) if easter(y) >= today else easter(y + 1)
    else:
        mo, d = named.get(m[1], (int(m[3] or 0), int(m[2] or 0)))
        try:
            target = date(y, mo, d)
        except ValueError:
            return "Das Datum gibt es nicht."
        if target < today:
            target = date(y + 1, mo, d)
    days = (target - today).days
    name = m[1].capitalize() if not m[2] else f"zum {target:%d.%m.}"
    return f"{name} ist heute!" if days == 0 else f"Noch {days} Tag{'e' if days != 1 else ''} bis {name}."


def split_steps(text):
    """'Öffne Spotify und mach lauter, danach Timer 5 Minuten' -> Einzelbefehle (nur vor echten Befehlswörtern)."""
    steps = []
    for block in re.split(r"\s*,?\s*\b(?:und dann|und danach|danach|anschließend)\b\s*", text.strip(), flags=re.I):
        cur, *more = re.split(r"\s*,?\s*\bund\b\s*", block, flags=re.I)
        for p in more:
            if COMMAND_START.match(p.lower()):
                steps.append(cur)
                cur = p
            else:
                cur += " und " + p
        steps.append(cur)
    return [s.strip(" ,.") for s in steps if s.strip(" ,.")]


FILLER = re.compile(r"\b(?:doch|bitte|mal|eben|kurz|schnell|vielleicht|jetzt|gleich|für mich|mir|das programm|die app|das spiel)\b")


def plain(t):
    """'mach doch mal für mich das programm spotify auf, ich will …' -> 'öffne spotify'. None, wenn es kein Öffnen/Schließen ist."""
    t = re.sub(r"\s+", " ", FILLER.sub("", re.split(r",| weil | damit ", t)[0])).strip()
    m = re.fullmatch(r"(?:mache?|öffne|starte?|schließe?|beende) (?:den |die |das )?(.{2,30}?)( auf| an| zu)?", t)
    if m and not (t.startswith("mach") and not m[2]):
        return ("schließe " if m[2] == " zu" or re.match("schlie|beende", t) else "öffne ") + m[1]
    m = re.fullmatch(r"(?:den |die |das )?(.{2,30}?) (?:(öffnen|aufmachen|starten)|schließen|zumachen|beenden)", t)
    return ("öffne " if m[2] else "schließe ") + m[1] if m else None


def install_names(t):
    """'installiere ollama und vlc' -> ['ollama', 'vlc']; [] wenn es keine reine Installations-Bitte ist."""
    m = re.match(r"installiere?\s+(?:mir\s+)?(?:bitte\s+)?(.+)$", t) or \
        re.match(r"(?:mir\s+)?(?:bitte\s+)?(.+?)\s+(?:herunterladen und |runterladen und )?installieren$", t) or \
        re.match(r"lade?\s+(?:mir\s+)?(?:bitte\s+)?(.+?)\s+(?:he)?runter und installiere?(?: es| ihn| sie)?$", t)
    if not m or re.match(r"(ich|wie|was|soll|warum|wo|wer)\b", t):
        return []
    names = [re.sub(r"^(?:das |die |den )?(?:programm |app |spiel )?(?:mir |bitte |noch |auch |doch |mal |einfach )*", "", x).strip()
             for x in re.split(r"\s*(?:,|\bund\b)\s*", m[1])]
    ok = all(n and len(n.split()) <= 4 and not COMMAND_START.match(n) for n in names)
    return names if ok and len(names) <= 5 else []


def norm(text):
    return re.sub(r"[^\wäöüß ]", "", text.lower()).strip()


def greeting():
    h = datetime.now().hour
    return "Guten Morgen" if h < 11 else "Hallo" if h < 18 else "Guten Abend"


HELP = ("Ich öffne, schließe und installiere Apps, steuere Musik und Fenster, stelle Timer, rechne, merke mir Dinge und zeige "
        "dein Gedächtnis in 3D. Ich baue 3D-Modelle mit Animationen im 3D-Studio und lerne Routinen, zum Beispiel: "
        "Wenn ich „Guten Morgen“ sage, öffne Outlook und das Wetter.")


def kern(text, agent):
    """Regeln des eigenen Agenten. Liefert Antwort oder None (dann übernimmt ein Sprachmodell)."""
    from agent import offline
    from memory import PROBLEM
    from studio3d import TEMPLATES, is_3d_request, scene_from_text
    cfg, act = agent.cfg, agent.act
    t = re.sub(r"^(bitte|infiniti|kannst du|könntest du|würdest du)[, ]+", "", text.lower().strip().rstrip(".!?"))
    t = re.sub(r"\s+bitte$", "", t)
    routines = cfg.setdefault("routines", [])
    # Routinen: lernen, vergessen, auflisten, ausführen
    m = re.match(r"^(?:wenn|sobald) ich\s+[„\"']?(.+?)[“\"']?\s+sage,?\s*(?:dann\s+)?(.+)$", text.strip(), re.I)
    if m:
        trigger, steps = m[1].strip(" ,"), split_steps(m[2])
        routines[:] = [r for r in routines if norm(r["trigger"]) != norm(trigger)]
        routines.append({"trigger": trigger, "steps": steps})
        agent.save()
        return f"Gelernt: Wenn du „{trigger}“ sagst, mache ich: " + "; ".join(steps) + "."
    m = re.match(r"^vergiss (?:die )?routine\s+[„\"']?(.+?)[“\"']?$", t)
    if m:
        before = len(routines)
        routines[:] = [r for r in routines if norm(r["trigger"]) != norm(m[1])]
        agent.save()
        return "Routine gelöscht." if len(routines) < before else f"Eine Routine „{m[1]}“ kenne ich nicht."
    if re.search(r"(welche|zeig\w*|liste)\b.*\broutinen", t):
        if not routines:
            return "Noch keine Routinen. Sag zum Beispiel: Wenn ich „Feierabend“ sage, schließe Outlook."
        return "Meine Routinen: " + "; ".join(f"„{r['trigger']}“ ({len(r['steps'])} Schritt{'e' if len(r['steps']) != 1 else ''})" for r in routines) + "."
    for r in routines:
        if difflib.SequenceMatcher(None, norm(r["trigger"]), norm(t)).ratio() >= 0.85:
            return " ".join(agent.ask_step(step) for step in r["steps"])
    # Smalltalk, Hilfe
    if re.fullmatch(r"(hallo|hi|hey|servus|moin|guten (morgen|tag|abend))( infiniti)?", t):
        return greeting() + random.choice(["! Was kann ich für dich tun?", "! Schön, dass du da bist. Was gibt's?"])
    if re.fullmatch(r"(danke|danke schön|dankeschön|vielen dank|super danke)( infiniti)?", t):
        return random.choice(["Gern!", "Immer gern.", "Kein Problem."])
    if re.fullmatch(r"egal|vergiss es|schon gut|nicht so wichtig|nichts|abbrechen|nein danke", t):
        return "Okay."
    if re.search(r"wie geht('?s| es) dir", t):
        return "Alles läuft, danke. Und wie geht es dir?"
    if re.fullmatch(r"(wer|was) bist du|stell dich vor", t):
        return "Ich bin Infiniti, dein KI-Assistent auf diesem PC. Sag „Was kannst du?“, dann erkläre ich dir mehr."
    if re.fullmatch(r"(was kannst du( alles)?|hilfe|was geht alles)", t):
        return HELP
    if not agent.has_expert() and re.search(r"\b(witz|bring mich zum lachen)\b", t) and len(t.split()) <= 8:
        return random.choice(JOKES)
    # Rückblick: Was habe ich heute gesagt? Welche Probleme gab es gestern?
    m = re.search(r"\bwas (?:habe?|haben)\b.*\b(gesagt|gefragt|befohlen|geredet|besprochen|gemacht)$|"
                  r"^(?:welche|was für|zeige?)\b.*\b(befehle|probleme|fehler)\b", re.sub(r" (heute|gestern|vorgestern)$", "", t))
    if m and agent.memory:
        back = 2 if "vorgestern" in t else 1 if "gestern" in t else 0
        d = date.today() - timedelta(days=back)
        problems = m[2] in ("probleme", "fehler")
        lines = agent.memory.day(d, None if problems else "Du")[:None if back else -1]      # heute ohne diese Frage selbst
        if problems:
            lines = [x for x in lines if " Problem: " in x or PROBLEM.search(x.split(": ", 1)[-1])]
        if m[2] == "befehle":
            lines = [x for x in lines if COMMAND_START.match(x.split(": ", 1)[-1].lower())]
        name = ("Heute", "Gestern", "Vorgestern")[back]
        what = "Eintrag" if not problems and len(lines) == 1 else "Einträge" if not problems else "Problem" + "e" * (len(lines) != 1)
        if not lines:
            return f"{name} habe ich dazu nichts aufgeschrieben."
        return (f"{name} {len(lines)} {what}: " + ("zuletzt " if len(lines) > 5 else "") + "; ".join(x[:110] for x in lines[-5:]) +
                f". Alles steht im Gedächtnis unter „Verlauf {d}“.")
    # Zufall, Rechnen, Countdown, Timer
    if re.search(r"\bwürfel", t) and not re.search(r"3d|modell|bau|erstell", t):
        return f"Ich würfle … eine {random.randint(1, 6)}!"
    if re.search(r"münze|kopf oder zahl", t):
        return f"Die Münze zeigt: {random.choice(['Kopf', 'Zahl'])}."
    m = re.search(r"zufallszahl(?: zwischen)? (-?\d+) und (-?\d+)", t)
    if m:
        lo, hi = sorted((int(m[1]), int(m[2])))
        return f"Deine Zufallszahl: {random.randint(lo, hi)}."
    for rule in (calculate, countdown):
        out = rule(t)
        if out:
            return out
    if re.search(r"erinner\w* mich|weck\w* mich|sag mir bescheid|\btimer\b|\bwecker\b|"
                 r"\bin [^,]*(?:minute|stunde)\w*\b.*(?:\bdenken|nicht vergessen|bescheid|erinner)", t):
        secs = parse_duration(t)
        if secs:
            raw = re.sub(r"\s+(zu )?(denken|erinnern)$", "", text.split(",")[0].strip().rstrip(".!?"))
            label = re.search(r"\ban (?:die |den |das |meine? )?(.+)$", raw, re.I) or re.search(r"\bdass (.+)$", raw, re.I)
            name = label[1] if label and not parse_duration(label[1].lower()) else ("Wecker" if "weck" in t else "Timer")
            return act.set_timer(secs, name[:1].upper() + name[1:])
    # 3D: einfache Modelle selbst bauen; freie, komplizierte Wünsche an die Experten-KI
    if is_3d_request(text) or (re.search(r"\b(bau|baue|erstelle|modellier)\w*\b", t) and
                               any(k in t for keys in TEMPLATES for k in keys)):
        scene = scene_from_text(text)
        simple = scene is not None and len(t.split()) <= 9
        if scene is not None and (simple or not agent.has_expert()):
            return act.create_3d(scene)
        if not agent.has_expert():
            names = ", ".join(n for n, _ in TEMPLATES.values())
            return ("Ohne Experten-KI baue ich einfache Modelle aus Vorlagen und Grundformen: " + names +
                    ", Würfel, Kugel, Zylinder, Kegel, Ring, Pyramide – auch mehrere, farbig und animiert "
                    "(dreht sich, hüpft, schwebt). Für freie Modelle verbinde Claude unter KI-Agenten.")
        return None
    names = install_names(t)
    if names:
        return " ".join(act.install_app(n) for n in names)
    # mehrere Befehle in einem Satz
    steps = split_steps(text)
    if len(steps) > 1 and not agent.has_expert() and COMMAND_START.match(steps[0].lower()):
        first = offline(steps[0], act, agent.memory)
        if first is None:
            return None
        return " ".join([first] + [agent.ask_step(s) for s in steps[1:]])
    # einfache Befehle sofort (kurze Sätze), Fehlschlag -> lieber das Sprachmodell fragen
    polite = len(steps) == 1 and not agent.has_expert() and plain(t)
    if polite:
        text = t = polite
    if len(steps) == 1 and (len(t.split()) <= 7 or re.match(r"(merk|speicher|notier)", t)):
        out = offline(re.sub(r"\bbitte\s+", "", text, flags=re.I), act, agent.memory)
        if out and not (agent.cloud() and out.startswith(("Ich habe keine", "Ich finde kein"))):
            return out
    return None


def local_answer(agent, model, text):
    """Lokales Modell mit Werkzeugen. Nach Aktionen antworten die Werkzeuge selbst (spart eine zweite Runde)."""
    from studio3d import scene_from_text
    mem = agent.memory.context(text) if agent.memory else ""
    system = LOCAL_SYSTEM.format(date=german_date(datetime.now()))
    msgs, n = list(EXAMPLES), len(agent.history)
    for q, a in agent.history[max(0, n - 2 - n % 4):]:       # in Viererschritten kürzen: sonst müsste er jedes Mal alles neu lesen
        msgs += [("user", q), ("assistant", a)]
    if mem:                                               # kurz halten: jede Zeile kostet hier Zeit
        msgs.append(("system", "Aus dem Gedächtnis, falls es zur Frage passt:\n" + "\n".join(mem.splitlines()[:4])))
    msgs.append(("user", text))
    raw = model.generate(model.prompt(system, msgs), on_text=lambda s: "<" in s or CLAIM.search(s) or agent.partial(s))
    calls, rest = parse_tool_calls(raw)
    if not calls:
        if CLAIM.search(rest):
            return NOT_DONE
        return rest or "Dazu fällt mir gerade nichts ein."
    replies = []
    for name, args in calls[:5]:
        if name == "create_3d":
            scene = scene_from_text(str(args.get("beschreibung", text)))
            replies.append(agent.act.create_3d(scene) if scene else
                           "Dieses Modell kann ich ohne Experten-KI noch nicht bauen.")
            continue
        if name == "remember":
            args = {"facts": [{"title": str(args.get("title", ""))[:60], "text": str(args.get("text", ""))[:500]}]}
        if name == "open_app" and re.match(r"https?://", str(args.get("name", ""))):
            name, args = "open_url", {"url": args["name"]}
        allowed = {n for n, _, _ in LOCAL_TOOLS} | {"open_url"}
        if name not in allowed:
            continue
        out, err = agent.exec_tool(name, args)
        replies.append(str(out) if not err else f"Das hat nicht geklappt ({out}).")
    return " ".join(replies) or rest or "Erledigt."


def needs_expert(text):
    """Aufgaben, für die ein kleines lokales Modell zu schwach ist."""
    from agent import route
    from studio3d import is_3d_request
    t = text.lower()
    return (is_3d_request(text) or route(text) in ("code", "research") or len(t.split()) > 25 or
            bool(re.search(r"erklär|warum|wieso|weshalb|schreib|verfass|übersetz|zusammenfass|analysier|vergleich|"
                           r"geschichte|gedicht|aufsatz|idee|plane|programmier|animation|animier", t)))


def _self_test():
    real, random.random = random.random, lambda: 0.05
    assert add_quip("Spotify wird geöffnet.") != "Spotify wird geöffnet."
    assert add_quip("Gemerkt: Oma ist gestorben.") == "Gemerkt: Oma ist gestorben."
    random.random = lambda: 0.5
    assert add_quip("Spotify wird geöffnet.") == "Spotify wird geöffnet."
    random.random = real
    assert parse_duration("erinnere mich in 20 minuten") == 1200
    assert parse_duration("in einer halben stunde") == 1800
    assert parse_duration("timer 1 stunde 30 minuten") == 5400
    assert calculate("was ist 12 mal 7") == "Das ergibt 84."
    assert calculate("wie viel ist 15 prozent von 80") == "Das ergibt 12."
    assert calculate("was ist die wurzel aus 81") == "Das ergibt 9."
    assert calculate("was ist ein schwarzes loch") is None
    assert calculate("was ist __import__('os')") is None
    assert split_steps("Öffne Spotify und mach lauter") == ["Öffne Spotify", "mach lauter"]
    assert split_steps("öffne Outlook und dann wie spät ist es") == ["öffne Outlook", "wie spät ist es"]
    assert install_names("installiere ollama") == ["ollama"] == install_names("mir ollama installieren")
    assert install_names("installiere mir vlc, discord und obs studio") == ["vlc", "discord", "obs studio"]
    assert install_names("lade mir bitte notepad++ runter und installiere es") == ["notepad++"]
    assert install_names("installiere spotify und öffne es danach") == [] == install_names("wie kann ich ollama installieren")
    assert full_sentences("Das geht. Morgen, z. B. am 3. Mai, ist") == "Das geht." and full_sentences("Hallo Welt.") == ""
    assert plain("mach doch mal für mich das programm spotify auf, ich will musik hören") == "öffne spotify"
    assert plain("vielleicht den taschenrechner für mich starten, ich muss was rechnen") == "öffne taschenrechner"
    assert plain("mach bitte mal word zu") == "schließe word" and plain("mach mir einen vorschlag") is None
    assert plain("wie kann ich das fenster in excel verschieben") is None
    assert CLAIM.search("Okay, ich werde Spotify starten.") and CLAIM.search("Timer gestellt.")
    assert not CLAIM.search("Soll ich dir helfen?") and not CLAIM.search("Viele Läden sind sonntags geschlossen, weil Ruhetag ist.")
    assert split_steps("Öffne Tom und Jerry") == ["Öffne Tom und Jerry"]
    assert countdown("wie viele tage bis weihnachten", date(2026, 12, 22)) == "Noch 3 Tage bis Weihnachten."
    assert easter(2027) == date(2027, 3, 28)
    calls, rest = parse_tool_calls('<tool_call>\n{"name": "open_app", "arguments": {"name": "Spotify"}}\n</tool_call>')
    assert calls == [("open_app", {"name": "Spotify"})] and rest == ""


if __name__ == "__main__":
    _self_test()
    print("brain.py: Selbsttest bestanden")
