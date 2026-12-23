"""Selbsttest der Logik ohne Kamera/Mikrofon:  python tests/test_logic.py
Die Hand-Daten stammen aus echten MediaPipe-Messungen (Faust, Peace, Zeigefinger, Daumen hoch)."""
import json
import os
import sys
import types
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
import tempfile  # noqa: E402
_tmp = tempfile.mkdtemp()                       # Tests fassen deine echten Einstellungen nicht an
os.environ["APPDATA"] = os.environ["HOME"] = _tmp

import numpy as np  # noqa: E402
from PySide6.QtWidgets import QApplication  # noqa: E402

app = QApplication.instance() or QApplication([])

import agent  # noqa: E402
from hands import GestureMatcher, HandEngine, features, measure, pose_of, to_points  # noqa: E402
from hud import compute_calibration  # noqa: E402
from voice import split_wake  # noqa: E402

FX = json.loads((HERE / "hand_fixtures.json").read_text())


def lm_objs(points):
    return [types.SimpleNamespace(x=p[0], y=p[1], z=p[2]) for p in points]


def result(points, hand="Right"):
    return types.SimpleNamespace(hand_landmarks=[lm_objs(points)] if points is not None else [],
                                 handedness=[[types.SimpleNamespace(category_name=hand)]])


def feat_of(name, noise=0.0, seed=0):
    pts = np.array(FX[name]["lm"]) + np.random.default_rng(seed).normal(0, noise, (21, 3))
    return features(to_points(lm_objs(pts), FX[name]["aspect"]), FX[name]["hand"])


def test_wake_word():
    yes = {"Infiniti öffne Spotify": "öffne Spotify", "Hey Infinity, wie spät ist es?": "wie spät ist es",
           "in finity mach lauter": "mach lauter", "Infiniti": "", "infinite tippe Hallo Welt": "tippe Hallo Welt"}
    for text, rest in yes.items():
        assert split_wake(text) == (True, rest), (text, split_wake(text))
    for text in ("Das ist definitiv gut", "Ich finde das gut", "In Finnland ist es kalt", "Infektion",
                 "Ein Fenster öffnen", "unendlich viel Zeit", "infizieren", "Finanzen prüfen"):
        assert not split_wake(text)[0], text


def test_poses():
    pose = {k: pose_of(measure(to_points(lm_objs(v["lm"]), v["aspect"]))) for k, v in FX.items()}
    assert pose["fist"] == "fist" and pose["thumb_up"] == "fist"
    assert pose["victory"] == "two"
    assert pose["pointing_up"] == "open"


def test_real_hands_click():
    real = json.loads((HERE / "real_hands.json").read_text(encoding="utf-8"))

    def clicks(points):
        eng, now = make_engine(), 0.0
        eng.matcher = GestureMatcher([], 0.22)
        for _ in range(6):
            now += 0.033
            eng.process(result(points), 4 / 3, now)
        return eng.mouse.events
    for kind, want in (("ok", ["down"]), ("curled", ["down"]), ("notClick", []), ("notMenu", []), ("point", [])):
        for i, pts in enumerate(real[kind]):
            assert clicks(pts) == want, (kind, i, clicks(pts))


def test_gesture_matcher():
    gestures = [{"name": n, "samples": [feat_of(n, 0.004, s).tolist() for s in range(10)]}
                for n in ("thumb_up", "victory", "fist")]
    m = GestureMatcher(gestures, 0.22)
    for i, n in enumerate(("thumb_up", "victory", "fist")):
        gi, d = m.match(feat_of(n, 0.006, 99))
        assert gi == i, (n, gi, d)
    gi, d = m.match(feat_of("pointing_up"))           # nicht aufgenommen -> kein Treffer
    assert gi is None, d
    assert GestureMatcher([], 0.22).match(feat_of("fist"))[0] is None
    # linke Hand wird gespiegelt und trotzdem erkannt
    left = features(to_points(lm_objs(FX["victory"]["lm"]), FX["victory"]["aspect"]) * [-1, 1, 1],
                    "Right" if FX["victory"]["hand"] == "Left" else "Left")
    assert m.match(left)[0] == 1


class FakeMouse:
    def __init__(self):
        self.moves, self.events, self.left_down = [], [], False

    def move(self, p):
        self.moves.append(tuple(p))

    def left(self, down):
        if down != self.left_down:
            self.events.append("down" if down else "up")
            self.left_down = down

    def right_click(self):
        self.events.append("right")

    def scroll(self, n):
        self.events.append(("scroll", n))

    def double_click(self):
        self.events.append("double")

    def reset(self):
        pass


