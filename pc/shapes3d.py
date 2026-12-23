"""Formen aus Punkten für das Gedächtnis: Mensch mit Gehirn, Baum, Planetensystem, Zeitspirale.

Jede Form liefert ein Dict:  P Plätze (N x 3), N Normalen (0 = von überall sichtbar), core Plätze für echte Punkte zuerst,
anchors {Art: Ort}, optional omega (Drehung um die Mitte), wind (Bewegung) und path(u) (Ort zur Zeit 0..1)."""
import math

import numpy as np

KINDS = ("info", "person", "ort", "projekt", "vorliebe", "termin", "ziel")
BRAIN_C, BRAIN_R = np.array([0.04, -0.44, 0.0]), np.array([0.62, 0.42, 0.47])


def _surface(X, Y, Z, center):
    """Punktgitter (Reihen x Umlauf) -> Punkte, nach außen zeigende Normalen, Flächenanteil."""
    P = np.stack(np.broadcast_arrays(X, Y, Z), -1)
    du = np.roll(P, -1, 1) - np.roll(P, 1, 1)
    n = np.cross(du, np.gradient(P, axis=0))
    area = np.linalg.norm(n, axis=-1)
    n /= area[..., None] + 1e-9
    if ((P - center) * n).sum() < 0:
        n = -n
    return P.reshape(-1, 3), n.reshape(-1, 3), area.ravel()


def head():
    """Kopf mit Gesicht, Ohren, Hals und Schultern; Gesicht zeigt nach -x."""
    T = np.array([  # Höhe, vorne, hinten, halbe Breite
        (-1.0, 0, 0, 0), (-.985, .16, .18, .14), (-.93, .36, .40, .32), (-.8, .56, .62, .49), (-.55, .69, .78, .60),
        (-.3, .72, .83, .62), (-.1, .69, .82, .60), (.1, .67, .73, .56), (.3, .65, .57, .50), (.45, .62, .46, .43),
        (.58, .55, .40, .34), (.66, .40, .38, .31), (.76, .23, .38, .31), (.95, .20, .40, .32), (1.08, .24, .44, .44),
        (1.2, .32, .47, .80), (1.32, .38, .47, 1.0), (1.55, .42, .46, 1.1)])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(T, axis=0), axis=1))]
    si = np.linspace(0, s[-1], 280)
    kernel = np.hanning(17) / np.hanning(17).sum()
    y, f, b, w = (np.convolve(np.pad(np.interp(si, s, T[:, k]), 8, mode="reflect", reflect_type="odd"), kernel, "valid")
                  for k in range(4))
    th = np.linspace(0, 2 * np.pi, 360, endpoint=False)
    y = y[:, None]
    ct, st = np.cos(th)[None], np.sin(th)[None]
    Z = np.maximum(w, 0)[:, None] * np.sign(st) * np.abs(st) ** 0.92
    X = np.where(ct > 0, -np.maximum(f, 0)[:, None], np.maximum(b, 0)[:, None]) * np.abs(ct) ** 0.92

    def g(v, mid, width):
        return np.exp(-((v - mid) / width) ** 2)
    nose = np.interp(y, [-.2, -.1, .1, .14, .19], [0, .05, .22, .19, 0])
    az = np.abs(Z)
    bump = (nose * g(Z, 0, .075 + .04 * g(y, .12, .06)) + .045 * g(y, -.2, .06) * g(az, .2, .16)
            - .10 * g(az, .23, .11) * g(y, -.07, .075) + .055 * g(az, .23, .065) * g(y, -.07, .04)
            + .05 * g(Z, 0, .15) * (g(y, .285, .025) + 1.1 * g(y, .355, .03)) + .05 * g(Z, 0, .14) * g(y, .53, .07))
    X = X - bump * (ct > 0)
    parts = [_surface(X, y + 0 * X, Z, np.array([0, .2, 0]))]
    a, c = np.linspace(0, 2 * np.pi, 70)[:, None], np.linspace(0, 2 * np.pi, 26, endpoint=False)[None]
    for side in (-1, 1):                                       # Ohren: flacher, ovaler Ring
        r = .078 + .028 * np.cos(c)
        parts.append(_surface(.10 + r * np.cos(a), .03 + 1.55 * r * np.sin(a),
                              side * (.61 + .045 * np.sin(c) + .04 * np.cos(a)), np.array([.10, .03, side * .6])))
    return tuple(np.concatenate(q) for q in zip(*parts))


