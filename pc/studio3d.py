"""3D-Studio: Modelle aus Bauteilen (Würfel, Kugel, Zylinder …), Animationen, eigener 3D-Renderer und Export.

Szene (JSON, so erzeugt sie die KI):
{"name": "Roboter", "duration": 4,
 "parts": [{"name": "Kopf", "shape": "box", "pos": [0, 2, 0], "size": [0.8, 0.7, 0.7], "rot": [0, 0, 0],
            "color": "#cfd6e0", "parent": "Körper", "offset": [0, 0, 0],
            "anim": [{"type": "spin", "axis": "y", "speed": 45}],
            "keys": [{"t": 0, "pos": [0, 2, 0]}, {"t": 2, "pos": [0, 2.3, 0]}]}]}
Einheiten: 1 = 1 Meter, Boden bei y = 0, Winkel in Grad. size = volle Ausdehnung (x, y, z).
"""
import json
import math
import re
import time
from pathlib import Path

import cv2
import numpy as np
from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import QColor, QImage, QPainter, QRadialGradient
from PySide6.QtWidgets import (QComboBox, QFileDialog, QHBoxLayout, QLabel, QLineEdit, QListWidget, QMessageBox,
                               QPushButton, QVBoxLayout, QWidget)

from core import ACCENT, BG, DATA_DIR, MUTED, SHADOW, TEXT
from hud import PAD, Canvas, HudPanel, SoftChip, col, head_font, show_array

SCENES_DIR = DATA_DIR / "3D"
SHAPES = ("box", "sphere", "cylinder", "cone", "torus", "pyramid", "plane")
ANIMS = ("spin", "bounce", "float", "pulse", "swing", "orbit")
MAX_PARTS = 300

# ---------- Formen (Einheitsgröße 1, Mitte im Ursprung) ----------
_mesh_cache = {}


def mesh(shape):
    """(Ecken Nx3, Dreiecke Mx3) einer Form mit Ausdehnung 1 in jeder Richtung."""
    if shape in _mesh_cache:
        return _mesh_cache[shape]
    if shape == "box":                                   # Seiten als 3x3-Raster: genauere Tiefen-Sortierung
        n, v, f = 3, [], []
        for axis in range(3):
            for sign in (-.5, .5):
                u_ax, w_ax = [a for a in range(3) if a != axis]
                base = len(v)
                for i in range(n + 1):
                    for j in range(n + 1):
                        q = [0.0, 0.0, 0.0]
                        q[axis], q[u_ax], q[w_ax] = sign, -.5 + i / n, -.5 + j / n
                        v.append(q)
                flip = (sign > 0) != (axis == 1)
                for i in range(n):
                    for j in range(n):
                        a, b, c, d = (base + i * (n + 1) + j, base + (i + 1) * (n + 1) + j,
                                      base + (i + 1) * (n + 1) + j + 1, base + i * (n + 1) + j + 1)
                        f += [(a, b, c), (a, c, d)] if flip else [(a, c, b), (a, d, c)]
    elif shape == "sphere":
        la, lo = 10, 16
        v = [(0, .5, 0)]
        for i in range(1, la):
            th = math.pi * i / la
            for j in range(lo):
                ph = 2 * math.pi * j / lo
                v.append((.5 * math.sin(th) * math.cos(ph), .5 * math.cos(th), .5 * math.sin(th) * math.sin(ph)))
        v.append((0, -.5, 0))
        v, f = np.array(v), []
        for j in range(lo):
            f.append((0, 1 + (j + 1) % lo, 1 + j))
        for i in range(la - 2):
            for j in range(lo):
                a, b = 1 + i * lo + j, 1 + i * lo + (j + 1) % lo
                f += [(a, b, b + lo), (a, b + lo, a + lo)]
        last = len(v) - 1
        for j in range(lo):
            f.append((last, 1 + (la - 2) * lo + j, 1 + (la - 2) * lo + (j + 1) % lo))
    elif shape in ("cylinder", "cone"):
        n = 24
        top_r = .5 if shape == "cylinder" else 0.0
        ring = [(.5 * math.cos(2 * math.pi * j / n), -.5, .5 * math.sin(2 * math.pi * j / n)) for j in range(n)]
        top = [(top_r * math.cos(2 * math.pi * j / n), .5, top_r * math.sin(2 * math.pi * j / n)) for j in range(n)]
        v = np.array(ring + top + [(0, -.5, 0), (0, .5, 0)])
        cb, ct, f = 2 * n, 2 * n + 1, []
        for j in range(n):
            k = (j + 1) % n
            f += [(j, n + j, n + k), (j, n + k, k), (cb, j, k)]
            if shape == "cylinder":
                f.append((ct, n + k, n + j))
    elif shape == "torus":
        a, b, R, r = 20, 10, .375, .125
        v = np.array([((R + r * math.cos(2 * math.pi * j / b)) * math.cos(2 * math.pi * i / a),
                       r * math.sin(2 * math.pi * j / b),
                       (R + r * math.cos(2 * math.pi * j / b)) * math.sin(2 * math.pi * i / a))
                      for i in range(a) for j in range(b)])
        f = []
        for i in range(a):
            for j in range(b):
                p0, p1 = i * b + j, ((i + 1) % a) * b + j
                p2, p3 = ((i + 1) % a) * b + (j + 1) % b, i * b + (j + 1) % b
                f += [(p0, p3, p2), (p0, p2, p1)]
        v[:, 1] *= 4                                     # Ausdehnung in y = 1 (wird mit size skaliert)
    elif shape == "pyramid":
        v = np.array([(-.5, -.5, -.5), (.5, -.5, -.5), (.5, -.5, .5), (-.5, -.5, .5), (0, .5, 0)])
        f = [(0, 1, 2), (0, 2, 3), (0, 4, 1), (1, 4, 2), (2, 4, 3), (3, 4, 0)]
    else:                                                # plane
        v = np.array([(-.5, 0, -.5), (.5, 0, -.5), (.5, 0, .5), (-.5, 0, .5)])
        f = [(0, 2, 1), (0, 3, 2)]
    _mesh_cache[shape] = (np.asarray(v, float), np.asarray(f, int))
    return _mesh_cache[shape]