def make_engine():
    import core
    cfg = json.loads(json.dumps(core.DEFAULTS))
    cfg["calib"]["done"] = True
    cfg["gestures"] = cfg["profiles"]["Standard"]
    eng = HandEngine(cfg, (0, 0, 1920, 1080))
    eng.mouse = FakeMouse()
    eng.mouse_enabled = True
    return eng


def test_engine_mouse():
    eng = make_engine()
    m = eng.mouse
    t = 100.0
    a = FX["victory"]["aspect"]
    # Faust: Pause, keine Bewegung, kein Klick (obwohl Daumen nah am Zeigefinger ist)
    for _ in range(5):
        t += 0.033
        info = eng.process(result(FX["fist"]["lm"]), FX["fist"]["aspect"], t)
    assert info["state"].startswith("Pause") and not m.moves and not m.events
    # Zeigefinger: Zeiger bewegt sich, kein Klick
    for _ in range(5):
        t += 0.033
        info = eng.process(result(FX["pointing_up"]["lm"]), FX["pointing_up"]["aspect"], t)
    assert info["state"] == "Zeigen" and len(m.moves) == 5 and not m.events
    # Pinch simulieren: Daumenspitze auf Zeigefingerspitze, andere Finger offen
    base = np.array(FX["victory"]["lm"])
    base[16], base[20] = base[12] + (base[13] - base[9]), base[12] + (base[17] - base[9])   # Ring/kleiner offen
    base[14], base[18] = base[10] + (base[13] - base[9]), base[10] + (base[17] - base[9])
    pinch = base.copy()
    pinch[4] = pinch[8] + [0.005, 0.005, 0]
    seq = [base] * 3 + [pinch] * 4 + [base] * 3
    for pts in seq:
        t += 0.033
        eng.process(result(pts), a, t)
    assert m.events == ["down", "up"], m.events
    # Hand weg während gedrückt -> Taste wird losgelassen
    for pts in [pinch] * 3:
        t += 0.033
        eng.process(result(pts), a, t)
    eng.process(result(None), a, t + 0.033)
    assert m.events[-1] == "up" and not m.left_down
    # Zwei Finger nach oben bewegen -> Scrollen nach oben
    m.events.clear()
    for k in range(8):
        t += 0.033
        pts = np.array(FX["victory"]["lm"]) - [0, 0.02 * k, 0]
        info = eng.process(result(pts), a, t)
    assert info["state"] == "Scrollen" and any(e[0] == "scroll" and e[1] > 0 for e in m.events), m.events
    # Maussteuerung aus -> nichts passiert
    m.moves.clear()
    eng.mouse_enabled = False
    eng.process(result(FX["pointing_up"]["lm"]), a, t + 0.04)
    assert not m.moves


def test_engine_custom_gesture_has_priority():
    eng = make_engine()
    eng.cfg["gestures"] = [{"name": "Peace", "action": "hotkey", "value": "media_next",
                            "samples": [feat_of("victory", 0.004, s).tolist() for s in range(10)]}]
    eng.reload()
    fired = []
    eng.gesture.connect(lambda g: fired.append(g["name"]))
    t = 0.0
    for _ in range(25):                                    # ~0,8 s halten
        t += 0.033
        eng.process(result(FX["victory"]["lm"], FX["victory"]["hand"]), FX["victory"]["aspect"], t)
    app.processEvents()
    assert fired == ["Peace"], fired                       # genau einmal, nicht dauernd
    assert not any(isinstance(e, tuple) for e in eng.mouse.events)   # kein Scrollen dabei


def test_calibration():
    # Hand zeigt auf Zielpunkte (70 px vom Rand) bei diesen Kamera-Positionen:
    res = {(0, 0): (0.30, 0.25), (1, 0): (0.70, 0.25), (1, 1): (0.70, 0.55), (0, 1): (0.30, 0.55),
           "open_p": 1.0, "open_r": 1.0, "pinch": 0.12, "rpinch": 0.15}
    c = compute_calibration(res, 1920, 1080, 70)
    from hands import map_to_screen
    u, v = map_to_screen((0.30, 0.25), c)
    assert abs(u * 1920 - 70) < 1 and abs(v * 1080 - 70) < 1
    u, v = map_to_screen((0.70, 0.55), c)
    assert abs(u * 1920 - 1850) < 1 and abs(v * 1080 - 1010) < 1
    assert 0.12 < c["pinch_on"] < c["pinch_off"] < 1.0 and c["done"]
    res[(1, 0)] = res[(1, 1)] = (0.33, 0.3)              # Hand kaum bewegt -> ungültig
    assert compute_calibration(res, 1920, 1080, 70) is None


