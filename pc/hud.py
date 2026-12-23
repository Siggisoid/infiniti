"""Gezeichnete Bausteine im Soft-UI-Stil: weiche Karten, Reiter-Chips, 3D-Kugel, Befehlsleiste, Kamera, Kalibrierung."""
import math
import os
import time

import cv2
import numpy as np
from PySide6.QtCore import QByteArray, QPointF, QRectF, QSize, Qt, QTimer, Signal
from PySide6.QtGui import (QBrush, QColor, QConicalGradient, QFont, QFontMetrics, QImage, QLinearGradient, QPainter,
                           QPainterPath, QPen, QRadialGradient)
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QAbstractButton, QHBoxLayout, QLineEdit, QVBoxLayout, QWidget

from core import ACCENT, ACCENT_TEXT, BG, ERR, MUTED, OK, SHADOW, TEXT, WARN
from hands import CONNECTIONS

HEAD_FONTS = ["Nunito", "Segoe UI", "DejaVu Sans", "Arial"]
PAD = 12          # Rand um jede Karte, in dem ihr weicher Schatten liegt
# GPU-Zeichnen (OpenGL) für animierte Flächen; abschaltbar über Einstellungen oder INFINITI_GPU=0


def _gl_ok():
    """Kann diese Grafikkarte/dieser Treiber OpenGL? Sonst automatisch normal zeichnen (kein schwarzes Bild)."""
    try:
        from PySide6.QtGui import QOffscreenSurface, QOpenGLContext
        ctx, surface = QOpenGLContext(), QOffscreenSurface()
        surface.create()
        ok = ctx.create() and ctx.makeCurrent(surface)
        if ok:
            ctx.doneCurrent()
        return bool(ok)
    except Exception:
        return False


GPU = os.environ.get("INFINITI_GPU", "1") == "1" and os.environ.get("QT_QPA_PLATFORM") != "offscreen" and _gl_ok()
if GPU:
    from PySide6.QtOpenGLWidgets import QOpenGLWidget as _CanvasBase
else:
    _CanvasBase = QWidget


class Canvas(_CanvasBase):
    """Animierte Zeichenfläche (60 fps). Unterklassen implementieren render(p). Schnelles Wischen -> swipe(±1)."""
    swipe = Signal(int)

    def __init__(self, fps=60):
        super().__init__()
        self._timer = QTimer(self)
        self._timer.setTimerType(Qt.TimerType.PreciseTimer)
        self._timer.timeout.connect(self.update)
        self._interval = int(1000 / fps)
        self._flick = None
        self.frame_ms = 0.0

    def showEvent(self, e):
        self._timer.start(self._interval)
        super().showEvent(e)

    def hideEvent(self, e):
        self._timer.stop()              # unsichtbar = keine Rechenzeit
        super().hideEvent(e)

    def _draw(self):
        t = time.perf_counter()
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        p.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
        self.render(p)
        p.end()
        self.frame_ms = 0.9 * self.frame_ms + 0.1 * (time.perf_counter() - t) * 1000

    def paintGL(self):
        self._draw()

    def paintEvent(self, e):
        if GPU:
            super().paintEvent(e)
        else:
            self._draw()

    def render(self, p):
        raise NotImplementedError

    # Wisch-Erkennung: schnelle, waagerechte Bewegung über mindestens 25 % der Breite
    def flick_start(self, e):
        self._flick = (e.position(), time.monotonic())

    def flick_end(self, e):
        if not self._flick:
            return False
        start, t0 = self._flick
        self._flick = None
        d = e.position() - start
        if time.monotonic() - t0 < 0.45 and abs(d.x()) > self.width() * 0.25 and abs(d.x()) > 2 * abs(d.y()):
            self.swipe.emit(-1 if d.x() < 0 else 1)
            return True
        return False

    def wheel_swipe(self, e):
        """Waagerechtes Scrollen (Touchpad-Wischen) als Wischgeste; liefert True wenn verbraucht."""
        dx = e.angleDelta().x()
        if abs(dx) > abs(e.angleDelta().y()) and abs(dx) >= 60:
            now = time.monotonic()
            if now - getattr(self, "_last_wheel_swipe", 0) > 0.6:
                self._last_wheel_swipe = now
                self.swipe.emit(-1 if dx < 0 else 1)
            return True
        return False


def show_array(p, a, dpr):
    """Zeigt ein Bild deckungsgleich mit der Zeichenfläche: (H, W, 4) vormultipliziertes BGRA oder (H, W) Schwarz-Deckkraft."""
    h, w = a.shape[:2]
    img = QImage(a.data, w, h, a.strides[0], QImage.Format.Format_Alpha8 if a.ndim == 2 else
                 QImage.Format.Format_ARGB32_Premultiplied)
    img.setDevicePixelRatio(dpr)
    p.drawImage(QPointF(0, 0), img)


def draw_dots(p, w, h, layers):
    """Tausende weiche schwarze Punkte als ein Bild. QPainter rechnet im Grafikmodus jeden Punkt einzeln (9000 Punkte: 80 ms).
    layers: (xy, Radius, Deckkraft 0..255, freier Rand in Pixeln) – Radius und Deckkraft je Punkt oder für alle."""
    dpr = p.device().devicePixelRatioF()
    W, H = int(w * dpr) // 4 * 4, int(h * dpr)                 # QImage braucht Zeilen in Viererschritten
    out = np.zeros(W * H, np.uint8)
    for xy, r, alpha, gap in layers:
        r = np.broadcast_to(np.asarray(r, np.float32) * dpr, len(xy))
        alpha = np.broadcast_to(np.asarray(alpha, np.float32), len(xy))
        n = int(2 * (r.max(initial=0) + gap * dpr) + 3)
        x, y = xy[:, 0].astype(np.float32) * dpr, xy[:, 1].astype(np.float32) * dpr
        on = (x > n) & (x < W - n) & (y > n) & (y < H - n)
        if not on.any():
            continue
        x, y, r, alpha = x[on], y[on], r[on, None, None], alpha[on, None, None]
        g = np.arange(n) - n // 2
        px, py = (x.astype(np.int32)[:, None] + g).astype(np.int32), (y.astype(np.int32)[:, None] + g).astype(np.int32)
        dx, dy = (px + 0.5 - x[:, None]).astype(np.float32), (py + 0.5 - y[:, None]).astype(np.float32)
        d = np.sqrt((dx * dx)[:, None, :] + (dy * dy)[:, :, None])
        at = (py * W)[:, :, None] + px[:, None, :]
        if gap:
            out[at[d < r + gap * dpr]] = 0
        level = (np.clip(r + 0.5 - d, 0, 1) * alpha).astype(np.uint8)
        hit = level > 0
        at, level = at[hit], level[hit]
        level = np.maximum(level, out[at])
        order = np.argsort(level, kind="stable")               # der kräftigste Wert wird zuletzt geschrieben und bleibt
        out[at[order]] = level[order]
    show_array(p, out.reshape(H, W), dpr)


def col(hex_or_qc, alpha=255):
    c = QColor(hex_or_qc)
    c.setAlpha(int(max(0, min(255, alpha))))
    return c


def head_font(size, bold=False):
    """bold: False/True oder eine Stärke wie 600/800."""
    f = QFont()
    f.setFamilies(HEAD_FONTS)
    f.setPixelSize(max(1, int(size)))
    w = 700 if bold is True else (bold or 400)
    f.setWeight(QFont.Weight(w))
    return f


# ---------- Weiche Schatten (Neumorphismus) ----------
# Schatten werden einmal pro Größe gerendert (OpenCV-Weichzeichner) und danach nur noch als Bild gezeichnet.

_soft_cache = {}
_SHADOW_RGB = QColor(SHADOW).getRgb()[:3]


def _mask(W, H, rect, radius):
    img = QImage(W, H, QImage.Format.Format_Grayscale8)
    img.fill(0)
    q = QPainter(img)
    q.setRenderHint(QPainter.RenderHint.Antialiasing)
    q.setPen(Qt.PenStyle.NoPen)
    q.setBrush(QColor(255, 255, 255))
    q.drawRoundedRect(rect, radius, radius)
    q.end()
    a = np.frombuffer(img.constBits(), np.uint8, count=img.bytesPerLine() * H).reshape(H, img.bytesPerLine())
    return a[:, :W].astype(np.float32) / 255.0


