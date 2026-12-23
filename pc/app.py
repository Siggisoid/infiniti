"""Hauptfenster und Ablaufsteuerung: verbindet Kamera, Sprache, KI und Oberfläche."""
import html
import json
import logging
import queue
import re
import threading
import time

from PySide6.QtCore import QEasingCurve, QRect, Qt, QTimer, QUrl, QVariantAnimation, Signal
from PySide6.QtGui import QColor, QGuiApplication, QIcon, QPainter, QResizeEvent
from PySide6.QtMultimedia import QSoundEffect
from PySide6.QtWidgets import QApplication, QHBoxLayout, QMessageBox, QStackedLayout, QTextBrowser, QVBoxLayout, QWidget

import context
from agent import WINDOW_KEYS, Actions, Agent, connections, usable
from core import ACCENT_TEXT, ASSETS, BG, ERR, IS_WIN, MUTED, OK, TEXT, WARN, save_settings
from dialogs import ACTION_LABEL, AIDialog, GestureDialog, PhoneDialog, PremiumDialog, SettingsDialog
from hands import HandEngine
from memory import Memory
from memview import MemoryPage
from premium import is_premium
from remote import RemoteServer
from studio3d import StudioPage, saved_scenes
from typing_surface import SurfaceTyper
from hud import PAD, CalibrationOverlay, CameraWindow, ClockPanel, CommandBar, HeroPanel, HudPanel, MenuButton, \
    NavBar, Orb, StatusPanel, SuggestPanel
from voice import Listener, Speaker, split_wake


def speech_text(text):
    """Antwort fürs Vorlesen säubern (Markdown, Links)."""
    text = re.sub(r"https?://\S+", "einen Link", text)
    return re.sub(r"[*_#`>|•]", "", text)


QUESTION = re.compile(r"\?[\"“)]*(?:\s+[^?]{0,45})?$")      # endet mit einer Frage, höchstens ein kurzer Satz danach
ANSWER_WAIT = 120                                        # so lange (s) bleibt das Mikrofon für die Antwort offen


class ProblemLog(logging.Handler):
    """Schreibt jede Störung der App (Warnung oder Fehler) auch ins Gedächtnis."""

    def __init__(self, memory):
        super().__init__(logging.WARNING)
        self.memory = memory

    def emit(self, record):
        if record.name != "root":                        # Meldungen fremder Bibliotheken sind keine Probleme des Nutzers
            return
        try:
            err = record.exc_info[1] if record.exc_info else None
            self.memory.log("Problem", record.getMessage() + (f": {type(err).__name__} {err}" if err else ""))
        except Exception:                                # nie weiter melden: das gäbe eine Endlosschleife
            self.handleError(record)


