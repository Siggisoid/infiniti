"""Dialoge: Gesten-Editor, Einstellungen, KI-Agenten, Premium (Nummernblock), Geräte verbinden."""
import logging
import threading
from collections import Counter

from PySide6.QtCore import QRectF, Qt, QTimer, Signal
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import (QApplication, QCheckBox, QComboBox, QDialog, QDialogButtonBox, QFormLayout, QGridLayout, QHBoxLayout,
                               QInputDialog, QLabel, QLineEdit, QListWidget, QMessageBox, QProgressBar, QPushButton,
                               QSlider, QSpinBox, QVBoxLayout, QWidget)

from agent import AI_TYPES, ROLES, Actions
from core import ACCENT_TEXT, ERR, MODELS, MUTED, OK, VOICES, WARN, save_settings, set_profile
from hands import GestureMatcher, motion_template
from premium import PRO_FEATURES, try_unlock

ACTIONS = [
    ("hotkey", "Tastenkombination drücken", "z. B. ctrl+c, alt+tab, cmd+d, media_play_pause"),
    ("open", "App oder Webseite öffnen", "z. B. Spotify oder https://www.youtube.com"),
    ("type", "Text tippen", "Text, der getippt werden soll"),
    ("agent", "Befehl an Infiniti", "z. B. Wie wird das Wetter morgen?"),
    ("listen", "Infiniti zuhören lassen", "(kein Wert nötig)"),
    ("toggle_mouse", "Maussteuerung an/aus", "(kein Wert nötig)"),
    ("win_min", "Fenster minimieren", "(kein Wert nötig)"),
    ("win_max", "Fenster maximieren", "(kein Wert nötig)"),
    ("win_left", "Fenster nach links andocken", "(kein Wert nötig)"),
    ("win_right", "Fenster nach rechts andocken", "(kein Wert nötig)"),
    ("memory", "Gedächtnis öffnen", "(kein Wert nötig)"),
    ("typing", "Tisch-Tippen an/aus", "(kein Wert nötig)"),
]
ACTION_LABEL = {k: label for k, label, _ in ACTIONS}
NEEDS_VALUE = {"hotkey", "open", "type", "agent"}
SAMPLES = 45