def brain():
    """Gehirn mit Windungen, Längsfurche, Kleinhirn, Hirnstamm; Gewicht = Punktdichte (Furchen bleiben leer)."""
    ph = np.linspace(0.01, np.pi - 0.01, 230)[:, None]
    th = np.linspace(0, 2 * np.pi, 400, endpoint=False)[None]
    d = np.stack([np.cos(ph) + 0 * th, np.sin(ph) * np.cos(th), np.sin(ph) * np.sin(th)], -1)
    q = d * [8.5, 8, 8]
    x, y, z = q[..., 0], q[..., 1], np.abs(q[..., 2])
    fold = np.abs(np.sin(1.5 * x + 2.1 * np.sin(y * .9 + 1) + 1.5 * np.sin(z * 1.1 + .4 * x))
                  * .6 + .4 * np.sin(1.4 * y + 1.9 * np.sin(z + .7 * x) + 2)) ** .55
    fissure = np.exp(-(d[..., 2] / .055) ** 2) * (d[..., 1] < .35)
    r = 1 + .075 * (fold - .7) - .16 * fissure
    flat = np.where(d[..., 1] > 0, .78, 1.0)
    P = BRAIN_C + BRAIN_R * d * r[..., None] * np.stack([np.ones_like(flat), flat, np.ones_like(flat)], -1)
    parts = [_surface(P[..., 0], P[..., 1], P[..., 2], BRAIN_C)]
    ridge = [(fold * (1 - .7 * fissure) > .62).ravel().astype(float)]      # Furchen bleiben leer
    ph, th = np.linspace(.02, np.pi - .02, 90)[:, None], np.linspace(0, 2 * np.pi, 160, endpoint=False)[None]
    rib = 1 + .035 * np.sin(np.cos(ph) * 34)
    parts.append(_surface(.42 + .2 * rib * np.sin(ph) * np.cos(th), .0 + .15 * rib * np.cos(ph) + 0 * th,
                          .33 * rib * np.sin(ph) * np.sin(th), np.array([.42, 0, 0])))
    ridge.append(np.full(len(parts[-1][0]), .5))
    h = np.linspace(0, 1, 90)[:, None]
    parts.append(_surface(.17 + .06 * h + .085 * np.cos(th), -.18 + .95 * h + 0 * th, .085 * np.sin(th),
                          np.array([.2, .3, 0])))
    ridge.append(np.full(len(parts[-1][0]), .3))
    P, N, area = (np.concatenate(v) for v in zip(*parts))
    return P, N, area * np.concatenate(ridge)

def spread(P, N, weight, count, rng):
    """Wählt count gleichmäßig verteilte Punkte: viele würfeln, dann höchstens einer pro kleinem Würfel."""
    idx = rng.choice(len(P), min(int((weight > 0).sum()), count * 14), p=weight / weight.sum(), replace=False)
    lo, hi = 0.002, 0.5
    for _ in range(14):
        cell = (lo + hi) / 2
        _, first = np.unique(np.floor(P[idx] / cell).astype(int), axis=0, return_index=True)
        lo, hi = (cell, hi) if len(first) > count else (lo, cell)
    first = np.sort(first)
    return P[idx[first]], N[idx[first]]


def ball(n, r, center=(0, 0, 0)):
    """n gleichmäßig verteilte Punkte auf einer Kugel (Fibonacci)."""
    k = np.arange(n)
    y = 1 - 2 * (k + .5) / n
    s, a = np.sqrt(1 - y * y), k * 2.39996
    d = np.stack([np.cos(a) * s, y, np.sin(a) * s], 1)
    return d * r + center, d


def human(count, counts):
    rng = np.random.default_rng(1)
    bp, bn = spread(*brain(), int(count * .62), rng)
    hp, hn, area = head()
    hp, hn = spread(hp, hn, area * (hp[:, 1] < 1.3) * (1 + 2 * (hp[:, 0] < -.45)), int(count * .38), rng)
    side = {"ziel": (-.82, -.15), "projekt": (-.35, -.68), "ort": (.35, -.72), "info": (.85, -.1),
            "vorliebe": (-.45, .32), "person": (0, .42), "termin": (.45, .32), "extra": (.45, 1.0)}
    shift = np.array([0, .15, 0])
    return {"P": np.r_[bp, hp] - shift, "N": np.r_[bn, hn], "core": np.arange(len(bp) + len(hp)) < len(bp),
            "anchors": {k: BRAIN_C + BRAIN_R * [x, y, -math.sqrt(max(.05, 1 - x * x - y * y))] - shift
                        for k, (x, y) in side.items()}}


