"""Einstellungen, Pfade, Logging und Farben – von allen Modulen gemeinsam genutzt."""
import copy
import json
import logging
import logging.handlers
import os
import secrets
import sys
from datetime import datetime
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
ASSETS = APP_DIR / "assets"
IS_WIN = sys.platform == "win32"

if IS_WIN:
    DATA_DIR = Path(os.environ.get("APPDATA", Path.home())) / "Infiniti"
else:
    DATA_DIR = Path.home() / ".config" / "infiniti"
DATA_DIR.mkdir(parents=True, exist_ok=True)
SETTINGS_FILE = DATA_DIR / "settings.json"
LOG_FILE = DATA_DIR / "infiniti.log"

# Farben (Soft UI): helle Fläche, Koralle als Akzent. Textfarben haben mind. 4,5:1 Kontrast auf BG.
BG = "#e6e9ef"
SHADOW = "#c3c8d2"         # dunkle Seite der weichen Schatten
ACCENT = "#e85d4a"         # Koralle für Flächen, Linien, Symbole
ACCENT_TEXT = "#b83a28"    # dunklere Koralle für Schrift
TEXT = "#2d3340"
MUTED = "#5b6272"
OK = "#0d6e45"
WARN = "#9a5600"
ERR = "#c0302a"

MODELS = {
    "claude-opus-5-6": "Claude Opus 5.6 (empfohlen, sehr stark)",
    "claude-sonnet-5-6": "Claude Sonnet 5.6 (schnell, günstiger)",
    "claude-haiku-5-5": "Claude Haiku 5.5 (am schnellsten, am günstigsten)",
    "claude-fable-5-2": "Claude Fable 5.2 (am stärksten, teurer)",
}
OWN_VOICES = {  # Infinitis eigene Stimmen: (natürliche Grundstimme, Tempo %, Tonhöhe Hz, Stimmraum: <1 = größer/wärmer)
    "infiniti": ("en-US-BrianMultilingualNeural", 9, 14, 0.93),
    "infiniti-tief": ("en-US-BrianMultilingualNeural", 5, 4, 0.88),
    "infiniti-hell": ("en-US-EmmaMultilingualNeural", 6, -14, 1.05),
}
VOICES = {
    "infiniti": "Infiniti (eigene Stimme)",
    "infiniti-tief": "Infiniti tief (eigene Stimme)",
    "infiniti-hell": "Infiniti hell (eigene Stimme)",
    # die „Multilingual“-Stimmen klingen am menschlichsten (Gesprächston) und sprechen Deutsch
    "en-US-BrianMultilingualNeural": "Brian (männlich, locker, sehr menschlich)",
    "en-US-AvaMultilingualNeural": "Ava (weiblich, ausdrucksstark, sehr menschlich)",
    "en-US-EmmaMultilingualNeural": "Emma (weiblich, fröhlich, sehr menschlich)",
    "de-DE-ChristophNeural": "Christoph (männlich, klassisch)",
    "de-DE-TanjaNeural": "Tanja (weiblich, klassisch)",
    "de-AT-JonasNeural": "Jonas (österreichisch)",
    "de-CH-JanNeural": "Jan (schweizerisch)",
}