class FakeActions:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        def f(*a, **k):
            self.calls.append((name, a, k))
            return f"{name} ok"
        return f


def test_offline_commands():
    cases = {"Öffne Spotify": ("open_app", ("spotify",)), "starte discord bitte": ("open_app", ("discord",)),
             "Schließe Chrome": ("close_app", ("chrome",)), "mach Spotify zu": ("close_app", ("spotify",)),
             "lauter": ("press_keys", ("media_volume_up", 5)), "nächstes Lied": ("press_keys", ("media_next",)),
             "Suche nach Pizza Rezept": ("open_url", ("https://www.google.com/search?q=pizza+rezept",)),
             "Tippe Hallo Welt": ("type_text", ("Hallo Welt",)), "Handsteuerung aus": ("hand_control", (False,)),
             "Stelle einen Timer auf 5 Minuten": ("set_timer", (300, "Timer")),
             "Mach einen Screenshot": ("press_keys", None)}
    for text, (fn, args) in cases.items():
        act = FakeActions()
        assert agent.offline(text, act) is not None, text
        assert act.calls and act.calls[0][0] == fn, (text, act.calls)
        if args is not None:
            assert act.calls[0][1] == args, (text, act.calls)
    assert "Uhr" in agent.offline("Wie spät ist es?", FakeActions())
    assert agent.offline("Erzähl mir einen Witz", FakeActions()) is None
    assert agent.fmt_duration(3725) == "1 Stunde 2 Minuten 5 Sekunden"


def test_agent_tool_loop():
    """Claude ruft ein Werkzeug auf, bekommt das Ergebnis und antwortet – ohne echtes Netz."""
    import anthropic
    calls = []

    def block(**kw):
        return types.SimpleNamespace(**kw)

    class FakeMessages:
        def create(self, **kw):
            calls.append(kw)
            if len(calls) == 1:
                raise anthropic.BadRequestError("web_search tool is not enabled", response=FakeResp(), body=None)
            if len(calls) == 2:
                assert not any(t.get("name") == "web_search" for t in kw["tools"])
                return block(stop_reason="tool_use", content=[
                    block(type="text", text="Moment."),
                    block(type="tool_use", id="t1", name="open_app", input={"name": "Spotify"})])
            last = kw["messages"][-1]["content"][0]
            assert last["type"] == "tool_result" and last["content"] == "open_app ok"
            return block(stop_reason="end_turn", content=[block(type="text", text="Spotify ist offen.")])

    class FakeResp:
        status_code, headers = 400, {}
        request = None

    class FakeClient:
        def __init__(self, **kw):
            self.messages = FakeMessages()

    real = anthropic.Anthropic
    anthropic.Anthropic = FakeClient
    try:
        act = FakeActions()
        ag = agent.Agent({"api_key": "x", "model": "claude-sonnet-5-5"}, act)
        assert ag.ask("öffne spotify und spiel was") == "Spotify ist offen."
        assert act.calls[0][0] == "open_app" and ag.web is False
        assert ag.history[-1] == ("öffne spotify und spiel was", "Spotify ist offen.")
    finally:
        anthropic.Anthropic = real


def test_agent_errors_fall_back():
    import anthropic

    class Boom:
        def __init__(self, **kw):
            raise anthropic.APIConnectionError(request=None)

    real = anthropic.Anthropic
    anthropic.Anthropic = Boom
    try:
        act = FakeActions()
        ag = agent.Agent({"api_key": "x", "model": "m"}, act)
        assert ag.ask("Öffne Spotify") == "open_app ok"              # offline weiter nutzbar
        assert "Internet" in ag.ask("Erzähl einen Witz")
    finally:
        anthropic.Anthropic = real


def test_voice_activity_detection():
    """Stille – 1 s Sprache – Stille ergibt genau einen erkannten Satz."""
    import time
    from voice import BLOCK, Listener
    heard, got = [], []
    lst = Listener(recognize=lambda pcm: got.append(len(pcm)) or "Infiniti öffne Spotify")
    lst.heard.connect(heard.append)
    rng = np.random.default_rng(1)
    quiet = lambda: (rng.normal(0, 60, BLOCK)).astype(np.int16).tobytes()      # noqa: E731
    loud = lambda: (rng.normal(0, 4000, BLOCK)).astype(np.int16).tobytes()     # noqa: E731
    for blk in [quiet() for _ in range(40)] + [loud() for _ in range(33)] + [quiet() for _ in range(40)]:
        lst._q.put(blk)
    deadline = time.time() + 5
    while not heard and time.time() < deadline:
        app.processEvents()
        time.sleep(0.05)
    assert heard == ["Infiniti öffne Spotify"], heard
    assert 0.9 < got[0] / 2 / 16000 < 2.2, got           # ~1 s Sprache + Vorlauf + Nachlauf


