"""Tisch-Tippen (Beta): beide Hände liegen auf einer glatten Fläche, Infiniti erkennt Tipp-Bewegungen der Finger,
ordnet sie Tasten zu (QWERTZ, Zehnfingersystem) und lässt den verrauschten Text von der KI glätten.
shortcut: Fläche wird aus Handhaltung + Ruhe geschätzt (keine Tiefenkamera), Genauigkeit begrenzt; für mehr: Tiefenkamera."""
import threading
from collections import deque

import numpy as np

from hands import to_points

ROWS = ["qwertzuiop", "asdfghjklö", "yxcvbnm,.-"]
# Fingerspitze -> Spalte in der Grundreihe (Zehnfingersystem); Zeigefinger erreichen zusätzlich die Mitte
HOME = {("Left", 20): 0, ("Left", 16): 1, ("Left", 12): 2, ("Left", 8): 3,
        ("Right", 8): 6, ("Right", 12): 7, ("Right", 16): 8, ("Right", 20): 9}
INNER = {("Left", 8): 4, ("Right", 8): 5}
MCP = {8: 5, 12: 9, 16: 13, 20: 17, 4: 2}
TIP_SPEED = 2.2        # Handgrößen pro Sekunde abwärts = Anschlag
STILL = 0.6            # Hand darf sich dabei kaum bewegen (Handgrößen/s)