def _blur(a, sigma):
    return cv2.GaussianBlur(a, (0, 0), sigma) if sigma > 0.3 else a


def _compose(layers, W, H, dpr):
    """Ebenen (Deckkraft 0..1, RGB) übereinander -> vormultipliziertes QImage."""
    out = np.zeros((H, W, 4), np.float32)
    for a, (r, g, b) in layers:
        inv = 1.0 - a
        for ch, v in ((0, b), (1, g), (2, r), (3, 255)):
            out[..., ch] = v * a + out[..., ch] * inv
    buf = np.ascontiguousarray(np.clip(out, 0, 255).astype(np.uint8))
    img = QImage(buf.data, W, H, W * 4, QImage.Format.Format_ARGB32_Premultiplied).copy()
    img.setDevicePixelRatio(dpr)
    return img


def _raised(w, h, radius, depth, drop, dpr):
    d, s = 6 * depth * dpr, 7 * depth * dpr
    m = int(math.ceil(d + 3 * s)) + 2
    W, H = int(w * dpr) + 2 * m, int(h * dpr) + 2 * m
    r, rad = QRectF(m, m, w * dpr, h * dpr), radius * dpr
    if drop:            # über fremdem Hintergrund (Desktop): nur ein dunkler Schatten nach unten
        layers = [(_blur(_mask(W, H, r.translated(0, d), rad), s) * 0.34, (20, 24, 34))]
    else:               # Licht von oben links: hell oben links, dunkel unten rechts
        layers = [(_blur(_mask(W, H, r.translated(d, d), rad), s) * 0.95, _SHADOW_RGB),
                  (_blur(_mask(W, H, r.translated(-d, -d), rad), s) * 0.95, (255, 255, 255))]
    return _compose(layers, W, H, dpr), m / dpr


def _inset(w, h, radius, depth, fill, dpr):
    d, s = 4 * depth * dpr, 4.5 * depth * dpr
    m = int(math.ceil(d + 3 * s)) + 2
    W, H = int(w * dpr) + 2 * m, int(h * dpr) + 2 * m
    r, rad = QRectF(m, m, w * dpr, h * dpr), radius * dpr
    inside = _mask(W, H, r, rad)
    dark = _blur(1 - _mask(W, H, r.translated(d, d), rad), s) * inside * 0.9      # Kante oben links im Schatten
    light = _blur(1 - _mask(W, H, r.translated(-d, -d), rad), s) * inside * 0.95  # Kante unten rechts im Licht
    layers = [(inside, QColor(fill).getRgb()[:3]), (dark, _SHADOW_RGB), (light, (255, 255, 255))]
    crop = slice(m, m + int(h * dpr)), slice(m, m + int(w * dpr))
    layers = [(a[crop], c) for a, c in layers]
    return _compose(layers, int(w * dpr), int(h * dpr), dpr)


def soft(p, r, radius=22, depth=1.0, inset=False, fill=BG, drop=False):
    """Weiche Fläche: herausgedrückt (Standard) oder eingedrückt (inset). drop = Schatten für schwebende Fenster."""
    r = QRectF(r)
    x, y = round(r.x()), round(r.y())
    w, h = max(4, round(r.width())), max(4, round(r.height()))
    radius = min(radius, w / 2, h / 2)
    dev = p.device()
    dpr = round(dev.devicePixelRatioF(), 2) if dev is not None else 1.0
    key = (inset, drop, w, h, round(radius, 1), depth, fill, dpr)
    if len(_soft_cache) > 160:
        _soft_cache.clear()
    if inset:
        if key not in _soft_cache:
            _soft_cache[key] = _inset(w, h, radius, depth, fill, dpr)
        p.drawImage(QPointF(x, y), _soft_cache[key])
        return
    if key not in _soft_cache:
        _soft_cache[key] = _raised(w, h, radius, depth, drop, dpr)
    img, m = _soft_cache[key]
    p.drawImage(QPointF(x - m, y - m), img)
    p.setPen(Qt.PenStyle.NoPen)
    p.setBrush(col(fill))
    p.drawRoundedRect(QRectF(x, y, w, h), radius, radius)


def focus_ring(p, r, radius):
    p.setBrush(Qt.BrushStyle.NoBrush)
    p.setPen(QPen(col(ACCENT, 220), 2))
    p.drawRoundedRect(QRectF(r).adjusted(-3, -3, 3, 3), radius + 3, radius + 3)


def infinity_path(c, a, n=120):
    """Unendlich-Zeichen (Lemniskate) um Mittelpunkt c mit halber Breite a."""
    path = QPainterPath()
    for i in range(n + 1):
        u = 2 * math.pi * i / n
        k = 1 + math.sin(u) ** 2
        pt = QPointF(c.x() + a * math.cos(u) / k, c.y() + a * math.sin(u) * math.cos(u) / k)
        path.lineTo(pt) if i else path.moveTo(pt)
    return path


def paint_logo(p, c, a, color=ACCENT):
    p.setBrush(Qt.BrushStyle.NoBrush)
    p.setPen(QPen(col(color), max(2.0, a * 0.24), Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap,
                  Qt.PenJoinStyle.RoundJoin))
    p.drawPath(infinity_path(c, a))


ICONS = {
    "hand": '<path d="M7 11V6.5a1.5 1.5 0 0 1 3 0V11M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V11'
            'M16 11V8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7L3.6 14a1.6 1.6 0 0 1 2.6-1.8L7 13.5V11"/>',
    "camera": '<rect x="2.5" y="6" width="13.5" height="12" rx="2"/><path d="M16 10.5l5.5-3.2v9.4L16 13.5z"/>'
              '<circle cx="9.2" cy="12" r="2.6"/>',
    "mic": '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8 21.5h8"/>',
    "target": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.6"/>'
              '<path d="M12 1.5v4.5M12 18v4.5M1.5 12H6M18 12h4.5"/>',
    "spark": '<path d="M12 2.5l2.3 6.2 6.2 2.3-6.2 2.3-2.3 6.2-2.3-6.2-6.2-2.3 6.2-2.3z"/><path d="M19 17.5v4M17 19.5h4"/>',
    "graph": '<circle cx="5" cy="6" r="2.2"/><circle cx="18" cy="5" r="2.2"/><circle cx="12" cy="13" r="2.6"/>'
             '<circle cx="5" cy="19" r="2"/><circle cx="19" cy="18" r="2"/>'
             '<path d="M6.8 7.3l3.4 3.9M16.4 6.4l-3 4.5M10 14.6l-3.4 3M14.2 14.6l3.2 2.4M7.2 6l8.6-.8"/>',
    "chip": '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>'
            '<path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
    "phone": '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.5 18.5h3"/>'
             '<path d="M1.8 9.5a6 6 0 0 1 0 5M4.2 11a2.5 2.5 0 0 1 0 2"/>',
    "keys": '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M5.5 9.5h1M9 9.5h1M12.5 9.5h1M16 9.5h2.5'
            'M5.5 12.5h1M9 12.5h1M12.5 12.5h1M16 12.5h2.5M7.5 15.5h9"/>',
    "crown": '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/><path d="M5 21h14"/>',
    "gear": '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3'
            'M19.2 12h3M4.8 4.8l2.1 2.1M17.1 17.1l2.1 2.1M4.8 19.2l2.1-2.1M17.1 6.9l2.1-2.1"/>',
    "pin": '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/>',
    "cube": '<path d="M12 2.8l8 4.5v9.4l-8 4.5-8-4.5V7.3z"/><path d="M4 7.3l8 4.5 8-4.5M12 11.8v9.4"/>',
}
_svg_cache = {}


def paint_icon(p, name, rect, color, width=1.8):
    key = (name, color, width)
    if key not in _svg_cache:
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{color}" '
               f'stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>')
        _svg_cache[key] = QSvgRenderer(QByteArray(svg.encode()))
    _svg_cache[key].render(p, QRectF(rect))