def test_calibration_wizard_flow():
    from PySide6.QtCore import QRect
    from hud import CalibrationOverlay
    ov = CalibrationOverlay(QRect(0, 0, 1920, 1080))
    out = []
    ov.finished.connect(out.append)

    def feed(**kw):
        ov.wait_until = 0
        for _ in range(ov.NEED):
            ov.on_sample({"pinch": 1.0, "rpinch": 1.0, "anchor": (0.5, 0.5), **kw})

    feed()
    assert ov.step == 1
    feed(pinch=0.9)                                      # kein echter Pinch -> Schritt wiederholen
    assert ov.step == 1 and "Nicht erkannt" in ov.hint
    feed(pinch=0.1)
    feed(rpinch=0.12)
    for anchor in ((0.3, 0.25), (0.7, 0.25), (0.7, 0.55), (0.3, 0.55)):
        feed(anchor=anchor)
    assert ov.done_at
    import time
    t = time.time()
    while not out and time.time() - t < 3:
        app.processEvents()
        time.sleep(0.02)
    assert out and out[0]["done"] and out[0]["pinch_on"] < 0.45, out


def test_gesture_dialog_saves():
    import core
    from dialogs import GestureDialog
    cfg = core.load_settings()
    dlg = GestureDialog(cfg, lambda: None)
    dlg.name.setText("Peace")
    dlg.action.setCurrentIndex(0)
    dlg.value.setText("media_next")
    dlg.buf = [{"feat": feat_of("victory", 0.004, s).tolist(), "pose": "two", "t": s * 0.03, "anchor": (0.5, 0.5)}
               for s in range(45)]
    dlg._save()
    saved = core.load_settings()["gestures"]
    assert [g["name"] for g in saved] == ["Peace"] and len(saved[0]["samples"]) == 45
    assert "Vorrang" in dlg.big.text()                   # Hinweis: ähnelt eingebauter Zwei-Finger-Geste
    dlg.list.setCurrentRow(0)
    assert dlg.list.count() == 1


def test_memory_vault():
    from memory import Memory
    m = Memory(Path(_tmp) / "vault_test")
    m.add("Pizza", "Lieblingsessen", ["Essen", "Italien"], "vorliebe")
    m.add("Pizza", "am liebsten Salami", ["Essen"])                   # ergänzen, keine doppelten Links
    assert set(m.nodes) == {"Pizza", "Essen", "Italien"} and m.nodes["Essen"]["ghost"]
    assert m.neighbors("Pizza") == ["Essen", "Italien"]
    assert "Salami" in m.nodes["Pizza"]["text"] and "[[" not in m.nodes["Pizza"]["text"]
    assert (m.root / "Pizza.md").read_text(encoding="utf-8").count("[[Essen]]") == 1
    assert m.search("Was esse ich gerne? Pizza")[0] == "Pizza" and "Lieblingsessen" in m.context("pizza")
    assert agent.offline("Merk dir, dass meine Schwester Lena in Hamburg wohnt", FakeActions(), m).startswith("Gemerkt")
    assert "Schwester" in m.nodes and "Lena" in m.neighbors("Schwester")
    m.delete("Pizza")
    assert "Pizza" not in m.nodes and "Italien" not in m.nodes        # Geister ohne Verbindung verschwinden


def test_premium_codes():
    import time as _t
    import premium
    path = Path(_tmp) / "codes.json"
    salt = "00" * 16
    path.write_text(json.dumps({"codes": [
        {"id": "a", "salt": salt, "hash": premium.code_hash("1234-5678-9012", salt), "until": None, "active": True},
        {"id": "b", "salt": salt, "hash": premium.code_hash("111122223333", salt), "until": "2000-01-01"},
        {"id": "c", "salt": salt, "hash": premium.code_hash("999988887777", salt), "active": False}]}))
    assert premium.check("1234 5678 9012", path) == {"id": "a", "until": None}
    assert premium.check("111122223333", path) is None and premium.check("999988887777", path) is None
    assert "1234" not in path.read_text()                              # Code selbst steht nirgends
    cfg = {"premium": None, "premium_lock": 0, "premium_fails": 0}
    for _ in range(5):
        assert not premium.try_unlock(cfg, "000000000000", path)[0]
    assert cfg["premium_lock"] > _t.time()                             # Sperre nach 5 Fehlversuchen
    assert not premium.try_unlock(cfg, "123456789012", path)[0]
    cfg["premium_lock"] = 0
    assert premium.try_unlock(cfg, "123456789012", path)[0] and premium.is_premium(cfg, path)


