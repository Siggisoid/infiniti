"""Kamera, Handtracking (MediaPipe), Maussteuerung und eigene Zeichen."""
import logging
import math
import queue
import threading
import time
import types
from collections import deque

import cv2
import numpy as np
from PySide6.QtCore import QThread, Signal
from PySide6.QtGui import QImage

from core import ASSETS, IS_WIN

TIP = (8, 12, 16, 20)
PIP = (6, 10, 14, 18)
PALM = (0, 5, 9, 13, 17)
CONNECTIONS = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (5, 9), (9, 10), (10, 11),
               (11, 12), (9, 13), (13, 14), (14, 15), (15, 16), (13, 17), (0, 17), (17, 18), (18, 19), (19, 20)]


# ---------- reine Rechenfunktionen (ohne Kamera testbar) ----------

def to_points(landmarks, aspect):
    """MediaPipe-Landmarks -> (21,3)-Array in gleichmäßigen Einheiten (x und z ans Seitenverhältnis angepasst)."""
    a = np.array([[p.x, p.y, p.z] for p in landmarks], dtype=np.float64)
    a[:, 0] *= aspect
    a[:, 2] *= aspect
    return a


def measure(a):
    """Fingerstreckung (>1.1 gestreckt, <0.9 gebeugt) und Pinch-Abstände relativ zur Handgröße."""
    def d(i, j):
        return float(np.linalg.norm(a[i] - a[j]))
    palm = max(d(0, 9), 1e-6)
    ext = [d(0, t) / max(d(0, p), 1e-6) for t, p in zip(TIP, PIP)]
    return {"ext": ext, "pinch": d(4, 8) / palm, "rpinch": d(4, 12) / palm, "dpinch": d(4, 16) / palm,
            "reach": d(8, 5) / palm}      # klickender Zeigefinger ragt heraus (echte Hände 0,63-0,75), in der Faust nicht (0,39-0,46)


def pose_of(m):
    ext = m["ext"]
    if all(e < 0.9 for e in ext):
        return "fist"
    if ext[0] > 1.1 and ext[1] > 1.1 and ext[2] < 0.9 and ext[3] < 0.9:
        return "two"
    return "open"


def features(a, handedness):
    """Lage-unabhängiger Merkmalsvektor (60 Werte) für eigene Zeichen; linke Hand wird gespiegelt."""
    f = a - a[0]
    if handedness == "Left":
        f[:, 0] *= -1
    f /= max(np.linalg.norm(f[9]), 1e-6)
    f[:, 2] *= 0.5
    return f[1:].ravel()


def map_to_screen(anchor, c):
    u = (anchor[0] - c["left"]) / max(c["right"] - c["left"], 1e-3)
    v = (anchor[1] - c["top"]) / max(c["bottom"] - c["top"], 1e-3)
    return min(max(u, 0.0), 1.0), min(max(v, 0.0), 1.0)


class GestureMatcher:
    """Nächster-Nachbar-Vergleich mit den aufgenommenen Beispielen jedes Zeichens."""

    def __init__(self, gestures, tolerance):
        self.gestures = [g for g in gestures if g.get("samples") and g.get("kind", "pose") == "pose"]
        self.tol = tolerance
        self.sets = [np.array(g["samples"], dtype=np.float64).reshape(-1, 20, 3) for g in self.gestures]

    def match(self, f):
        if not self.sets:
            return None, math.inf
        f = np.asarray(f).reshape(20, 3)
        dists = sorted((float(np.sqrt(((s - f) ** 2).sum(2).mean(1)).min()), i) for i, s in enumerate(self.sets))
        d0, best = dists[0]
        # nur eindeutige Treffer: nah genug und klar näher als das zweitbeste Zeichen
        if d0 < self.tol and (len(dists) == 1 or d0 < 0.75 * dists[1][0]):
            return best, d0
        return None, d0


