# INFINITI 2.0 – KI-Desktop-Agent mit Handsteuerung, Gedächtnis und 3D-Oberfläche

**Neu in 2.7**
- **Klick mit eingerollten Fingern:** Daumen und Zeigefinger zusammen klickt jetzt auch, wenn die anderen Finger
  eingerollt sind. Eine Faust klickt weiterhin nicht.

**Neu in 2.6**
- **Schnellere eigene KI:** Infiniti-KI und Ollama lesen ihre Anleitung nur noch einmal beim Start. Fertige Sätze zeigt und
  spricht er sofort, während der Rest noch entsteht. Ollama bleibt dafür eine Stunde im Arbeitsspeicher.
- **Merkt sich alles:** Jedes Wort zwischen dir und Infiniti, jeder Befehl und jedes Problem steht im Gedächtnis (eine Notiz
  „Verlauf“ pro Tag, dazu ein Punkt je Befehl und Problem). Frag „Was habe ich gestern gesagt?“ oder „Welche Probleme gab
  es heute?“. Alles liegt als Textdatei nur auf diesem PC; passende Zeilen gehen mit deiner Frage an die verbundene KI.
  Passwörter und PINs werden unkenntlich gemacht, soweit erkennbar. Löschen: Notiz im Gedächtnis öffnen › Löschen.
- **Hört nach Rückfragen weiter zu:** Stellt Infiniti eine Frage, antwortest du ohne „Infiniti“. Das Mikrofon wartet
  höchstens 2 Minuten; „egal“ beendet es. Ein ausgeschaltetes Mikrofon geht nur auf, wenn du gerade gesprochen hast.
- **60 Bilder pro Sekunde** für alle Animationen, das 3D-Studio und exportierte Videos. Die Kamera nimmt 60, wenn sie es kann.
- **Sachlicher:** Einen Spruch gibt es nur noch ab und zu, nie bei Notizen und Timern.

**Neu in 2.5**
- **Programme installieren:** „Installiere Ollama“, „Installiere mir VLC und Discord“. Infiniti sucht im winget-Katalog von
  Microsoft, fragt nach und installiert im Hintergrund. Nur bei eindeutigem Namen, sonst öffnet er die Store-Suche.
  Mit deiner Zustimmung akzeptierst du die Lizenz des Herstellers; Administratorrechte fragt Windows selbst ab. Nur Windows.
- **Ollama** richtet er komplett ein: Programm (ca. 2 GB) und ein Modell passend zum PC (Qwen 3.5, 2,7 bis 17,5 GB).

**Neu in 2.4**
- **Gedächtnis:** Die schwarzen Gedächtnispunkte selbst bilden Netz, Gehirn, Baum, Planeten und Zeitspirale.
- **Agent mit Claude-Schlüssel (Standard: Opus 5.6):** liest und schreibt Dateien (Text, PDF, Word, Bilder), liest Webseiten,
  schreibt und startet Python-Programme, bedient die Maus und arbeitet bis zu 40 Schritte an einer Aufgabe. Infiniti fragt
  vor neuen Ordnern, vor dem Speichern, vor Programmen und vor der Maus. Freigegebene Inhalte gehen an die KI.
- **Ohne Schlüssel:** Wissensfragen beantwortet Wikipedia, Wetter kommt von Open-Meteo. Läuft Ollama auf dem PC, nutzt
  Infiniti automatisch dessen größtes Modell.

**Neu in 2.3**
- Standardstimme ist „Infiniti tief“.

**Neu in 2.2**
- **Gedächtnis in 3D** (dunkles Punktenetz; Apps ohne Bezug zu Notizen bilden den Ring) + Planeten, Gehirn, Baum.
- **3D-Studio** (Reiter „3D“): „Bau mir einen Roboter, der winkt“. Speichern als OBJ, STL, Bild oder MP4-Video.
  Freie, detailreiche Modelle brauchen eine verbundene Experten-KI (z. B. Claude).
- **Eigene Infiniti-KI** (Reiter „KI“ › Herunterladen, ca. 1,1 GB, Qwen 2.5, Apache-2.0): läuft ohne Internet auf dem
  Prozessor, braucht ca. 2 GB Arbeitsspeicher. Kleines Modell: gut für Befehle, bei Wissensfragen oft falsch.