def test_motion_gestures():
    from hands import MotionMatcher, motion_template
    feat = feat_of("pointing_up")
    swipe = [{"t": i * 0.033, "anchor": (0.75 - i * 0.02, 0.5), "feat": feat.tolist()} for i in range(25)]
    g = {"name": "Wisch links", "kind": "motion", "action": "hotkey", "value": "x", **motion_template(swipe)}
    assert g.pop("extent") > 0.4 and 0.5 < g["dur"] < 1.0
    mm = MotionMatcher([g], 0.22)
    hit = None
    for i in range(30):                                                # gleiche Bewegung, etwas schneller
        hit = hit or mm.push(10 + i * 0.03, (0.8 - i * 0.022, 0.52), feat)
    assert hit and hit["name"] == "Wisch links"
    mm = MotionMatcher([g], 0.22)
    assert not any(mm.push(20 + i * 0.03, (0.5 + i * 0.022, 0.5), feat) for i in range(30))   # Gegenrichtung
    assert not any(mm.push(30 + i * 0.03, (0.5 - i * 0.001, 0.5), feat) for i in range(30))   # zu klein


def test_surface_typing_keys():
    from typing_surface import SurfaceTyper
    typed = []
    ty = SurfaceTyper(typed.append, decode=lambda raw, ctx: raw.upper())
    ty.home = {(s, t): np.array([0.0, 0.5]) for s in ("Left", "Right") for t in (8, 12, 16, 20)}
    ty.phase, ty.row_sign = "ready", 1.0
    assert ty.key_for("Left", 8, np.array([0.0, 0.5])) == "f"
    assert ty.key_for("Left", 8, np.array([0.4, 0.5])) == "g"           # Zeigefinger nach innen
    assert ty.key_for("Right", 12, np.array([0.0, 0.1])) == "i"         # obere Reihe
    assert ty.key_for("Left", 20, np.array([0.0, 0.9])) == "y"          # untere Reihe
    assert ty.key_for("Right", 4, np.array([0.0, 0.0])) == " "
    h = {"rel": {8: np.array([0.0, 0.5])}}
    hits = []
    for k, y in enumerate([0.5, 0.5, 0.52, 0.62, 0.72, 0.725, 0.73, 0.5]):   # Finger schnell runter, Stopp
        h["rel"][8] = np.array([0.0, y])
        hits.append(ty._tap("Right", 8, h, 1 + k * 0.033, 0.0))
    assert [x for x in hits if x] == ["j"], hits
    ty.raw, ty.last_key_t = "hallo", 0.0
    ty._flush(5.0, {})
    import time as _t
    _t.sleep(0.2)
    assert typed == ["HALLO "]


def test_context_classify():
    import context
    assert context.classify("zoom.exe", "c:\\zoom\\zoom.exe", "Zoom", False) == "call"
    assert context.classify("chrome.exe", "c:\\chrome.exe", "Google Meet - abc", False) == "call"
    assert context.classify("cs2.exe", "d:\\steam\\steamapps\\common\\cs2\\cs2.exe", "CS2", True) == "game"
    assert context.classify("game.exe", "d:\\epic games\\x\\game.exe", "X", False) == "game"
    assert context.classify("chrome.exe", "c:\\chrome.exe", "YouTube", True) is None          # Video im Vollbild
    assert context.classify("notepad.exe", "c:\\windows\\notepad.exe", "Editor", False) is None


def test_routing():
    assert agent.route("Öffne Spotify") == "pc"
    assert agent.route("Schreib mir eine Python-Funktion") == "code"
    assert agent.route("Wie wird das Wetter morgen?") == "research"
    assert agent.route("Erzähl mir einen Witz") == "chat"
    cfg = {"api_key": "", "model": "m", "ai_connections": [{"name": "Lokal", "type": "ollama", "model": "llama3.2",
                                                            "url": "", "key": ""}], "ai_roles": {"pc": "Claude"}}
    ag = agent.Agent(cfg, FakeActions())
    assert ag.pick("pc")["name"] == "Lokal"                           # Claude ohne Schlüssel -> nächste nutzbare