class GestureDialog(QDialog):
    """Eigene Zeichen: aufnehmen, bearbeiten, löschen; Haltungen und Bewegungen; mehrere Profile."""
    changed = Signal()

    def __init__(self, cfg, get_engine, premium=False, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Gesten-Editor")
        self.resize(860, 540)
        self.cfg, self.get_engine, self.premium = cfg, get_engine, premium
        self.buf, self.poses, self.engine, self.count, self.recording = [], [], None, 0, None

        self.profile = QComboBox()
        self.profile.currentTextChanged.connect(self._switch_profile)
        prof_row = QHBoxLayout()
        prof_row.addWidget(QLabel("Profil"))
        prof_row.addWidget(self.profile, 1)
        for text, slot in (("Neu", self._new_profile), ("Umbenennen", self._rename_profile),
                           ("Entfernen", self._delete_profile)):
            b = QPushButton(text)
            b.setStyleSheet("padding:6px 8px;")
            b.clicked.connect(slot)
            prof_row.addWidget(b)
        self.list = QListWidget()
        self.list.setWordWrap(True)
        self.list.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.list.currentRowChanged.connect(self._load_selected)
        delete = QPushButton("Löschen")
        delete.clicked.connect(self._delete)
        left = QVBoxLayout()
        left.addLayout(prof_row)
        left.addWidget(self.list, 1)
        left.addWidget(delete)

        self.name = QLineEdit()
        self.name.setPlaceholderText("z. B. Daumen hoch")
        self.kind = QComboBox()
        self.kind.addItem("Handhaltung (stillhalten)", "pose")
        self.kind.addItem("Bewegung (z. B. Wischen, Kreis)", "motion")
        self.action = QComboBox()
        for key, label, _ in ACTIONS:
            self.action.addItem(label, key)
        self.value = QLineEdit()
        self.action.currentIndexChanged.connect(self._action_changed)
        form = QFormLayout()
        form.addRow("Name", self.name)
        form.addRow("Art", self.kind)
        form.addRow("Aktion", self.action)
        form.addRow("Wert", self.value)
        self.rec = QPushButton("●  Neu aufnehmen")
        self.rec.setObjectName("primary")
        self.rec.clicked.connect(self._start)
        self.save_btn = QPushButton("Änderungen speichern (ohne neue Aufnahme)")
        self.save_btn.clicked.connect(self._save_edit)
        self.big = QLabel("Name, Art und Aktion wählen, dann „Neu aufnehmen“.")
        self.big.setWordWrap(True)
        self.big.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.big.setMinimumHeight(90)
        self.progress = QProgressBar()
        self.progress.setRange(0, SAMPLES)
        self.progress.setTextVisible(False)
        self.live = QLabel("")
        self.live.setStyleSheet(f"color:{OK}; font-weight:600;")
        right = QVBoxLayout()
        right.addLayout(form)
        right.addWidget(self.rec)
        right.addWidget(self.save_btn)
        right.addWidget(self.big, 1)
        right.addWidget(self.progress)
        right.addWidget(self.live)

        row = QHBoxLayout()
        row.addLayout(left, 2)
        row.addSpacing(16)
        row.addLayout(right, 3)
        info = QLabel("Eingebaut: offene Hand = Zeiger · Daumen+Zeigefinger = Klick/Ziehen · Daumen+Mittelfinger = "
                      "Rechtsklick · Daumen+Ringfinger = Doppelklick · Zwei Finger = Scrollen · Faust = Pause. "
                      "Eigene Zeichen haben Vorrang. Tipp: Bewegungen mit eigener Handhaltung (z. B. Handkante) "
                      "aufnehmen, damit sie sich vom normalen Zeigen unterscheiden.")
        info.setWordWrap(True)
        info.setStyleSheet(f"color:{MUTED};")
        lay = QVBoxLayout(self)
        lay.addLayout(row, 1)
        lay.addWidget(info)
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._countdown)
        self._action_changed()
        self._fill_profiles()
        eng = get_engine()
        if eng:
            eng.frame.connect(self._live)

    # --- Profile ---
    def _fill_profiles(self):
        self.profile.blockSignals(True)
        self.profile.clear()
        self.profile.addItems(list(self.cfg["profiles"]))
        self.profile.setCurrentText(self.cfg["profile"])
        self.profile.blockSignals(False)
        self._refresh()

    def _switch_profile(self, name):
        if name and name != self.cfg["profile"]:
            set_profile(self.cfg, name)
            self._commit()
            self._refresh()

    def _pro(self, what):
        if self.premium:
            return True
        QMessageBox.information(self, "Premium", f"{what} gehört zu Infiniti Pro.\n"
                                "Freischalten: Steuerung › Premium › Code eingeben.")
        return False

    def _new_profile(self):
        if len(self.cfg["profiles"]) >= 1 and not self._pro("Mehrere Profile"):
            return
        name, ok = QInputDialog.getText(self, "Neues Profil", "Name (z. B. Gaming, Präsentation):")
        if ok and name.strip() and name.strip() not in self.cfg["profiles"]:
            self.cfg["profiles"][name.strip()] = []
            set_profile(self.cfg, name.strip())
            self._commit()
            self._fill_profiles()

    def _rename_profile(self):
        old = self.cfg["profile"]
        name, ok = QInputDialog.getText(self, "Profil umbenennen", "Neuer Name:", text=old)
        name = name.strip()
        if ok and name and name not in self.cfg["profiles"]:
            self.cfg["profiles"][name] = self.cfg["profiles"].pop(old)
            set_profile(self.cfg, name)
            self._commit()
            self._fill_profiles()

    def _delete_profile(self):
        if len(self.cfg["profiles"]) <= 1:
            return QMessageBox.information(self, "Profil", "Das letzte Profil kann nicht gelöscht werden.")
        name = self.cfg["profile"]
        if QMessageBox.question(self, "Profil löschen", f"Profil „{name}“ mit allen Zeichen löschen?") == \
                QMessageBox.StandardButton.Yes:
            del self.cfg["profiles"][name]
            set_profile(self.cfg, next(iter(self.cfg["profiles"])))
            self._commit()
            self._fill_profiles()

    # --- Liste ---
    def _action_changed(self):
        _, _, hint = ACTIONS[self.action.currentIndex()]
        self.value.setPlaceholderText(hint)
        self.value.setEnabled(self.action.currentData() in NEEDS_VALUE)

    def _refresh(self):
        self.list.blockSignals(True)
        self.list.clear()
        for g in self.cfg["gestures"]:
            v = f": {g['value']}" if g.get("value") else ""
            art = "Bewegung" if g.get("kind") == "motion" else "Haltung"
            self.list.addItem(f"{g['name']}  ·  {art}\n→ {ACTION_LABEL.get(g['action'], g['action'])}{v}")
        self.list.blockSignals(False)

    def _load_selected(self, row):
        if 0 <= row < len(self.cfg["gestures"]):
            g = self.cfg["gestures"][row]
            self.name.setText(g["name"])
            self.kind.setCurrentIndex(max(0, self.kind.findData(g.get("kind", "pose"))))
            self.action.setCurrentIndex(max(0, self.action.findData(g["action"])))
            self.value.setText(g.get("value", ""))

    def _live(self, _img, info):
        s = info.get("state", "")
        self.live.setText(f"Erkannt: {s.split(': ', 1)[1]}" if s.startswith(("Zeichen: ", "Bewegung: ")) else "")

    def _delete(self):
        row = self.list.currentRow()
        if row < 0:
            return
        g = self.cfg["gestures"][row]
        if QMessageBox.question(self, "Löschen", f"Zeichen „{g['name']}“ löschen?") == QMessageBox.StandardButton.Yes:
            del self.cfg["gestures"][row]
            self._commit()
            self._refresh()

    def _commit(self):
        save_settings(self.cfg)
        self.changed.emit()

    def _fields(self):
        name, kind, value = self.name.text().strip(), self.action.currentData(), self.value.text().strip()
        if not name:
            return self._say("Bitte gib dem Zeichen einen Namen.", WARN)
        if kind in NEEDS_VALUE and not value:
            return self._say("Bitte trage einen Wert für die Aktion ein.", WARN)
        if kind == "hotkey":
            try:
                for k in value.split("+"):
                    Actions._key(k)
            except ValueError as e:                        # unbekannte Taste (andere Fehler: Prüfung überspringen)
                return self._say(f"{e}. Beispiele: ctrl+c, alt+tab, media_next", WARN)
            except Exception:
                pass
        return name, kind, (value if kind in NEEDS_VALUE else "")

    def _save_edit(self):
        row = self.list.currentRow()
        f = self._fields()
        if row < 0 or not f:
            return self._say("Wähle links ein Zeichen zum Bearbeiten.", WARN) if row < 0 else None
        g = self.cfg["gestures"][row]
        g["name"], g["action"], g["value"] = f
        self._commit()
        self._refresh()
        self.list.setCurrentRow(row)
        self._say(f"„{g['name']}“ aktualisiert ✓", OK)

    # --- Aufnahme ---
    def _start(self):
        if not self._fields():
            return
        if self.kind.currentData() == "motion" and not self._pro("Bewegungs-Gesten"):
            return
        self.engine = self.get_engine()
        if not self.engine or not self.engine.isRunning():
            return self._say("Bitte zuerst die Kamera einschalten.", WARN)
        self.rec.setEnabled(False)
        self.engine.mode = "record"        # schon im Countdown: Hand bewegt die Maus nicht
        self.count = 3
        self._countdown()
        self._timer.start(1000)

    def _countdown(self):
        motion = self.kind.currentData() == "motion"
        if self.count > 0:
            self._say(("Bewegung vorbereiten …  " if motion else "Mach dein Zeichen …  ") + str(self.count), ACCENT_TEXT, 34)
            self.count -= 1
            return
        self._timer.stop()
        self.buf, self.poses = [], []
        self.progress.setValue(0)
        self._say("Jetzt bewegen!" if motion else "Aufnahme läuft – Zeichen halten, Hand leicht drehen!", OK, 18)
        self.engine.sample.connect(self._on_sample)

    def _on_sample(self, s):
        self.buf.append(s)
        self.progress.setValue(min(len(self.buf), SAMPLES))
        if len(self.buf) >= SAMPLES:
            self._stop_recording()
            self._save()

    def _stop_recording(self):
        if self.engine:
            self.engine.mode = "run"
            try:
                self.engine.sample.disconnect(self._on_sample)
            except (RuntimeError, TypeError):
                pass
        self.rec.setEnabled(True)

    def _save(self):
        f = self._fields()
        if not f:
            return
        name, action, value = f
        others = [g for g in self.cfg["gestures"] if g["name"] != name]
        g = {"name": name, "action": action, "value": value, "kind": self.kind.currentData()}
        if g["kind"] == "motion":
            g.update(motion_template(self.buf))
            if g.pop("extent") < 0.12:
                return self._say("Die Bewegung war zu klein. Bitte deutlicher bewegen.", WARN)
        else:
            feats = [[round(v, 4) for v in s["feat"]] for s in self.buf]
            matcher = GestureMatcher(others, self.cfg["gesture_tolerance"])
            hits = Counter(gi for gi, _ in (matcher.match(x) for x in feats[::3]) if gi is not None)
            if hits and hits.most_common(1)[0][1] >= len(feats[::3]) // 2:
                other = matcher.gestures[hits.most_common(1)[0][0]]["name"]
                ask = QMessageBox.question(self, "Sehr ähnlich", f"Dieses Zeichen ähnelt stark „{other}“. "
                                           "Die beiden könnten verwechselt werden. Trotzdem speichern?")
                if ask != QMessageBox.StandardButton.Yes:
                    return self._say("Nicht gespeichert. Versuch ein deutlicheres Zeichen.", WARN)
            g["samples"] = feats
        self.cfg["gestures"][:] = others + [g]          # gleiche Liste wie das Profil
        self._commit()
        self._refresh()
        note = ""
        if g["kind"] == "pose" and Counter(s["pose"] for s in self.buf).most_common(1)[0][0] in ("fist", "two"):
            note = "\nHinweis: Diese Handhaltung ist auch eine eingebaute Geste – dein Zeichen hat Vorrang."
        how = "mach die Bewegung" if g["kind"] == "motion" else f"halte es {self.cfg['gesture_hold']:.1f} s"
        self._say(f"„{name}“ gespeichert ✓  Zum Auslösen {how}.{note}", OK)

    def _say(self, text, color=ACCENT_TEXT, size=15):
        self.big.setText(text)
        self.big.setStyleSheet(f"color:{color}; font-size:{size}px; font-weight:600;")
        return None

    def done(self, r):
        self._timer.stop()
        self._stop_recording()
        eng = self.get_engine()
        if eng:
            try:
                eng.frame.disconnect(self._live)
            except (RuntimeError, TypeError):
                pass
        super().done(r)