- **Routinen**: „Wenn ich Feierabend sage, schließe Outlook und dann öffne Spotify“.
- **Eigene Stimmen** „Infiniti“, „tief“, „hell“ (Einstellungen › Stimme) und ein freundlicher Charakter. Die Sprachausgabe
  braucht Internet: der Antworttext geht dafür an Microsofts Stimmendienst; offline spricht die Windows-Stimme.

**Neu in 2.1:** helles Soft-UI-Design (Koralle als Akzent), Menü als Reiter-Leiste oben (passt sich der
Fensterbreite an), schwebendes 3D-Unendlich in der Kugel, Schnellbefehle mit einem Klick, Kamerafenster lässt
sich zur Pille einklappen, eingeschaltete Funktionen sind „eingedrückt“, Schrift Nunito ist eingebaut.

## Installation

| Gerät | So geht's |
|---|---|
| **Windows 10/11** | ZIP entpacken › **„Infiniti installieren.bat“** doppelklicken (Warnung: *Weitere Informationen › Trotzdem ausführen*) |
| **Mac** (Apple Silicon M1–M4, ab macOS 15) | ZIP entpacken › Rechtsklick auf **„Infiniti installieren (Mac).command“** › *Öffnen*. Danach: Systemeinstellungen › Datenschutz › **Bedienungshilfen** › Infiniti erlauben |
| **Linux** | Im Terminal: `sh "Infiniti installieren (Linux).sh"` (Build-Tools nötig, z. B. `sudo apt install build-essential`) |
| **Handy** (Android/iPhone) | Am PC: *Geräte verbinden* › QR-Code scannen › im Browser-Menü **„Zum Startbildschirm“** = Infiniti-App |

Der Installer lädt einmalig ca. 300 MB (eigenes Python + Pakete), braucht keine Admin-Rechte und legt
**Desktop- und Startmenü-Verknüpfungen** an.

## Bedienung

- **Reiter oben**: Hand, Kamera, Mikrofon, Kalibrieren, Zeichen, Gedächtnis, KI, Geräte, Tippen, Premium,
  Einstellungen. Eingedrückt = an. Die kleine Plakette zeigt den Zustand.
- **Schnellbefehle** links: Spotify, Timer, Screenshot, Musik, Uhrzeit, Gedächtnis – ein Klick genügt.
- **Kugel anklicken** oder „Infiniti“ sagen = zuhören · **Strg+Alt+I** = zuhören · **Strg+Alt+H** = Handsteuerung an/aus
- **Gedächtnis**: auf der Kugel **nach links wischen** oder **runter scrollen**. Weiter wischen (oder ← →) zeigt
  dieselben Erinnerungen als **Netz** (wie Obsidian) › **3D-Universum** › **3D-Zeitleiste**. Esc = zurück.
  Die Notizen liegen als echte Markdown-Dateien in `%APPDATA%\Infiniti\Gedaechtnis` – du kannst den Ordner
  sogar in Obsidian als Vault öffnen.
- „Infiniti, merk dir, dass …“ speichert etwas. Mit KI-Verbindung speichert Infiniti Wichtiges automatisch.

### Gesten

| Geste | Wirkung |
|---|---|
| Offene Hand | Zeiger (120 Hz geglättet) |
| Daumen + Zeigefinger | Klick · gehalten = Ziehen (Drag & Drop, Fenster an der Titelleiste verschieben) |
| Daumen + Mittelfinger | Rechtsklick |
| Daumen + Ringfinger | Doppelklick |
| Zwei Finger hoch/runter | Scrollen |
| Faust | Pause |

**Gesten-Editor** (*Eigene Zeichen*): Handhaltungen oder **Bewegungen** (Wischen, Kreis …) aufnehmen, benennen,
bearbeiten, löschen und mit Aktionen verknüpfen – auch *Fenster minimieren/maximieren/andocken*, *Gedächtnis öffnen*,
*Tisch-Tippen*. Mehrere **Profile** (z. B. „Gaming“, „Präsentation“).

**Kalibrieren** stellt Erkennungsbereich und Klick-Abstände für deine Hand ein. Feinschliff in den Einstellungen:
Reaktion, Zeiger-Tempo, Klick-Empfindlichkeit, Erkennungsgenauigkeit, Steuerhand.