def test_remote_server():
    """Handy-Verbindung: ohne Schlüssel kein Zugang, mit Schlüssel kommen Handpunkte und Befehle an."""
    import asyncio
    import time as _t
    import aiohttp
    from remote import RemoteServer
    got, cmds = [], []
    srv = RemoteServer("geheim123", lambda h, a, j: got.append((h, a, j)), cmds.append, lambda *a: None)
    srv.ip = "127.0.0.1"
    srv.start()
    _t.sleep(1.5)

    async def run():
        async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(ssl=False)) as s:
            async with s.get("https://127.0.0.1:8765/?t=falsch") as r:
                assert r.status == 403
            async with s.get("https://127.0.0.1:8765/?t=geheim123") as r:
                assert r.status == 200 and "INFINITI" in await r.text()
            async with s.ws_connect("wss://127.0.0.1:8765/ws?t=geheim123") as ws:
                lm = [[0.5, 0.5, 0.0]] * 21
                await ws.send_str(json.dumps({"type": "hands", "aspect": 1.5, "hands": [{"lm": lm, "hand": "Left"}]}))
                await ws.send_str(json.dumps({"type": "cmd", "text": "Öffne Spotify"}))
                await asyncio.sleep(0.3)
    asyncio.run(run())
    assert got and got[0][1] == 1.5 and got[0][0][0]["hand"] == "Left" and cmds == ["Öffne Spotify"]


def test_brain_rules():
    import brain
    brain._self_test()

    class Act:
        def __init__(self):
            self.log = []

        def __getattr__(self, name):
            return lambda *a, **k: (self.log.append((name, a)), "ok")[1]

    from agent import Agent
    from memory import Memory
    act, mem = Act(), Memory(Path(tempfile.mkdtemp()))
    cfg = {"api_key": "", "model": "x", "ai_connections": [], "ai_roles": {}, "routines": []}
    ag = Agent(cfg, act, mem)
    ag.ask("Merk dir, dass meine Schwester Lena heißt und sie sehr gerne auf dem Hof reitet")
    assert any("Lena" in n["text"] for n in mem.nodes.values())          # lange Sätze wirklich speichern
    ag.ask("Wenn ich Feierabend sage, schließe Outlook und dann öffne Spotify")
    ag.ask("Feierabend")
    assert [x[0] for x in act.log] == ["close_app", "open_app"]
    act.log.clear()
    ag.ask("Schließe bitte Discord")
    assert act.log == [("close_app", ("discord",))]


def test_studio3d():
    import studio3d as s3
    for bad in ({}, {"parts": []}, {"parts": "x"}):
        try:
            s3.normalize_scene(bad)
            raise AssertionError("ungültige Szene angenommen")
        except ValueError:
            pass
    sc = s3.normalize_scene({"parts": [{"shape": "böse", "size": ["x", 1, 1], "name": "a", "parent": "b"},
                                       {"name": "b", "parent": "a", "pos": [float("nan"), 0, 1e9]}]})
    tris = s3.world_triangles(sc, 1.0)[0]                                 # Eltern-Schleife darf nicht hängen
    assert np.isfinite(tris).all()
    robot = s3.scene_from_text("ein Roboter der winkt")
    assert not np.allclose(s3.world_triangles(robot, 0.0)[0], s3.world_triangles(robot, 0.3)[0])
    d, cam = Path(tempfile.mkdtemp()), s3.Camera()
    cam.fit(s3.world_triangles(robot, 0)[0])
    n = len(s3.world_triangles(robot, 0)[0])
    assert s3.export_stl(robot, d / "r.stl").stat().st_size == 84 + 50 * n
    obj, mtl = s3.export_obj(robot, d / "r.obj")
    assert obj.read_text(encoding="utf-8").count("\nf ") == n and mtl.exists()
    vid = s3.export_video(robot, d / "r.mp4", cam, 320, 180, 10, 1)
    import cv2
    assert int(cv2.VideoCapture(str(vid)).get(cv2.CAP_PROP_FRAME_COUNT)) == 10


def test_memory_views_render():
    from memory import Memory
    from memview import MemoryPage
    from PySide6.QtCore import QPointF
    from PySide6.QtGui import QImage, QPainter
    for notes in ([], [("Pizza", "isst gern Pizza", ["Essen"], "vorliebe"), ("Allein", "ohne Verbindung", [], "info")]):
        mem = Memory(Path(tempfile.mkdtemp()))
        for note in notes:
            mem.add(*note)
        page = MemoryPage(mem, lambda: [{"name": "Apps", "items": ["Spotify", "Pizza"], "ring": True}])
        for v in page.views:
            v.resize(800, 600)
            img = QImage(800, 600, QImage.Format.Format_ARGB32_Premultiplied)
            p = QPainter(img)
            v.render(p)
            p.end()
            if notes:
                assert v.pick(QPointF(*v.screen_pos[0])) is not None, v.NAME