# ---------- Szene prüfen (Eingabe kommt von einer KI: alles begrenzen) ----------

def _vec(x, default, lo=-1000, hi=1000):
    try:
        out = [float(x[i]) for i in range(3)]
    except (TypeError, ValueError, IndexError, KeyError):
        return list(default)
    return [min(max(v, lo), hi) if math.isfinite(v) else d for v, d in zip(out, default)]


def _num(x, default, lo, hi):
    try:
        v = float(x)
    except (TypeError, ValueError):
        return default
    return min(max(v, lo), hi) if math.isfinite(v) else default


def normalize_scene(data):
    """Prüft und vervollständigt eine Szene. Wirft ValueError, wenn sie unbrauchbar ist."""
    if isinstance(data, str):
        data = json.loads(data)
    if not isinstance(data, dict) or not isinstance(data.get("parts"), list) or not data["parts"]:
        raise ValueError("Die Szene braucht mindestens ein Bauteil (parts).")
    parts, names = [], set()
    for i, p in enumerate(data["parts"][:MAX_PARTS]):
        if not isinstance(p, dict):
            continue
        shape = str(p.get("shape", "box")).lower()
        shape = {"cube": "box", "würfel": "box", "kugel": "sphere", "ball": "sphere", "zylinder": "cylinder",
                 "kegel": "cone", "ring": "torus", "donut": "torus", "pyramide": "pyramid", "ebene": "plane"}.get(
            shape, shape)
        if shape not in SHAPES:
            shape = "box"
        name = str(p.get("name") or f"Teil {i + 1}")[:40]
        while name in names:
            name += "'"
        names.add(name)
        color = QColor(str(p.get("color", "#d9dde5")))
        anims = []
        for a in (p.get("anim") or [])[:6] if isinstance(p.get("anim"), list) else []:
            if isinstance(a, dict) and a.get("type") in ANIMS:
                anims.append({"type": a["type"], "axis": a.get("axis") if a.get("axis") in ("x", "y", "z") else "y",
                              "speed": _num(a.get("speed"), 1.0 if a["type"] in ("bounce", "float", "pulse", "swing")
                                            else 60.0, -2000, 2000),
                              "amount": _num(a.get("amount", a.get("height", a.get("angle", a.get("radius")))),
                                             {"bounce": 0.3, "float": 0.15, "pulse": 0.1, "swing": 30,
                                              "orbit": 1.0}.get(a["type"], 0), -100, 100),
                              "phase": _num(a.get("phase"), 0.0, -100, 100)})
        keys = []
        for k in (p.get("keys") or [])[:50] if isinstance(p.get("keys"), list) else []:
            if isinstance(k, dict):
                keys.append({"t": _num(k.get("t"), 0, 0, 600), **{f: _vec(k[f], (0, 0, 0)) for f in ("pos", "rot", "scale")
                                                                   if f in k}})
        keys.sort(key=lambda k: k["t"])
        parts.append({"name": name, "shape": shape, "pos": _vec(p.get("pos"), (0, 0, 0)),
                      "size": _vec(p.get("size"), (1, 1, 1), 0.001, 500), "rot": _vec(p.get("rot"), (0, 0, 0)),
                      "offset": _vec(p.get("offset"), (0, 0, 0)), "color": color.name() if color.isValid() else "#d9dde5",
                      "parent": str(p["parent"])[:40] if p.get("parent") else None, "anim": anims, "keys": keys})
    by_name = {p["name"]: p for p in parts}
    for p in parts:                                      # Eltern prüfen, Schleifen verhindern
        seen, q = {p["name"]}, p
        while q["parent"]:
            if q["parent"] not in by_name or q["parent"] in seen or len(seen) > 12:
                q["parent"] = None
                break
            seen.add(q["parent"])
            q = by_name[q["parent"]]
    dur = max([k["t"] for p in parts for k in p["keys"]] + [_num(data.get("duration"), 4, 0.5, 600)])
    return {"name": str(data.get("name") or "Modell")[:60], "duration": dur, "parts": parts}


# ---------- Bewegung ----------

def rot_matrix(deg):
    x, y, z = (math.radians(a) for a in deg)
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


def _keyed(keys, field, t, default):
    ks = [k for k in keys if field in k]
    if not ks:
        return np.array(default, float)
    if t <= ks[0]["t"]:
        return np.array(ks[0][field], float)
    for a, b in zip(ks, ks[1:]):
        if t <= b["t"]:
            u = (t - a["t"]) / max(b["t"] - a["t"], 1e-6)
            u = u * u * (3 - 2 * u)                       # weich ein- und ausblenden
            return np.array(a[field]) * (1 - u) + np.array(b[field]) * u
    return np.array(ks[-1][field], float)


def local_pose(part, t, duration):
    """Position, Drehung (Grad), Skalierung eines Bauteils zur Zeit t."""
    tk = t % duration if duration > 0 else t
    pos = _keyed(part["keys"], "pos", tk, part["pos"])
    rot = _keyed(part["keys"], "rot", tk, part["rot"])
    scale = _keyed(part["keys"], "scale", tk, (1, 1, 1))
    ax = {"x": 0, "y": 1, "z": 2}
    for a in part["anim"]:
        w, amt, ph = a["speed"], a["amount"], a["phase"]
        if a["type"] == "spin":
            rot[ax[a["axis"]]] += w * t
        elif a["type"] == "bounce":
            pos[1] += amt * abs(math.sin(math.pi * w * t + ph))
        elif a["type"] == "float":
            pos[1] += amt * math.sin(2 * math.pi * w * t + ph)
        elif a["type"] == "pulse":
            scale = scale * (1 + amt * math.sin(2 * math.pi * w * t + ph))
        elif a["type"] == "swing":
            rot[ax[a["axis"]]] += amt * math.sin(2 * math.pi * w * t + ph)
        elif a["type"] == "orbit":
            ang = math.radians(w * t) + ph
            pos[0] += amt * math.cos(ang)
            pos[2] += amt * math.sin(ang)
    return pos, rot, scale