### Spiele und Anrufe

Infiniti erkennt **lokal** (ohne Internet), ob ein Spiel oder ein Videoanruf (Zoom, Teams, Meet …) im Vordergrund läuft.
Dann pausiert die Handsteuerung und Infiniti fragt: *„Du scheinst gerade ein Spiel zu spielen. Möchtest du die
Handsteuerung trotzdem aktivieren?“* – Antwort per Stimme („ja“, „ja, immer“, „nein“) oder Strg+Alt+H.
„Ja, immer“ merkt sich das Programm (Ausnahmen in den Einstellungen löschbar).

### Leistung (Ziel 60 FPS)

Kamera, Handerkennung, Zeiger und Oberfläche laufen getrennt. Die Oberfläche zeichnet mit 60 FPS über die Grafikkarte,
der Zeiger wird mit 120 Hz geglättet. Das Kamerafenster zeigt die echten Werte (Kamera / Erkennung). Die meisten
Webcams liefern nur 30 Bilder pro Sekunde – dann steht dort 30 fps; für echte 60 fps braucht es eine 60-fps-Webcam.

### KI-Agenten

*KI-Agenten*: Claude, ChatGPT, Gemini, Ollama (kostenlos und lokal) oder jede OpenAI-kompatible Schnittstelle verbinden
und festlegen, welche KI **Unterhaltung, Recherche, Programmierung** und **PC-Steuerung** übernimmt.
Befehle auf dem PC (PowerShell) musst du immer bestätigen.

### Geräte verbinden

Handy und PC im selben WLAN: *Geräte verbinden* › QR-Code scannen › Zertifikatswarnung bestätigen (Infiniti erstellt
das Zertifikat selbst) › Kamera erlauben. Die Hand wird **auf dem Handy** erkannt, nur die Handpunkte gehen an den PC.
Über das Handy kannst du Infiniti auch Befehle schicken (getippt oder gesprochen) und hörst die Antworten.

### Tisch-Tippen (Beta)

Klick ins Textfeld › *Tisch-Tippen* › beide Hände flach auf den Tisch (Kamera sieht beide Hände). Infiniti lernt kurz
deine Grundstellung (ASDF JKLÖ) und wie „nach vorn“ aussieht, dann tippst du wie auf einer Tastatur. Die KI macht aus den
ungenauen Anschlägen sinnvollen Text. Ehrlich: Mit einer normalen Kamera ist das deutlich ungenauer als eine echte
Tastatur – am besten klappt es mit gutem Licht und der Kamera schräg von vorne oben.

### Premium

*Free* enthält Handsteuerung, eigene Zeichen, Sprache, KI und Gedächtnis. *Pro* zusätzlich: mehrere Profile,
Bewegungs-Gesten, Handy als Kamera, Tisch-Tippen, mehrere KI-Verbindungen. Freischalten: *Premium* › Code am Nummernblock.

In dieser öffentlichen Fassung fehlt die Datei `assets/codes.json`. Ohne sie nimmt Infiniti keine Codes an.

## Probleme?

- **Keine Kamera / kein Mikrofon**: Windows › Datenschutz › Kamera/Mikrofon › „Desktop-Apps erlauben“.
- **Handy verbindet nicht**: gleiches WLAN? Windows-Firewall-Frage mit „Private Netzwerke“ erlauben.
- **3D-Ansichten flackern/schwarz**: Einstellungen › Hardwarebeschleunigung aus, neu starten.
- **Admin-Fenster** (z. B. Task-Manager) lassen sich per Hand nicht bedienen – das blockiert Windows.
- Protokoll: `%APPDATA%\Infiniti\infiniti.log`

## Datenschutz

Kamerabilder bleiben auf dem Gerät. Gesprochene Sätze gehen zur Erkennung an Google, Antworten zum Vorlesen an
Microsoft (Edge-Stimmen), Befehle an die gewählte KI (bei Ollama bleibt alles lokal). Spiel-/Anruf-Erkennung und
Gedächtnis sind rein lokal. Einstellungen inkl. API-Schlüsseln liegen im Klartext in `%APPDATA%\Infiniti\settings.json`.

Deinstallieren: Startmenü › **Infiniti deinstallieren**.