def test_pc_skills_ask_first():
    import skills
    d, asked, answer = Path(tempfile.mkdtemp()).resolve(), [], [False]
    pc = skills.PC(lambda title, text: (asked.append(title), answer[0])[1])
    (d / "a.txt").write_text("Hallo", encoding="utf-8")
    try:
        pc.read_file(str(d / "a.txt"))
        raise AssertionError("ohne Zustimmung gelesen")
    except PermissionError:
        pass
    assert "abgelehnt" in pc.write_file(str(d / "a.txt"), "neu") and (d / "a.txt").read_text() == "Hallo"
    assert "abgelehnt" in pc.run_python("open('x','w')")
    answer[0] = True
    assert pc.read_file(str(d / "a.txt")) == "Hallo" and "a.txt" in pc.list_files(str(d))
    n = len(asked)
    pc.read_file(str(d / "a.txt"))
    assert len(asked) == n                                                # Ordner nur einmal fragen
    pc.write_file(str(d / "a.txt"), "neu")
    assert (d / "a.txt").read_text() == "neu" and (d / "a.txt.bak").read_text() == "Hallo"
    assert "42" in pc.run_python("print(6 * 7)")
    for url in ("http://127.0.0.1/", "http://[::1]/", "http://192.168.178.1/", "file:///etc/passwd"):
        try:
            skills.fetch_url(url)
            raise AssertionError(url)
        except ValueError:
            pass


def test_knowledge_patterns():
    import skills
    real = skills.wikipedia, skills.weather
    skills.wikipedia = lambda q: ("Schwarzes Loch", "Ein Schwarzes Loch (kurz: SL) ist ein Objekt. Es ist schwer.")
    skills.weather = lambda place, day=0: (place, day)
    try:
        assert skills.knowledge("Wie wird das Wetter morgen in Bad Tölz?")[0] == ("Bad Tölz", 1)
        assert skills.knowledge("Wetter in Berlin übermorgen")[0] == ("Berlin", 2)
        assert skills.knowledge("Was ist ein Schwarzes Loch?")[0].startswith("Ein Schwarzes Loch ist ein Objekt.")
        assert skills.knowledge("Wer ist Goethe?") is None                 # unpassender Treffer
        assert skills.knowledge("Wie findest du mich?") is None and skills.knowledge("Öffne Spotify") is None
    finally:
        skills.wikipedia, skills.weather = real



def test_empty_answer_is_honest():
    """Leere Antwort einer verbundenen KI darf nie als „Erledigt“ gemeldet werden."""
    import httpx2
    turns = [{"role": "assistant", "content": "", "tool_calls": [
        {"id": "1", "type": "function", "function": {"name": "open_app", "arguments": '{"name": "Spotify"}'}}]},
        {"role": "assistant", "content": ""}, {"role": "assistant", "content": ""}]
    real = httpx2.post
    httpx2.post = lambda *a, **k: types.SimpleNamespace(
        status_code=200, raise_for_status=lambda: None, json=lambda: {"choices": [{"message": turns.pop(0)}]})
    try:
        ag = agent.Agent({}, FakeActions())
        conn = {"name": "O", "type": "ollama", "model": "m", "key": "", "url": ""}
        assert ag._openai(conn, "", [{"role": "user", "content": "x"}]) == "open_app ok"
        assert ag._openai(conn, "", [{"role": "user", "content": "x"}]) == agent.EMPTY
    finally:
        httpx2.post = real


def test_memory_keeps_everything():
    """Jedes Wort, jeder Befehl und jedes Problem landet im Gedächtnis, Passwörter nie."""
    from datetime import date
    from memory import Memory, redact
    m = Memory(Path(_tmp) / "vault_log")
    m.log("Du", "Öffne Spotify")
    m.log("Infiniti", "Ich habe keine App namens Spotify gefunden.")
    m.log("Du", "Meine Lieblingsband ist Nordlicht")
    m.log("Du", "Mein Passwort lautet geheim")
    for _ in range(3):
        m.log("Problem", "Kamera ausgefallen")                       # dieselbe Störung nur einmal
    day = f"Verlauf {date.today()}"
    text = (m.root / f"{day}.md").read_text(encoding="utf-8")
    assert "Du: Öffne Spotify" in text and text.count("Kamera ausgefallen") == 1
    assert "geheim" not in text and redact("Wo ist mein Schlüssel?") == "Wo ist mein Schlüssel?"
    assert "Befehl Öffne Spotify" in m.neighbors(day) and "Problem Kamera ausgefallen" in m.neighbors(day)
    assert "Nordlicht" in m.context("Wie heißt meine Lieblingsband?")      # weiß es später noch
    assert Memory(m.root).nodes.keys() == m.nodes.keys() and Memory(m.root).edges == m.edges
    ag = agent.Agent({"api_key": "", "model": "m"}, FakeActions(), m)
    m.log("Du", "Welche Probleme gab es heute?")
    answer = ag.ask("Welche Probleme gab es heute?")
    assert "2 Probleme" in answer and "Kamera" in answer, answer
    m.log("Du", "Welche Befehle habe ich heute gesagt?")
    assert "1 Eintrag" in ag.ask("Welche Befehle habe ich heute gesagt?")
    m.log("Du", "Was habe ich heute gesagt?")
    assert "Nordlicht" in ag.ask("Was habe ich heute gesagt?") and "nichts" in ag.ask("Was habe ich gestern gesagt?")


