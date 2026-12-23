"""Gedächtnis-Seite: schwarze Gedächtnispunkte, die in 3D Netz, Gehirn, Baum, Planeten oder Zeitspirale bilden."""
import logging
import math
import re
import time
from datetime import datetime

import numpy as np
from PySide6.QtCore import QLineF, QPointF, QRectF, Qt, Signal
from PySide6.QtGui import QColor, QPen, QPolygonF
from PySide6.QtWidgets import (QHBoxLayout, QInputDialog, QLabel, QLineEdit, QMessageBox, QPushButton, QScrollArea,
                               QStackedWidget, QVBoxLayout, QWidget)

import shapes3d
from core import ACCENT, ACCENT_TEXT, BG, MUTED, SHADOW, TEXT, german_date
from hud import PAD, Canvas, HudPanel, col, draw_dots, head_font

KIND_COLORS = {"info": "#4f8df5", "person": "#8b5cf6", "ort": "#14a37f", "projekt": "#f08c1a",
               "vorliebe": "#e8558f", "termin": "#d9a21b", "ziel": "#1aa6c4"}
EDGE = "#8d94a3"


def kind_color(kind):
    return KIND_COLORS.get(kind, KIND_COLORS["info"])


def layout(n, edges, dim, steps, seed=1):
    """Kräftebasierte Anordnung (abstoßende Knoten, ziehende Verbindungen) – wie die Obsidian-Graphansicht."""
    rng = np.random.default_rng(seed)
    pos = rng.normal(0, 1, (n, dim))
    if n < 2:
        return pos * 0
    e = np.array(edges, dtype=int).reshape(-1, 2)
    steps = max(12, int(steps * min(1, (250 / n) ** 2)))                 # Aufwand wächst mit n²: große Netze gröber anordnen
    for i in range(steps):
        alpha = 0.1 * (1 - i / steps) + 0.01
        pos = sim_step(pos, e, alpha)
    pos -= pos.mean(0)
    return pos / max(np.abs(pos).max(), 1e-6)


def sim_step(pos, e, alpha):
    d = pos[:, None, :] - pos[None, :, :]
    dist2 = (d ** 2).sum(-1) + 0.01
    force = (d / dist2[..., None]).sum(1) * 0.6                         # Abstoßung ~ 1/r
    if len(e):
        delta = pos[e[:, 1]] - pos[e[:, 0]]
        length = np.linalg.norm(delta, axis=1, keepdims=True) + 1e-6
        pull = delta * ((length - 0.6) / length) * 0.9                    # Federn
        np.add.at(force, e[:, 0], pull)
        np.add.at(force, e[:, 1], -pull)
    force -= pos * 0.08                                                  # leicht zur Mitte
    step = force * alpha
    norm = np.linalg.norm(step, axis=1, keepdims=True)
    return pos + step * np.minimum(1, 0.25 / (norm + 1e-9))


class MemoryModel:
    """Momentaufnahme des Gedächtnisses als Arrays (für alle Ansichten gleich)."""

    def __init__(self, memory):
        with memory.lock:
            self.titles = sorted(memory.nodes)
            self.nodes = dict(memory.nodes)
            edges = list(memory.edges)
        idx = {t: i for i, t in enumerate(self.titles)}
        self.edges = np.array([(idx[a], idx[b]) for a, b in edges if a in idx and b in idx], int).reshape(-1, 2)
        self.degree = np.bincount(self.edges.ravel(), minlength=len(self.titles)) if len(self.titles) else np.zeros(0)
        self.colors = [kind_color(self.nodes[t]["kind"]) for t in self.titles]
        self.version = memory.version

    def neighbors(self, i):
        e = self.edges
        return set(e[e[:, 0] == i, 1]) | set(e[e[:, 1] == i, 0])