def world_triangles(scene, t):
    """Alle Dreiecke der Szene zur Zeit t: (N,3,3) Ecken, (N,3) Farben 0..1, Teil-Index je Dreieck."""
    parts = scene["parts"]
    by_name = {p["name"]: i for i, p in enumerate(parts)}
    cache = {}

    def frame(i):                                         # Welt-Matrix (3x3) und Ursprung eines Teils
        if i in cache:
            return cache[i]
        p = parts[i]
        pos, rot, scale = local_pose(p, t, scene["duration"])
        R = rot_matrix(rot)
        if p["parent"] is not None:
            PR, PO, _ = frame(by_name[p["parent"]])
            R, pos = PR @ R, PO + PR @ pos
        cache[i] = (R, np.asarray(pos, float), scale)
        return cache[i]

    tris, cols, owner = [], [], []
    for i, p in enumerate(parts):
        R, O, scale = frame(i)
        v, f = mesh(p["shape"])
        local = (v * np.array(p["size"]) + p["offset"]) * scale
        world = local @ R.T + O
        tris.append(world[f])
        c = QColor(p["color"])
        cols.append(np.repeat([[c.redF(), c.greenF(), c.blueF()]], len(f), 0))
        owner.append(np.full(len(f), i))
    if not tris:
        return np.zeros((0, 3, 3)), np.zeros((0, 3)), np.zeros(0, int)
    return np.concatenate(tris), np.concatenate(cols), np.concatenate(owner)


# ---------- Zeichnen ----------

LIGHT = np.array([-0.45, 0.8, 0.55]) / np.linalg.norm([-0.45, 0.8, 0.55])


class Camera:
    def __init__(self):
        self.yaw, self.pitch, self.dist, self.target = 0.6, 0.38, 7.0, np.array([0.0, 1.0, 0.0])

    def fit(self, tris):
        if len(tris):
            pts = tris.reshape(-1, 3)
            lo, hi = pts.min(0), pts.max(0)
            self.target = (lo + hi) / 2
            self.dist = max(2.5, float(np.linalg.norm(hi - lo)) * 1.35)

    def basis(self):
        cy, sy, cp, sp = math.cos(self.yaw), math.sin(self.yaw), math.cos(self.pitch), math.sin(self.pitch)
        fwd = np.array([-sy * cp, -sp, -cy * cp])           # Blickrichtung
        eye = self.target - fwd * self.dist
        right = np.cross(fwd, [0, 1, 0])
        right /= np.linalg.norm(right)
        up = np.cross(right, fwd)
        return eye, fwd, right, up


def render_scene(p, w, h, scene, t, cam, bg=BG, highlight=None):
    """Zeichnet die Szene mit weichem Licht, Bodenschatten und Tiefe (Maler-Verfahren)."""
    p.fillRect(QRectF(0, 0, w, h), QColor(bg))
    tris, cols, owner = world_triangles(scene, t)
    eye, fwd, right, up = cam.basis()
    focal = min(w, h) * 1.1

    def proj(P):
        d = P - eye
        z = d @ fwd
        z = np.maximum(z, 0.05)
        return np.stack([w / 2 + (d @ right) * focal / z, h / 2 - (d @ up) * focal / z], -1), z

    # Boden: weiche Scheibe und Kontaktschatten unter jedem Teil
    gc, gz = proj(np.array([[cam.target[0], 0, cam.target[2]]]))
    radius = max(1.5, cam.dist * 0.45)
    edge, _ = proj(np.array([[cam.target[0] + radius, 0, cam.target[2]], [cam.target[0], 0, cam.target[2] + radius]]))
    rx = max(abs(edge[0, 0] - gc[0, 0]), abs(edge[1, 0] - gc[0, 0]), 30)
    ry = max(abs(edge[0, 1] - gc[0, 1]), abs(edge[1, 1] - gc[0, 1]), 12)
    p.save()
    p.translate(*gc[0])
    p.scale(rx, ry)
    g = QRadialGradient(QPointF(0, 0), 1.0)
    g.setColorAt(0, col("#ffffff", 120))
    g.setColorAt(0.75, col("#ffffff", 40))
    g.setColorAt(1, col("#ffffff", 0))
    p.setPen(Qt.PenStyle.NoPen)
    p.setBrush(g)
    p.drawEllipse(QPointF(0, 0), 1.0, 1.0)
    p.restore()
    if len(tris):
        for i in np.unique(owner):
            pts = tris[owner == i].reshape(-1, 3)
            lo, hi = pts.min(0), pts.max(0)
            height = max(lo[1], 0)
            rr = max(hi[0] - lo[0], hi[2] - lo[2]) * 0.6 / (1 + height * 0.6)
            c0, _ = proj(np.array([[(lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2],
                                   [(lo[0] + hi[0]) / 2 + rr, 0, (lo[2] + hi[2]) / 2]]))
            sr = abs(c0[1, 0] - c0[0, 0]) + 2
            sg = QRadialGradient(QPointF(*c0[0]), sr)
            sg.setColorAt(0, col(SHADOW, 150 / (1 + height)))
            sg.setColorAt(1, col(SHADOW, 0))
            p.save()
            p.setPen(Qt.PenStyle.NoPen)
            p.translate(*c0[0])
            p.scale(1, max(0.2, ry / rx))
            p.translate(-c0[0][0], -c0[0][1])
            p.setBrush(sg)
            p.drawEllipse(QPointF(*c0[0]), sr, sr)
            p.restore()
    if not len(tris):
        return
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    centers = tris.mean(1)
    facing = ((eye - centers) * n).sum(1) > 0
    flat = np.array([p["shape"] == "plane" for p in scene["parts"]], bool)[owner]
    n[flat & ~facing] *= -1                                         # Ebenen sind von beiden Seiten sichtbar
    visible = facing | flat                                         # sonst Rückseiten weglassen
    tris, n, cols, owner, centers = tris[visible], n[visible], cols[visible], owner[visible], centers[visible]
    xy, z = proj(tris.reshape(-1, 3))
    xy, z = xy.reshape(-1, 3, 2), z.reshape(-1, 3)
    diffuse = np.clip(n @ LIGHT, 0, 1)
    fill = np.clip(n @ np.array([0.6, 0.3, -0.7]), 0, 1) * 0.18          # Gegenlicht
    view = (eye - centers) / np.linalg.norm(eye - centers, axis=1, keepdims=True)
    half = (LIGHT + view) / np.linalg.norm(LIGHT + view, axis=1, keepdims=True)
    spec = np.clip((n * half).sum(1), 0, 1) ** 24 * 0.35
    shade = cols * (0.42 + 0.62 * diffuse + fill)[:, None] + spec[:, None]
    rgb = (np.clip(shade, 0, 1) * 255).astype(int)
    depth = z.mean(1)
    sizes = np.array([min(p["size"]) for p in scene["parts"]])
    depth -= np.where(sizes[owner] < 0.12, 0.03, 0.0)               # dünne Teile (Türen, Augen) liegen obenauf
    order = np.argsort(-depth)
    if highlight is not None:
        on = owner == highlight
        rgb[on] = np.minimum(255, rgb[on] * [0.7, 0.75, 0.7] + [76, 0, 0])
    # alle Dreiecke in ein Bild: einzeln über QPainter dauert es im Grafikmodus dreimal so lange
    dpr = p.device().devicePixelRatioF()
    img = np.zeros((int(h * dpr), int(w * dpr), 4), np.uint8)
    pts = np.clip((xy[order] * dpr - 0.5) * 16, -1e6, 1e6).astype(np.int32)
    bgra = np.column_stack([rgb[order][:, ::-1], np.full(len(order), 255)]).tolist()
    for q, c in zip(pts, bgra):
        cv2.fillConvexPoly(img, q, c, cv2.LINE_AA, 4)
    show_array(p, img, dpr)


def render_image(scene, t, cam, w, h):
    img = QImage(w, h, QImage.Format.Format_ARGB32_Premultiplied)
    p = QPainter(img)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)
    render_scene(p, w, h, scene, t, cam)
    p.end()
    return img


