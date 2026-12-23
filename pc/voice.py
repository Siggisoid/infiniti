"""Mikrofon (Wake-Word „Infiniti“ + Spracherkennung) und Sprachausgabe."""
import asyncio
import difflib
import logging
import queue
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import numpy as np
from PySide6.QtCore import QObject, QUrl, Signal

from brain import full_sentences
from core import OWN_VOICES, IS_WIN

WAKE = "infiniti"
RATE = 16000
BLOCK = 480  # 30 ms


def split_wake(text):
    """Sucht das Wake-Word (auch als „Infinity“, „in finity“ …) und liefert (gefunden, Rest-Befehl)."""
    words = re.findall(r"[\wäöüß'-]+", text.lower())
    for i in range(len(words)):
        for n in (1, 2):                     # auch zwei Wörter zusammen prüfen: „in finity“
            cand = "".join(words[i:i + n])
            if len(words[i:i + n]) == n and difflib.SequenceMatcher(None, cand, WAKE).ratio() >= 0.8:
                rest = " ".join(words[i + n:]).strip(" ,.")
                # Original-Schreibweise des Rests erhalten (wichtig für „tippe …“)
                tail = re.split(r"(?i)" + r"\W*".join(map(re.escape, words[i:i + n])), text, maxsplit=1)
                return True, (tail[-1].strip(" ,.!?") if len(tail) > 1 else rest)
    return False, ""


def recognize_google(pcm_bytes):
    import speech_recognition as sr
    audio = sr.AudioData(pcm_bytes, RATE, 2)
    try:
        return sr.Recognizer().recognize_google(audio, language="de-DE")
    except sr.UnknownValueError:
        return ""


class Listener(QObject):
    """Nimmt dauerhaft auf, schneidet Sätze per Lautstärke aus und schickt sie zur Erkennung."""
    heard = Signal(str)
    level = Signal(float)
    status = Signal(str, str)

    def __init__(self, recognize=recognize_google):
        super().__init__()
        self.recognize = recognize
        self.enabled = False      # Mikrofon offen?
        self.suppress = False     # während Infiniti spricht: nichts auswerten
        self._q = queue.Queue()
        self._stream = None
        self._lock = threading.Lock()
        threading.Thread(target=self._loop, name="VAD", daemon=True).start()

    def set_enabled(self, on):
        with self._lock:
            if on == self.enabled:
                return
            self.enabled = on
            if on:
                try:
                    import sounddevice as sd
                    self._stream = sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=BLOCK,
                                                  callback=lambda d, *_: self._q.put(bytes(d)))
                    self._stream.start()
                    self.status.emit("Mikrofon aktiv", "ok")
                except Exception as e:
                    logging.exception("Mikrofon")
                    self.enabled, self._stream = False, None
                    self.status.emit(f"Kein Mikrofon verfügbar: {e}", "err")
            elif self._stream:
                self._stream.stop()
                self._stream.close()
                self._stream = None
                self.level.emit(0.0)

    def _loop(self):
        noise, speech, silence, pre = 300.0, [], 0, []
        while True:
            block = self._q.get()
            rms = float(np.sqrt(np.mean(np.frombuffer(block, np.int16).astype(np.float32) ** 2)))
            self.level.emit(min(rms / 3000.0, 1.0))
            if self.suppress:
                speech, silence, pre = [], 0, []
                continue
            threshold = max(noise * 2.5, 400.0)
            if not speech:
                pre = (pre + [block])[-10:]                       # 300 ms Vorlauf
                if rms > threshold:
                    speech, silence = list(pre), 0
                else:
                    noise = 0.95 * noise + 0.05 * rms             # Grundrauschen nachführen
                continue
            speech.append(block)
            silence = silence + 1 if rms < threshold else 0
            if silence > 20 or len(speech) > 400:                # 0,6 s Stille oder 12 s Maximum
                if len(speech) - silence > 8:                    # mindestens ~0,25 s Sprache
                    pcm = b"".join(speech)
                    threading.Thread(target=self._recognize, args=(pcm,), daemon=True).start()
                speech, silence, pre = [], 0, []

    def _recognize(self, pcm):
        try:
            text = self.recognize(pcm)
            if text:
                self.heard.emit(text)
        except Exception as e:
            logging.warning("Spracherkennung fehlgeschlagen: %s", e)
            self.status.emit("Spracherkennung nicht erreichbar (Internet?)", "warn")