class OneEuro:
    """One-Euro-Filter (Casiez 2012): ruhig bei langsamer, direkt bei schneller Bewegung."""

    def __init__(self, min_cutoff=1.0, beta=0.01, d_cutoff=1.0):
        self.mc, self.beta, self.dc = min_cutoff, beta, d_cutoff
        self.t = None

    @staticmethod
    def _alpha(cutoff, dt):
        return 1.0 / (1.0 + 1.0 / (2 * math.pi * cutoff * dt))

    def __call__(self, x, t):
        x = np.asarray(x, dtype=np.float64)
        if self.t is None:
            self.x, self.dx, self.t = x, np.zeros_like(x), t
            return x
        dt = max(t - self.t, 1e-3)
        self.t = t
        a_d = self._alpha(self.dc, dt)
        self.dx = a_d * (x - self.x) / dt + (1 - a_d) * self.dx
        a = self._alpha(self.mc + self.beta * float(np.linalg.norm(self.dx)), dt)
        self.x = a * x + (1 - a) * self.x
        return self.x

    def reset(self):
        self.t = None


def open_camera(index):
    backends = [cv2.CAP_DSHOW, cv2.CAP_MSMF] if IS_WIN else [cv2.CAP_ANY]
    for backend in backends:
        cap = cv2.VideoCapture(index, backend)
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter.fourcc(*"MJPG"))
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            for fps in (60, 30):                                   # die Kamera nimmt, was sie davon kann
                cap.set(cv2.CAP_PROP_FPS, fps)
                if cap.read()[0]:
                    return cap
        cap.release()
    return None


def resample(points, n=32):
    """Bewegungspfad auf n gleich verteilte Punkte bringen und normieren (Start=0, Größe=1)."""
    pts = np.asarray(points, dtype=np.float64)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    total = seg.sum()
    if total < 1e-6:
        return np.zeros((n, 2)), 0.0
    cum = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, total, n)
    out = np.stack([np.interp(t, cum, pts[:, 0]), np.interp(t, cum, pts[:, 1])], 1)
    out -= out[0]
    extent = float(np.ptp(pts, axis=0).max())
    return out / max(np.abs(out).max(), 1e-6), extent


class MotionMatcher:
    """Bewegungs-Gesten (z. B. Wischen, Kreis): Pfad der Handmitte + Handhaltung."""

    def __init__(self, gestures, tolerance):
        self.gestures = [g for g in gestures if g.get("kind") == "motion" and g.get("path")]
        self.tol = tolerance
        self.trail = deque(maxlen=90)
        self.cooldown = 0.0

    def push(self, now, anchor, feat):
        self.trail.append((now, anchor, feat))
        if not self.gestures or now < self.cooldown or len(self.trail) % 3:
            return None
        for g in self.gestures:
            pts = [a for t, a, _ in self.trail if t >= now - g["dur"]]
            if len(pts) < 8 or self.trail[0][0] > now - g["dur"] * 0.8:
                continue
            path, extent = resample(pts)
            if extent < 0.12:                       # zu kleine Bewegung: normales Zeigen
                continue
            if float(np.linalg.norm(path - np.array(g["path"]), axis=1).mean()) > 0.3:
                continue
            pose = np.array(g["pose"]).reshape(20, 3)
            if float(np.sqrt(((pose - np.asarray(feat).reshape(20, 3)) ** 2).sum(1).mean())) > self.tol * 1.8:
                continue
            self.cooldown, self.trail = now + 1.0, deque(maxlen=90)
            return g
        return None