# ---------- Export ----------

def export_obj(scene, path, t=0.0):
    """OBJ + MTL (für Blender, Unity, 3D-Druck-Programme). Liefert die Pfade."""
    path = Path(path)
    tris, cols, owner = world_triangles(scene, t)
    mtl = path.with_suffix(".mtl")
    colors = {}
    lines = [f"# Infiniti 3D-Studio: {scene['name']}", f"mtllib {mtl.name}"]
    vi = 1
    for i, part in enumerate(scene["parts"]):
        sel = tris[owner == i]
        if not len(sel):
            continue
        mat = colors.setdefault(part["color"], f"farbe{len(colors) + 1}")
        obj_name = re.sub(r"[^\w-]", "_", part["name"])
        lines += [f"o {obj_name}", f"usemtl {mat}"]
        for tri in sel:
            lines += [f"v {x:.5f} {y:.5f} {z:.5f}" for x, y, z in tri]
            lines.append(f"f {vi} {vi + 1} {vi + 2}")
            vi += 3
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    m = []
    for hexcol, name in colors.items():
        c = QColor(hexcol)
        m += [f"newmtl {name}", f"Kd {c.redF():.4f} {c.greenF():.4f} {c.blueF():.4f}", "Ka 0 0 0", "illum 1", ""]
    mtl.write_text("\n".join(m), encoding="utf-8")
    return path, mtl


def export_stl(scene, path, t=0.0):
    """Binäres STL (3D-Druck). Maße in Millimetern (1 Einheit = 1 m -> 1000 mm wäre zu groß: 1 Einheit = 10 mm)."""
    tris, _, _ = world_triangles(scene, t)
    tris = tris[:, :, [0, 2, 1]] * 10.0                     # y-oben -> z-oben, 1 Einheit = 10 mm
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, tris
    with open(path, "wb") as f:
        f.write(b"Infiniti 3D-Studio".ljust(80, b" "))
        f.write(np.uint32(len(tris)).tobytes())
        f.write(rec.tobytes())
    return Path(path)


def export_video(scene, path, cam, w=1280, h=720, fps=60, seconds=None, progress=None):
    """Animation als MP4-Video (läuft im Browser, VLC, Windows-Fotos-App …)."""
    seconds = seconds or max(2.0, min(scene["duration"], 30.0))
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    if not out.isOpened():
        raise OSError("Video konnte nicht angelegt werden.")
    frames = int(seconds * fps)
    for k in range(frames):
        img = render_image(scene, k / fps, cam, w, h).convertToFormat(QImage.Format.Format_RGB888)
        arr = np.frombuffer(img.constBits(), np.uint8, count=img.bytesPerLine() * h).reshape(h, img.bytesPerLine())
        out.write(cv2.cvtColor(arr[:, :w * 3].reshape(h, w, 3), cv2.COLOR_RGB2BGR))
        if progress:
            progress(k + 1, frames)
    out.release()
    return Path(path)


def save_scene(scene):
    SCENES_DIR.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^\w äöüÄÖÜß-]", "", scene["name"]).strip() or "Modell"
    path = SCENES_DIR / f"{name}.json"
    path.write_text(json.dumps(scene, ensure_ascii=False, indent=1), encoding="utf-8")
    return path


def saved_scenes():
    return sorted(SCENES_DIR.glob("*.json"), key=lambda p: -p.stat().st_mtime) if SCENES_DIR.exists() else []


# ---------- Vorlagen: einfache Modelle ohne KI ----------

