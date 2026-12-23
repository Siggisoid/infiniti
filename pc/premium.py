"""Premium-Freischaltung per Zahlencode. In der App liegen nur gesalzene, langsame Hashes (PBKDF2) – nie die Codes.
shortcut: Sperren wirkt erst mit der nächsten App-Version (codes.json); für Sofort-Sperren braucht es einen Server."""
import hashlib
import hmac
import json
import time
from datetime import date

from core import ASSETS

CODES_FILE = ASSETS / "codes.json"
ROUNDS = 300_000
PRO_FEATURES = ["Mehrere Gesten-Profile", "Bewegungs-Gesten (Wischen, Kreise …)", "Handy als Kamera",
                "Tisch-Tippen (Beta)", "Mehrere KI-Verbindungen und Rollen"]


def digits(code):
    return "".join(ch for ch in str(code) if ch.isdigit())


def code_hash(code, salt_hex):
    return hashlib.pbkdf2_hmac("sha256", digits(code).encode(), bytes.fromhex(salt_hex), ROUNDS).hex()


def load_codes(path=CODES_FILE):
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("codes", [])
    except (OSError, ValueError):
        return []


def valid(entry, today=None):
    today = today or date.today().isoformat()
    return entry.get("active", True) and (not entry.get("until") or entry["until"] >= today)


def check(code, path=CODES_FILE):
    """Gültiger Code -> {"id", "until"}, sonst None. Langsam mit Absicht (erschwert Durchprobieren)."""
    code = digits(code)
    if len(code) < 8:
        return None
    for e in load_codes(path):
        if hmac.compare_digest(code_hash(code, e["salt"]), e["hash"]):
            return {"id": e["id"], "until": e.get("until")} if valid(e) else None
    return None


def is_premium(cfg, path=CODES_FILE):
    """Freischaltung gilt, solange der Code noch aktiv und nicht abgelaufen ist (auch nach Neustart)."""
    p = cfg.get("premium")
    if not p:
        return False
    entry = next((e for e in load_codes(path) if e["id"] == p.get("id")), None)
    return bool(entry and valid(entry))


def try_unlock(cfg, code, path=CODES_FILE):
    """(ok, Meldung). Nach 5 Fehlversuchen 60 s Sperre."""
    now = time.time()
    if cfg.get("premium_lock", 0) > now:
        return False, f"Zu viele Versuche. Bitte {int(cfg['premium_lock'] - now) + 1} s warten."
    hit = check(code, path)
    if hit:
        cfg["premium"], cfg["premium_fails"] = hit, 0
        until = f" bis {hit['until']}" if hit.get("until") else " dauerhaft"
        return True, f"Premium ist freigeschaltet{until}."
    cfg["premium_fails"] = cfg.get("premium_fails", 0) + 1
    if cfg["premium_fails"] >= 5:
        cfg["premium_lock"], cfg["premium_fails"] = now + 60, 0
    return False, "Dieser Code ist ungültig oder abgelaufen."