def motion_template(samples):
    """Aus Aufnahme-Messungen [{"t","anchor","feat"}] eine Bewegungs-Geste machen (ruhige Ränder abschneiden)."""
    a = np.array([s["anchor"] for s in samples])
    moved = np.linalg.norm(a - a[0], axis=1) > 0.02
    back = np.linalg.norm(a - a[-1], axis=1) > 0.02
    i0 = int(np.argmax(moved)) if moved.any() else 0
    i1 = len(a) - int(np.argmax(back[::-1])) if back.any() else len(a)
    part = samples[max(0, i0 - 1):max(i1 + 1, i0 + 2)]
    path, extent = resample([s["anchor"] for s in part])
    mid = part[len(part) // 2]["feat"]
    return {"path": np.round(path, 4).tolist(), "pose": [round(v, 4) for v in mid],
            "dur": max(0.3, part[-1]["t"] - part[0]["t"]), "extent": extent}


def fake_result(hands):
    """Handdaten von außen (Handy) in die Form einer MediaPipe-Antwort bringen."""
    lm = [[types.SimpleNamespace(x=p[0], y=p[1], z=p[2]) for p in h["lm"]] for h in hands]
    hd = [[types.SimpleNamespace(category_name=h.get("hand", "Right"))] for h in hands]
    return types.SimpleNamespace(hand_landmarks=lm, handedness=hd)


class Mouse:
    """Maus über pynput. Bewegungen laufen geglättet mit 120 Hz, auch wenn die Kamera nur 30 Bilder liefert."""

    def __init__(self):
        from pynput.mouse import Button, Controller
        self.c, self.B = Controller(), Button
        self.left_down = False
        self.target = self.cur = None
        self.alive = True
        threading.Thread(target=self._loop, name="Zeiger", daemon=True).start()

    def move(self, p):
        self.target = np.array(p, dtype=np.float64)

    def reset(self):
        self.target = self.cur = None

    def _loop(self):
        last = None
        while self.alive:
            t = self.target
            if t is not None:
                self.cur = t.copy() if self.cur is None else self.cur + (t - self.cur) * 0.35
                ip = (int(round(self.cur[0])), int(round(self.cur[1])))
                if ip != last:
                    self.c.position = ip
                    last = ip
            time.sleep(1 / 120)

    def left(self, down):
        if down != self.left_down:
            if down and self.target is not None:      # vor dem Klick genau aufs Ziel
                self.cur = self.target.copy()
                self.c.position = (int(round(self.cur[0])), int(round(self.cur[1])))
            (self.c.press if down else self.c.release)(self.B.left)
            self.left_down = down

    def right_click(self):
        self.c.click(self.B.right)

    def double_click(self):
        self.c.click(self.B.left, 2)

    def scroll(self, steps):
        self.c.scroll(0, steps)


class FrameReader(threading.Thread):
    """Liest die Kamera in eigenem Thread; die Erkennung nimmt immer das neueste Bild (keine Verzögerung)."""

    def __init__(self, cap):
        super().__init__(name="Kamera", daemon=True)
        self.cap, self.alive, self.cond = cap, True, threading.Condition()
        self.frame, self.seq, self.fps, self.failed = None, 0, 0.0, False

    def run(self):
        fails, t_prev = 0, time.monotonic()
        while self.alive:
            ok, frame = self.cap.read()
            if not ok:
                fails += 1
                if fails > 60:
                    self.failed = True
                    break
                time.sleep(0.03)
                continue
            fails = 0
            now = time.monotonic()
            self.fps = 0.9 * self.fps + 0.1 / max(now - t_prev, 1e-3)
            t_prev = now
            with self.cond:
                self.frame, self.seq = frame, self.seq + 1
                self.cond.notify_all()

    def latest(self, seq, timeout=1.0):
        with self.cond:
            self.cond.wait_for(lambda: self.seq != seq or not self.alive, timeout)
            return self.seq, self.frame


# ---------- Arbeits-Thread ----------

class HandEngine(QThread):
    frame = Signal(QImage, dict)   # Vorschaubild + Infos fürs Kamerafenster
    sample = Signal(dict)          # Messwerte je Bild, nur in Modus "calib"/"record"
    gesture = Signal(dict)         # eigenes Zeichen wurde ausgelöst
    status = Signal(str, str)      # Text, Stufe (ok/warn/err)

    def __init__(self, cfg, screen, source="pc"):
        super().__init__()
        self.cfg, self.screen, self.source = cfg, screen, source   # screen = (x, y, b, h) in Maus-Koordinaten
        self.running = True
        self.mouse_enabled = cfg["mouse_on_start"]
        self.mode = "run"
        self.mouse = None
        self.typer = None              # Tisch-Tippen (typing.SurfaceTyper), wenn aktiv
        self.remote = queue.Queue(maxsize=2)
        self.reload()
        self._reset_state()

    def reload(self):
        c = self.cfg
        self.calib = dict(c["calib"])
        self.matcher = GestureMatcher(c["gestures"], c["gesture_tolerance"])
        self.motions = MotionMatcher(c["gestures"], c["gesture_tolerance"])
        self.filt = OneEuro(min_cutoff=c["smoothing"], beta=0.01)
        self.scroll_speed = c["scroll_speed"]
        self.hold = c["gesture_hold"]
        self.gain, self.bias = c.get("gain", 1.0), c.get("pinch_bias", 0.0)

    def stop(self):
        self.running = False
        self.wait(4000)
        if self.mouse:
            self.mouse.alive = False

    def _reset_state(self):
        self.pinch = {"left": False, "right": False, "dbl": False}
        self.count = {"left": 0, "right": 0, "dbl": 0}
        self.lock = None
        self.scroll_y = None
        self.scroll_acc = 0.0
        self.g_active = self.g_lost = None
        self.g_since, self.g_fired = 0.0, False

    def release_all(self):
        if self.mouse:
            self.mouse.left(False)
        self.pinch = {"left": False, "right": False, "dbl": False}
        self.count = {"left": 0, "right": 0, "dbl": 0}
        self.lock = None

    def feed_remote(self, hands, aspect, jpeg=None):
        """Vom Handy (anderer Thread): Handdaten in die Warteschlange; altes Bild verwerfen statt warten."""
        try:
            self.remote.put_nowait((hands, aspect, jpeg, time.monotonic()))
        except queue.Full:
            try:
                self.remote.get_nowait()
            except queue.Empty:
                pass
            self.remote.put_nowait((hands, aspect, jpeg, time.monotonic()))

    def run(self):
        try:
            try:
                self.mouse = Mouse()
            except Exception as e:
                logging.exception("pynput nicht verfügbar")
                self.status.emit(f"Maussteuerung nicht verfügbar: {e}", "err")
            self._run_remote() if self.source == "handy" else self._run()
        except Exception as e:
            logging.exception("Handsteuerung abgestürzt")
            self.status.emit(f"Kamera-Fehler: {e}", "err")
        finally:
            self.release_all()

    def _emit(self, rgb, info):
        h, w = rgb.shape[:2]
        pw = 480
        ph = int(h * pw / w)
        small = cv2.resize(rgb, (pw, ph), interpolation=cv2.INTER_AREA)
        self.frame.emit(QImage(small.data, pw, ph, 3 * pw, QImage.Format.Format_RGB888).copy(), info)

    def _run(self):
        import mediapipe as mp
        from mediapipe.tasks.python import BaseOptions, vision
        cap = open_camera(self.cfg["camera_index"])
        if cap is None:
            self.status.emit(f"Keine Kamera gefunden (Nr. {self.cfg['camera_index']}) – in Einstellungen prüfen", "err")
            return
        # Modell als Bytes laden: funktioniert auch mit Umlauten im Pfad
        conf = self.cfg.get("detect_conf", 0.6)
        opts = vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_buffer=(ASSETS / "hand_landmarker.task").read_bytes()),
            running_mode=vision.RunningMode.VIDEO, num_hands=2,
            min_hand_detection_confidence=conf, min_hand_presence_confidence=0.5, min_tracking_confidence=0.5)
        landmarker = vision.HandLandmarker.create_from_options(opts)
        reader = FrameReader(cap)
        reader.start()
        self.status.emit("Kamera aktiv", "ok")
        last_ts, seq, fps, t_prev = 0, 0, 0.0, time.monotonic()
        try:
            while self.running:
                seq, frame = reader.latest(seq)
                if reader.failed:
                    self.status.emit("Kamera liefert kein Bild (von anderer App belegt?)", "err")
                    break
                if frame is None:
                    continue
                frame = cv2.flip(frame, 1)                      # Spiegelbild wie ein Spiegel
                h, w = frame.shape[:2]
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                now = time.monotonic()
                last_ts = max(last_ts + 1, int(now * 1000))
                res = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), last_ts)
                info = self.process(res, w / h, now)
                fps = 0.9 * fps + 0.1 / max(now - t_prev, 1e-3)
                t_prev = now
                info["fps"], info["fps_cam"] = fps, reader.fps
                self._emit(rgb, info)
        finally:
            reader.alive = False
            landmarker.close()
            cap.release()

    def _run_remote(self):
        self.status.emit("Warte auf Handy-Kamera …", "ok")
        preview, fps, t_prev = None, 0.0, time.monotonic()
        while self.running:
            try:
                hands, aspect, jpeg, _ = self.remote.get(timeout=0.5)
            except queue.Empty:
                continue
            if jpeg:
                img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
                if img is not None:
                    preview = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            now = time.monotonic()
            info = self.process(fake_result(hands), aspect, now)
            fps = 0.9 * fps + 0.1 / max(now - t_prev, 1e-3)
            t_prev = now
            info["fps"] = info["fps_cam"] = fps
            if preview is None:
                preview = np.full((int(480 / max(aspect, 0.3)), 480, 3), 12, np.uint8)
            self._emit(preview, info)

    def control_index(self, res):
        want = self.cfg.get("hand", "Right")
        for i, h in enumerate(res.handedness or []):
            if h[0].category_name == want:
                return i
        return 0

    def process(self, res, aspect, now):
        """Ein Kamerabild auswerten; liefert Infos fürs Kamerafenster und steuert die Maus."""
        if self.typer is not None and self.mode == "run":
            self.release_all()
            return self.typer.process(res, aspect, now)
        if not res.hand_landmarks:
            self.release_all()
            self.filt.reset()
            if self.mouse:
                self.mouse.reset()
            self.scroll_y = None
            self.g_active = None
            return {"lm": None, "state": "Keine Hand", "progress": 0.0}
        k = self.control_index(res)
        lms = res.hand_landmarks[k]
        hand = res.handedness[k][0].category_name if res.handedness else "Right"
        a = to_points(lms, aspect)
        m = measure(a)
        anchor = (sum(lms[i].x for i in PALM) / 5, sum(lms[i].y for i in PALM) / 5)
        info = {"lm": [(p.x, p.y) for p in lms], "state": "", "progress": 0.0,
                "lm2": [[(p.x, p.y) for p in h] for i, h in enumerate(res.hand_landmarks) if i != k]}
        feat = features(a, hand)

        if self.mode != "run":
            self.release_all()
            self.sample.emit({"anchor": anchor, "pinch": m["pinch"], "rpinch": m["rpinch"], "feat": feat.tolist(),
                              "pose": pose_of(m), "t": now})
            info["state"] = "Kalibrierung" if self.mode == "calib" else "Aufnahme"
            return info

        # 1) eigene Zeichen haben Vorrang vor den eingebauten Gesten
        mg = self.motions.push(now, anchor, feat)
        if mg is not None:
            self.release_all()
            self.gesture.emit(mg)
            info["state"] = f"Bewegung: {mg['name']}"
            return info
        matcher = self.matcher                  # lokale Kopie: reload() kann parallel tauschen
        gi, _ = matcher.match(feat)
        if gi is not None:
            self.release_all()
            if gi != self.g_active:
                self.g_active, self.g_since, self.g_fired = gi, now, False
            self.g_lost = None
            g = matcher.gestures[gi]
            info["state"] = f"Zeichen: {g['name']}"
            info["progress"] = min((now - self.g_since) / self.hold, 1.0)
            if info["progress"] >= 1.0 and not self.g_fired:
                self.g_fired = True
                self.gesture.emit(g)
            return info
        if self.g_active is not None:          # kurzes Flackern nicht als neues Zeichen werten
            if self.g_lost is None:
                self.g_lost = now
            elif now - self.g_lost > 0.3:
                self.g_active = None

        if not self.mouse_enabled or not self.mouse:
            self.release_all()
            info["state"] = "Maussteuerung aus"
            return info

        # 2) eingebaute Gesten
        pose = pose_of(m)
        u, v = map_to_screen(anchor, self.calib)
        u = min(max(0.5 + (u - 0.5) * self.gain, 0.0), 1.0)      # Geschwindigkeit: Bereich um die Mitte skalieren
        v = min(max(0.5 + (v - 0.5) * self.gain, 0.0), 1.0)
        sx, sy, sw, sh = self.screen
        pos = self.filt(np.array([sx + u * (sw - 1), sy + v * (sh - 1)]), now)
        c, b = self.calib, self.bias
        held = self.pinch["left"]
        clicking = m["reach"] > (0.44 if held else 0.52) and m["pinch"] < c["pinch_off" if held else "pinch_on"] + b
        if pose == "fist" and not clicking:
            self.release_all()
            self.scroll_y = None
            info["state"] = "Pause (Faust)"
            return info
        if pose == "two":
            self.release_all()
            if self.scroll_y is not None:
                span = max(self.calib["bottom"] - self.calib["top"], 0.05)
                self.scroll_acc += (self.scroll_y - anchor[1]) / span * self.scroll_speed
                steps = int(self.scroll_acc)
                if steps:
                    self.mouse.scroll(steps)
                    self.scroll_acc -= steps
            self.scroll_y = anchor[1]
            info["state"] = "Scrollen"
            return info
        self.scroll_y, self.scroll_acc = None, 0.0

        left = self._hyst("left", m["pinch"], c["pinch_on"] + b, c["pinch_off"] + b,
                          m["reach"] > 0.52)
        right = not left and self._hyst("right", m["rpinch"], c["rpinch_on"] + b, c["rpinch_off"] + b,
                                        m["ext"][0] > 1.0 and (m["ext"][2] > 0.9 or m["ext"][3] > 0.9))
        dbl = not left and not right and self._hyst("dbl", m["dpinch"], c["rpinch_on"] + b, c["rpinch_off"] + b,
                                                    m["ext"][0] > 1.0 and m["ext"][1] > 1.0)
        # Klick-Stabilisierung: kurz nach Drücken/Loslassen bleibt der Zeiger stehen (Doppelklick klappt)
        if self.lock is not None:
            lp, until = self.lock
            if now < until and float(np.hypot(*(pos - lp))) < 0.025 * sw:
                pos = lp
            else:
                self.lock = None
        self.mouse.move(pos)
        if left != self.mouse.left_down:
            self.mouse.left(left)
            self.lock = (pos.copy(), now + 0.35)
        if right and not self.pinch.get("right_fired"):
            self.mouse.right_click()
            self.lock = (pos.copy(), now + 0.35)
        self.pinch["right_fired"] = right
        if dbl and not self.pinch.get("dbl_fired"):
            self.mouse.double_click()
            self.lock = (pos.copy(), now + 0.35)
        self.pinch["dbl_fired"] = dbl
        info["state"] = ("Klick / Ziehen" if left else "Rechtsklick" if right else "Doppelklick" if dbl
                         else "Zeigen")
        return info

    def _hyst(self, key, value, on, off, allowed):
        if self.pinch[key]:
            state = value < off
        else:
            self.count[key] = self.count[key] + 1 if (value < on and allowed) else 0
            state = self.count[key] >= 2       # 2 Bilder in Folge: kein Fehlklick durch Ausreißer
        self.pinch[key] = state
        return state