def elide_block(fm, text, width, height):
    """Mehrzeiligen Text so kürzen, dass er in width x height passt."""
    flags = int(Qt.TextFlag.TextWordWrap)
    if fm.boundingRect(0, 0, int(width), 10000, flags, text).height() <= height:
        return text
    lo, hi = 0, len(text)
    while lo < hi:                                   # längster Anfang, der mit „…“ passt
        mid = (lo + hi + 1) // 2
        if fm.boundingRect(0, 0, int(width), 10000, flags, text[:mid].rstrip() + " …").height() <= height:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo].rstrip() + " …"


# ---------- Karten ----------

class HudPanel(QWidget):
    """Weiche Karte mit optionalem Titel; Inhalt über self.lay."""

    def __init__(self, title="", parent=None):
        super().__init__(parent)
        self.title = title
        self.lay = QVBoxLayout(self)
        self.lay.setContentsMargins(PAD + 20, PAD + (46 if title else 18), PAD + 20, PAD + 18)
        self.lay.setSpacing(8)

    def card(self):
        return QRectF(self.rect()).adjusted(PAD, PAD, -PAD, -PAD)

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        soft(p, self.card(), 24)
        if self.title:
            p.setFont(head_font(12, 800))
            p.setPen(col(MUTED))
            p.drawText(QRectF(PAD + 20, PAD + 16, self.width(), 18), Qt.AlignmentFlag.AlignLeft,
                       self.title.upper())