COLORS = {"rot": "#e5484d", "blau": "#3d7bfd", "grün": "#2fa36b", "gruen": "#2fa36b", "gelb": "#f5c518",
          "orange": "#f08c1a", "lila": "#8b5cf6", "violett": "#8b5cf6", "pink": "#ec4899", "rosa": "#f4a6c0",
          "weiß": "#f5f6f8", "weiss": "#f5f6f8", "schwarz": "#2d3340", "grau": "#9aa1ad", "braun": "#8b5e3c",
          "türkis": "#14b8a6", "gold": "#d4a017", "silber": "#c0c6cf", "koralle": ACCENT}


def P(name, shape, pos, size, color, **kw):
    return {"name": name, "shape": shape, "pos": pos, "size": size, "color": color, **kw}


def _house(c):
    return [P("Haus", "box", [0, 0.75, 0], [2, 1.5, 1.6], c or "#f2e6d8"),
            P("Dach", "pyramid", [0, 1.95, 0], [2.4, 0.9, 2.0], "#c0504d"),
            P("Tür", "box", [0, 0.45, 0.81], [0.45, 0.9, 0.04], "#8b5e3c"),
            P("Fenster links", "box", [-0.6, 0.95, 0.81], [0.4, 0.4, 0.04], "#9fd3f5"),
            P("Fenster rechts", "box", [0.6, 0.95, 0.81], [0.4, 0.4, 0.04], "#9fd3f5"),
            P("Schornstein", "box", [0.6, 2.2, -0.3], [0.25, 0.6, 0.25], "#9aa1ad")]


def _snowman(c):
    return [P("Bauch", "sphere", [0, 0.6, 0], [1.2, 1.2, 1.2], "#f5f6f8"),
            P("Brust", "sphere", [0, 1.45, 0], [0.85, 0.85, 0.85], "#f5f6f8"),
            P("Kopf", "sphere", [0, 2.05, 0], [0.6, 0.6, 0.6], "#f5f6f8"),
            P("Nase", "cone", [0, 2.05, 0.38], [0.1, 0.3, 0.1], "#f08c1a", rot=[90, 0, 0]),
            P("Auge links", "sphere", [-0.11, 2.15, 0.26], [0.07, 0.07, 0.07], "#2d3340"),
            P("Auge rechts", "sphere", [0.11, 2.15, 0.26], [0.07, 0.07, 0.07], "#2d3340"),
            P("Hut", "cylinder", [0, 2.45, 0], [0.42, 0.35, 0.42], c or "#2d3340"),
            P("Krempe", "cylinder", [0, 2.29, 0], [0.62, 0.04, 0.62], c or "#2d3340"),
            P("Schal", "torus", [0, 1.78, 0], [0.75, 0.18, 0.75], "#e5484d")]


def _tree(c):
    return [P("Stamm", "cylinder", [0, 0.5, 0], [0.3, 1.0, 0.3], "#8b5e3c"),
            P("Krone unten", "cone", [0, 1.4, 0], [1.6, 1.2, 1.6], c or "#2fa36b"),
            P("Krone Mitte", "cone", [0, 2.0, 0], [1.2, 1.0, 1.2], c or "#2fa36b"),
            P("Krone oben", "cone", [0, 2.55, 0], [0.8, 0.8, 0.8], c or "#2fa36b"),
            P("Stern", "sphere", [0, 3.0, 0], [0.18, 0.18, 0.18], "#f5c518", anim=[{"type": "pulse", "amount": 0.3}])]


def _rocket(c):
    return [P("Rumpf", "cylinder", [0, 1.4, 0], [0.7, 2.0, 0.7], c or "#f5f6f8"),
            P("Spitze", "cone", [0, 2.75, 0], [0.7, 0.7, 0.7], "#e5484d"),
            P("Fenster", "sphere", [0, 1.9, 0.33], [0.3, 0.3, 0.1], "#3d7bfd"),
            *[P(f"Flosse {k}", "box", [0.45 * math.cos(a), 0.6, 0.45 * math.sin(a)], [0.45, 0.7, 0.08], "#e5484d",
                rot=[0, -math.degrees(a), 0]) for k, a in enumerate((0, math.pi / 2, math.pi, 1.5 * math.pi))],
            P("Flamme", "cone", [0, 0.18, 0], [0.45, 0.6, 0.45], "#f08c1a", rot=[180, 0, 0],
              anim=[{"type": "pulse", "amount": 0.2, "speed": 4}])]


def _robot(c):
    c = c or "#c0c6cf"
    return [P("Körper", "box", [0, 1.6, 0], [1.1, 1.2, 0.7], c),
            P("Kopf", "box", [0, 0.95, 0], [0.75, 0.6, 0.6], c, parent="Körper",
              anim=[{"type": "swing", "axis": "y", "amount": 20, "speed": 0.5}]),
            P("Auge links", "sphere", [-0.17, 0.05, 0.3], [0.14, 0.14, 0.06], "#3d7bfd", parent="Kopf"),
            P("Auge rechts", "sphere", [0.17, 0.05, 0.3], [0.14, 0.14, 0.06], "#3d7bfd", parent="Kopf"),
            P("Antenne", "cylinder", [0, 0.45, 0], [0.04, 0.3, 0.04], "#2d3340", parent="Kopf"),
            P("Antennenkugel", "sphere", [0, 0.65, 0], [0.12, 0.12, 0.12], "#e5484d", parent="Kopf",
              anim=[{"type": "pulse", "amount": 0.4, "speed": 2}]),
            P("Arm links", "box", [-0.7, 0.45, 0], [0.25, 0.9, 0.25], c, parent="Körper", offset=[0, -0.4, 0]),
            P("Arm rechts", "box", [0.7, 0.45, 0], [0.25, 0.9, 0.25], c, parent="Körper", offset=[0, -0.4, 0],
              rot=[0, 0, 150], anim=[{"type": "swing", "axis": "z", "amount": 25, "speed": 1.2}]),
            P("Bein links", "box", [-0.28, 0.5, 0], [0.3, 1.0, 0.3], "#6b7280"),
            P("Bein rechts", "box", [0.28, 0.5, 0], [0.3, 1.0, 0.3], "#6b7280")]