class MemoryCanvas(Canvas):
    selected = Signal(str)
    LABEL_BG, LABEL_FG, LABEL_LINE = "#f7f8fa", TEXT, SHADOW

    def __init__(self, memory):
        super().__init__()
        self.memory = memory
        self.model = None
        self.hover = self.sel = None
        self.filter = ""
        self.screen_pos = np.zeros((0, 2))
        self.setMouseTracking(True)
        self.t0 = time.monotonic()

    def ensure_model(self):
        if self.model is None or self.model.version != self.memory.version:
            old = self.model
            self.model = MemoryModel(self.memory)
            self.rebuild(old)
            if self.sel is not None and old and old.titles[self.sel] in self.model.titles:
                self.sel = self.model.titles.index(old.titles[self.sel])
            else:
                self.sel = None
            self.hover = None

    def rebuild(self, old):
        pass

    def matches(self, i):
        if not self.filter:
            return True
        t = self.model.titles[i]
        return self.filter in t.lower() or self.filter in self.model.nodes[t]["text"].lower()

    def focus_set(self):
        """Hervorgehobene Knoten: Auswahl/Hover + Nachbarn."""
        center = self.hover if self.hover is not None else self.sel
        if center is None:
            return None
        return self.model.neighbors(center) | {center}

    def paint_label(self, p, pt, text, alpha=1.0, size=12, bold=False, avoid=None):
        """avoid: Liste schon gezeichneter Beschriftungen – überlappende werden ausgelassen (Hover zeigt sie)."""
        p.setFont(head_font(size, bold))
        text = text if len(text) <= 34 else text[:32] + "…"
        fm = p.fontMetrics()
        w = fm.horizontalAdvance(text) + 18
        r = QRectF(pt.x() - w / 2, pt.y() + 2, w, fm.height() + 6)
        if avoid is not None:
            if any(r.intersects(o) for o in avoid):
                return
            avoid.append(r)
        p.setPen(QPen(col(self.LABEL_LINE, 160 * alpha), 1))
        p.setBrush(col(self.LABEL_BG, 235 * alpha))
        p.drawRoundedRect(r, r.height() / 2, r.height() / 2)
        p.setPen(col(self.LABEL_FG, 255 * alpha))
        p.drawText(r, Qt.AlignmentFlag.AlignCenter, text)

    def pick(self, pos, radius=14):
        if not len(self.screen_pos):
            return None
        d = np.hypot(self.screen_pos[:, 0] - pos.x(), self.screen_pos[:, 1] - pos.y())
        i = int(np.argmin(d))
        return i if d[i] < radius else None

    def paint_hint(self, p, text):
        p.setFont(head_font(12, 700))
        p.setPen(col(MUTED))
        p.drawText(QRectF(0, self.height() - 26, self.width(), 20), Qt.AlignmentFlag.AlignCenter, text)

    def mouseMoveEvent(self, e):
        if self.model:
            self.hover = self.pick(e.position())
            self.setCursor(Qt.CursorShape.PointingHandCursor if self.hover is not None else Qt.CursorShape.ArrowCursor)

    def leaveEvent(self, e):
        self.hover = None

    def select_index(self, i):
        self.sel = i
        if i is not None:
            self.selected.emit(self.model.titles[i])

    def select_title(self, title):
        self.ensure_model()
        self.sel = self.model.titles.index(title) if title in self.model.titles else None



KIND_NAMES = {"info": "Wissen", "person": "Personen", "ort": "Orte", "projekt": "Projekte", "vorliebe": "Vorlieben",
              "termin": "Termine", "ziel": "Ziele"}


class OrbitMixin:
    """Ziehen dreht, Rad zoomt, Klick wählt aus, Wischen wechselt die Ansicht (für 3D-Ansichten)."""
    PITCH, DIST, ZOOM = (0.05, 1.5), (3.5, 20), 1.05

    def project(self, P):
        """3D-Punkte (y nach unten, z nach hinten) -> Bildschirm, Tiefe, Maßstab."""
        w, h = self.width(), self.height()
        cy, sy, cp, sp = math.cos(self.yaw), math.sin(self.yaw), math.cos(self.pitch), math.sin(self.pitch)
        x, y, z = P[:, 0], P[:, 1], P[:, 2]
        x, z = x * cy + z * sy, -x * sy + z * cy
        y, z = y * cp - z * sp, y * sp + z * cp
        s = min(w, h) * self.ZOOM / (self.dist + z)
        return np.stack([w / 2 + x * s, h / 2 + y * s], 1), z, s

    def mousePressEvent(self, e):
        self.flick_start(e)
        self.press = (e.position(), self.yaw, self.pitch, self.pick(e.position()))

    def mouseMoveEvent(self, e):
        if self.press and e.buttons():
            start, yaw, pitch, _ = self.press
            d = e.position() - start
            self.yaw, self.pitch = yaw + d.x() * 0.008, max(self.PITCH[0], min(self.PITCH[1], pitch + d.y() * 0.006))
            return
        MemoryCanvas.mouseMoveEvent(self, e)

    def mouseReleaseEvent(self, e):
        start, yaw, pitch, i = self.press or (e.position(), self.yaw, self.pitch, None)
        if self.flick_end(e):
            self.yaw, self.pitch = yaw, pitch
        elif (e.position() - start).manhattanLength() < 6:
            self.select_index(i)
        self.press = None

    def wheelEvent(self, e):
        if not self.wheel_swipe(e):
            self.dist = min(max(self.dist * 0.999 ** e.angleDelta().y(), self.DIST[0]), self.DIST[1])