class MainWindow(QWidget):
    reply_ready = Signal(str)
    partial = Signal(str)                                # fertige Sätze, während die KI noch schreibt
    confirm_req = Signal(str, str, object)
    timer_fired = Signal(str)
    hand_req = Signal(bool)
    hotkey = Signal(str)
    notice = Signal(str, str)
    remote_cmd = Signal(str)
    scene_req = Signal(object)

    def __init__(self, cfg):
        super().__init__()
        self.cfg = cfg
        self.setWindowTitle("Infiniti")
        self.setWindowIcon(QIcon(str(ASSETS / "infiniti.ico")))
        self.resize(1320, 800)
        self.setMinimumSize(1100, 690)
        self.state, self.engine, self.speaking = "idle", None, False
        self.mic_on = self.cam_on = False
        self.mouse_on = cfg["mouse_on_start"] and cfg["calib"]["done"]
        self.awaiting_until = 0.0
        self.asked = self.by_voice = False               # letzte Antwort war eine Rückfrage; Nutzer hat gesprochen
        self.memory = Memory()
        self.premium = is_premium(cfg)
        self.remote = None
        self.ctx_paused = self.ctx_question = None     # (Programm, Art) wenn wegen Spiel/Anruf pausiert
        self.ctx_session = set()                         # in dieser Sitzung erlaubte Programme
        self._build_ui()

        self.cam_win = CameraWindow()
        self.cam_win.moved.connect(self._cam_moved)
        self.cam_win.pinned.connect(lambda on: (self.cfg.update(camera_on_top=on), save_settings(self.cfg)))
        self.cam_win.hidden_by_user.connect(lambda: self.note("Kamerafenster ausgeblendet – „Kamera“ zeigt es wieder."))
        if not cfg["camera_on_top"]:
            self.cam_win.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
        self._place_camera_window()

        self.listener = Listener()
        self.listener.heard.connect(self.on_heard)
        self.listener.level.connect(self.on_level)
        self.listener.status.connect(lambda t, lvl: self.note(t, lvl))
        self.speaker = Speaker(cfg["voice"])
        self.speaker.speaking.connect(self.on_speaking)
        self.chime = QSoundEffect(self)
        self.chime.setSource(QUrl.fromLocalFile(str(ASSETS / "chime.wav")))
        self.chime.setVolume(0.45)

        self.actions = Actions(self._confirm_blocking, self.timer_fired.emit, self.hand_req.emit, self.scene_req.emit,
                               self._install_report)
        self.agent = Agent(cfg, self.actions, self.memory, save=lambda: save_settings(self.cfg))
        self.scene_req.connect(self.show_studio)
        self.jobs = queue.Queue()
        threading.Thread(target=self._worker, name="Agent", daemon=True).start()

        self.spoken, self.hushed = "", False             # schon gesprochener Anfang der laufenden Antwort; „Stopp“ gesagt
        self.reply_ready.connect(self.on_reply)
        self.partial.connect(self.on_partial)
        self.agent.on_partial = self.partial.emit
        logging.getLogger().addHandler(ProblemLog(self.memory))
        self.confirm_req.connect(self._show_confirm)
        self.timer_fired.connect(self.on_timer)
        self.hand_req.connect(self.set_mouse)
        self.notice.connect(self.note)
        self.remote_cmd.connect(self.submit)
        self.hotkey.connect(lambda k: self._hand_hotkey() if k == "hand" else self.listen_now())
        self._start_hotkeys()

        self.stats = QTimer(self)
        self.stats.timeout.connect(self._update_stats)
        self.stats.start(1000)
        self.ctx_timer = QTimer(self)
        self.ctx_timer.timeout.connect(self._check_context)
        self.ctx_timer.start(2000)
        QTimer.singleShot(400, self._startup)

    # ---------- Aufbau ----------
    def _build_ui(self):
        self.hero = HeroPanel()
        self.b_hand = MenuButton("hand", "Hand")
        self.b_cam = MenuButton("camera", "Kamera")
        self.b_mic = MenuButton("mic", "Mikrofon")
        self.b_cal = MenuButton("target", "Kalibrieren")
        self.b_ges = MenuButton("spark", "Zeichen")
        self.b_mem = MenuButton("graph", "Gedächtnis")
        self.b_3d = MenuButton("cube", "3D")
        self.b_ai = MenuButton("chip", "KI")
        self.b_dev = MenuButton("phone", "Geräte")
        self.b_typ = MenuButton("keys", "Tippen")
        self.b_pro = MenuButton("crown", "Premium")
        self.b_set = MenuButton("gear", "Einstellungen")
        tips = {self.b_hand: "Handsteuerung an/aus (Strg+Alt+H)", self.b_ges: "Eigene Zeichen",
                self.b_ai: "KI-Agenten verbinden", self.b_dev: "Geräte verbinden (Handy als Kamera)",
                self.b_typ: "Tisch-Tippen (Beta)", self.b_3d: "3D-Studio: Modelle und Animationen"}
        buttons = []
        for b, slot in ((self.b_hand, lambda: self.set_mouse(not self.mouse_on)),
                        (self.b_cam, self._camera_button),
                        (self.b_mic, lambda: self.set_mic(not self.mic_on)),
                        (self.b_cal, self.calibrate), (self.b_ges, self.open_gestures),
                        (self.b_mem, self.show_memory), (self.b_3d, lambda: self.show_studio()), (self.b_ai, self.open_ai),
                        (self.b_dev, self.open_devices),
                        (self.b_typ, self.toggle_typing), (self.b_pro, self.open_premium),
                        (self.b_set, self.open_settings)):
            b.clicked.connect(slot)
            if b in tips:
                b.setAccessibleName(tips[b])
            buttons.append(b)
        self.nav = NavBar(buttons)
        self.tips = tips

        self.clock = ClockPanel()
        self.suggest = SuggestPanel()
        self.suggest.chosen.connect(self.submit)
        left = self._column([(self.hero, 1), (self.suggest, 0), (self.clock, 0)])

        self.orb = Orb()
        self.orb.clicked.connect(self.listen_now)
        self.bar = CommandBar()
        self.bar.submitted.connect(self.submit)
        self.bar.listen.connect(self.listen_now)
        center = QVBoxLayout()
        center.setSpacing(0)
        center.addWidget(self.orb, 1)
        center.addWidget(self.bar)

        self.status = StatusPanel()
        log_panel = HudPanel("Verlauf")
        self.log_view = QTextBrowser()
        self.log_view.setOpenExternalLinks(True)
        self.log_view.setStyleSheet(f"QTextBrowser{{background:transparent;border:none;color:{TEXT};font-size:14px;}}")
        log_panel.lay.addWidget(self.log_view)
        right = self._column([(self.status, 0), (log_panel, 1)])

        self.home = QWidget()
        outer = QVBoxLayout(self.home)
        outer.setContentsMargins(14 - PAD + 6, 10, 14 - PAD + 6, 8)
        outer.setSpacing(0)
        outer.addWidget(self.nav)
        root = QHBoxLayout()
        root.setSpacing(4)
        root.addWidget(left)
        root.addLayout(center, 1)
        root.addWidget(right)
        outer.addLayout(root, 1)
        self.memory_page = MemoryPage(self.memory, extras=self._memory_extras)
        self.memory_page.back.connect(self.show_home)
        self.studio = StudioPage()
        self.studio.back.connect(self.show_home)
        self.studio.ask.connect(self.submit)
        self.orb.swipe.connect(lambda d: self.show_memory() if d < 0 else None)
        self.pages = QStackedLayout(self)
        self.pages.addWidget(self.home)
        self.pages.addWidget(self.memory_page)
        self.pages.addWidget(self.studio)
        self.log_lines = []

    @staticmethod
    def _column(items):
        w = QWidget()
        w.setFixedWidth(318)
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(0)
        for widget, stretch in items:
            lay.addWidget(widget, stretch)
        return w

    def _place_camera_window(self):
        geo = self.cfg.get("camera_window")
        if geo and any(s.availableGeometry().intersects(QRect(*geo)) for s in QGuiApplication.screens()):
            self.cam_win.setGeometry(*geo)
        else:
            self.cam_win.place_default(QGuiApplication.primaryScreen().availableGeometry())

    def _start_hotkeys(self):
        try:
            from pynput import keyboard
            self.hotkeys = keyboard.GlobalHotKeys({"<ctrl>+<alt>+h": lambda: self.hotkey.emit("hand"),
                                                   "<ctrl>+<alt>+i": lambda: self.hotkey.emit("listen")})
            self.hotkeys.daemon = True
            self.hotkeys.start()
        except Exception:
            logging.exception("Globale Tastenkürzel nicht verfügbar")
            self.hotkeys = None

    def _startup(self):
        if self.cfg["camera_on_start"]:
            self.start_camera()
        if self.cfg["mic_on_start"]:
            self.set_mic(True)
        self._badges()
        self.note("Systeme bereit. Sag „Infiniti“ oder klicke auf die Kugel.", "ok")
        if not self.cfg["calib"]["done"]:
            self.note("Tipp: Kalibriere zuerst die Handsteuerung (oben auf „Kalibrieren“). "
                      "Bis dahin bewegt deine Hand die Maus noch nicht.", "warn")
        if not any(usable(c) for c in connections(self.cfg)):
            self.note("Ohne KI-Verbindung verstehe ich nur einfache Befehle wie „Öffne Spotify“ oder „Merk dir …“. "
                      "Unter „KI“ lädst du die eigene Infiniti-KI herunter oder verbindest Claude, ChatGPT, Gemini, Ollama.", "warn")
        if self.cfg["camera_source"] == "handy":
            self._ensure_remote()
        if self.cfg["speak_replies"]:
            self.speaker.say("Infiniti ist bereit.")

    # ---------- Hintergrund ----------
    def paintEvent(self, e):
        QPainter(self).fillRect(e.rect(), QColor(BG))       # eine Fläche: darauf wirken die weichen Schatten

    def wheelEvent(self, e):
        if self.pages.currentIndex() == 0 and e.angleDelta().y() < -60:     # runter scrollen = Gedächtnis
            self.show_memory()

    # ---------- Seiten: Start <-> Gedächtnis ----------
    def show_memory(self):
        self.memory.reload()
        for v in self.memory_page.views:                  # neu aufbauen (Apps, Modelle, Routinen)
            v.model = None
        self.memory_page.refresh_count()
        self._slide_to(1, 1)
        self.memory_page.setFocus()

    def show_home(self):
        self._slide_to(0, -1)

    def show_studio(self, scene=None):
        if scene is not None:
            self.studio.show_scene(scene)
        self._slide_to(2, 1)
        self._badges()

    def _memory_extras(self):
        """Weiteres echtes Wissen für das 3D-Netz: Apps (Ring), 3D-Modelle, eigene Zeichen, Routinen."""
        out = []
        apps = [name for name, _ in getattr(getattr(self, "actions", None), "_apps", [])]
        if apps:
            out.append({"name": "Apps auf diesem PC", "items": apps, "ring": True})
        for path in saved_scenes()[:20]:
            try:
                parts = [p.get("name", "") for p in json.loads(path.read_text(encoding="utf-8")).get("parts", [])]
            except (OSError, ValueError):
                continue
            out.append({"name": f"3D: {path.stem}", "items": parts})
        if self.cfg["gestures"]:
            out.append({"name": "Eigene Zeichen", "items": [g["name"] for g in self.cfg["gestures"]]})
        if self.cfg.get("routines"):
            out.append({"name": "Routinen", "items": [r["trigger"] for r in self.cfg["routines"]]})
        return out

    def _slide_to(self, index, direction):
        if self.pages.currentIndex() == index:
            return
        old = self.pages.currentWidget().grab()
        self.pages.setCurrentIndex(index)
        new = self.pages.currentWidget().grab()
        ov = SlideOverlay(self, old, new, direction)
        ov.setGeometry(self.rect())
        ov.show()
        ov.raise_()

    # ---------- Zustand & Anzeige ----------
    def set_state(self, s):
        self.state = s
        self.orb.set_state(s)
        self.bar.set_state(s)

    def note(self, text, level="info"):
        color = {"ok": OK, "warn": WARN, "err": ERR}.get(level, MUTED)
        self._log_html(f'<span style="color:{color}">{html.escape(text)}</span>')

    def add_log(self, who, text):
        try:
            self.memory.log(who, text)
        except OSError as e:                             # z. B. Festplatte voll: die Unterhaltung geht trotzdem weiter
            self.note(f"Gedächtnis konnte nicht gespeichert werden: {e}", "err")
        color = ACCENT_TEXT if who == "Infiniti" else TEXT
        self._log_html(f'<span style="color:{color};font-weight:600">{html.escape(who)}:</span> '
                       f'<span style="color:{TEXT}">{html.escape(text)}</span>')

    def _log_html(self, line):
        self.log_lines = (self.log_lines + [f'<p style="margin:0 0 9px 0; line-height:135%">{line}</p>'])[-60:]
        self.log_view.setHtml("".join(self.log_lines))
        sb = self.log_view.verticalScrollBar()
        sb.setValue(sb.maximum())

    def _badges(self):
        off = ("AUS", MUTED)
        self.b_mem.set_badge(str(len(self.memory.nodes)), ACCENT_TEXT)
        n_ai = sum(usable(c) for c in connections(self.cfg))
        self.b_ai.set_badge(str(n_ai) if n_ai else "–", ACCENT_TEXT if n_ai else WARN)
        self.b_dev.set_badge(*(("HANDY", OK, True) if self.cfg["camera_source"] == "handy" else
                               ("BEREIT", ACCENT_TEXT) if self.remote else ("–", MUTED)))
        typing = bool(self.engine and self.engine.typer)
        self.b_typ.set_badge(*(("AN", OK, True) if typing else off if self.premium else ("PRO", WARN)))
        self.b_pro.set_badge(*(("PRO", OK) if self.premium else ("FREE", ACCENT_TEXT)))
        self.b_hand.set_badge(*(("AN", OK, True) if self.mouse_on else off))
        self.b_cam.set_badge(*(("AN", OK, True) if self.cam_on else off))
        self.b_mic.set_badge(*(("AN", OK, True) if self.mic_on else off))
        self.b_cal.set_badge(*(("OK", OK) if self.cfg["calib"]["done"] else ("NÖTIG", WARN)))
        self.b_ges.set_badge(str(len(self.cfg["gestures"])), ACCENT_TEXT)
        self.b_3d.set_badge(str(len(saved_scenes())), ACCENT_TEXT)
        self.b_set.badge = None
        for b, tip in self.tips.items():
            b.setToolTip(tip + (f" · {b.badge[0]}" if b.badge else ""))
        self.nav.resizeEvent(QResizeEvent(self.nav.size(), self.nav.size()))   # Plaketten ändern die Breite
        self.status.set("Handsteuerung", "An" if self.mouse_on else "Aus", OK if self.mouse_on else MUTED)
        self.status.set("Mikrofon", "Hört auf „Infiniti“" if self.mic_on else "Aus", OK if self.mic_on else MUTED)
        names = [c["name"] for c in connections(self.cfg) if usable(c)]
        ai = ", ".join(names) if names else "Offline"
        self.status.set("KI", ai, ACCENT_TEXT if names else WARN)
        self.status.set("Gedächtnis", f"{len(self.memory.nodes)} Punkte")
        self.clock.sub = f"KI: {ai}   ·   {'Pro' if self.premium else 'Free'}"

    def _update_stats(self):
        import psutil
        cpu = psutil.cpu_percent(None)
        self.status.set("CPU", f"{cpu:.0f} %")
        self.status.push_cpu(cpu)
        self.status.set("Arbeitsspeicher", f"{psutil.virtual_memory().percent:.0f} %")
        bat = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
        self.status.set("Akku", "Netzbetrieb" if bat is None else
                        f"{bat.percent:.0f} %{' ⚡' if bat.power_plugged else ''}")
        running = bool(self.engine and self.engine.isRunning())
        self.status.set("Kamera", "Aktiv" if running else "Aus", OK if running else MUTED)

    # ---------- Kamera & Hand ----------
    def start_camera(self):
        if self.engine and self.engine.isRunning():
            return
        scr = QGuiApplication.primaryScreen()
        g = scr.geometry()
        dpr = scr.devicePixelRatio() if IS_WIN else 1.0   # Windows: Maus braucht echte Pixel
        source = self.cfg["camera_source"] if self.premium else "pc"
        self.engine = HandEngine(self.cfg, (g.x() * dpr, g.y() * dpr, g.width() * dpr, g.height() * dpr), source)
        self.engine.mouse_enabled = self.mouse_on and not self.ctx_paused
        self.engine.frame.connect(self.cam_win.show_frame)
        self.engine.status.connect(self._cam_status)
        self.engine.gesture.connect(self.run_gesture)
        self.engine.finished.connect(lambda e=self.engine: self._cam_finished(e))
        self.engine.start()
        self.cam_win.set_message("Kamera startet …")
        self.cam_win.show()
        self.cam_on = True
        self._badges()

    def stop_camera(self):
        if self.engine:
            self.engine.stop()
            self.engine = None
        self.cam_win.hide()
        self.cam_on = False
        self._badges()

    def _cam_finished(self, engine):
        if engine is self.engine:          # unerwartet beendet (Fehler) – Meldung bleibt im Kamerafenster
            self.engine, self.cam_on = None, False
            self._badges()

    def _cam_status(self, text, level):
        if level == "err":
            self.cam_win.set_message(text)
        self.note(text, level)

    def _cam_moved(self, geo):
        self.cfg["camera_window"] = geo
        save_settings(self.cfg)

    def set_mouse(self, on, consent=True):
        self.mouse_on = bool(on)
        if on and consent and self.ctx_paused:          # ausdrücklich eingeschaltet = Zustimmung
            self._ctx_answer(True)
        self._apply_mouse()
        self.note("Handsteuerung " + ("an" if on else "aus"), "ok" if on else "info")
        self._badges()

    def _apply_mouse(self):
        if self.engine:
            self.engine.mouse_enabled = self.mouse_on and not self.ctx_paused

    def _camera_button(self):
        if self.cam_on and not self.cam_win.isVisible():
            self.cam_win.show()                           # nur ausgeblendet -> wieder zeigen
        elif self.cam_on:
            self.stop_camera()
        else:
            self.start_camera()

    # ---------- Kontext: Spiel/Anruf ----------
    def _check_context(self):
        if not self.cfg["context_check"]:
            return
        try:
            kind, exe = context.current()
        except Exception:
            logging.exception("Kontext-Erkennung")
            return
        if self.ctx_paused and exe != self.ctx_paused[0]:      # Spiel/Anruf verlassen -> weiter wie vorher
            self.ctx_paused = self.ctx_question = None
            self.cam_win.set_banner("")
            self._apply_mouse()
            return
        allowed = exe in self.cfg["context_allow"] or exe in self.ctx_session
        if kind and not allowed and not self.ctx_paused and self.mouse_on:
            self.ctx_paused = (exe, kind)
            self._apply_mouse()
            q = ("Du scheinst gerade ein Spiel zu spielen." if kind == "game" else "Du scheinst gerade zu telefonieren.") \
                + " Möchtest du die Handsteuerung trotzdem aktivieren?"
            self.ctx_question = time.monotonic() + 30
            self.cam_win.set_banner(q + "  (Sag „ja“ / „ja, immer“ oder Strg+Alt+H)")
            self.note(q + " Antwort: „ja“, „ja, immer“, „nein“ oder Strg+Alt+H.", "warn")
            if kind == "game" and self.cfg["speak_replies"]:     # im Anruf nicht dazwischenreden
                self.speaker.say(q)

    def _ctx_answer(self, yes, always=False):
        if not self.ctx_paused:
            return
        exe = self.ctx_paused[0]
        self.ctx_question = None
        self.cam_win.set_banner("")
        if yes:
            self.ctx_session.add(exe)
            if always and exe not in self.cfg["context_allow"]:
                self.cfg["context_allow"].append(exe)
                save_settings(self.cfg)
            self.ctx_paused = None
            self.note(f"Handsteuerung in {exe} aktiv" + (" (gemerkt)" if always else ""), "ok")
        else:
            self.note(f"Handsteuerung bleibt in {exe} pausiert.")
        self._apply_mouse()

    def _hand_hotkey(self):
        if self.ctx_paused:
            self._ctx_answer(True)
            if not self.mouse_on:
                self.set_mouse(True)
        else:
            self.set_mouse(not self.mouse_on)

    # ---------- Geräte ----------
    def _ensure_remote(self):
        if not self.remote:
            self.remote = RemoteServer(self.cfg["remote_token"], self._remote_hands, self.remote_cmd.emit,
                                       self.notice.emit)
            self.remote.start()
        return self.remote

    def _remote_hands(self, hands, aspect, jpeg):
        eng = self.engine
        if eng is not None and eng.source == "handy":
            eng.feed_remote(hands, aspect, jpeg)

    def open_devices(self):
        srv = self._ensure_remote()
        dlg = PhoneDialog(srv.url, self.cfg["camera_source"], self)
        dlg.use_phone.connect(self._use_phone)
        dlg.exec()
        dlg.deleteLater()
        self._badges()

    def _use_phone(self, on):
        if on and not self.premium:
            QMessageBox.information(self, "Premium", "Das Handy als Kamera gehört zu Infiniti Pro. "
                                    "Befehle vom Handy schicken geht auch ohne Pro.")
            return
        self.cfg["camera_source"] = "handy" if on else "pc"
        save_settings(self.cfg)
        self.stop_camera()
        self.start_camera()

    # ---------- Tisch-Tippen ----------
    def toggle_typing(self):
        if not self.premium:
            return self.open_premium()
        if self.engine and self.engine.typer:
            self.engine.typer = None
            self.note("Tisch-Tippen aus.")
        else:
            if not (self.engine and self.engine.isRunning()):
                self.start_camera()
            self.engine.typer = SurfaceTyper(self.actions.type_text, self.agent.decode_typing)
            self.note("Tisch-Tippen an (Beta): Klick zuerst ins Textfeld, dann beide Hände flach auf den Tisch. "
                      "Infiniti lernt kurz deine Grundstellung, danach einfach tippen.", "ok")
        self._badges()

    def calibrate(self):
        if not (self.engine and self.engine.isRunning()):
            self.start_camera()
        ov = CalibrationOverlay(QGuiApplication.primaryScreen().geometry())
        self.engine.mode = "calib"
        self.engine.sample.connect(ov.on_sample)
        self.engine.frame.connect(ov.show_frame)
        ov.finished.connect(self._calibrated)
        self._overlay = ov
        self.cam_win.hide()        # würde sonst den Zielpunkt unten rechts verdecken
        ov.show()
        ov.activateWindow()
        ov.setFocus()

    def _calibrated(self, calib):
        eng, ov = self.engine, self._overlay
        if eng:
            eng.mode = "run"
            for sig, slot in ((eng.sample, ov.on_sample), (eng.frame, ov.show_frame)):
                try:
                    sig.disconnect(slot)
                except (RuntimeError, TypeError):
                    pass
        ov.deleteLater()
        if self.cam_on:
            self.cam_win.show()
        if calib:
            self.cfg["calib"] = calib
            save_settings(self.cfg)
            if eng:
                eng.reload()
            self.set_mouse(True)
            self.reply_ready.emit("Kalibrierung abgeschlossen. Die Handsteuerung ist aktiv.")
        else:
            self.note("Kalibrierung abgebrochen.", "warn")
        self._badges()

    def run_gesture(self, g):
        kind, value = g["action"], g.get("value", "")
        self.note(f"Zeichen „{g['name']}“ → {ACTION_LABEL.get(kind, kind)}", "ok")
        self.chime.play()
        if kind == "listen":
            self.listen_now()
        elif kind == "toggle_mouse":
            self.set_mouse(not self.mouse_on)
        elif kind == "agent":
            self.submit(value)
        elif kind == "memory":
            self.show_memory() if self.pages.currentIndex() == 0 else self.show_home()
        elif kind == "typing":
            self.toggle_typing()
        elif kind.startswith("win_"):
            threading.Thread(target=self._gesture_action, args=("hotkey", WINDOW_KEYS[kind[4:].replace(
                "min", "minimize").replace("max", "maximize")]), daemon=True).start()
        else:
            threading.Thread(target=self._gesture_action, args=(kind, value), daemon=True).start()

    def _gesture_action(self, kind, value):
        try:
            if kind == "hotkey":
                self.actions.press_keys(value)
            elif kind == "open":
                self.actions.open_url(value)      # öffnet URLs und leitet alles andere an open_app weiter
            elif kind == "type":
                self.actions.type_text(value)
        except Exception as e:
            logging.exception("Zeichen-Aktion")
            self.notice.emit(f"Aktion fehlgeschlagen: {e}", "err")

    # ---------- Sprache ----------
    def set_mic(self, on):
        self.mic_on = on
        if not on:                                       # ausgeschaltet heißt aus, auch wenn gerade eine Frage offen ist
            self.awaiting_until = 0
        self.listener.set_enabled(on or time.monotonic() < self.awaiting_until)
        self.mic_on = on and self.listener.enabled
        self._badges()

    def listen_now(self):
        if self.speaking:
            self.speaker.stop()
        self.awaiting_until = time.monotonic() + 8
        self.listener.set_enabled(True)
        if not self.listener.enabled:
            self.awaiting_until = 0
            return
        self.chime.play()
        self.set_state("listening")
        QTimer.singleShot(8100, self._listen_timeout)

    def _listen_timeout(self):
        if self.awaiting_until and time.monotonic() >= self.awaiting_until:
            self.awaiting_until = 0
            if self.state == "listening":
                self.set_state("idle")
            self.listener.set_enabled(self.mic_on)

    def on_level(self, v):
        self.bar.set_level(v)
        self.orb.level = v if self.state == "listening" else 0.0

    def on_heard(self, text):
        if self.ctx_question and time.monotonic() < self.ctx_question:      # Antwort auf Spiel/Anruf-Frage
            t = text.lower().strip(" .!")
            if re.fullmatch(r"(ja|jo|okay|ok|klar|ja bitte)(,? (immer|für immer|merken))?", t):
                return self._ctx_answer(True, "immer" in t or "merken" in t)
            if re.fullmatch(r"(nein|nee|nö|lieber nicht)", t):
                return self._ctx_answer(False)
        if time.monotonic() < self.awaiting_until:
            return self.submit(text, voice=True)
        if not self.mic_on:
            return
        woke, rest = split_wake(text)
        if woke:
            if len(rest) >= 2:
                self.submit(rest, voice=True)
            else:
                self.listen_now()

    def submit(self, text, voice=False):
        text = text.strip()
        if not text:
            return
        self.by_voice, self.asked = voice, False
        if self.awaiting_until:                          # Antwort ist da: wieder nur auf „Infiniti“ hören
            self.awaiting_until = 0
            self.listener.set_enabled(self.mic_on)
        if re.fullmatch(r"(stopp|stop|ruhe|sei still|halt)[.!]?", text.lower()) and self.speaking:
            self.hushed = True
            self.speaker.stop()
            return
        self.add_log("Du", text)
        low = text.lower()
        if re.search(r"(zeig|öffne|öffnen|zeigen).*gedächtnis|gedächtnis (öffnen|zeigen|anzeigen)", low):
            self.show_memory()
            return self.reply_ready.emit("Hier ist dein Gedächtnis.")
        if re.search(r"tisch[- ]?tippen|tipp[- ]?modus", low) and re.search(r"\b(an|ein|aus|starte|beende)", low):
            self.toggle_typing()
            return
        self.set_state("thinking")
        self.jobs.put(text)

    def _worker(self):
        while True:
            text = self.jobs.get()
            self.spoken, self.hushed = "", False
            try:
                reply = self.agent.ask(text)
            except Exception as e:
                logging.exception("Agent")
                reply = f"Da ist etwas schiefgegangen: {e}"
            self.reply_ready.emit(reply)

    def _install_report(self, text, done):
        """Aus dem Installations-Thread: Ergebnis wie eine Antwort (mit Stimme), Zwischenstand nur in den Verlauf."""
        if done:
            self.reply_ready.emit(text)
        else:
            self.notice.emit(text, "info")

    def on_reply(self, reply):
        self.add_log("Infiniti", reply)
        self.hero.set_message(reply)
        if self.remote:
            self.remote.say(reply)
        self._badges()                                   # Gedächtnis kann gewachsen sein
        said = self._speak_new(reply)
        self.spoken = ""
        self.asked = bool(QUESTION.search(speech_text(reply).strip()))
        if not said and not self.speaking and self.jobs.empty():
            self.set_state("idle")
            self._await_answer()

    def _await_answer(self):
        """Nach einer Rückfrage ohne „Infiniti“ weiter zuhören, bis die Antwort da ist. Ein ausgeschaltetes Mikrofon
        geht dafür nur auf, wenn der Nutzer gerade gesprochen hat."""
        if self.asked and (self.mic_on or self.by_voice):
            self.asked = False
            self.awaiting_until = time.monotonic() + ANSWER_WAIT
            self.listener.set_enabled(True)
            self.set_state("listening")
            QTimer.singleShot(ANSWER_WAIT * 1000 + 100, self._listen_timeout)

    def on_partial(self, text):
        if text != self.spoken:
            self.hero.set_message(text)
            self._speak_new(text)

    def _speak_new(self, text):
        """Spricht nur, was von dieser Antwort noch nicht gesprochen wurde. Liefert True, wenn es etwas zu sagen gab."""
        new = text[len(self.spoken):] if text.startswith(self.spoken) else text
        self.spoken = text
        if self.hushed or not new.strip() or not self.cfg["speak_replies"]:
            return False
        self.speaker.say(speech_text(new))
        return True

    def on_speaking(self, on):
        self.speaking = on
        self.listener.suppress = on
        if on:
            self.set_state("speaking")
        elif self.state == "speaking":
            self.set_state("listening" if time.monotonic() < self.awaiting_until else "idle")
            self._await_answer()

    def on_timer(self, label):
        self.chime.play()
        self.reply_ready.emit("Dein Timer ist abgelaufen." if label.strip().lower() in ("", "timer")
                              else f"Erinnerung: {label}.")
        self.showNormal()
        self.raise_()

    # ---------- Dialoge ----------
    def _confirm_blocking(self, title, text):
        """Aus dem KI-Thread: Frage im Hauptfenster stellen und auf die Antwort warten."""
        holder = {"ev": threading.Event(), "ok": False}
        self.confirm_req.emit(title, text, holder)
        holder["ev"].wait(300)
        return holder["ok"]

    def _show_confirm(self, title, text, holder):
        box = QMessageBox(QMessageBox.Icon.Question, title, text,
                          QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No, self)
        box.button(QMessageBox.StandardButton.Yes).setText("Ausführen")
        box.button(QMessageBox.StandardButton.No).setText("Ablehnen")
        box.setDefaultButton(QMessageBox.StandardButton.No)
        box.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint)
        holder["ok"] = box.exec() == QMessageBox.StandardButton.Yes
        holder["ev"].set()

    def open_ai(self):
        dlg = AIDialog(self.cfg, self.agent, self.premium, self)
        dlg.exec()
        dlg.deleteLater()
        self._badges()

    def open_premium(self):
        dlg = PremiumDialog(self.cfg, self.premium, self)
        dlg.unlocked.connect(self._unlocked)
        dlg.exec()
        dlg.deleteLater()

    def _unlocked(self):
        self.premium = True
        self._badges()
        self.reply_ready.emit("Infiniti Pro ist freigeschaltet. Viel Spaß!")

    def open_gestures(self):
        dlg = GestureDialog(self.cfg, lambda: self.engine, self.premium, self)
        dlg.changed.connect(lambda: (self.engine.reload() if self.engine else None, self._badges()))
        dlg.exec()
        dlg.deleteLater()

    def open_settings(self):
        dlg = SettingsDialog(self.cfg, self)
        values = dlg.values() if dlg.exec() else None
        dlg.deleteLater()
        if values is None:
            return
        old_cam, old_gpu = self.cfg["camera_index"], self.cfg["gpu"]
        self.cfg.update(values)
        if self.cam_win.on_top() != self.cfg["camera_on_top"]:
            self.cam_win.set_on_top(self.cfg["camera_on_top"])
            self.cam_win.setVisible(self.cam_on)
        if old_gpu != self.cfg["gpu"]:
            self.note("Hardwarebeschleunigung wird nach einem Neustart umgestellt.")
        save_settings(self.cfg)
        self.speaker.voice = self.cfg["voice"]
        if self.engine:
            if self.cfg["camera_index"] != old_cam:
                self.stop_camera()
                self.start_camera()
            else:
                self.engine.reload()
        self._badges()
        self.note("Einstellungen gespeichert.", "ok")

    def closeEvent(self, e):
        self.cfg["camera_window"] = list(self.cam_win.geometry().getRect())
        save_settings(self.cfg)
        self.stop_camera()
        self.listener.set_enabled(False)
        if self.hotkeys:
            self.hotkeys.stop()
        self.cam_win.close()
        e.accept()
        QApplication.quit()


class SlideOverlay(QWidget):
    """Seitenwechsel: alte Seite weicht mit Tiefe zurück, neue gleitet herein (60 fps, 380 ms)."""

    def __init__(self, parent, old, new, direction):
        super().__init__(parent)
        self.old, self.new, self.d, self.t = old, new, direction, 0.0
        self.anim = QVariantAnimation(self, startValue=0.0, endValue=1.0, duration=380)
        self.anim.setEasingCurve(QEasingCurve.Type.OutCubic)
        self.anim.valueChanged.connect(self._step)
        self.anim.finished.connect(self.deleteLater)
        self.anim.start()

    def _step(self, v):
        self.t = v
        self.update()

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
        w, h, t = self.width(), self.height(), self.t
        s = 1 - 0.08 * t                                # alte Seite wird kleiner = rückt nach hinten
        p.setOpacity(1 - t)
        p.drawPixmap(QRect(int(-self.d * t * w * 0.25 + w * (1 - s) / 2), int(h * (1 - s) / 2), int(w * s), int(h * s)),
                     self.old)
        p.setOpacity(min(1.0, t * 1.4))
        p.drawPixmap(int(self.d * (1 - t) * w * 0.6), 0, self.new)