def _car(c):
    parts = [P("Karosserie", "box", [0, 0.55, 0], [2.4, 0.6, 1.2], c or "#e5484d"),
             P("Dach", "box", [-0.15, 1.05, 0], [1.3, 0.5, 1.1], c or "#e5484d"),
             P("Scheibe", "box", [0.52, 1.05, 0], [0.04, 0.42, 1.0], "#9fd3f5", rot=[0, 0, -20]),
             P("Licht links", "sphere", [1.2, 0.6, -0.38], [0.1, 0.16, 0.2], "#f5c518"),
             P("Licht rechts", "sphere", [1.2, 0.6, 0.38], [0.1, 0.16, 0.2], "#f5c518")]
    for k, (x, z) in enumerate(((-0.75, -0.62), (0.75, -0.62), (-0.75, 0.62), (0.75, 0.62))):
        parts.append(P(f"Rad {k + 1}", "cylinder", [x, 0.32, z], [0.64, 0.25, 0.64], "#2d3340", rot=[90, 0, 0]))
    return parts


def _planet(c):
    return [P("Planet", "sphere", [0, 1.6, 0], [1.6, 1.6, 1.6], c or "#3d7bfd",
              anim=[{"type": "spin", "axis": "y", "speed": 20}]),
            P("Ring", "torus", [0, 1.6, 0], [3.0, 0.08, 3.0], "#d4a017", rot=[20, 0, 0]),
            P("Mond", "sphere", [0, 1.8, 0], [0.35, 0.35, 0.35], "#c0c6cf",
              anim=[{"type": "orbit", "amount": 2.2, "speed": 40}])]


def _tower(c):
    return [P(f"Stock {k}", "cylinder", [0, 0.4 + k * 0.8, 0], [1.2 - k * 0.15, 0.8, 1.2 - k * 0.15],
              c or "#c0c6cf") for k in range(4)] + [P("Turmspitze", "cone", [0, 3.6, 0], [1.0, 0.9, 1.0], "#e5484d")]


def _table(c):
    c = c or "#b07a4f"
    legs = [P(f"Bein {k + 1}", "box", [x, 0.4, z], [0.1, 0.8, 0.1], c)
            for k, (x, z) in enumerate(((-0.7, -0.4), (0.7, -0.4), (-0.7, 0.4), (0.7, 0.4)))]
    return [P("Platte", "box", [0, 0.85, 0], [1.7, 0.1, 1.0], c)] + legs


TEMPLATES = {  # Stichwörter -> (Name, Bauplan)
    ("haus", "häuschen", "gebäude"): ("Haus", _house),
    ("schneemann",): ("Schneemann", _snowman),
    ("baum", "tannenbaum", "weihnachtsbaum", "tanne"): ("Baum", _tree),
    ("rakete",): ("Rakete", _rocket),
    ("roboter", "robot"): ("Roboter", _robot),
    ("auto", "wagen", "fahrzeug"): ("Auto", _car),
    ("planet", "saturn"): ("Planet", _planet),
    ("turm", "leuchtturm"): ("Turm", _tower),
    ("tisch",): ("Tisch", _table),
}
PRIMITIVES = {"würfel": "box", "wuerfel": "box", "box": "box", "kiste": "box", "kugel": "sphere", "ball": "sphere",
              "zylinder": "cylinder", "säule": "cylinder", "kegel": "cone", "ring": "torus", "donut": "torus",
              "torus": "torus", "pyramide": "pyramid"}
ANIM_WORDS = [(r"dreh|rotier|kreis", {"type": "spin", "axis": "y", "speed": 60}),
              (r"hüpf|spring|hops", {"type": "bounce", "amount": 0.5, "speed": 1.2}),
              (r"schweb|flieg", {"type": "float", "amount": 0.25, "speed": 0.5}),
              (r"pulsier|atm|blink", {"type": "pulse", "amount": 0.15, "speed": 1.0}),
              (r"wackel|schaukel|wipp", {"type": "swing", "axis": "z", "amount": 15, "speed": 0.8})]
NUMBERS = {"zwei": 2, "drei": 3, "vier": 4, "fünf": 5, "sechs": 6, "sieben": 7, "acht": 8, "neun": 9, "zehn": 10}


def is_3d_request(text):
    t = text.lower()
    return bool(re.search(r"\b3d\b|3-d|dreidimensional|modell|animation|animier", t)) and \
        bool(re.search(r"bau|erstell|mach|zeig|modellier|zeichne|animier|generier|kreier|design", t))


def scene_from_text(text):
    """Baut aus einfachen Beschreibungen eine Szene (ohne KI). None, wenn nichts Bekanntes vorkommt."""
    t = text.lower()
    color = next((v for k, v in COLORS.items() if re.search(rf"\b{k}\w*", t)), None)
    anims = [a for pat, a in ANIM_WORDS if re.search(pat, t)]
    groups = []
    for keys, (name, build) in TEMPLATES.items():
        if any(re.search(rf"\b{k}\w*", t) for k in keys):
            groups.append((name, build(color)))
    for word, shape in PRIMITIVES.items():
        m = re.search(rf"(\d+|{'|'.join(NUMBERS)})?\s*\w*\s*\b{word}\w*", t)
        if m:
            count = int(m[1]) if m[1] and m[1].isdigit() else NUMBERS.get(m[1] or "", 1)
            count = max(1, min(count, 12))
            size = [1.0, 1.0, 1.0] if shape != "torus" else [1.4, 0.35, 1.4]
            parts = [P(f"{word.capitalize()} {k + 1}" if count > 1 else word.capitalize(), shape,
                       [(k - (count - 1) / 2) * 1.4, size[1] / 2, 0], size, color or ACCENT) for k in range(count)]
            groups.append((word.capitalize(), parts))
    if not groups:
        return None
    widths = [max(abs(p["pos"][0]) + p["size"][0] / 2 for p in g if not p.get("parent")) * 2 for _, g in groups]
    x, parts = -(sum(widths) + 0.8 * (len(widths) - 1)) / 2, []
    for (name, gparts), width in zip(groups, widths):            # mehrere Objekte nebeneinander
        for p in gparts:
            q = dict(p)
            if not q.get("parent"):
                q["pos"] = [q["pos"][0] + x + width / 2, q["pos"][1], q["pos"][2]]
                if anims:
                    q["anim"] = list(q.get("anim", [])) + [dict(a) for a in anims]
            parts.append(q)
        x += width + 0.8
    name = " und ".join(n for n, _ in groups)
    return normalize_scene({"name": name, "duration": 4, "parts": parts})