def slider(lo, hi, value):
    s = QSlider(Qt.Orientation.Horizontal)
    s.setRange(lo, hi)
    s.setValue(int(round(value)))
    return s


def labeled(widget, left, right):
    row = QHBoxLayout()
    a, b = QLabel(left), QLabel(right)
    a.setStyleSheet(f"color:{MUTED};")
    b.setStyleSheet(f"color:{MUTED};")
    row.addWidget(a)
    row.addWidget(widget, 1)
    row.addWidget(b)
    return row


def checkbox(text, on):
    c = QCheckBox(text)
    c.setChecked(bool(on))
    return c


class SettingsDialog(QDialog):
    def __init__(self, cfg, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Einstellungen")
        self.resize(600, 0)
        self.voice = QComboBox()
        for k, label in VOICES.items():
            self.voice.addItem(label, k)
        self.voice.setCurrentIndex(max(0, self.voice.findData(cfg["voice"])))
        self.speak = checkbox("Antworten vorlesen", cfg["speak_replies"])
        self.camera = QSpinBox()
        self.camera.setRange(0, 9)
        self.camera.setValue(cfg["camera_index"])
        self.hand = QComboBox()
        self.hand.addItem("rechts", "Right")
        self.hand.addItem("links", "Left")
        self.hand.setCurrentIndex(max(0, self.hand.findData(cfg.get("hand", "Right"))))
        self.smooth = slider(3, 30, cfg["smoothing"] * 10)
        self.gain = slider(5, 25, cfg["gain"] * 10)
        self.bias = slider(-10, 10, cfg["pinch_bias"] * 100)
        self.conf = slider(30, 90, cfg["detect_conf"] * 100)
        self.scroll = slider(5, 80, cfg["scroll_speed"])
        self.tol = slider(10, 40, cfg["gesture_tolerance"] * 100)
        self.hold = slider(3, 15, cfg["gesture_hold"] * 10)
        self.mic = checkbox("Beim Start auf „Infiniti“ hören (Mikrofon an)", cfg["mic_on_start"])
        self.cam = checkbox("Kamera beim Start einschalten", cfg["camera_on_start"])
        self.mouse = checkbox("Handsteuerung beim Start einschalten", cfg["mouse_on_start"])
        self.top = checkbox("Kamerafenster immer im Vordergrund", cfg["camera_on_top"])
        self.ctx = checkbox("Bei Spielen und Anrufen erst fragen (lokale Erkennung)", cfg["context_check"])
        self.gpu = checkbox("Hardwarebeschleunigung für 3D (nach Neustart)", cfg["gpu"])
        self.allow = QLabel(", ".join(cfg["context_allow"]) or "–")
        self.allow.setStyleSheet(f"color:{MUTED};")
        clear = QPushButton("Ausnahmen löschen")
        clear.clicked.connect(lambda: (cfg["context_allow"].clear(), self.allow.setText("–")))
        allow_row = QHBoxLayout()
        allow_row.addWidget(self.allow, 1)
        allow_row.addWidget(clear)

        form = QFormLayout()
        form.addRow("Stimme", self.voice)
        form.addRow("", self.speak)
        form.addRow("Kamera-Nr.", self.camera)
        form.addRow("Steuerhand", self.hand)
        form.addRow("Reaktion", labeled(self.smooth, "ruhig", "direkt"))
        form.addRow("Zeiger-Tempo", labeled(self.gain, "langsam", "schnell"))
        form.addRow("Klick-Empfindlichkeit", labeled(self.bias, "fest", "leicht"))
        form.addRow("Erkennung", labeled(self.conf, "großzügig", "genau"))
        form.addRow("Scrollen", labeled(self.scroll, "langsam", "schnell"))
        form.addRow("Zeichen-Toleranz", labeled(self.tol, "streng", "locker"))
        form.addRow("Zeichen halten", labeled(self.hold, "0,3 s", "1,5 s"))
        for c in (self.mic, self.cam, self.mouse, self.top, self.ctx, self.gpu):
            form.addRow("", c)
        form.addRow("Erlaubt ohne Nachfrage", allow_row)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Save).setText("Speichern")
        buttons.button(QDialogButtonBox.StandardButton.Cancel).setText("Abbrechen")
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        lay = QVBoxLayout(self)
        hint = QLabel("Erkennungsbereich und Klick-Abstände stellst du am genauesten über „Kalibrieren“ ein.")
        hint.setStyleSheet(f"color:{MUTED};")
        lay.addWidget(hint)
        lay.addLayout(form)
        lay.addWidget(buttons)

    def values(self):
        return {"voice": self.voice.currentData(), "speak_replies": self.speak.isChecked(),
                "camera_index": self.camera.value(), "hand": self.hand.currentData(),
                "smoothing": self.smooth.value() / 10, "gain": self.gain.value() / 10,
                "pinch_bias": self.bias.value() / 100, "detect_conf": self.conf.value() / 100,
                "scroll_speed": self.scroll.value(), "gesture_tolerance": self.tol.value() / 100,
                "gesture_hold": self.hold.value() / 10, "mic_on_start": self.mic.isChecked(),
                "camera_on_start": self.cam.isChecked(), "mouse_on_start": self.mouse.isChecked(),
                "camera_on_top": self.top.isChecked(), "context_check": self.ctx.isChecked(),
                "gpu": self.gpu.isChecked()}