def synthesize(text, voice, path):
    """Text -> Tondatei. Eigene Stimmen: Grundstimme sprechen lassen, dann Stimmraum (Formanten) verschieben."""
    import edge_tts
    if voice not in OWN_VOICES:
        asyncio.run(edge_tts.Communicate(text, voice, rate="+6%").save(str(path)))
        return path
    import numpy as np
    import soundfile as sf
    base, rate, pitch, room = OWN_VOICES[voice]
    speed = round((1 + rate / 100) / room * 100 - 100)          # gleicht die Tempoänderung durch room aus
    asyncio.run(edge_tts.Communicate(text, base, rate=f"{speed:+d}%", pitch=f"{pitch:+d}Hz").save(str(path)))
    data, sr = sf.read(str(path), dtype="float32")
    data = data if data.ndim == 1 else data.mean(1)
    x = np.arange(0, len(data) - 1, room)
    out = path.with_suffix(".wav")
    sf.write(str(out), np.interp(x, np.arange(len(data)), data), sr)
    return out


class Speaker(QObject):
    """Sprachausgabe: Microsoft-Neural-Stimmen (edge-tts), sonst Windows-Stimme als Ersatz."""
    speaking = Signal(bool)
    _play = Signal(str)

    def __init__(self, voice):
        super().__init__()
        from PySide6.QtMultimedia import QAudioOutput, QMediaPlayer
        self.voice = voice
        self._q, self._ready = queue.Queue(), queue.Queue(2)      # Texte; fertige Töne (der nächste Satz wird schon vorbereitet)
        self._open, self._round, self._lock = 0, 0, threading.Lock()
        self._done = threading.Event()
        self._tmp = Path(tempfile.gettempdir()) / "infiniti_tts"
        self._tmp.mkdir(exist_ok=True)
        self.player = QMediaPlayer()
        self.output = QAudioOutput()
        self.player.setAudioOutput(self.output)
        self.player.mediaStatusChanged.connect(self._status)
        self.player.errorOccurred.connect(lambda *_: self._done.set())
        self._play.connect(self._play_file)
        threading.Thread(target=self._prepare, name="TTS", daemon=True).start()
        threading.Thread(target=self._loop, name="Sprecher", daemon=True).start()

    def say(self, text):
        """Der erste Satz einer längeren Antwort geht einzeln los: er ist viel schneller gesprochen als der ganze Text."""
        first = full_sentences(text[:160]) if len(text) > 160 else ""
        for part in (first, text[len(first):]):
            if part.strip():
                with self._lock:
                    self._open += 1
                    start = self._open == 1
                self._q.put((self._round, part.strip()))
                if start:
                    self.speaking.emit(True)

    def stop(self):
        self._round += 1                                  # alles schon Eingereihte wird übersprungen
        self.player.stop()
        self._done.set()

    def _play_file(self, path):
        self.player.setSource(QUrl.fromLocalFile(path))
        self.player.play()

    def _status(self, st):
        from PySide6.QtMultimedia import QMediaPlayer
        if st in (QMediaPlayer.MediaStatus.EndOfMedia, QMediaPlayer.MediaStatus.InvalidMedia):
            self._done.set()

    def _prepare(self):
        n = 0
        while True:
            rnd, text = self._q.get()
            path, n = None, n + 1
            if rnd == self._round:
                try:
                    path = synthesize(text, self.voice, self._tmp / f"say{n % 8}.mp3")
                except Exception as e:
                    logging.warning("Online-Stimme nicht verfügbar (%s) – nutze Systemstimme", e)
            self._ready.put((rnd, text, path))

    def _loop(self):
        while True:
            rnd, text, path = self._ready.get()
            try:
                self._done.clear()
                if rnd != self._round:
                    pass
                elif path:
                    self._play.emit(str(path))
                    self._done.wait(timeout=10 + len(text) * 0.12)
                else:
                    self._fallback(text)
            except Exception:
                logging.exception("Sprachausgabe")
            if self._open == 1:
                time.sleep(0.25)                          # Nachhall nicht als Sprache werten
            with self._lock:
                self._open -= 1
                quiet = self._open == 0
            if quiet:
                self.speaking.emit(False)

    @staticmethod
    def _fallback(text):
        if IS_WIN:
            ps = ("[Console]::InputEncoding = [Text.Encoding]::UTF8;"
                  "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;"
                  "try { $s.SelectVoiceByHints('NotSet', 'NotSet', 0, [Globalization.CultureInfo]'de-DE') } catch {};"
                  "$s.Speak([Console]::In.ReadToEnd())")
            subprocess.run(["powershell", "-NoProfile", "-Command", ps], input=text, text=True,
                           encoding="utf-8", creationflags=0x08000000, timeout=120)
        else:
            for cmd in (["say", text], ["espeak", "-v", "de", text]):
                try:
                    subprocess.run(cmd, timeout=120)
                    return
                except FileNotFoundError:
                    continue