DEFAULTS = {
    "api_key": "",
    "model": "claude-opus-5-6",
    "settings_version": 4,
    "voice": "infiniti-tief",
    "speak_replies": True,
    "mic_on_start": True,
    "camera_on_start": True,
    "mouse_on_start": True,
    "camera_index": 0,
    "smoothing": 1.0,        # One-Euro min_cutoff: kleiner = ruhiger, größer = direkter
    "scroll_speed": 30,      # Mausrad-Rasten pro ganzer Handbewegung
    "gesture_tolerance": 0.22,
    "gesture_hold": 0.5,     # Sekunden, die ein eigenes Zeichen gehalten werden muss
    # Kalibrierung: Bereich im Kamerabild (0..1), der den ganzen Bildschirm abdeckt
    "calib": {"left": 0.2, "right": 0.8, "top": 0.15, "bottom": 0.65,
              "pinch_on": 0.30, "pinch_off": 0.42,
              "rpinch_on": 0.30, "rpinch_off": 0.42, "done": False},
    "camera_window": None,   # [x, y, w, h]
    "camera_on_top": True,
    "camera_source": "pc",   # "pc" = Webcam dieses Geräts, "handy" = Kamera eines verbundenen Handys
    "gain": 1.0,             # Zeiger-Geschwindigkeit: >1 = kleiner Handweg reicht für den ganzen Bildschirm
    "detect_conf": 0.6,      # Mindest-Sicherheit der Handerkennung
    "pinch_bias": 0.0,       # Klick-Empfindlichkeit: + = löst leichter aus
    # Gesten-Profile: {"Name": [{"name", "action", "value", "kind": "pose"|"motion", "samples"/"path"}]}
    "profiles": {"Standard": []},
    "profile": "Standard",
    # weitere KI-Verbindungen (Claude nutzt api_key/model oben): {"name", "type", "url", "model", "key"}
    "ai_connections": [],
    "ai_roles": {"chat": "Claude", "research": "Claude", "code": "Claude", "pc": "Claude"},
    "context_check": True,   # bei Spielen/Anrufen erst fragen
    "context_allow": [],     # Programme, bei denen die Handsteuerung ohne Nachfrage läuft
    "premium": None,         # {"id", "until"} nach Freischaltung per Code
    "premium_lock": 0,       # Sperre nach zu vielen falschen Codes (Unix-Zeit)
    "premium_fails": 0,
    "remote_token": "",      # geheimer Schlüssel für die Handy-Verbindung
    "gpu": True,             # Hardwarebeschleunigung für 3D-Ansichten
    "routines": [],          # gelernte Routinen: {"trigger": "Guten Morgen", "steps": ["Öffne Outlook", …]}
    "expert_auto": True,     # schwierige Aufgaben automatisch an die stärkste verbundene KI
    "expert": "Claude",      # welche Verbindung als Experte gilt
}


def load_settings():
    cfg = copy.deepcopy(DEFAULTS)
    try:
        data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        cfg.update({k: v for k, v in data.items() if k in DEFAULTS})
        cfg["calib"] = {**DEFAULTS["calib"], **data.get("calib", {})}
        if cfg["voice"] not in VOICES or (data.get("settings_version", 0) < 3 and
                                          cfg["voice"] in ("de-DE-ChristophNeural", "infiniti")):
            cfg["voice"] = DEFAULTS["voice"]                       # alte Standardstimmen -> Infiniti tief
        if data.get("settings_version", 0) < 4 or cfg["model"] not in MODELS:
            cfg["model"] = DEFAULTS["model"]
        cfg["settings_version"] = DEFAULTS["settings_version"]
        if "gestures" in data and "profiles" not in data:      # Version 1: Zeichen ins Standard-Profil
            cfg["profiles"] = {"Standard": data["gestures"]}
    except FileNotFoundError:
        pass
    except Exception:
        logging.exception("Einstellungen beschädigt – nutze Standardwerte")
        SETTINGS_FILE.replace(SETTINGS_FILE.with_suffix(".kaputt.json"))
    if not cfg["api_key"]:
        cfg["api_key"] = os.environ.get("ANTHROPIC_API_KEY", "")
    if not cfg["remote_token"]:
        cfg["remote_token"] = secrets.token_urlsafe(18)
    if cfg["profile"] not in cfg["profiles"]:
        cfg["profile"] = next(iter(cfg["profiles"]), "Standard")
    # "gestures" ist dieselbe Liste wie das aktive Profil (wird nicht doppelt gespeichert)
    cfg["gestures"] = cfg["profiles"].setdefault(cfg["profile"], [])
    return cfg


def set_profile(cfg, name):
    cfg["profile"] = name
    cfg["gestures"] = cfg["profiles"].setdefault(name, [])


def save_settings(cfg):
    # erst in Temp-Datei schreiben, dann ersetzen: kein halber Stand bei Absturz
    tmp = SETTINGS_FILE.with_suffix(".tmp")
    data = {k: v for k, v in cfg.items() if k != "gestures"}
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, SETTINGS_FILE)


def setup_logging():
    handler = logging.handlers.RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=2, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, handlers=[handler, logging.StreamHandler()],
                        format="%(asctime)s %(levelname)s %(threadName)s: %(message)s")


TAGE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August",
          "September", "Oktober", "November", "Dezember"]


def german_date(dt=None):
    dt = dt or datetime.now()
    return f"{TAGE[dt.weekday()]}, {dt.day}. {MONATE[dt.month - 1]} {dt.year}"