TOOL_SCHEMA = {
    "name": "create_3d",
    "description": "Erstellt ein 3D-Modell (auch animiert) im 3D-Studio von Infiniti und zeigt es an. Baue Modelle aus "
                   "vielen Bauteilen (box, sphere, cylinder, cone, torus, pyramid, plane). 1 Einheit = 1 Meter, Boden "
                   "bei y=0, Winkel in Grad, size = volle Ausdehnung. Mit parent hängen Teile an anderen (Position dann "
                   "relativ zum Elternteil); offset verschiebt die Form gegenüber ihrem Drehpunkt (z. B. Arm am Schulter-"
                   "gelenk: offset [0,-0.4,0]). Animationen: anim (spin/bounce/float/pulse/swing/orbit) oder keys "
                   "(Schlüsselbilder mit t in Sekunden). Nutze 10-80 Teile für schöne, erkennbare Modelle mit "
                   "stimmigen Farben.",
    "input_schema": {"type": "object", "properties": {
        "name": {"type": "string"},
        "duration": {"type": "number", "description": "Länge der Animation in Sekunden (Schleife)"},
        "parts": {"type": "array", "items": {"type": "object", "properties": {
            "name": {"type": "string"},
            "shape": {"type": "string", "enum": list(SHAPES)},
            "pos": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
            "size": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
            "rot": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
            "offset": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
            "color": {"type": "string", "description": "#rrggbb"},
            "parent": {"type": "string"},
            "anim": {"type": "array", "items": {"type": "object", "properties": {
                "type": {"type": "string", "enum": list(ANIMS)},
                "axis": {"type": "string", "enum": ["x", "y", "z"]},
                "speed": {"type": "number", "description": "spin/orbit: Grad pro Sekunde, sonst Wiederholungen pro "
                                                           "Sekunde"},
                "amount": {"type": "number", "description": "bounce/float: Höhe, pulse: Anteil, swing: Winkel, "
                                                            "orbit: Radius"},
                "phase": {"type": "number"}}, "required": ["type"]}},
            "keys": {"type": "array", "items": {"type": "object", "properties": {
                "t": {"type": "number"},
                "pos": {"type": "array", "items": {"type": "number"}},
                "rot": {"type": "array", "items": {"type": "number"}},
                "scale": {"type": "array", "items": {"type": "number"}}}, "required": ["t"]}}},
            "required": ["shape"]}}},
        "required": ["name", "parts"]},
}


# ---------- Oberfläche ----------

class Viewport(Canvas):
    """3D-Ansicht: ziehen = drehen, Rad = zoomen, Rechtsklick ziehen = verschieben."""
    picked = Signal(int)

    def __init__(self):
        super().__init__()
        self.scene, self.cam, self.t, self.playing = None, Camera(), 0.0, True
        self.last, self.press, self.highlight = time.monotonic(), None, None

    def set_scene(self, scene):
        self.scene, self.t = scene, 0.0
        self.cam = Camera()
        self.cam.fit(world_triangles(scene, 0)[0])
        self.highlight = None

    def render(self, p):
        now = time.monotonic()
        if self.playing:
            self.t += min(now - self.last, 0.1)
        self.last = now
        w, h = self.width(), self.height()
        if not self.scene:
            p.fillRect(self.rect(), QColor(BG))
            p.setFont(head_font(18, 700))
            p.setPen(col(MUTED))
            p.drawText(self.rect(), Qt.AlignmentFlag.AlignCenter | Qt.TextFlag.TextWordWrap,
                       "Noch kein Modell.\nSag zum Beispiel: „Infiniti, bau mir einen Roboter, der winkt.“")
            return
        if self.press is None and not self.playing:
            pass
        render_scene(p, w, h, self.scene, self.t, self.cam, highlight=self.highlight)
        p.setFont(head_font(12, 700))
        p.setPen(col(MUTED))
        p.drawText(QRectF(0, h - 26, w, 20), Qt.AlignmentFlag.AlignCenter,
                   f"{self.scene['name']}  ·  {len(self.scene['parts'])} Teile  ·  {self.t % self.scene['duration']:.1f} s"
                   "  ·  Ziehen dreht · Rad zoomt · Rechte Taste verschiebt")

    def mousePressEvent(self, e):
        self.press = (e.position(), e.button(), self.cam.yaw, self.cam.pitch, self.cam.target.copy())

    def mouseMoveEvent(self, e):
        if not self.press:
            return
        start, button, yaw, pitch, target = self.press
        d = e.position() - start
        if button == Qt.MouseButton.RightButton:
            _, _, right, up = self.cam.basis()
            k = self.cam.dist / max(self.height(), 1) * 0.9
            self.cam.target = target - right * d.x() * k + up * d.y() * k
        else:
            self.cam.yaw, self.cam.pitch = yaw - d.x() * 0.008, max(-0.2, min(1.45, pitch + d.y() * 0.006))

    def mouseReleaseEvent(self, e):
        self.press = None

    def wheelEvent(self, e):
        self.cam.dist = min(max(self.cam.dist * 0.999 ** e.angleDelta().y(), 0.8), 200)