def test_partial_sentences():
    """Lokale KI: fertige Sätze gehen sofort raus, behauptete Aktionen und Werkzeug-Aufrufe nicht."""
    ag, got = agent.Agent({}, FakeActions()), []
    ag.on_partial = got.append
    model = types.SimpleNamespace(prompt=lambda s, m: "")

    def run(*steps):
        got.clear()
        model.generate = lambda p, on_text: ([on_text(x) for x in steps], steps[-1])[1]
        return agent.local_answer(ag, model, "hm")
    assert run("Das geht", "Das geht gut. Und", "Das geht gut. Und wie.") == "Das geht gut. Und wie."
    assert got == ["Das geht gut."]*2
    assert "nicht hinbekommen" in run("Okay, ich öffne Spotify. Viel", "Okay, ich öffne Spotify. Viel Spaß.") and not got


def test_draw_dots():
    from PySide6.QtGui import QImage, QPainter
    from hud import draw_dots
    img = QImage(102, 60, QImage.Format.Format_ARGB32_Premultiplied)
    img.fill(0xffffffff)
    p = QPainter(img)
    draw_dots(p, 102, 60, [(np.array([[30.0, 20.0], [500, 500]]), 4, 255, 0), (np.zeros((0, 2)), 1, 9, 0)])
    p.end()
    assert img.pixelColor(30, 20).red() == 0 and img.pixelColor(60, 40).red() == 255


def test_installer():
    import sqlite3
    import time
    import installer as ins
    db = sqlite3.connect(ins.CATALOG)
    db.execute("create table packages (id, name, moniker, latest_version)")
    db.executemany("insert into packages values (?, ?, ?, ?)", [
        ("VideoLAN.VLC", "VLC media player", "vlc", "3"), ("VideoLAN.VLC.Nightly", "VLC media player (Nightly)", None, "4"),
        ("D4koon.WhatsappTray", "WhatsappTray", None, "1"), ("Ollama.Ollama", "Ollama", "ollama", "1")])
    db.commit()
    db.close()
    assert ins.search("VLC")[0][0] == "VideoLAN.VLC"
    assert ins.search("whatsapp")[0] is None and ins.search("whatsapp")[1][0][1] == "WhatsappTray"      # nicht raten
    assert ins.pick_model(8, 0)[0] == "qwen3.5:2b" and ins.pick_model(16, 0)[0] == "qwen3.5:4b"
    assert ins.pick_model(32, 8)[0] == "qwen3.5:9b" and ins.pick_model(64, 24)[0] == "qwen3.5:27b"

    runs, reports, opened, asked, answer, code = [], [], [], [], [False], [0]
    real = ins.IS_WIN, ins.subprocess.run
    ins.IS_WIN = True
    ins.subprocess.run = lambda cmd, **kw: (runs.append(cmd), types.SimpleNamespace(returncode=code[0], stdout=""))[1]
    try:
        i = ins.Installer(lambda t, d: (asked.append(d), answer[0])[1], lambda t, done: reports.append((t, done)), opened.append)
        assert "wird nicht installiert" in i.install("vlc") and not runs                 # ohne Ja passiert nichts
        assert "VideoLAN.VLC" in asked[0] and "Lizenz" in asked[0]
        assert "eindeutiges" in i.install("whatsapp") and not runs and opened[0].startswith("ms-windows-store:")
        answer[0] = True
        for code[0], text in ((0, "ist installiert"), (0x8A15002B, "schon installiert"), (-1978334964, "abgebrochen"),
                              (5, "0x00000005")):
            reports.clear()
            assert "im Hintergrund" in i.install("vlc")
            for _ in range(100):
                if reports and reports[-1][1]:
                    break
                time.sleep(0.02)
            assert text in reports[-1][0], reports
            time.sleep(0.02)
        assert runs[0][:4] == ["winget", "install", "--id", "VideoLAN.VLC"] and "--exact" in runs[0]
    finally:
        ins.IS_WIN, ins.subprocess.run = real



if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print("OK ", t.__name__)
    print(f"Alle {len(tests)} Tests bestanden.")