class AIDialog(QDialog):
    """Zentrale Verwaltung aller KI-Verbindungen und welche KI welche Aufgabe übernimmt."""
    tested = Signal(str)
    dl_progress = Signal(int, int)
    dl_done = Signal(str)

    def __init__(self, cfg, agent, premium=False, parent=None):
        super().__init__(parent)
        self.setWindowTitle("KI-Agenten")
        self.resize(760, 520)
        self.cfg, self.agent, self.premium = cfg, agent, premium
        self.conns = [dict(c) for c in cfg["ai_connections"]]
        self.claude_key = QLineEdit(cfg["api_key"])
        self.claude_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.claude_key.setPlaceholderText("sk-ant-…")
        self.claude_model = QComboBox()
        for k, label in MODELS.items():
            self.claude_model.addItem(label, k)
        self.claude_model.setCurrentIndex(max(0, self.claude_model.findData(cfg["model"])))
        link = QLabel('<a style="color:#b83a28; font-weight:700" href="https://console.anthropic.com/settings/keys">Claude-Schlüssel</a> · '
                      '<a style="color:#b83a28; font-weight:700" href="https://platform.openai.com/api-keys">OpenAI-Schlüssel</a> · '
                      '<a style="color:#b83a28; font-weight:700" href="https://aistudio.google.com/apikey">Gemini-Schlüssel</a> · '
                      '<a style="color:#b83a28; font-weight:700" href="https://ollama.com/download">Ollama (kostenlos, lokal)</a>')
        link.setOpenExternalLinks(True)
        top = QFormLayout()
        top.addRow("Claude-Schlüssel", self.claude_key)
        top.addRow("Claude-Modell", self.claude_model)
        top.addRow("", link)

        # eigene Infiniti-KI (lokal) + Experten-Modus
        self.local_status = QLabel()
        self.local_status.setWordWrap(True)
        self.local_btn = QPushButton()
        self.local_btn.clicked.connect(self._local_click)
        self.local_bar = QProgressBar()
        self.local_bar.hide()
        self._cancel = False
        self.dl_progress.connect(lambda done, total: (self.local_bar.setMaximum(total // 1_000_000),
                                                      self.local_bar.setValue(done // 1_000_000)))
        self.dl_done.connect(self._local_finished)
        self.expert_auto = checkbox("Experten-Modus: Schwierige Aufgaben (3D-Modelle, Code, Recherche, lange Texte) "
                                    "automatisch an die stärkste verbundene KI geben", cfg.get("expert_auto", True))
        local_box = QVBoxLayout()
        row = QHBoxLayout()
        row.addWidget(self.local_status, 1)
        row.addWidget(self.local_btn)
        local_box.addLayout(row)
        local_box.addWidget(self.local_bar)
        ollama = QPushButton("Stärkere kostenlose KI einrichten (Ollama)")
        ollama.setToolTip("Installiert Ollama und das größte Modell, das auf diesem PC gut läuft")
        ollama.clicked.connect(self._setup_ollama)
        local_box.addWidget(ollama)
        local_box.addWidget(self.expert_auto)
        self._local_refresh()

        self.list = QListWidget()
        self.list.currentRowChanged.connect(self._load)
        self.c_name, self.c_type, self.c_url, self.c_model, self.c_key = (QLineEdit(), QComboBox(), QLineEdit(),
                                                                          QLineEdit(), QLineEdit())
        for k, (label, _) in AI_TYPES.items():
            if k != "anthropic":
                self.c_type.addItem(label, k)
        self.c_type.currentIndexChanged.connect(lambda: self.c_url.setPlaceholderText(
            AI_TYPES[self.c_type.currentData()][1] or "https://…/v1"))
        self.c_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.c_model.setPlaceholderText("z. B. gpt-5, gemini-2.5-flash, llama3.2")
        form = QFormLayout()
        form.addRow("Name", self.c_name)
        form.addRow("Art", self.c_type)
        form.addRow("Adresse", self.c_url)
        form.addRow("Modell", self.c_model)
        form.addRow("Schlüssel", self.c_key)
        btns = QHBoxLayout()
        for text, slot in (("Neu", self._new), ("Übernehmen", self._apply), ("Entfernen", self._remove),
                           ("Testen", self._test)):
            b = QPushButton(text)
            b.clicked.connect(slot)
            btns.addWidget(b)
        self.result = QLabel("")
        self.result.setWordWrap(True)
        self.tested.connect(self.result.setText)
        mid = QHBoxLayout()
        mid.addWidget(self.list, 1)
        right = QVBoxLayout()
        right.addLayout(form)
        right.addLayout(btns)
        right.addWidget(self.result)
        mid.addLayout(right, 2)

        self.roles = {}
        roles = QFormLayout()
        for key, label in ROLES.items():
            cb = QComboBox()
            self.roles[key] = cb
            roles.addRow(label, cb)
        self._refresh()
        ok = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        ok.button(QDialogButtonBox.StandardButton.Save).setText("Speichern")
        ok.button(QDialogButtonBox.StandardButton.Cancel).setText("Abbrechen")
        ok.accepted.connect(self._save)
        ok.rejected.connect(self.reject)
        lay = QVBoxLayout(self)
        lay.addLayout(top)
        title = QLabel("Eigene Infiniti-KI")
        title.setStyleSheet("font-weight:800;")
        lay.addWidget(title)
        lay.addLayout(local_box)
        lay.addWidget(QLabel("Weitere Verbindungen"))
        lay.addLayout(mid, 1)
        lay.addWidget(QLabel("Welche KI übernimmt welche Aufgabe?"))
        lay.addLayout(roles)
        lay.addWidget(ok)

    def _refresh(self):
        self.list.clear()
        for c in self.conns:
            self.list.addItem(f"{c['name']}  ·  {AI_TYPES[c['type']][0]}")
        names = ["Claude"] + [c["name"] for c in self.conns] + ["Infiniti"]
        for key, cb in self.roles.items():
            cur = cb.currentText() or self.cfg["ai_roles"].get(key, "Claude")
            cb.clear()
            cb.addItems(names)
            cb.setCurrentText(cur if cur in names else "Claude")

    def _load(self, row):
        if 0 <= row < len(self.conns):
            c = self.conns[row]
            self.c_name.setText(c["name"])
            self.c_type.setCurrentIndex(max(0, self.c_type.findData(c["type"])))
            self.c_url.setText(c.get("url", ""))
            self.c_model.setText(c.get("model", ""))
            self.c_key.setText(c.get("key", ""))

    def _form(self):
        name = self.c_name.text().strip()
        if not name or name == "Claude" or not self.c_model.text().strip():
            self.result.setText("Bitte Name (nicht „Claude“) und Modell angeben.")
            return None
        return {"name": name, "type": self.c_type.currentData(), "url": self.c_url.text().strip(),
                "model": self.c_model.text().strip(), "key": self.c_key.text().strip()}

    def _new(self):
        if not self.premium and self.conns:
            self.result.setText("Mehr als eine zusätzliche KI-Verbindung gehört zu Infiniti Pro.")
            return
        for w in (self.c_name, self.c_url, self.c_model, self.c_key):
            w.clear()
        self.list.setCurrentRow(-1)

    def _apply(self):
        c = self._form()
        if not c:
            return
        row = self.list.currentRow()
        if 0 <= row < len(self.conns):
            self.conns[row] = c
        elif not self.premium and self.conns:
            return self.result.setText("Mehr als eine zusätzliche KI-Verbindung gehört zu Infiniti Pro.")
        elif any(x["name"] == c["name"] for x in self.conns):
            return self.result.setText("Diesen Namen gibt es schon.")
        else:
            self.conns.append(c)
        self._refresh()
        self.result.setText(f"„{c['name']}“ übernommen.")

    def _remove(self):
        row = self.list.currentRow()
        if 0 <= row < len(self.conns):
            del self.conns[row]
            self._refresh()

    def _test(self):
        row = self.list.currentRow()
        c = self._form() if row >= 0 else {"name": "Claude", "type": "anthropic", "model": self.claude_model.currentData(),
                                           "key": self.claude_key.text().strip(), "url": ""}
        if not c:
            return
        self.result.setText(f"Teste {c['name']} …")

        def run():
            from agent import explain_error
            try:
                text = f"✓ {c['name']} antwortet: {self.agent.test_connection(c)[:80]}"
            except Exception as e:
                text = f"✗ {explain_error(e, c)}"
            self.tested.emit(text)
        threading.Thread(target=run, daemon=True).start()

    def _setup_ollama(self):
        def run():                                      # eigener Thread: die Rückfrage braucht das Hauptfenster
            try:
                text = self.agent.act.install_app("Ollama")
            except Exception as e:
                logging.exception("Ollama einrichten")
                text = f"Das hat nicht geklappt: {e}"
            self.tested.emit(text + (" Den Stand siehst du im Verlauf." if "im Hintergrund" in text else ""))
        threading.Thread(target=run, daemon=True).start()

    def _local_refresh(self):
        from brain import DOWNLOAD_MB, engine_available, model_installed
        if not engine_available():
            self.local_status.setText("Die KI-Laufzeit fehlt. Bitte Infiniti mit dem Installer neu installieren.")
            self.local_btn.hide()
        elif model_installed():
            self.local_status.setText("✓ Installiert: Qwen 2.5 (1,5 Mrd. Parameter) läuft direkt auf diesem PC – "
                                      "ohne Internet, privat, kostenlos. Gut für Befehle, Routinen, einfache Fragen "
                                      "und einfache 3D-Modelle; an Claude Opus reicht kein PC-Modell heran.")
            self.local_btn.setText("Entfernen")
        else:
            self.local_status.setText(f"Noch nicht installiert. Einmalig ca. {DOWNLOAD_MB / 1000:.1f} GB Download "
                                      "(Apache-Lizenz). Danach antwortet Infiniti auch ohne Internet und ohne "
                                      "Schlüssel. Abbrechen ist möglich, der Download macht später weiter.")
            self.local_btn.setText("Herunterladen")

    def _local_click(self):
        from brain import download_model, model_installed, remove_model
        if model_installed():
            if QMessageBox.question(self, "Infiniti-KI", "Das lokale Modell vom PC löschen (1,1 GB frei)?") == \
                    QMessageBox.StandardButton.Yes:
                remove_model()
                self._local_refresh()
            return
        if self.local_bar.isVisible():                 # zweiter Klick = abbrechen
            self._cancel = True
            return
        self._cancel = False
        self.local_bar.show()
        self.local_btn.setText("Abbrechen")

        def run():
            from brain import Cancelled
            try:
                download_model(self.dl_progress.emit, lambda: self._cancel)
                self.dl_done.emit("ok")
            except Cancelled:
                self.dl_done.emit("Abgebrochen – beim nächsten Mal geht es an derselben Stelle weiter.")
            except Exception as e:
                logging.exception("Modell-Download")
                self.dl_done.emit(f"Download fehlgeschlagen: {e}")
        threading.Thread(target=run, name="Modell-Download", daemon=True).start()

    def _local_finished(self, msg):
        self.local_bar.hide()
        self._local_refresh()
        if msg != "ok":
            self.local_status.setText(msg)
        elif self.agent:
            threading.Thread(target=self.agent._preload, daemon=True).start()

    def reject(self):
        self._cancel = True
        super().reject()

    def _save(self):
        self._cancel = True
        self.cfg["expert_auto"] = self.expert_auto.isChecked()
        self.cfg["api_key"] = self.claude_key.text().strip()
        self.cfg["model"] = self.claude_model.currentData()
        self.cfg["ai_connections"] = self.conns
        self.cfg["ai_roles"] = {k: cb.currentText() for k, cb in self.roles.items()}
        save_settings(self.cfg)
        self.accept()


class PremiumDialog(QDialog):
    """Premium-Übersicht mit Nummernblock für Freischaltcodes."""
    unlocked = Signal()

    def __init__(self, cfg, premium, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Infiniti Pro")
        self.cfg, self.code = cfg, ""
        status = QLabel("✓ Pro ist freigeschaltet" if premium else "Du nutzt Infiniti Free")
        status.setStyleSheet(f"color:{OK if premium else ACCENT_TEXT}; font-size:18px; font-weight:600;")
        feats = QLabel("Pro enthält:<br>" + "<br>".join(f"• {f}" for f in PRO_FEATURES))
        feats.setStyleSheet("font-size:14px;")
        self.display = QLabel("— — — —  — — — —  — — — —")
        self.display.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.display.setStyleSheet("font-size:26px; font-weight:800; letter-spacing:3px; padding:14px;"
                                   "border:1px solid #ccd1da; border-top-color:#bcc2cd; border-radius:16px;"
                                   "background:#dfe3ea; color:#2d3340;")
        self.msg = QLabel("Freischaltcode eingeben")
        self.msg.setAlignment(Qt.AlignmentFlag.AlignCenter)
        grid = QGridLayout()
        keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"]
        for i, k in enumerate(keys):
            b = QPushButton(k)
            b.setMinimumSize(86, 58)
            b.setStyleSheet("font-size:22px; border-radius:18px;")
            if k == "OK":
                b.setObjectName("primary")
            b.clicked.connect(lambda _=False, k=k: self._press(k))
            grid.addWidget(b, i // 3, i % 3)
        buy = QPushButton("Pro kaufen")
        buy.clicked.connect(lambda: QMessageBox.information(
            self, "Pro kaufen", "Der Kauf ist noch nicht eingerichtet (kein Bezahlsystem ohne deine Zustimmung).\n"
            "Bis dahin wird Pro per Freischaltcode aktiviert."))
        lay = QVBoxLayout(self)
        for w in (status, feats, self.display, self.msg):
            lay.addWidget(w)
        lay.addLayout(grid)
        lay.addWidget(buy)

    def keyPressEvent(self, e):
        if e.text().isdigit():
            self._press(e.text())
        elif e.key() == Qt.Key.Key_Backspace:
            self._press("⌫")
        elif e.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter):
            self._press("OK")
        else:
            super().keyPressEvent(e)

    def _press(self, k):
        if k == "⌫":
            self.code = self.code[:-1]
        elif k == "OK":
            return self._check()
        elif len(self.code) < 12:
            self.code += k
        shown = "".join(self.code[i] if i < len(self.code) else "—" for i in range(12))
        self.display.setText("  ".join(" ".join(shown[i:i + 4]) for i in (0, 4, 8)))

    def _check(self):
        self.msg.setText("Prüfe …")
        QApplication.processEvents()
        ok, text = try_unlock(self.cfg, self.code)
        save_settings(self.cfg)
        self.msg.setText(text)
        self.msg.setStyleSheet(f"color:{OK if ok else ERR}; font-weight:600;")
        self.code = ""
        self._press("")
        if ok:
            self.unlocked.emit()


class QrWidget(QWidget):
    def __init__(self, text):
        super().__init__()
        import qrcode
        q = qrcode.QRCode(border=2, error_correction=qrcode.constants.ERROR_CORRECT_M)
        q.add_data(text)
        self.matrix = q.get_matrix()
        self.setFixedSize(260, 260)

    def paintEvent(self, _):
        p = QPainter(self)
        n = len(self.matrix)
        s = self.width() / n
        p.fillRect(self.rect(), QColor("white"))
        for y, row in enumerate(self.matrix):
            for x, v in enumerate(row):
                if v:
                    p.fillRect(QRectF(x * s, y * s, s + 0.5, s + 0.5), QColor("black"))


class PhoneDialog(QDialog):
    """Handy (oder anderes Gerät) verbinden: QR-Code scannen, Handy-Kamera steuert diesen PC."""
    use_phone = Signal(bool)

    def __init__(self, url, source, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Geräte verbinden")
        steps = QLabel("1. Handy ins selbe WLAN wie diesen PC.<br>2. QR-Code mit der Handy-Kamera scannen.<br>"
                       "3. Warnung zum Zertifikat bestätigen (<i>Erweitert › Trotzdem fortfahren</i>) – "
                       "das Zertifikat erstellt Infiniti selbst.<br>4. Kamera erlauben. Fertig: Deine Hand am Handy "
                       "steuert jetzt diesen PC.<br>5. Im Handy-Menü „Zum Startbildschirm“ = Infiniti als App.")
        steps.setWordWrap(True)
        link = QLineEdit(url)
        link.setReadOnly(True)
        self.toggle = QPushButton()
        self.source = source
        self._label()
        self.toggle.clicked.connect(self._flip)
        warn = QLabel("Windows fragt evtl. nach der Firewall: „Private Netzwerke“ erlauben. "
                      "Der Link enthält einen geheimen Schlüssel – nicht weitergeben.")
        warn.setWordWrap(True)
        warn.setStyleSheet(f"color:{WARN};")
        lay = QVBoxLayout(self)
        row = QHBoxLayout()
        row.addWidget(QrWidget(url))
        row.addWidget(steps, 1)
        lay.addLayout(row)
        lay.addWidget(link)
        lay.addWidget(self.toggle)
        lay.addWidget(warn)

    def _label(self):
        self.toggle.setText("Kamera-Quelle: Handy ✓ (zurück zur PC-Kamera)" if self.source == "handy"
                            else "Handy als Kamera verwenden")

    def _flip(self):
        self.source = "pc" if self.source == "handy" else "handy"
        self._label()
        self.use_phone.emit(self.source == "handy")
