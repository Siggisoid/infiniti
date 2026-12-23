# Infiniti

Dein KI-Assistent, den du mit der Hand vor der Kamera bedienst. Es gibt zwei Fassungen:

| | Windows-Programm | Web-App |
|---|---|---|
| Läuft auf | Windows 10 und 11 (Mac und Linux: siehe [Anleitung](pc/LIESMICH.md)) | iPad, Handy, PC, im Browser |
| Die Hand bedient | den **ganzen Bildschirm** und alle Programme | **Infiniti selbst** und andere Geräte, auf denen die Web-App offen ist |
| Start | Doppelklick | https://siggisoid.github.io/infiniti/app/ |

Eine Seite im Browser darf andere Apps nicht bedienen, das verhindern iPad, Android und Windows. Den ganzen Bildschirm steuert deshalb nur das Programm.

## Windows: ganzen Bildschirm mit der Hand bedienen

1. [ZIP laden](https://github.com/Siggisoid/infiniti/archive/HEAD.zip), Rechtsklick darauf, **Alle extrahieren**.
2. Im Ordner **pc** die Datei **`Infiniti installieren.bat`** doppelklicken. Warnt Windows: **Weitere Informationen**, dann **Trotzdem ausführen**. Es lädt einmal etwa 300 MB.
3. Infiniti startet und liegt als Symbol auf dem Desktop. Oben auf **Hand** klicken und die Kamera erlauben. **Kalibrieren** passt die Steuerung an deine Hand an.

| Geste | Wirkung |
|---|---|
| Offene Hand | Zeiger bewegen |
| Daumen und Zeigefinger zusammen | Klicken, gehalten: Ziehen |
| Daumen und Mittelfinger zusammen | Rechtsklick |
| Daumen und Ringfinger zusammen | Doppelklick |
| Zeige- und Mittelfinger gestreckt, hoch oder runter | Scrollen |
| Faust | Pause |

Alles Weitere steht in der [Anleitung](pc/LIESMICH.md).

## iPad, Handy und Browser

1. https://siggisoid.github.io/infiniti/app/ öffnen, am iPad in **Safari**.
2. Oben auf die **Hand** tippen und der Kamera zustimmen. Zeigen, Klicken, Ziehen, Scrollen und Pause gehen wie oben. **Einrichten** passt die Steuerung an deine Hand an.
3. Als App: Teilen, **Zum Home-Bildschirm**. Safari kann die Daten einer Seite löschen, die du länger nicht öffnest. Mit der App auf dem Home-Bildschirm passiert das nicht so leicht.

**Claude:** Für freie Fragen und 3D-Modelle trägst du unter Einstellungen deinen Schlüssel von [platform.claude.com](https://platform.claude.com) ein. Er bleibt in diesem Browser, die Nutzung rechnet Anthropic ab. Ohne Schlüssel gehen Handsteuerung, Uhrzeit, Timer, Rechnen und Gedächtnis.

**Geräte verbinden:** Unter **Geräte** einschalten und den Code mit dem anderen Gerät scannen. Danach gleichen sie Gespräche, Gedächtnis und Timer ab, und die Hand vor dem iPad kann die Web-App am PC steuern.

## Datenschutz

- Kamerabilder wertet das Gerät selbst aus. Sie werden nicht gespeichert und nicht verschickt.
- Die Kamera geht erst nach deiner Zustimmung an.
- Verbundene Geräte tauschen Daten direkt und verschlüsselt aus. Damit sie sich finden, hilft der Dienst PeerJS. Er sieht die Internetadresse, aber keine Inhalte. Ohne eingeschaltete Verbindung wird er nicht benutzt.
- Die Spracherkennung läuft über den Hersteller des Browsers.

## Früheres INFINITI

Das frühere INFINITI mit der Kamera im Vollbild bleibt unter https://siggisoid.github.io/infiniti/ und in diesem Repo. Seine Anleitung steht in [FRUEHERES-INFINITI.md](FRUEHERES-INFINITI.md).

## Für Entwickler

`public/app` ist die Web-App ohne Bauschritt, `pc` das Programm (Python, PySide6), alles andere gehört zum früheren INFINITI. `npm test` prüft beide Handsteuerungen im Browser, `python pc/tests/test_logic.py` das Programm.