WORDS_STOP = set("""der die das den dem des ein eine einer eines einem einen und oder aber ich du er sie es wir ihr mein
meine meinen meinem dein deine sein seine ist sind war waren bin bist hat haben habe hatte mit von für auf aus bei nach
zu zum zur im in am an als auch nicht noch nur sehr gern gerne dass wenn weil wie was wer wo so schon dann denn mal
immer ganz viel viele mehr kann können will wird werden wurde doch sich mich mir dir dich uns euch ihm ihn ihre dieser
diese dieses jetzt hier da oft gibt etwas alles einen über unter vor durch ohne gegen bis seit beim vom""".split())
DOT = "#0b0c0f"


def info_atoms(title, text, limit=300):
    """Kleinste Informationen einer Notiz: ihre Begriffe (ohne Füllwörter, ohne Doppelte)."""
    seen, out = {title.lower()}, []
    for w in re.findall(r"[\wäöüßÄÖÜ-]{3,}", text):
        k = w.lower().strip("-")
        if k not in seen and k not in WORDS_STOP and not k.isdigit():
            seen.add(k)
            out.append(w.strip("-"))
            if len(out) >= limit:
                break
    return out


class FormView(OrbitMixin, MemoryCanvas):
    """Gedächtnis aus schwarzen Punkten in 3D: große Punkte = Notizen, kleine = einzelne Informationen darin.
    Je nach form fliegen dieselben Punkte zu einer Gestalt zusammen; feine Punkte sind noch freie Plätze.
    extras(): weiteres echtes Wissen als Liste {"name", "items", "ring"}: ring=True legt alles ohne Bezug zu den
    Notizen beim Netz auf den äußeren Ring (passende Einträge wandern zur Notiz)."""
    PITCH, DIST, ZOOM = (-1.5, 1.5), (1.0, 12), 1.25

    def __init__(self, memory, extras=None, form=None, name="Netz", hint="", pitch=0.12, dist=3.2):
        super().__init__(memory)
        self.extras, self.form, self.NAME, self.hint = extras or (lambda: []), form, name, hint
        self.yaw, self.pitch, self.dist, self.press = -0.6, pitch, dist, None
        self.hover_atom = self.hover_extra = None
        self.H, self.born = 0, time.monotonic()
        self.hub_screen = self.atom_screen = np.zeros((0, 2))

    def showEvent(self, e):
        self.born = time.monotonic()                              # Punkte fliegen beim Öffnen in Form
        super().showEvent(e)

    def rebuild(self, old):
        m = self.model
        n = len(m.titles)
        try:
            groups = [g for g in self.extras() if g.get("items")]
        except Exception:
            logging.exception("Zusatzwissen für das Gedächtnis")
            groups = []
        titles = {t.lower(): i for i, t in enumerate(m.titles)}
        logs = sorted(t for t in m.titles if m.nodes[t]["kind"] == "verlauf")
        items = [[] if t in logs[:-7] else info_atoms(t, m.nodes[t]["text"]) for t in m.titles]    # Wörter der letzten 7 Tage
        self.ex_names, ring_hubs = [], set()
        for g in groups:
            rest = []
            for x in g["items"][:600]:
                hit = titles.get(str(x).lower())
                rest.append(str(x)[:60]) if hit is None else items[hit].append(f"{x} ({g['name']})")
            if rest:
                if g.get("ring"):
                    ring_hubs.add(n + len(self.ex_names))
                self.ex_names.append(g["name"])
                items.append(rest)
        self.H = H = len(items)
        self.atom_word = [w for ws in items for w in ws]
        own = self.atom_owner = np.repeat(np.arange(H), [len(ws) for ws in items]).astype(int)
        self.counts = np.bincount(own, minlength=H)
        kinds = [m.nodes[t]["kind"] if m.nodes[t]["kind"] in KIND_COLORS else "info" for t in m.titles] + \
            ["extra"] * (H - n)
        self.kinds = kinds
        net, ring = self._net(items, ring_hubs)
        rng = np.random.default_rng(2)
        self.omega = self.wind = self.ring = None
        self.normal = np.zeros((H + len(own), 3))
        if self.form is None:
            self.target, self.ring = net, ring
            self.start = rng.normal(0, 0.6, net.shape)
        else:
            self._fill_form(net, own, kinds, rng)
        # echte Querverbindungen: gleicher Begriff in zwei Notizen, oder Begriff = Titel einer Notiz
        first, pairs = {}, [(a, b) for a, b in m.edges.tolist()]
        for a, w in enumerate(self.atom_word):
            k = w.lower()
            if k in first and own[first[k]] != own[a]:
                pairs.append((H + first[k], H + a))
            first.setdefault(k, a)
            if k in titles and titles[k] != own[a]:
                pairs.append((H + a, titles[k]))
        self.lines = np.array(pairs[:4000], int).reshape(-1, 2)

    def _net(self, items, ring_hubs):
        """Freies Netz: Verbundenes liegt nah beieinander, Unverbundenes auf dem Ring. Zeilen: Notizen, Begriffe."""
        m, H = self.model, len(items)
        linked = [i for i in range(len(m.titles)) if m.degree[i] > 0]
        hubs = np.zeros((H, 3))
        if linked:
            idx = {i: k for k, i in enumerate(linked)}
            hubs[linked] = layout(len(linked), [(idx[a], idx[b]) for a, b in m.edges.tolist()], 3, 160) * 0.75
        free = [i for i in range(len(m.titles), H) if i not in ring_hubs]
        if free:
            hubs[free] = shapes3d.ball(len(free), 0.85)[0]
        rows, on_ring = [], [i for i in range(len(m.titles)) if m.degree[i] == 0]
        row = H
        for i, ws in enumerate(items):
            p = shapes3d.ball(max(len(ws), 1), 1.0)[0][:len(ws)]
            k = np.arange(len(ws))
            rows.append(hubs[i] + p * (0.05 + 0.024 * math.sqrt(len(ws))) * (0.6 + 0.4 * ((k * 0.618) % 1))[:, None])
            if i in ring_hubs:
                on_ring += [i, *range(row, row + len(ws))]
            row += len(ws)
        P = np.concatenate([hubs, *rows]) if rows else hubs
        a = 2 * np.pi * np.arange(len(on_ring)) / max(len(on_ring), 1)
        r = 1.12 * (1 + 0.05 * ((np.arange(len(on_ring)) * 7) % 3 - 1))
        return P, (np.array(on_ring, int), np.stack([np.cos(a) * r, np.sin(a) * r], 1))

    def _fill_form(self, net, own, kinds, rng):
        """Jede Notiz bekommt den Platz am Ort ihrer Art, ihre Begriffe die freien Plätze direkt daneben."""
        m, H, need = self.model, len(kinds), len(net)
        counts = {k: 0 for k in shapes3d.KINDS}
        for i, k in enumerate(kinds):
            counts[k] = counts.get(k, 0) + 1 + int(self.counts[i])
        s = shapes3d.SHAPES[self.form](max(9000, int(need * 1.8)), counts)
        S, free = s["P"], np.ones(len(s["P"]), bool)
        slot = np.zeros(need, int)
        first = np.concatenate([[0], np.cumsum(self.counts)[:-1]]).astype(int) if H else []
        order = sorted(range(H), key=lambda i: m.nodes[m.titles[i]]["created"] if i < len(m.titles) else 1e18)
        for rank, i in enumerate(order):
            at = s["path"]((rank + 0.5) / max(len(m.titles), 1)) if "path" in s and i < len(m.titles) \
                else s["anchors"][kinds[i]]
            for rows in ([i], range(H + first[i], H + first[i] + int(self.counts[i]))):
                if not len(rows):
                    continue
                d = ((S - at) ** 2).sum(1) + 1e3 * ~s["core"] + 1e6 * ~free
                best = np.argpartition(d, len(rows) - 1)[:len(rows)]
                slot[list(rows)] = best[np.argsort(d[best])]
                free[best] = False
                at = S[slot[i]]
        full = np.concatenate([slot, np.nonzero(free)[0]])
        self.target, self.normal = S[full], s["N"][full]
        self.omega = s["omega"][full] if "omega" in s else None
        self.wind = s["wind"][full] if "wind" in s else None
        self.start = np.concatenate([net, rng.normal(0, 0.6, (len(full) - need, 3))])

    def positions(self, t):
        P = self.target
        if self.omega is not None:                                # Planeten kreisen
            c, s = np.cos(self.omega * t), np.sin(self.omega * t)
            P = np.stack([P[:, 0] * c - P[:, 2] * s, P[:, 1], P[:, 0] * s + P[:, 2] * c], 1)
        if self.wind is not None:                                 # Baum wiegt sich
            P = P + np.stack([self.wind * np.sin(t * 1.2 + P[:, 2] * 2), 0 * t * self.wind,
                              self.wind * np.cos(t * 0.9 + P[:, 0] * 2)], 1)
        if self.ring is not None and len(self.ring[0]):           # Ring schaut immer zur Kamera
            cy, sy, cp, sp = math.cos(self.yaw), math.sin(self.yaw), math.cos(self.pitch), math.sin(self.pitch)
            P = P.copy()
            P[self.ring[0]] = self.ring[1] @ np.array([[cy, 0, sy], [sy * sp, cp, -cy * sp]])
        u = min(1.0, (time.monotonic() - self.born) / 1.6)
        u = 1 - (1 - u) ** 3
        return P if u >= 1 else self.start * (1 - u) + P * u

    def pick(self, pos, radius=12):
        """Notiz unter der Maus – andere Wissensgebiete und Begriffe nur zum Anzeigen (hover_extra/hover_atom)."""
        self.hover_atom = self.hover_extra = None
        n = len(self.model.titles) if self.model else 0
        for pts, reach in ((self.hub_screen, radius), (self.atom_screen, 7)):
            if len(pts):
                d = np.hypot(pts[:, 0] - pos.x(), pts[:, 1] - pos.y())
                i = int(np.argmin(d))
                if d[i] < reach:
                    if pts is self.atom_screen:
                        self.hover_atom, i = i, int(self.atom_owner[i])
                    if i < n:
                        return i
                    self.hover_extra = i - n
                    return None
        return None

    def _points(self, p, pts, color, alpha, size):
        if len(pts):
            p.setPen(QPen(col(color, alpha), size, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
            p.drawPoints(QPolygonF([QPointF(x, y) for x, y in pts.tolist()]))

    def render(self, p):
        self.ensure_model()
        p.fillRect(self.rect(), QColor(BG))
        if self.press is None:
            self.yaw += 0.0022
        m, H, w, h = self.model, self.H, self.width(), self.height()
        n, need = len(m.titles), H + len(self.atom_owner)
        t = time.monotonic() - self.t0
        k = min(w, h) / 700
        sp, z, s = self.project(self.positions(t))
        self.hub_screen, self.atom_screen, self.screen_pos = sp[:H], sp[H:need], sp[:n]
        near = np.clip(0.5 - z / 2, 0, 1)                         # 1 = vorne, 0 = hinten
        cy, sy, cp, spi = math.cos(self.yaw), math.sin(self.yaw), math.cos(self.pitch), math.sin(self.pitch)
        spin = self.normal
        if self.omega is not None:
            c_, s_ = np.cos(self.omega * t), np.sin(self.omega * t)
            spin = np.stack([spin[:, 0] * c_ - spin[:, 2] * s_, spin[:, 1], spin[:, 0] * s_ + spin[:, 2] * c_], 1)
        back = spin @ np.array([-sy * cp, spi, cy * cp]) > 0.15   # Rückseite der Form
        focus = self.focus_set()
        lit = set(focus or ()) | {i for i in range(n) if self.filter and self.matches(i)}
        own = np.concatenate([np.arange(H), self.atom_owner])
        hot = np.isin(own, list(lit)) if lit else np.zeros(need, bool)
        if self.filter:
            hot[H:] |= np.array([self.filter in x.lower() for x in self.atom_word], bool)
        # freie Plätze: blass, nur Vorderseite
        rest = np.nonzero(~back[need:])[0] + need
        dots = [(sp[rest], (0.8 + 0.45 * near[rest]) * k, np.interp(near[rest], (0, 0.45, 0.6, 1), (80, 110, 170, 205)), 0)]
        if len(self.lines):
            a, b = self.lines[:, 0], self.lines[:, 1]
            seg = np.hstack([sp[a], sp[b]])
            soft = 0.35 if self.form else 1.0                     # in Formen treten Linien zurück
            on = hot[a] & hot[b]
            main = (a < n) & (b < n)
            for sel, color, alpha, wd in ((~on & ~main, DOT, 14 * soft, 1), (~on & main, DOT, 90 * soft, 1.2), (on, ACCENT, 190, 1.6)):
                p.setPen(QPen(col(color, alpha), wd))
                p.drawLines([QLineF(*r) for r in seg[sel].tolist()])
            q = seg[main]                                         # Signale wandern zwischen verbundenen Notizen
            u = ((t * 0.35 + np.arange(len(q)) * 0.37) % 1)[:, None]
            dots.append((q[:, :2] * (1 - u) + q[:, 2:] * u, 1.6 * k, 200, 0))
        az, ap, ah, ab = near[H:need], sp[H:need], hot[H:], back[H:need]
        dots.append((ap, (1.7 + 1.1 * az) * k, np.where(ab, 90, 170 + 85 * az), 0))
        degree = np.concatenate([m.degree, np.zeros(H - n)])
        r = (4.2 + 0.3 * np.sqrt(self.counts) + 0.8 * np.sqrt(degree)) * (0.65 + 0.6 * near[:H]) * k
        dots.append((sp[:H], r, np.where(back[:H], 130, 255), 1.5))
        draw_dots(p, w, h, dots)
        self._points(p, ap[ah], ACCENT, 255, 5.6 * k)
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.setPen(QPen(col(ACCENT), 2.4))
        for i in lit | ({self.sel} if self.sel is not None else set()):
            p.drawEllipse(QPointF(*sp[i]), r[i] + 4, r[i] + 4)
        self._labels(p, sp, z, near, back, focus)
        text = self.hint if need else "Noch keine Erinnerungen. Sag: „Infiniti, merk dir, dass ich gerne Pizza esse.“"
        self.paint_hint(p, f"{need} Punkte · {text}")

    def _labels(self, p, sp, z, near, back, focus):
        m, n = self.model, len(self.model.titles)
        names, placed = m.titles + self.ex_names, []
        hov = self.hover if self.hover is not None else None if self.hover_extra is None else n + self.hover_extra
        if hov is not None and hov < len(names):
            text, at = names[hov], sp[hov]
            if self.hover_atom is not None:
                text, at = f"{self.atom_word[self.hover_atom]}  ·  {text}", sp[self.H + self.hover_atom]
            self.paint_label(p, QPointF(*at) + QPointF(0, 10), text, 1.0, 13, True, avoid=placed)
        if self.form in ("human", "tree", "planets") and focus is None:       # Namen der Bereiche
            for kind in dict.fromkeys(self.kinds):
                rows = [i for i, x in enumerate(self.kinds) if x == kind]
                top = sp[min(rows, key=lambda i: sp[i][1])]
                self.paint_label(p, QPointF(*top) - QPointF(0, 34), KIND_NAMES.get(kind, "Dieser PC"), 1.0, 13, True,
                                 avoid=placed)
        for i in np.argsort(z[:self.H]):
            if (focus and i in focus) or (focus is None and not back[i] and (
                    self.dist < 2.3 or self.form == "spiral" and near[i] > 0.5 or
                    self.form is None and (i >= n or m.degree[i] >= 2))):
                text = names[i]
                if self.form == "spiral" and i < n:
                    text += f" · {datetime.fromtimestamp(m.nodes[text]['created']):%d.%m.%y}"
                self.paint_label(p, QPointF(*sp[i]) + QPointF(0, 9), text, 1.0, 11, avoid=placed)


class MemoryPage(QWidget):
    """Ganze Seite: Kopfzeile mit Ansichten, Suche, Zeichenfläche und Detailkarte."""
    back = Signal()

    def __init__(self, memory, extras=None):
        super().__init__()
        self.memory = memory
        turn = " · Ziehen dreht, Rad zoomt"
        self.views = [FormView(memory, extras, *v) for v in (
            (None, "Netz", "groß = Notizen, klein = einzelne Informationen, Ring = ohne Verbindung" + turn),
            ("human", "Gehirn", "dicke Punkte = Erinnerungen, feine = noch frei" + turn),
            ("tree", "Baum", "jeder Ast ist eine Art von Wissen, feine Punkte = noch frei" + turn, 0.05),
            ("planets", "Planeten", "jede Art von Wissen ist ein Planet, die Sonne ist dieser PC" + turn, 0.45, 4.3),
            ("spiral", "Zeit", "unten alt, oben neu" + turn, 0.25))]
        self.stack = QStackedWidget()
        for v in self.views:
            self.stack.addWidget(v)
            v.swipe.connect(self._swipe)
            v.selected.connect(self.show_note)

        back = QPushButton("←  Infiniti")
        back.clicked.connect(self.back)
        title = QLabel("Gedächtnis")
        title.setStyleSheet(f"color:{TEXT}; font-size:26px; font-weight:800;")
        self.tabs = []
        tabs = QHBoxLayout()
        for i, v in enumerate(self.views):
            b = QPushButton(v.NAME)
            b.setCheckable(True)
            b.setObjectName("tab")
            b.clicked.connect(lambda _=False, i=i: self.set_view(i))
            tabs.addWidget(b)
            self.tabs.append(b)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Im Gedächtnis suchen …")
        self.search.setFixedWidth(240)
        self.search.textChanged.connect(self._filter)
        self.count = QLabel()
        self.count.setStyleSheet(f"color:{MUTED};")
        add = QPushButton("+ Notiz")
        add.clicked.connect(self._add)
        top = QHBoxLayout()
        top.addWidget(back)
        top.addSpacing(14)
        top.addWidget(title)
        top.addSpacing(24)
        top.addLayout(tabs)
        top.addStretch()
        top.addWidget(self.count)
        top.addWidget(self.search)
        top.addWidget(add)

        self.detail = HudPanel("Notiz")
        self.detail.setFixedWidth(330)
        self.d_title = QLabel()
        self.d_title.setStyleSheet(f"color:{TEXT}; font-size:22px; font-weight:800;")
        self.d_title.setWordWrap(True)
        self.d_meta = QLabel()
        self.d_meta.setStyleSheet(f"color:{MUTED};")
        self.d_text = QLabel()
        self.d_text.setWordWrap(True)
        self.d_text.setStyleSheet(f"color:{TEXT}; font-size:15px;")
        self.d_links = QLabel()
        self.d_links.setWordWrap(True)
        self.d_links.linkActivated.connect(self._goto)
        delete = QPushButton("Löschen")
        delete.clicked.connect(self._delete)
        close = QPushButton("Schließen")
        close.clicked.connect(lambda: (self.detail.hide(), self._select(None)))
        self.d_text.setAlignment(Qt.AlignmentFlag.AlignTop)
        self.d_text.setTextFormat(Qt.TextFormat.PlainText)
        scroll = QScrollArea()                   # ein ganzer Tag Verlauf ist länger als das Fenster
        scroll.setWidgetResizable(True)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setStyleSheet("QScrollArea, QScrollArea > QWidget > QWidget { background: transparent; border: 0; }")
        scroll.setWidget(self.d_text)
        self.d_links.setMaximumHeight(160)
        for wdg in (self.d_title, self.d_meta):
            self.detail.lay.addWidget(wdg)
        self.detail.lay.addWidget(scroll, 1)
        self.detail.lay.addWidget(self.d_links)
        row = QHBoxLayout()
        row.addWidget(delete)
        row.addWidget(close)
        self.detail.lay.addLayout(row)
        self.detail.hide()

        hint = QLabel("Wischen oder ← → wechselt die Ansicht · Esc = zurück · Klick auf einen Punkt zeigt die Notiz")
        hint.setStyleSheet(f"color:{MUTED}; font-size:12px;")
        frame = HudPanel()                       # Zeichenfläche liegt in einer weichen Karte
        frame.lay.setContentsMargins(PAD + 14, PAD + 14, PAD + 14, PAD + 14)
        frame.lay.addWidget(self.stack)
        body = QHBoxLayout()
        body.setSpacing(0)
        body.addWidget(frame, 1)
        body.addWidget(self.detail)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(24, 18, 24, 12)
        lay.setSpacing(6)
        lay.addLayout(top)
        lay.addLayout(body, 1)
        lay.addWidget(hint)
        self.current_title = None
        self.set_view(0)

    def set_view(self, i):
        i %= len(self.views)
        self.stack.setCurrentIndex(i)
        for k, b in enumerate(self.tabs):
            b.setChecked(k == i)
        if self.current_title:
            self.views[i].select_title(self.current_title)
        self.refresh_count()

    def _swipe(self, direction):
        i = self.stack.currentIndex()
        if direction > 0 and i == 0:                 # nach rechts auf der ersten Ansicht: zurück zur Startseite
            self.back.emit()
        else:
            self.set_view(i - direction)

    def keyPressEvent(self, e):
        if e.key() == Qt.Key.Key_Escape:
            self.back.emit()
        elif e.key() == Qt.Key.Key_Right:
            self.set_view(self.stack.currentIndex() + 1)
        elif e.key() == Qt.Key.Key_Left:
            self.set_view(self.stack.currentIndex() - 1)

    def refresh_count(self):
        self.count.setText(f"{len(self.memory.nodes)} Punkte · {len(self.memory.edges)} Verbindungen   ")

    def _filter(self, text):
        for v in self.views:
            v.filter = text.strip().lower()

    def _select(self, title):
        self.current_title = title
        for v in self.views:
            v.select_title(title) if title else setattr(v, "sel", None)

    def show_note(self, title):
        n = self.memory.nodes.get(title)
        if not n:
            return
        self._select(title)
        self.d_title.setText(title)
        self.d_meta.setText(f"{n['kind'].capitalize()} · {german_date(datetime.fromtimestamp(n['created']))}"
                            + (" · noch leer" if n["ghost"] else ""))
        self.d_text.setText(n["text"] or "–")
        links = self.memory.neighbors(title)[:30]
        self.d_links.setText("Verbunden mit:<br>" + " · ".join(
            f'<a style="color:{ACCENT_TEXT}; font-weight:700" href="{t}">{t}</a>' for t in links) if links else "Keine Verbindungen")
        self.detail.show()

    def _goto(self, title):
        self.show_note(title)

    def _delete(self):
        t = self.current_title
        if t and QMessageBox.question(self, "Löschen", f"„{t}“ aus dem Gedächtnis löschen?") == \
                QMessageBox.StandardButton.Yes:
            self.memory.delete(t)
            self.detail.hide()
            self._select(None)
            self.refresh_count()

    def _add(self):
        title, ok = QInputDialog.getText(self, "Neue Notiz", "Titel (kurz, z. B. „Lieblingsessen“):")
        if not ok or not title.strip():
            return
        text, _ = QInputDialog.getText(self, "Neue Notiz", "Information:")
        links, _ = QInputDialog.getText(self, "Neue Notiz", "Verbunden mit (durch Komma getrennt):")
        self.memory.add(title, text, [x.strip() for x in links.split(",") if x.strip()])
        self.refresh_count()
        self.show_note(title.strip())

    def paintEvent(self, e):
        from PySide6.QtGui import QPainter
        QPainter(self).fillRect(self.rect(), QColor(BG))