class SurfaceTyper:
    def __init__(self, on_text, decode=None):
        self.on_text, self.decode = on_text, decode      # decode(roh) -> Text (KI), sonst Rohtext
        self.home, self.row_sign = None, 1.0
        self.phase, self.calib = "wait", []
        self.prev, self.last_tap, self.rest = {}, {}, {}
        self.raw, self.last_key_t, self.shown = "", 0.0, ""
        self.still_since, self.anchor_prev = None, {}
        self.history = deque(maxlen=6)

    # --- Messung je Bild ---
    def _hands(self, res, aspect):
        out = {}
        for lms, hd in zip(res.hand_landmarks, res.handedness):
            a = to_points(lms, aspect)
            palm = max(float(np.linalg.norm(a[0] - a[9])), 1e-6)
            rel = {tip: (a[tip, :2] - a[MCP[tip], :2]) / palm for tip in (4, 8, 12, 16, 20)}
            out[hd[0].category_name] = {"a": a, "palm": palm, "rel": rel, "anchor": a[[0, 5, 9, 13, 17], :2].mean(0)}
        return out

    @staticmethod
    def on_surface(h):
        """Hand liegt wie auf einer Tastatur: Fingerspitzen zeigen nach unten (unter die Knöchel)."""
        return sum(h["rel"][t][1] > -0.05 for t in (8, 12, 16, 20)) >= 3

    def process(self, res, aspect, now):
        info = {"lm": None, "state": "", "progress": 0.0, "lm2": []}
        if res.hand_landmarks:
            info["lm"] = [(p.x, p.y) for p in res.hand_landmarks[0]]
            info["lm2"] = [[(p.x, p.y) for p in h] for h in res.hand_landmarks[1:]]
        hands = self._hands(res, aspect) if res.hand_landmarks else {}
        if set(hands) != {"Left", "Right"}:
            self.still_since = None
            info["state"] = "Tippen: beide Hände ins Bild"
            return self._flush(now, info)
        if not all(self.on_surface(h) for h in hands.values()):
            self.still_since = None
            info["state"] = "Tippen: Hände flach auf den Tisch"
            return self._flush(now, info)
        moving = {k: float(np.linalg.norm(h["anchor"] - self.anchor_prev.get(k, h["anchor"]))) for k, h in hands.items()}
        self.anchor_prev = {k: h["anchor"] for k, h in hands.items()}
        if self.phase in ("wait", "home", "reach"):
            return self._calibrate(hands, now, info)
        for side, h in hands.items():
            for tip in (4, 8, 12, 16, 20):
                key = self._tap(side, tip, h, now, moving[side] / max(h["palm"], 1e-6))
                if key:
                    self._key(key, now)
        info["state"] = "Tippen aktiv"
        return self._flush(now, info)

    def _calibrate(self, hands, now, info):
        if self.still_since is None:
            self.still_since, self.calib = now, []
        if now - self.still_since < 0.6:
            info["state"] = "Tisch erkannt – Hände ruhig halten"
            return info
        if self.phase == "wait":
            self.phase = "home"
        self.calib.append({(s, t): h["rel"][t].copy() for s, h in hands.items() for t in (8, 12, 16, 20)})
        info["progress"] = len(self.calib) / 25
        if self.phase == "home":
            info["state"] = "Grundstellung ASDF JKLÖ halten"
            if len(self.calib) >= 25:
                self.home = {k: np.mean([c[k] for c in self.calib], 0) for k in self.calib[0]}
                self.phase, self.calib, self.still_since = "reach", [], now - 0.6
        else:
            info["state"] = "Zeigefinger nach vorn zur oberen Reihe (R, U)"
            if len(self.calib) >= 25:
                dy = np.mean([c[(s, 8)][1] - self.home[(s, 8)][1] for c in self.calib for s in ("Left", "Right")])
                self.row_sign = -1.0 if dy < 0 else 1.0       # Kamerawinkel: wohin bewegt sich "nach vorn"?
                self.phase = "ready"
        return info

    def _tap(self, side, tip, h, now, hand_speed):
        y = float(h["rel"][tip][1])
        prev = self.prev.get((side, tip))
        if prev is None:
            self.prev[(side, tip)] = (y, now, 0.0)
            return None
        v = (y - prev[0]) / max(now - prev[1], 1e-3)
        self.prev[(side, tip)] = (y, now, v)
        if abs(v) < TIP_SPEED * 0.3 and prev[2] <= TIP_SPEED:     # Finger ruht: hier „zielt“ er hin
            self.rest[(side, tip)] = np.array(h["rel"][tip], dtype=float)
        # Anschlag = schnelle Abwärtsbewegung, die abrupt stoppt; Hand selbst ruhig
        if prev[2] > TIP_SPEED and v < TIP_SPEED * 0.3 and hand_speed < STILL \
                and now - self.last_tap.get((side, tip), 0) > 0.15:
            self.last_tap[(side, tip)] = now
            return self.key_for(side, tip, self.rest.get((side, tip), h["rel"][tip]))
        return None

    def key_for(self, side, tip, rel):
        if tip == 4:
            return " "
        home = self.home[(side, tip)]
        dy = (rel[1] - home[1]) * self.row_sign
        row = 0 if dy < -0.2 else 2 if dy > 0.2 else 1
        col = HOME[(side, tip)]
        inward = (rel[0] - home[0]) * (1 if side == "Left" else -1)
        if (side, tip) in INNER and inward > 0.25:
            col = INNER[(side, tip)]
        if side == "Right" and tip == 20 and -inward > 0.3:
            return "\b"
        return ROWS[row][col]

    def _key(self, key, now):
        self.last_key_t = now
        self.raw = self.raw[:-1] if key == "\b" else self.raw + key

    def _flush(self, now, info):
        """Nach 1,2 s Pause: Rohtext glätten und ins aktive Textfeld schreiben."""
        if self.raw.strip() and now - self.last_key_t > 1.2:
            raw, self.raw = self.raw, ""
            threading.Thread(target=self._commit, args=(raw,), daemon=True).start()
        info["banner"] = f"⌨ {self.raw}▏" if self.raw else (f"✓ {self.shown}" if self.shown else "")
        return info

    def _commit(self, raw):
        text = raw.strip()
        if self.decode:
            try:
                text = self.decode(raw.strip(), " ".join(self.history)) or text
            except Exception:
                pass
        self.history.append(text)
        self.shown = text
        self.on_text(text + " ")