class HeroPanel(QWidget):
    """Oben links: Logo, Status und die letzte Antwort von Infiniti."""

    def __init__(self):
        super().__init__()
        self.message = "Na, was stellen wir heute an?"
        self.online, self.phase = True, 0.0
        self.setMinimumHeight(220)
        t = QTimer(self)
        t.setTimerType(Qt.TimerType.PreciseTimer)
        t.timeout.connect(self._tick)
        t.start(16)

    def _tick(self):
        self.phase += 0.02
        self.update()

    def set_message(self, text):
        self.message = text
        self.update()

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        r = QRectF(self.rect()).adjusted(PAD, PAD, -PAD, -PAD)
        soft(p, r, 26)
        x0 = r.left() + 22
        # Logo-Knopf: eingedrückter Kreis mit Koralle-∞, außen ein langsam laufender Bogen
        lc = QPointF(x0 + 24, r.top() + 44)
        soft(p, QRectF(lc.x() - 24, lc.y() - 24, 48, 48), 24, 0.6, inset=True)
        paint_logo(p, lc, 13)
        p.setPen(QPen(col(ACCENT, 170), 2.4, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.drawArc(QRectF(lc.x() - 30, lc.y() - 30, 60, 60), int(-self.phase * 700) % 5760, 70 * 16)
        p.setFont(head_font(28, 800))
        p.setPen(col(TEXT))
        p.drawText(QRectF(x0 + 64, r.top() + 20, r.width() - 90, 36), Qt.AlignmentFlag.AlignVCenter, "Infiniti")
        dot = OK if self.online else ERR
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(col(dot, 120 + 100 * (0.5 + 0.5 * math.sin(self.phase * 2))))
        p.drawEllipse(QPointF(x0 + 70, r.top() + 63), 4.5, 4.5)
        p.setFont(head_font(14, 600))
        p.setPen(col(MUTED))
        p.drawText(QRectF(x0 + 82, r.top() + 53, r.width() - 110, 20), Qt.AlignmentFlag.AlignVCenter,
                   "online · bereit" if self.online else "offline")
        # letzte Nachricht füllt den restlichen Platz
        box = QRectF(x0, r.top() + 92, r.width() - 44, r.bottom() - r.top() - 110)
        p.setFont(head_font(16, 600))
        p.setPen(col(TEXT))
        msg = elide_block(QFontMetrics(p.font()), self.message, box.width(), box.height())
        p.drawText(box, Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignTop | Qt.TextFlag.TextWordWrap, msg)


class ClockPanel(QWidget):
    def __init__(self):
        super().__init__()
        self.setMinimumHeight(146)
        self.setMaximumHeight(160)
        self.sub = ""
        t = QTimer(self)
        t.timeout.connect(self.update)
        t.start(1000)

    def paintEvent(self, _):
        from core import german_date
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        r = QRectF(self.rect()).adjusted(PAD, PAD, -PAD, -PAD)
        soft(p, r, 26)
        now = time.localtime()
        p.setFont(head_font(48, 800))
        p.setPen(col(TEXT))
        p.drawText(QRectF(r.left() + 22, r.top() + 10, r.width() - 40, 58), Qt.AlignmentFlag.AlignVCenter,
                   time.strftime("%H:%M", now))
        p.setFont(head_font(15, 600))
        p.setPen(col(MUTED))
        p.drawText(QRectF(r.left() + 22, r.top() + 66, r.width() - 40, 22), Qt.AlignmentFlag.AlignVCenter,
                   german_date())
        p.setFont(head_font(12, 600))
        p.setPen(col(ACCENT_TEXT))
        fm = QFontMetrics(p.font())
        p.drawText(QRectF(r.left() + 22, r.top() + 90, r.width() - 40, 20), Qt.AlignmentFlag.AlignVCenter,
                   fm.elidedText(self.sub, Qt.TextElideMode.ElideRight, int(r.width() - 40)))


class StatusPanel(HudPanel):
    """Systemwerte als kleine eingedrückte Kacheln + CPU-Verlauf."""
    KEYS = ("CPU", "Arbeitsspeicher", "Akku", "Kamera", "Handsteuerung", "Gedächtnis", "Mikrofon", "KI")
    WIDE = ("Mikrofon", "KI")

    def __init__(self):
        super().__init__("Systemstatus")
        self.values = {k: ("–", TEXT) for k in self.KEYS}
        self.history = [0.0] * 60
        self.setMinimumHeight(PAD * 2 + 46 + 5 * 52 + 4 * 8 + 8 + 58 + 18)

    def set(self, key, text, color=TEXT):
        if self.values.get(key) != (text, color):
            self.values[key] = (text, color)
            self.update()

    def push_cpu(self, v):
        self.history = self.history[1:] + [v]
        self.update()

    def tiles(self):
        r = self.card().adjusted(18, 46, -18, -18)
        cw, th, gap = (r.width() - 8) / 2, 52, 8
        out, row, colm = {}, 0, 0
        for k in self.KEYS:
            if k in self.WIDE:
                if colm:
                    row, colm = row + 1, 0
                out[k] = QRectF(r.left(), r.top() + row * (th + gap), r.width(), th)
                row += 1
            else:
                out[k] = QRectF(r.left() + colm * (cw + 8), r.top() + row * (th + gap), cw, th)
                row, colm = (row + 1, 0) if colm else (row, 1)
        out["_spark"] = QRectF(r.left(), r.top() + row * (th + gap), r.width(), 58)
        return out

    def paintEvent(self, e):
        super().paintEvent(e)
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        tiles = self.tiles()
        f_label, f_value = head_font(12, 600), head_font(15, 800)
        fm = QFontMetrics(f_value)
        for k in self.KEYS:
            t = tiles[k]
            soft(p, t, 14, 0.55, inset=True)
            p.setFont(f_label)
            p.setPen(col(MUTED))
            p.drawText(t.adjusted(12, 6, -10, -26), Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter, k)
            text, color = self.values[k]
            p.setFont(f_value)
            p.setPen(col(color))
            p.drawText(t.adjusted(12, 24, -10, -5), Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter,
                       fm.elidedText(text, Qt.TextElideMode.ElideRight, int(t.width() - 22)))
        s = tiles["_spark"]
        soft(p, s, 14, 0.55, inset=True)
        p.setFont(f_label)
        p.setPen(col(MUTED))
        p.drawText(s.adjusted(12, 4, -10, 0), Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignTop, "CPU-Verlauf")
        g = s.adjusted(12, 24, -12, -8)
        path = QPainterPath(QPointF(g.left(), g.bottom()))
        n = len(self.history)
        for i, v in enumerate(self.history):
            path.lineTo(g.left() + g.width() * i / (n - 1), g.bottom() - g.height() * min(v, 100) / 100)
        line = QPainterPath(path)
        path.lineTo(g.right(), g.bottom())
        grad = QLinearGradient(g.topLeft(), g.bottomLeft())
        grad.setColorAt(0, col(ACCENT, 90))
        grad.setColorAt(1, col(ACCENT, 0))
        p.fillPath(path, grad)
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.setPen(QPen(col(ACCENT), 2, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin))
        p.drawPath(line)


# ---------- Reiter-Chips (Menü oben) ----------

class MenuButton(QAbstractButton):
    """Weicher Chip: Symbol, Name, Plakette. Eingeschaltet = eingedrückt.
    Modus je nach Platz: "full" (Plakette in der Zeile), "label" (Plakette in der Ecke), "icon" (nur Symbol)."""

    def __init__(self, icon, text, badge=None):
        super().__init__()
        self.icon_name, self.badge = icon, badge
        self.setText(text)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFocusPolicy(Qt.FocusPolicy.TabFocus)
        self.setAccessibleName(text)
        self.setToolTip(text)
        self.hover = self.on = False
        self.mode = "full"
        self.setMinimumHeight(48)

    def set_badge(self, text, color=None, on=False):
        self.badge, self.on = (text, color or OK), on
        self.setToolTip(f"{self.text()} · {text}")
        self.updateGeometry()
        self.update()

    def set_mode(self, mode):
        if mode != self.mode:
            self.mode = mode
            self.updateGeometry()
            self.update()

    def _badge_w(self):
        return QFontMetrics(head_font(11, 800)).horizontalAdvance(self.badge[0]) + 14 if self.badge else 0

    def width_for(self, mode):
        if mode == "icon" or not self.text():
            return 56
        w = 12 + 20 + 8 + QFontMetrics(head_font(14, 700)).horizontalAdvance(self.text()) + 12 + 8
        return w + (self._badge_w() + 6 if mode == "full" and self.badge else 0)

    def sizeHint(self):
        return QSize(self.width_for(self.mode), 48)

    def minimumSizeHint(self):
        return self.sizeHint()

    def enterEvent(self, e):
        self.hover = True
        self.update()

    def leaveEvent(self, e):
        self.hover = False
        self.update()

    def _corner_badge(self, p, r):
        text, color = self.badge
        p.setFont(head_font(9, 800))
        bw = QFontMetrics(p.font()).horizontalAdvance(text) + 8
        br = QRectF(r.right() - bw + 3, r.top() - 4, bw, 14)
        p.setPen(QPen(col(SHADOW), 1))
        p.setBrush(col("#f8f9fb"))
        p.drawRoundedRect(br, 7, 7)
        p.setPen(col(color))
        p.drawText(br, Qt.AlignmentFlag.AlignCenter, text)

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        r = QRectF(self.rect()).adjusted(4, 4, -4, -4)
        pressed = self.on or self.isDown()
        soft(p, r, 16, 0.5 if not self.hover or pressed else 0.75, inset=pressed)
        if self.hasFocus():
            focus_ring(p, r, 16)
        ic = ACCENT if (self.on or self.hover) else TEXT
        if self.mode == "icon" or not self.text():
            paint_icon(p, self.icon_name, QRectF(r.center().x() - 11, r.center().y() - 11, 22, 22), ic)
        else:
            paint_icon(p, self.icon_name, QRectF(r.left() + 10, r.center().y() - 10, 20, 20), ic)
            p.setFont(head_font(14, 700))
            p.setPen(col(ACCENT_TEXT if self.on else TEXT))
            inline = self.mode == "full" and self.badge
            right = r.right() - (self._badge_w() + 10 if inline else 8)
            p.drawText(QRectF(r.left() + 36, r.top(), right - r.left() - 36, r.height()),
                       Qt.AlignmentFlag.AlignVCenter, self.text())
            if inline:
                text, color = self.badge
                p.setFont(head_font(11, 800))
                bw = self._badge_w()
                br = QRectF(r.right() - bw - 8, r.center().y() - 10, bw, 20)
                p.setPen(Qt.PenStyle.NoPen)
                p.setBrush(col(color, 30))
                p.drawRoundedRect(br, 10, 10)
                p.setPen(col(color))
                p.drawText(br, Qt.AlignmentFlag.AlignCenter, text)
                return
        if self.badge:
            self._corner_badge(p, r)


class NavBar(QWidget):
    """Kopfzeile: Chips in einer eingedrückten Leiste. Wenig Platz -> Plaketten in die Ecke, dann nur Symbole."""

    def __init__(self, buttons):
        super().__init__()
        self.buttons = buttons
        self.setFixedHeight(48 + 2 * PAD + 12)
        lay = QHBoxLayout(self)
        lay.setContentsMargins(PAD + 8, PAD + 6, PAD + 8, PAD + 6)
        lay.setSpacing(2)
        for b in buttons:
            lay.addWidget(b)
        lay.addStretch()

    def resizeEvent(self, e):
        m = self.layout().contentsMargins()
        room = self.width() - m.left() - m.right() - 2 * (len(self.buttons) - 1)
        mode = next((md for md in ("full", "label") if sum(b.width_for(md) for b in self.buttons) <= room), "icon")
        for b in self.buttons:
            b.set_mode(mode)
        super().resizeEvent(e)

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        soft(p, QRectF(PAD, PAD, self.width() - 2 * PAD, self.height() - 2 * PAD), 24, 0.9, inset=True)


class SoftChip(QAbstractButton):
    """Weicher Text-Chip, z. B. für Schnellbefehle."""

    def __init__(self, text):
        super().__init__()
        self.setText(text)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFocusPolicy(Qt.FocusPolicy.TabFocus)
        self.setAccessibleName(text)
        self.setMinimumHeight(46)
        self.hover = False

    def sizeHint(self):
        return QSize(QFontMetrics(head_font(13, 700)).horizontalAdvance(self.text()) + 30, 46)

    def enterEvent(self, e):
        self.hover = True
        self.update()

    def leaveEvent(self, e):
        self.hover = False
        self.update()

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        r = QRectF(self.rect()).adjusted(4, 4, -4, -4)
        soft(p, r, 15, 0.45, inset=self.isDown())
        if self.hasFocus():
            focus_ring(p, r, 15)
        p.setFont(head_font(13, 700))
        p.setPen(col(ACCENT_TEXT if self.hover else TEXT))
        p.drawText(r.adjusted(10, 0, -10, 0), Qt.AlignmentFlag.AlignCenter,
                   QFontMetrics(p.font()).elidedText(self.text(), Qt.TextElideMode.ElideRight, int(r.width() - 20)))


class SuggestPanel(HudPanel):
    """Schnellbefehle: ein Klick schickt den Befehl an Infiniti (funktionieren auch ohne KI-Verbindung)."""
    chosen = Signal(str)
    ITEMS = (("Spotify öffnen", "Öffne Spotify"), ("Timer 10 min", "Timer auf 10 Minuten"),
             ("Screenshot", "Mach einen Screenshot"), ("Musik Pause", "Musik pausieren"),
             ("Uhrzeit", "Wie spät ist es?"), ("Gedächtnis", "Zeig mein Gedächtnis"))

    def __init__(self):
        super().__init__("Schnellbefehle")
        from PySide6.QtWidgets import QGridLayout
        grid = QGridLayout()
        grid.setSpacing(2)
        for i, (label, command) in enumerate(self.ITEMS):
            b = SoftChip(label)
            b.setToolTip(f"„{command}“")
            b.clicked.connect(lambda _=False, c=command: self.chosen.emit(c))
            grid.addWidget(b, i // 2, i % 2)
        self.lay.setContentsMargins(PAD + 14, PAD + 44, PAD + 14, PAD + 12)
        self.lay.addLayout(grid)
        self.setFixedHeight(PAD * 2 + 44 + 3 * 46 + 4 + 14)


# ---------- Die Kugel: weiche Scheibe mit schwebendem 3D-Unendlich ----------

class Orb(Canvas):
    clicked = Signal()
    LABELS = {"idle": "Bereit", "listening": "Ich höre zu …", "thinking": "Denke nach …", "speaking": "Spreche …",
              "error": "Fehler"}

    def __init__(self):
        super().__init__(fps=60)
        self.state, self.level, self.t0 = "idle", 0.0, time.monotonic()
        self.press = None
        self.levels = [0.0] * 64
        self.setMinimumSize(380, 380)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setToolTip("Klicken = zuhören · nach links wischen oder runter scrollen = Gedächtnis")
        u = np.linspace(0, 2 * np.pi, 97)
        k = 1 + np.sin(u) ** 2
        # Lemniskate mit Tiefe: die beiden Bögen kreuzen sich vorne/hinten -> echtes 3D-Band
        self.inf = np.stack([np.cos(u) / k, np.sin(u) * np.cos(u) / k, 0.30 * np.sin(u)], 1)

    def set_state(self, s):
        self.state = s

    # Klick = zuhören, nach links wischen oder runter scrollen = Gedächtnis (swipe -1)
    def mousePressEvent(self, e):
        self.press = e.position()

    def mouseReleaseEvent(self, e):
        if self.press is None:
            return
        d = e.position() - self.press
        self.press = None
        if d.x() < -60 and abs(d.x()) > abs(d.y()):
            self.swipe.emit(-1)
        elif d.manhattanLength() < 8:
            self.clicked.emit()

    def wheelEvent(self, e):
        if e.angleDelta().y() < -40 or e.angleDelta().x() < -40:
            self.swipe.emit(-1)

    def render(self, p):
        w, h = self.width(), self.height()
        t = time.monotonic() - self.t0
        p.fillRect(self.rect(), QColor(BG))
        self.levels = self.levels[1:] + [self.level if self.state == "listening" else 0.0]
        R = int(min(w * 0.5, h * 0.44) * 0.78)
        bob = 4 * math.sin(t * 1.3)
        c = QPointF(w / 2, h * 0.45 + bob)
        # Schatten auf dem „Boden“: wird kleiner, wenn die Scheibe nach oben schwebt
        fy, k = h * 0.45 + R * 1.16, 1 - bob / 40
        floor = QRadialGradient(QPointF(w / 2, fy), R * 0.9 * k)
        floor.setColorAt(0, col(SHADOW, 170))
        floor.setColorAt(1, col(SHADOW, 0))
        p.save()
        p.translate(w / 2, fy)
        p.scale(1, 0.16)
        p.translate(-w / 2, -fy)
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(floor)
        p.drawEllipse(QPointF(w / 2, fy), R * 0.9 * k, R * 0.9 * k)
        p.restore()
        # äußere Scheibe (herausgedrückt) mit leichtem Glanz oben links
        outer = QRectF(c.x() - R, c.y() - R, 2 * R, 2 * R)
        soft(p, outer, R, 1.3 if self.press is not None else 2.2)
        sheen = QRadialGradient(QPointF(c.x() - R * 0.35, c.y() - R * 0.4), R * 1.2)
        sheen.setColorAt(0, col("#ffffff", 120))
        sheen.setColorAt(0.6, col("#ffffff", 0))
        sheen.setColorAt(1, col(SHADOW, 60))
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(sheen)
        p.drawEllipse(outer)
        # Ring für den Zustand
        self._state_ring(p, c, R * 0.865, R * 0.06, t)
        # innere Mulde mit dem 3D-Unendlich
        ri = round(R * 0.73)
        soft(p, QRectF(c.x() - ri, c.y() - ri, 2 * ri, 2 * ri), ri, 1.8, inset=True)
        self._infinity(p, QPointF(c.x(), c.y() - ri * 0.12), ri * 0.6, t)
        f = head_font(ri * 0.15, 800)
        f.setLetterSpacing(QFont.SpacingType.PercentageSpacing, 130)
        p.setFont(f)
        p.setPen(col(TEXT))
        p.drawText(QRectF(c.x() - ri, c.y() + ri * 0.3, 2 * ri, ri * 0.22), Qt.AlignmentFlag.AlignCenter, "INFINITI")
        p.setFont(head_font(max(12, ri * 0.075), 700))
        p.setPen(col(ERR if self.state == "error" else MUTED))
        p.drawText(QRectF(c.x() - ri, c.y() + ri * 0.54, 2 * ri, ri * 0.16), Qt.AlignmentFlag.AlignCenter,
                   self.LABELS.get(self.state, ""))
        p.setFont(head_font(12, 600))
        p.setPen(col(MUTED))
        p.drawText(QRectF(0, h - 26, w, 20), Qt.AlignmentFlag.AlignCenter,
                   "Klicken = zuhören  ·  nach links wischen = Gedächtnis")

    def _state_ring(self, p, c, rr, width, t):
        rect = QRectF(c.x() - rr, c.y() - rr, 2 * rr, 2 * rr)
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.setPen(QPen(col(SHADOW, 150), width, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
        p.drawEllipse(rect)
        if self.state == "listening":                # Pegel als Strahlen rund um den Ring
            n = len(self.levels)
            for i, v in enumerate(self.levels):
                a = 2 * math.pi * i / n - math.pi / 2
                ln = width * 0.6 + v * rr * 0.16 + width * 0.25 * math.sin(t * 6 + i)
                p0 = QPointF(c.x() + math.cos(a) * (rr - ln / 2), c.y() + math.sin(a) * (rr - ln / 2))
                p1 = QPointF(c.x() + math.cos(a) * (rr + ln / 2), c.y() + math.sin(a) * (rr + ln / 2))
                p.setPen(QPen(col(ACCENT, 140 + 115 * min(1, v * 3)), width * 0.45, Qt.PenStyle.SolidLine,
                              Qt.PenCapStyle.RoundCap))
                p.drawLine(p0, p1)
            return
        if self.state == "speaking":                 # Wellen laufen nach außen
            for k in range(3):
                ph = (t * 0.9 + k / 3) % 1
                p.setPen(QPen(col(ACCENT, 200 * (1 - ph)), width * 0.5))
                q = rr * (0.86 + 0.16 * ph)
                p.drawEllipse(c, q, q)
            return
        if self.state == "error":
            p.setPen(QPen(col(ERR, 150 + 100 * math.sin(t * 6)), width, Qt.PenStyle.SolidLine,
                          Qt.PenCapStyle.RoundCap))
            p.drawEllipse(rect)
            return
        # Komet: Kopf bei Winkel a (läuft gegen den Uhrzeigersinn), Schweif dahinter blendet aus
        arcs = ((t * 260, 80), (t * 190 + 180, 80)) if self.state == "thinking" else ((t * 40, 60),)
        for a, span in arcs:
            g = QConicalGradient(c, a % 360)
            g.setColorAt(0, col(ACCENT))
            g.setColorAt(1 - span / 360, col(ACCENT, 0))
            g.setColorAt(1, col(ACCENT))
            p.setPen(QPen(QBrush(g), width, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.drawArc(rect, int(a % 360 * 16), int(-span * 16))

    def _infinity(self, p, c, a, t):
        if self.state == "thinking":
            yaw = t * 2.2
        else:
            yaw = 0.38 * math.sin(t * 0.6)
        pitch = 0.36 + 0.07 * math.sin(t * 0.9)
        pulse = 1.0
        if self.state == "speaking":
            pulse = 1 + 0.08 * (math.sin(t * 9) * 0.6 + math.sin(t * 13.7) * 0.4)
        elif self.state == "listening":
            pulse = 1 + 0.25 * self.level
        x, y, z = self.inf[:, 0], self.inf[:, 1], self.inf[:, 2]
        cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
        x, z = x * cy + z * sy, -x * sy + z * cy
        y, z = y * cp - z * sp, y * sp + z * cp
        s = 3.2 / (3.2 + z)                                  # Perspektive
        px, py = c.x() + x * a * s, c.y() + y * a * s
        # Schatten des Bandes auf dem Muldenboden
        sh = QPainterPath(QPointF(c.x() + x[0] * a, c.y() + a * 0.5 + y[0] * a * 0.35))
        for i in range(1, len(x)):
            sh.lineTo(c.x() + x[i] * a, c.y() + a * 0.5 + y[i] * a * 0.35)
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.setPen(QPen(col(SHADOW, 150), a * 0.2, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap,
                      Qt.PenJoinStyle.RoundJoin))
        p.drawPath(sh)
        back, front = QColor("#a9382a"), QColor("#ff9a86")
        zmin, zmax = float(z.min()), float(z.max())
        segs = sorted(range(len(x) - 1), key=lambda i: -(z[i] + z[i + 1]))    # hinten zuerst
        for i in segs:
            d = 1 - ((z[i] + z[i + 1]) / 2 - zmin) / max(zmax - zmin, 1e-6)  # 1 = vorne
            wdt = a * 0.18 * (s[i] + s[i + 1]) / 2 * pulse
            cc = QColor.fromRgbF(back.redF() + (front.redF() - back.redF()) * d,
                                 back.greenF() + (front.greenF() - back.greenF()) * d,
                                 back.blueF() + (front.blueF() - back.blueF()) * d)
            p0, p1 = QPointF(px[i], py[i]), QPointF(px[i + 1], py[i + 1])
            p.setPen(QPen(cc, wdt, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.drawLine(p0, p1)
            off = QPointF(-wdt * 0.16, -wdt * 0.2)          # Glanzlicht auf dem Band
            p.setPen(QPen(col("#ffffff", 40 + 90 * d), wdt * 0.26, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.drawLine(p0 + off, p1 + off)


# ---------- Befehlsleiste ----------

class MicButton(QAbstractButton):
    """Runder Koralle-Knopf mit Mikrofon."""

    def __init__(self):
        super().__init__()
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFocusPolicy(Qt.FocusPolicy.TabFocus)
        self.setAccessibleName("Jetzt zuhören")
        self.active = False

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        d = min(self.width(), self.height()) - 16
        r = QRectF((self.width() - d) / 2, (self.height() - d) / 2, d, d)
        soft(p, r, d / 2, 0.45 if self.isDown() else 0.8, fill=ACCENT)
        g = QLinearGradient(r.topLeft(), r.bottomRight())
        g.setColorAt(0, col("#f27a68" if not self.isDown() else "#c94a38"))
        g.setColorAt(1, col("#d84c39" if not self.isDown() else "#b83a28"))
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(g)
        p.drawEllipse(r)
        if self.active:
            p.setBrush(Qt.BrushStyle.NoBrush)
            p.setPen(QPen(col("#ffffff", 200), 2))
            p.drawEllipse(r.adjusted(4, 4, -4, -4))
        paint_icon(p, "mic", QRectF(r.center().x() - 11, r.center().y() - 11, 22, 22), "#ffffff", 2.0)
        if self.hasFocus():
            focus_ring(p, r, d / 2)


class CommandBar(QWidget):
    submitted = Signal(str)
    listen = Signal()
    LABELS = {"idle": "BEREIT", "listening": "HÖRT ZU", "thinking": "DENKT", "speaking": "SPRICHT", "error": "FEHLER"}

    def __init__(self):
        super().__init__()
        self.setFixedHeight(56 + 2 * PAD + 8)
        self.levels = [0.0] * 24
        self.state, self.phase = "idle", 0.0
        self.edit = QLineEdit(self)
        self.edit.setPlaceholderText("Sag „Infiniti“ oder tippe hier …")
        self.edit.setAccessibleName("Befehl an Infiniti")
        self.edit.setStyleSheet(f"QLineEdit{{background:transparent;border:none;color:{TEXT};font-size:16px;"
                                f"font-weight:600;padding:0;}}")
        self.edit.returnPressed.connect(self._send)
        self.mic = MicButton()
        self.mic.setParent(self)
        self.mic.setToolTip("Jetzt zuhören (Strg+Alt+I)")
        self.mic.clicked.connect(self.listen)
        t = QTimer(self)
        t.setTimerType(Qt.TimerType.PreciseTimer)
        t.timeout.connect(self._tick)
        t.start(16)

    def _send(self):
        text = self.edit.text().strip()
        if text:
            self.edit.clear()
            self.submitted.emit(text)

    def set_level(self, v):
        self.levels = self.levels[1:] + [v]

    def set_state(self, s):
        self.state = s
        self.mic.active = s == "listening"
        self.mic.update()
        self.update()

    def _tick(self):
        self.phase += 0.1
        if self.state != "idle":
            self.update()

    def pill(self):
        return QRectF(PAD, PAD + 4, self.width() - 2 * PAD - 72, 56)

    def resizeEvent(self, _):
        r = self.pill()
        self.edit.setGeometry(int(r.left() + 130), int(r.top() + 10), int(r.width() - 130 - 96), 36)
        self.mic.setGeometry(int(r.right() + 6), int(r.center().y() - 37), 74, 74)

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        r = self.pill()
        soft(p, r, 28, 1.0, inset=True)
        if self.edit.hasFocus():
            focus_ring(p, r, 28)
        # Zustands-Chip links
        chip = QRectF(r.left() + 10, r.top() + 10, 108, 36)
        soft(p, chip, 18, 0.45)
        active = self.state != "idle"
        color = ERR if self.state == "error" else ACCENT_TEXT if active else MUTED
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(col(ERR if self.state == "error" else ACCENT if active else OK,
                       150 + 100 * math.sin(self.phase) ** 2 if active else 220))
        p.drawEllipse(QPointF(chip.left() + 16, chip.center().y()), 4.5, 4.5)
        p.setFont(head_font(11, 800))
        p.setPen(col(color))
        p.drawText(chip.adjusted(26, 0, -6, 0), Qt.AlignmentFlag.AlignVCenter, self.LABELS.get(self.state, ""))
        # Pegel/Welle rechts in der Leiste
        mid = r.center().y()
        for i, v in enumerate(self.levels):
            live = v if self.state == "listening" else 0.0
            wave = 0.25 + 0.2 * math.sin(self.phase * 0.7 + i * 0.6) if self.state in ("thinking", "speaking") else 0.06
            amp = max(live * 1.6, wave) * 14 * (0.6 + 0.4 * math.sin(i * 1.7 + self.phase) ** 2)
            x = r.right() - 86 + i * 3.1
            p.setPen(QPen(col(ACCENT if active else SHADOW, 230), 2, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.drawLine(QPointF(x, mid - amp - 1), QPointF(x, mid + amp + 1))


# ---------- Kamerafenster (schwebend, verschiebbar, einklappbar zur Pille) ----------

class CameraWindow(QWidget):
    moved = Signal(list)
    pinned = Signal(bool)
    hidden_by_user = Signal()
    GRIP = 18
    M = 12              # Rand für den Schatten
    HEAD = 44
    PILL_H = 44 + 2 * 12

    def __init__(self):
        super().__init__(None, Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint |
                         Qt.WindowType.Tool)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.setWindowTitle("Infiniti Kamera")
        self.setMinimumSize(260, 190)
        self.resize(380, 270)
        self.image, self.info, self.message = None, {}, "Kamera startet …"
        self._drag = None
        self.collapsed, self.full_h, self.banner = False, 270, ""
        self.t0 = time.monotonic()

    def buttons(self):
        x, y = self.width() - self.M - 10 - 28, self.M + 8
        return {"hide": QRectF(x, y, 28, 28), "pin": QRectF(x - 34, y, 28, 28), "min": QRectF(x - 68, y, 28, 28)}

    def set_on_top(self, on):
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, on)
        self.show()
        self.pinned.emit(on)

    def on_top(self):
        return bool(self.windowFlags() & Qt.WindowType.WindowStaysOnTopHint)

    def set_banner(self, text):
        self.banner = text
        self.update()

    def show_frame(self, img, info):
        self.image, self.info = img, info
        self.update()

    def set_message(self, text):
        self.message = text
        self.image = None
        self.update()

    def place_default(self, screen_rect):
        self.move(screen_rect.right() - self.width() - 16, screen_rect.bottom() - self.height() - 16)

    def mousePressEvent(self, e):
        for name, r in self.buttons().items():
            if r.contains(e.position()):
                if name == "hide":
                    self.hide()
                    self.hidden_by_user.emit()
                elif name == "pin":
                    self.set_on_top(not self.on_top())
                else:
                    self.collapsed = not self.collapsed
                    if self.collapsed:                          # zur Pille einklappen
                        self.full_h = self.height()
                        self.setMinimumHeight(self.PILL_H)
                        self.resize(self.width(), self.PILL_H)
                    else:
                        self.setMinimumHeight(190)
                        self.resize(self.width(), self.full_h)
                return
        pos = e.position().toPoint()
        edge = self.width() - self.M - self.GRIP - 6, self.height() - self.M - self.GRIP - 6
        resize = pos.x() > edge[0] and pos.y() > edge[1] and not self.collapsed
        self._drag = ("resize" if resize else "move", e.globalPosition().toPoint(), self.geometry())

    def mouseMoveEvent(self, e):
        if not self._drag:
            return
        kind, start, geo = self._drag
        d = e.globalPosition().toPoint() - start
        if kind == "move":
            self.move(geo.topLeft() + d)
        elif not self.collapsed:
            self.resize(max(260, geo.width() + d.x()), max(190, geo.height() + d.y()))

    def mouseReleaseEvent(self, e):
        if self._drag and self._drag[0] == "move":
            self._snap()
        self._drag = None
        g = self.geometry()
        self.moved.emit([g.x(), g.y(), g.width(), g.height()])

    def _snap(self):
        """In der Nähe einer Bildschirmecke/-kante einrasten."""
        scr = self.screen().availableGeometry()
        g, m, snap = self.geometry(), 4, 40
        x, y = g.x(), g.y()
        if abs(g.left() - scr.left()) < snap + m:
            x = scr.left() + m
        elif abs(scr.right() - g.right()) < snap + m:
            x = scr.right() - g.width() - m + 1
        if abs(g.top() - scr.top()) < snap + m:
            y = scr.top() + m
        elif abs(scr.bottom() - g.bottom()) < snap + m:
            y = scr.bottom() - g.height() - m + 1
        self.move(x, y)

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        card = QRectF(self.rect()).adjusted(self.M, self.M, -self.M, -self.M)
        soft(p, card, min(22, card.height() / 2), 1.0, drop=True)
        t = time.monotonic() - self.t0
        hand = self.image is not None and bool(self.info.get("lm"))
        # Kopfzeile: pulsierender Punkt, Titel, Zustand, drei runde Knöpfe
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(col(OK if hand else ACCENT if self.image is not None else MUTED,
                       150 + 100 * (0.5 + 0.5 * math.sin(t * 4))))
        p.drawEllipse(QPointF(card.left() + 20, card.top() + self.HEAD / 2), 5, 5)
        p.setFont(head_font(14, 800))
        p.setPen(col(TEXT))
        p.drawText(QRectF(card.left() + 32, card.top(), 80, self.HEAD), Qt.AlignmentFlag.AlignVCenter, "Kamera")
        state = self.info.get("state", "") if self.image is not None else ""
        p.setFont(head_font(13, 600))
        p.setPen(col(WARN) if "Pause" in state or "aus" in state or "?" in state else col(MUTED))
        sx = card.left() + 100
        room = self.buttons()["min"].left() - sx - 8
        p.drawText(QRectF(sx, card.top(), room, self.HEAD), Qt.AlignmentFlag.AlignVCenter,
                   QFontMetrics(p.font()).elidedText(state, Qt.TextElideMode.ElideRight, int(max(0, room))))
        for name, br in self.buttons().items():
            on = name == "pin" and self.on_top()
            soft(p, br, 14, 0.4, inset=on)
            c = br.center()
            p.setPen(QPen(col(ACCENT if on else TEXT), 1.8, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.setBrush(Qt.BrushStyle.NoBrush)
            if name == "hide":
                p.drawLine(c + QPointF(-4, -4), c + QPointF(4, 4))
                p.drawLine(c + QPointF(-4, 4), c + QPointF(4, -4))
            elif name == "min":
                if self.collapsed:
                    p.drawLine(c + QPointF(-4, 2), c + QPointF(0, -2))
                    p.drawLine(c + QPointF(0, -2), c + QPointF(4, 2))
                else:
                    p.drawLine(c + QPointF(-5, 0), c + QPointF(5, 0))
            else:
                paint_icon(p, "pin", QRectF(c.x() - 8, c.y() - 8, 16, 16), ACCENT if on else TEXT)
        if self.collapsed:
            return
        img_r = card.adjusted(10, self.HEAD, -10, -30)
        soft(p, img_r, 16, 0.6, inset=True)
        if self.image is not None:
            iw, ih = self.image.width(), self.image.height()
            s = max(img_r.width() / iw, img_r.height() / ih)          # füllen, Rand abschneiden
            dst = QRectF(0, 0, iw * s, ih * s)
            dst.moveCenter(img_r.center())
            clip = QPainterPath()
            clip.addRoundedRect(img_r.adjusted(2, 2, -2, -2), 14, 14)
            p.save()
            p.setClipPath(clip)
            p.drawImage(dst, self.image)
            lm = self.info.get("lm")
            if lm:
                pts = [QPointF(dst.left() + x * dst.width(), dst.top() + y * dst.height()) for x, y in lm]
                for wd, c in ((6, col("#ffffff", 170)), (2.6, col(ACCENT))):
                    p.setPen(QPen(c, wd, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
                    for i, j in CONNECTIONS:
                        p.drawLine(pts[i], pts[j])
                p.setPen(QPen(col(ACCENT), 1.6))
                p.setBrush(col("#ffffff"))
                for q in pts:
                    p.drawEllipse(q, 3, 3)
                prog = self.info.get("progress", 0)
                if prog > 0:
                    p.setPen(QPen(col(OK, 240), 4, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
                    p.setBrush(Qt.BrushStyle.NoBrush)
                    p.drawArc(QRectF(pts[9].x() - 26, pts[9].y() - 26, 52, 52), 90 * 16, int(-prog * 360 * 16))
            p.restore()
            fps = self.info.get("fps_cam", 0), self.info.get("fps", 0)
            p.setFont(head_font(12, 600))
            p.setPen(col(OK if min(fps) >= 55 else MUTED))
            p.drawText(QRectF(card.left() + 14, card.bottom() - 28, card.width() - 50, 24),
                       Qt.AlignmentFlag.AlignVCenter,
                       f"Kamera {fps[0]:.0f} fps · Erkennung {fps[1]:.0f} fps · Zeiger 120 Hz")
        else:
            p.setPen(col(MUTED))
            p.setFont(head_font(14, 600))
            p.drawText(img_r.adjusted(14, 0, -14, 0), Qt.AlignmentFlag.AlignCenter | Qt.TextFlag.TextWordWrap,
                       self.message)
        if self.banner:
            br = QRectF(img_r.left() + 8, img_r.bottom() - 62, img_r.width() - 16, 54)
            p.setPen(Qt.PenStyle.NoPen)
            p.setBrush(col("#fbfcfd", 245))
            p.drawRoundedRect(br, 14, 14)
            p.setBrush(col(WARN))
            p.drawRoundedRect(QRectF(br.left() + 8, br.top() + 10, 4, br.height() - 20), 2, 2)
            p.setPen(col(WARN))
            p.setFont(head_font(12, 700))
            p.drawText(br.adjusted(20, 2, -10, -2), Qt.AlignmentFlag.AlignVCenter | Qt.TextFlag.TextWordWrap,
                       self.banner)
        p.setPen(QPen(col(MUTED, 150), 1.6, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
        for k in (6, 11, 16):                                       # Griff zum Größe-Ändern
            p.drawLine(QPointF(card.right() - k, card.bottom() - 4), QPointF(card.right() - 4, card.bottom() - k))


# ---------- Kalibrier-Assistent (Vollbild) ----------

class CalibrationOverlay(QWidget):
    finished = Signal(object)        # dict mit Kalibrierdaten oder None bei Abbruch
    STEPS = [
        ("open", "Halte deine Hand entspannt und offen in die Kamera."),
        ("pinch", "Tippe Daumen und Zeigefinger aneinander und halte so."),
        ("rpinch", "Jetzt Daumen und Mittelfinger aneinander halten."),
        ("corner", "Zeige mit der Hand auf den Punkt oben links und halte still."),
        ("corner", "Zeige auf den Punkt oben rechts und halte still."),
        ("corner", "Zeige auf den Punkt unten rechts und halte still."),
        ("corner", "Zeige auf den Punkt unten links und halte still."),
    ]
    CORNERS = [None, None, None, (0, 0), (1, 0), (1, 1), (0, 1)]
    NEED = 30          # Messungen pro Schritt (~1 s)
    INSET = 70         # Abstand der Zielpunkte vom Bildschirmrand

    def __init__(self, screen_geo):
        super().__init__(None, Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.setGeometry(screen_geo)
        self.step, self.samples, self.res = 0, [], {}
        self.wait_until = time.monotonic() + 2.0      # kurze Vorbereitungszeit
        self.hint, self.last_hand, self.done_at = "", 0.0, None
        self.image, self.lm = None, None
        t = QTimer(self)
        t.setTimerType(Qt.TimerType.PreciseTimer)
        t.timeout.connect(self.update)
        t.start(16)

    def on_sample(self, s):
        now = time.monotonic()
        self.last_hand = now
        if now < self.wait_until or self.done_at:
            return
        self.samples.append(s)
        if len(self.samples) >= self.NEED:
            self._finish_step()

    def _finish_step(self):
        kind = self.STEPS[self.step][0]
        med = lambda k: float(np.median([s[k] for s in self.samples]))  # noqa: E731
        self.hint = ""
        if kind == "open":
            self.res["open_p"], self.res["open_r"] = med("pinch"), med("rpinch")
        elif kind == "pinch":
            if med("pinch") > 0.6 * self.res["open_p"]:
                return self._retry("Nicht erkannt – Daumen und Zeigefinger richtig zusammen!")
            self.res["pinch"] = med("pinch")
        elif kind == "rpinch":
            if med("rpinch") > 0.6 * self.res["open_r"]:
                return self._retry("Nicht erkannt – Daumen und Mittelfinger richtig zusammen!")
            self.res["rpinch"] = med("rpinch")
        else:
            self.res[self.CORNERS[self.step]] = (float(np.median([s["anchor"][0] for s in self.samples])),
                                                 float(np.median([s["anchor"][1] for s in self.samples])))
        self.samples = []
        self.step += 1
        self.wait_until = time.monotonic() + 0.8
        if self.step == len(self.STEPS):
            calib = compute_calibration(self.res, self.width(), self.height(), self.INSET)
            if calib is None:
                self.step = 3
                return self._retry("Bewegung zu klein – zeige deutlicher auf die Ecken.")
            self.done_at = time.monotonic()
            QTimer.singleShot(1300, lambda: (self.finished.emit(calib), self.close()))

    def _retry(self, msg):
        self.hint, self.samples = msg, []
        self.wait_until = time.monotonic() + 1.2

    def show_frame(self, img, info):
        self.image, self.lm = img, info.get("lm")

    def keyPressEvent(self, e):
        if e.key() == Qt.Key.Key_Escape:
            self.finished.emit(None)
            self.close()

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        w, h = self.width(), self.height()
        p.fillRect(self.rect(), col(BG, 242))
        now = time.monotonic()
        p.setFont(head_font(15, 800))
        p.setPen(col(ACCENT_TEXT))
        p.drawText(QRectF(0, h * 0.17, w, 30), Qt.AlignmentFlag.AlignCenter, "KALIBRIERUNG DER HANDSTEUERUNG")
        if self.done_at:
            soft(p, QRectF(w / 2 - 70, h * 0.36, 140, 140), 70, 1.6)
            p.setFont(head_font(64, 800))
            p.setPen(col(OK))
            p.drawText(QRectF(w / 2 - 70, h * 0.36, 140, 140), Qt.AlignmentFlag.AlignCenter, "✓")
            p.setFont(head_font(30, 800))
            p.setPen(col(TEXT))
            p.drawText(QRectF(0, h * 0.36 + 160, w, 44), Qt.AlignmentFlag.AlignCenter, "Fertig!")
            return
        p.setFont(head_font(30, 800))
        p.setPen(col(TEXT))
        p.drawText(QRectF(w * 0.1, h * 0.23, w * 0.8, 90), Qt.AlignmentFlag.AlignCenter | Qt.TextFlag.TextWordWrap,
                   self.STEPS[self.step][1])
        # Schritt-Punkte
        n = len(self.STEPS)
        for i in range(n):
            c = QPointF(w / 2 + (i - (n - 1) / 2) * 26, h * 0.23 + 104)
            p.setPen(Qt.PenStyle.NoPen)
            p.setBrush(col(ACCENT if i <= self.step else SHADOW))
            p.drawEllipse(c, 6 if i == self.step else 4.5, 6 if i == self.step else 4.5)
        p.setFont(head_font(15, 600))
        p.setPen(col(MUTED))
        p.drawText(QRectF(0, h * 0.23 + 118, w, 24), Qt.AlignmentFlag.AlignCenter,
                   f"Schritt {self.step + 1} von {n}   ·   Esc = Abbrechen")
        if self.hint:
            p.setPen(col(WARN))
            p.setFont(head_font(18, 800))
            p.drawText(QRectF(0, h * 0.23 + 148, w, 30), Qt.AlignmentFlag.AlignCenter, self.hint)
        # Live-Kamerabild (das normale Kamerafenster ist während der Kalibrierung ausgeblendet)
        if self.image is not None:
            ih = h * 0.27
            dst = QRectF(0, 0, ih * self.image.width() / self.image.height(), ih)
            dst.moveCenter(QPointF(w / 2, h * 0.585 + ih / 2))
            soft(p, dst.adjusted(-10, -10, 10, 10), 26, 1.2)
            clip = QPainterPath()
            clip.addRoundedRect(dst, 18, 18)
            p.save()
            p.setClipPath(clip)
            p.drawImage(dst, self.image)
            if self.lm:
                pts = [QPointF(dst.left() + x * dst.width(), dst.top() + y * dst.height()) for x, y in self.lm]
                for wd, c in ((6, col("#ffffff", 170)), (2.4, col(ACCENT))):
                    p.setPen(QPen(c, wd, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
                    for i, j in CONNECTIONS:
                        p.drawLine(pts[i], pts[j])
            p.restore()
        hand = now - self.last_hand < 0.4
        p.setFont(head_font(15, 800))
        p.setPen(col(OK if hand else ERR))
        p.drawText(QRectF(0, h * 0.885, w, 24), Qt.AlignmentFlag.AlignCenter,
                   "● Hand erkannt" if hand else "● Keine Hand im Kamerabild")
        corner = self.CORNERS[self.step]
        if corner:
            center = QPointF(self.INSET if corner[0] == 0 else w - self.INSET,
                             self.INSET if corner[1] == 0 else h - self.INSET)
            for k in range(3):
                rr = 10 + ((now * 30 + k * 14) % 42)
                p.setPen(QPen(col(ACCENT, 255 * (1 - (rr - 10) / 42)), 2))
                p.setBrush(Qt.BrushStyle.NoBrush)
                p.drawEllipse(center, rr, rr)
            p.setBrush(col(ACCENT))
            p.setPen(QPen(col("#ffffff"), 2))
            p.drawEllipse(center, 8, 8)
        else:
            center = QPointF(w / 2, h * 0.5)
        prog = len(self.samples) / self.NEED
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.setPen(QPen(col(SHADOW), 7, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
        p.drawEllipse(center, 46, 46)
        p.setPen(QPen(col(OK if now >= self.wait_until else MUTED), 7, Qt.PenStyle.SolidLine,
                      Qt.PenCapStyle.RoundCap))
        p.drawArc(QRectF(center.x() - 46, center.y() - 46, 92, 92), 90 * 16, int(-prog * 360 * 16))


def compute_calibration(res, w, h, inset):
    """Ecken-Messungen -> Kamerabereich für den ganzen Bildschirm, plus Pinch-Schwellen."""
    tl, tr, br, bl = res[(0, 0)], res[(1, 0)], res[(1, 1)], res[(0, 1)]
    left, right = (tl[0] + bl[0]) / 2, (tr[0] + br[0]) / 2
    top, bottom = (tl[1] + tr[1]) / 2, (bl[1] + br[1]) / 2
    if right - left < 0.08 or bottom - top < 0.06:
        return None
    tx0, tx1, ty0, ty1 = inset / w, 1 - inset / w, inset / h, 1 - inset / h
    sx, sy = (right - left) / (tx1 - tx0), (bottom - top) / (ty1 - ty0)   # Kamera-Einheiten pro Bildschirm
    out = {"left": left - tx0 * sx, "right": left + (1 - tx0) * sx,
           "top": top - ty0 * sy, "bottom": top + (1 - ty0) * sy, "done": True}
    for key, pinched, opened in (("pinch", res["pinch"], res["open_p"]), ("rpinch", res["rpinch"], res["open_r"])):
        on = min(pinched + 0.25 * (opened - pinched), 0.45)
        out[f"{key}_on"], out[f"{key}_off"] = on, max(pinched + 0.4 * (opened - pinched), on + 0.05)
    return out