def tree(count, counts):
    rng = np.random.default_rng(5)
    bark, leaf, leaf_n, tips = [], [], [], []

    def limb(a, d, length, w0, w1, steps, lift=0.0):
        pts, d = [np.array(a, float)], np.array(d, float) / np.linalg.norm(d)
        for k in range(steps):
            d = d + rng.normal(0, .07, 3) + [0, -lift, 0]
            d /= np.linalg.norm(d)
            pts.append(pts[-1] + d * length / steps)
            m = 260
            u, a = rng.random(m)[:, None], rng.random(m)[:, None] * 2 * np.pi
            e1 = np.cross(d, [.3, .2, 1.0])
            e1 /= np.linalg.norm(e1)
            n = np.cos(a) * e1 + np.sin(a) * np.cross(d, e1)
            w = w0 + (w1 - w0) * (k + u) / steps
            bark.append(np.c_[pts[-2] * (1 - u) + pts[-1] * u + n * w / 2, n, np.full(m, (w0 + w1) * length / steps)])
        return pts

    trunk = limb((0, 1.0, 0), (0, -1, 0), .95, .20, .11, 9)
    for k in range(6):
        limb((0, .95, 0), (math.cos(k * 1.05), .2, math.sin(k * 1.05)), .42, .09, .02, 4)
    for k in range(7):                                         # ein Ast je Art, oben jeweils eine Blätterwolke
        a = k * 2.399
        br = limb(trunk[-1 - k % 3], (math.cos(a), -.75 - .3 * (k % 3), math.sin(a)), .85, .08, .02, 8, .04)
        for q, r in ((br[-1], .30), (br[5], .20)):
            p, n = ball(1500, 1.0)
            leaf.append(q + p * r * [1.1, .8, 1.1] * (1 + .13 * np.sin(9 * p[:, :1] + 7 * p[:, 1:2]) + rng.normal(0, .04, (1500, 1))))
            leaf_n.append(n)
        tips.append(br[-1])
    bark = np.concatenate(bark)
    bp, bn = spread(bark[:, :3], bark[:, 3:6], bark[:, 6], int(count * .3), rng)
    lp, ln = np.concatenate(leaf), np.concatenate(leaf_n)
    lp, ln = spread(lp, ln, np.ones(len(lp)), int(count * .7), rng)
    P = np.r_[lp, bp] - [0, .1, 0]
    return {"P": P, "N": np.r_[ln, bn], "core": np.arange(len(P)) < len(lp), "wind": np.clip(.8 - P[:, 1], 0, 2) ** 2 * .012,
            "anchors": {**{k: t - [0, .1, 0] for k, t in zip(KINDS, tips)}, "extra": np.array([0, .4, 0])}}


def planets(count, counts):
    parts, anchors = [], {}

    def add(P, N, core, omega):
        parts.append((P, N, np.full(len(P), core), np.full(len(P), omega)))

    n_sun = max(1300, int(counts.get("extra", 0) * 1.15))
    add(*ball(n_sun, .36), True, .12)                            # Sonne = alles übrige Wissen
    anchors["extra"] = np.array([0, 0, -.36])
    for k, kind in enumerate(KINDS):
        R, om = .62 + .16 * k, .28 / (.62 + .16 * k) ** 1.5       # innen schneller, wie Kepler
        n = max(260, int(counts.get(kind, 0) * 1.15))
        a = k * 2.4 + .5
        c = np.array([R * math.cos(a), 0, R * math.sin(a)])
        r = min(.04 + .0042 * math.sqrt(n), .17)
        add(*ball(n, r, c), True, om)
        if k in (3, 5):                                           # zwei Planeten mit Ringen
            t = np.linspace(0, 2 * np.pi, 110, endpoint=False)
            q = np.stack([np.cos(t), .35 * np.sin(t), np.sin(t)], 1) * r * 1.8 + c
            add(q, 0 * q, False, om)
        t = np.linspace(0, 2 * np.pi, int(170 * R + 40), endpoint=False)
        q = np.stack([np.cos(t), 0 * t, np.sin(t)], 1) * R
        add(q, 0 * q, False, om)
        anchors[kind] = c
    P, N, core, om = (np.concatenate(x) for x in zip(*parts))
    return {"P": P, "N": N, "core": core, "omega": om, "anchors": anchors}


def spiral(count, counts):
    def path(u):
        a = np.asarray(u) * 4 * 2 * np.pi
        return np.stack([np.cos(a) * .85, .95 - 1.9 * np.asarray(u), np.sin(a) * .85], -1)     # unten alt, oben neu
    rng = np.random.default_rng(3)
    n = int(count * .8)
    u, a = (np.arange(n) + .5) / n, np.arange(n) * 2.39996
    c = path(u)
    out = c * [1 / .85, 0, 1 / .85]
    d = np.cos(a)[:, None] * out + np.sin(a)[:, None] * np.array([0, 1.0, 0])
    m = count - n                                                # Säule in der Mitte = übriges Wissen
    b = np.arange(m) * 2.39996
    col = np.stack([.13 * np.cos(b), np.linspace(-1, 1, m), .13 * np.sin(b)], 1)
    P = np.r_[c + d * .075 * (.8 + .4 * rng.random((n, 1))), col]
    return {"P": P, "N": np.r_[d, col * [1 / .13, 0, 1 / .13]], "core": np.ones(len(P), bool), "path": path,
            "anchors": {"extra": np.zeros(3)}}


SHAPES = {"human": human, "tree": tree, "planets": planets, "spiral": spiral}