class StudioPage(QWidget):
    """Seite „3D-Studio“: Ansicht, Bauteile, Vorlagen, Beschreibung an die KI, Export."""
    back = Signal()
    ask = Signal(str)                     # Beschreibung an den Agenten schicken

    def __init__(self):
        super().__init__()
        self.view = Viewport()
        back = QPushButton("←  Infiniti")
        back.clicked.connect(self.back)
        title = QLabel("3D-Studio")
        title.setStyleSheet(f"color:{TEXT}; font-size:26px; font-weight:800;")
        self.play = QPushButton("⏸  Pause")
        self.play.clicked.connect(self._toggle)
        self.saved = QComboBox()
        self.saved.setMinimumWidth(200)
        self.saved.activated.connect(self._open_saved)
        exp = QPushButton("Speichern als …")
        exp.setObjectName("primary")
        exp.clicked.connect(self._export)
        top = QHBoxLayout()
        top.addWidget(back)
        top.addSpacing(12)
        top.addWidget(title)
        top.addStretch()
        top.addWidget(QLabel("Meine Modelle"))
        top.addWidget(self.saved)
        top.addWidget(self.play)
        top.addWidget(exp)

        frame = HudPanel()
        frame.lay.setContentsMargins(PAD + 12, PAD + 12, PAD + 12, PAD + 12)
        frame.lay.addWidget(self.view)

        side = HudPanel("Neues Modell")
        side.setFixedWidth(330)
        self.prompt = QLineEdit()
        self.prompt.setPlaceholderText("z. B. ein Roboter, der winkt")
        self.prompt.returnPressed.connect(self._build)
        build = QPushButton("Bauen")
        build.setObjectName("primary")
        build.clicked.connect(self._build)
        side.lay.addWidget(self.prompt)
        side.lay.addWidget(build)
        hint = QLabel("Einfache Modelle baut Infiniti selbst. Für freie, detailreiche Modelle nutzt Infiniti die "
                      "stärkste verbundene KI.")
        hint.setWordWrap(True)
        hint.setStyleSheet(f"color:{MUTED}; font-size:12px;")
        side.lay.addWidget(hint)
        chips = QHBoxLayout()
        grid = QVBoxLayout()
        row = None
        for k, name in enumerate(("Roboter", "Rakete", "Haus", "Schneemann", "Auto", "Planet")):
            if k % 2 == 0:
                row = QHBoxLayout()
                grid.addLayout(row)
            b = SoftChip(name)
            b.clicked.connect(lambda _=False, n=name: self.show_scene(scene_from_text(n)))
            row.addWidget(b)
        chips.addLayout(grid)
        side.lay.addLayout(chips)
        parts_title = QLabel("BAUTEILE")
        parts_title.setStyleSheet(f"color:{MUTED}; font-size:12px; font-weight:800;")
        side.lay.addWidget(parts_title)
        self.parts = QListWidget()
        self.parts.currentRowChanged.connect(lambda r: setattr(self.view, "highlight", r if r >= 0 else None))
        side.lay.addWidget(self.parts, 1)

        body = QHBoxLayout()
        body.setSpacing(0)
        body.addWidget(frame, 1)
        body.addWidget(side)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(24, 18, 24, 12)
        lay.setSpacing(6)
        lay.addLayout(top)
        lay.addLayout(body, 1)
        self.refresh_saved()

    def refresh_saved(self):
        self.saved.clear()
        self.saved.addItem("– auswählen –", None)
        for path in saved_scenes():
            self.saved.addItem(path.stem, str(path))

    def show_scene(self, scene, save=True):
        if scene is None:
            return
        self.view.set_scene(scene)
        self.parts.clear()
        for part in scene["parts"]:
            self.parts.addItem(f"{part['name']}  ·  {part['shape']}")
        if save:
            save_scene(scene)
            self.refresh_saved()

    def _open_saved(self, idx):
        path = self.saved.itemData(idx)
        if path:
            try:
                self.show_scene(normalize_scene(json.loads(Path(path).read_text(encoding="utf-8"))), save=False)
            except (OSError, ValueError) as e:
                QMessageBox.warning(self, "3D-Studio", f"Das Modell ließ sich nicht öffnen: {e}")

    def _toggle(self):
        self.view.playing = not self.view.playing
        self.play.setText("⏸  Pause" if self.view.playing else "▶  Abspielen")

    def _build(self):
        text = self.prompt.text().strip()
        if text:
            self.prompt.clear()
            self.ask.emit(text if is_3d_request(text) else f"Bau mir ein 3D-Modell: {text}")

    def _export(self):
        scene = self.view.scene
        if not scene:
            return
        name = re.sub(r"[^\w äöüÄÖÜß-]", "", scene["name"]).strip() or "Modell"
        path, kind = QFileDialog.getSaveFileName(
            self, "Modell speichern", str(Path.home() / name),
            "3D-Modell für Blender & Co. (*.obj);;3D-Druck (*.stl);;Bild (*.png);;Animation als Video (*.mp4)")
        if not path:
            return
        ext = Path(path).suffix.lower()
        if ext not in (".obj", ".stl", ".png", ".mp4"):
            ext = next(e for e in (".stl", ".png", ".mp4", ".obj") if e[1:] in kind)
            path += ext
        try:
            if ext == ".stl":
                out = export_stl(scene, path, self.view.t)
            elif ext == ".png":
                out = path
                render_image(scene, self.view.t, self.view.cam, 1920, 1080).save(out)
            elif ext == ".mp4":
                from PySide6.QtWidgets import QApplication, QProgressDialog
                dlg = QProgressDialog("Video wird erstellt …", "", 0, 100, self)
                dlg.setCancelButton(None)
                dlg.show()
                out = export_video(scene, path, self.view.cam,
                                   progress=lambda k, n: (dlg.setValue(int(100 * k / n)), QApplication.processEvents()))
                dlg.close()
            else:
                out = export_obj(scene, path, self.view.t)[0]
            QMessageBox.information(self, "3D-Studio", f"Gespeichert:\n{out}")
        except (OSError, ValueError) as e:
            QMessageBox.warning(self, "3D-Studio", f"Speichern fehlgeschlagen: {e}")

    def paintEvent(self, e):
        QPainter(self).fillRect(self.rect(), QColor(BG))
