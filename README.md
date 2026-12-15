# INFINITI

**Die Kamera ist dein Bildschirm.** INFINITI zeigt das Kamerabild im Vollbild. Du steuerst alles mit Handgesten, deiner Stimme und Claude. Apps und Leisten siehst du nur, wenn du das Menü mit einer Geste öffnest.

## Was INFINITI kann

- **Halbkreis-Menü um deinen Finger:** Halte Daumen und Mittelfinger zusammen. Das Menü öffnet sich als Halbkreis um deinen Zeigefinger. Bewege die Hand in Richtung einer App und lass los, um sie zu öffnen. Am Rand dreht sich das Rad weiter, bis du die Hand zurückbewegst.
- **Kontrollzentrum:** Es erscheint zusammen mit dem Menü. Es zeigt Schalter, Status und deine offenen Fenster als Tabs.
- **KI-Assistent:** INFINITI hört immer zu. Sag „Infiniti“ oder klatsche zweimal. Der Assistent ist dunkel, mit einer animierten Lichtform.
- **Claude verbinden:** Mit Claude beantwortet der Assistent jede Frage und steuert die App. Mit „Anpassen“ verändert Claude INFINITI sogar selbst.
- **Apps:**
  - 3D Studio
  - Zeichnen in der Luft
  - Musik (Pads, Beats, Theremin)
  - Notizen mit Diktat
  - Fotos
  - Timer und Stoppuhr
  - Gesten-Trainer
  - Einstellungen
  - Anpassen
- **Tutorial:** Beim ersten Start führt dich ein Tutorial Schritt für Schritt durch alles. Das Tutorial ist optional.
- **Als App installierbar (PWA):** Nach dem ersten Besuch startet INFINITI auch ohne Internet. Handsteuerung, Klatschen und alle Apps laufen offline. Nur Claude und das Wort „Infiniti“ brauchen eine Verbindung, denn die Spracherkennung läuft über den Browser-Hersteller.

## Schnellstart (PC)

Du brauchst [Node.js](https://nodejs.org) 20.19 oder neuer (empfohlen: 22 LTS), eine Webcam und am besten **Chrome** oder **Edge**.

```bash
git clone https://github.com/Siggisoid/infiniti.git
cd infiniti
npm install
npm run build
npm run serve
```

Öffne dann **http://localhost:4173** in Chrome oder Edge. Erlaube Kamera und Mikrofon. Fertig.

- `npm start` baut die App und öffnet sie gleich im Browser.
- `npm run dev` startet den Entwicklungsmodus auf http://localhost:5173.

> Die Kamera funktioniert nur über `https://` oder über `localhost`. Öffne INFINITI deshalb auf dem PC über `localhost` und nicht über die IP-Adresse.

### Als App installieren

In Chrome oder Edge findest du rechts in der Adressleiste das Symbol **„App installieren“**. Du kannst INFINITI auch in den Einstellungen unter **Daten & Info → Als App installieren** installieren. Danach startet INFINITI wie ein eigenes Programm, im Vollbild und ohne Browserleisten.

## Gesten

| Geste | Was passiert |
|---|---|
| ☝️ Zeigefinger | Bewegt den Zeiger. Knöpfe ziehen ihn magnetisch an. |
| 🤏 Daumen und Zeigefinger kurz zusammen | Tippen und klicken |
| Daumen und Mittelfinger zusammen halten | Öffnet das Menü. Hand bewegen wählt eine App, loslassen öffnet sie. |
| ✊ Faust | Greift Fenster und 3D-Objekte und bewegt sie. Handgelenk drehen dreht das Objekt. Näher zur Kamera macht es größer. |
| 👋 Offene Hand schnell wischen | Holt das nächste Fenster nach vorn. In Fotos blätterst du so weiter. |
| ✋ Offene Hand still halten | Zurück: schließt das Menü, den Assistenten oder das vordere Fenster |
| 👍 Daumen hoch halten | Bestätigt den leuchtenden Hauptknopf |
| ✌️ Victory-Zeichen halten | Macht ein Foto |
| 🤏🤏 Beide Hände zusammen und auseinander ziehen | Zoomen und drehen |

**Ohne Handsteuerung** geht alles auch mit Maus, Tastatur oder Touch:

- Menü: Rechtsklick, langes Drücken auf den Hintergrund, `Leertaste` oder `M`
- Assistent: `A` oder mit zwei Fingern tippen
- Vollbild: `F`
- Zurück: `Esc` schließt das Menü, den Assistenten oder das vordere Fenster

## Claude verbinden

Ohne Claude versteht der Assistent einfache Befehle wie Timer, Notizen, Apps öffnen oder Fotos. Mit Claude beantwortet er alles und kann die App verändern. Die Anmeldung läuft über die **Claude Console** auf platform.claude.com. Das ist ein eigenes Konto, getrennt von claude.ai. Die Nutzung wird dort abgerechnet.

### Weg 1 (empfohlen): lokaler Proxy

Der Proxy läuft auf deinem PC. Er meldet sich bei Claude an, und der Browser sieht nie einen Schlüssel.

1. Melde dich einmal mit der Anthropic-CLI an: `ant auth login`. Installation:
   - macOS: `brew install anthropics/tap/ant`
   - Andere Systeme: siehe die [CLI-Anleitung](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)

   Statt der Anmeldung geht auch ein API-Schlüssel, siehe unten.
2. Starte den Proxy in einem **zweiten Terminal** im Projektordner:
   ```bash
   npm run proxy
   ```
   Mit API-Schlüssel statt Anmeldung:
   ```bash
   # macOS / Linux
   ANTHROPIC_API_KEY=sk-ant-… npm run proxy
   # Windows (PowerShell)
   $env:ANTHROPIC_API_KEY="sk-ant-…"; npm run proxy
   ```
3. Öffne in INFINITI **Einstellungen → Claude**. Wähle **Lokaler Proxy** mit der Adresse `http://localhost:8787` und tippe auf **Verbindung testen**.

Der Proxy nimmt nur Anfragen von `localhost:4173` und `localhost:5173` an. Weitere Adressen erlaubst du mit `INFINITI_ORIGINS=https://…`.

### Weg 2: API-Schlüssel direkt in der App

1. Erstelle einen Schlüssel unter [platform.claude.com → API Keys](https://platform.claude.com/keys/api-keys).
2. Öffne in INFINITI **Einstellungen → Claude** und wähle **API-Schlüssel**.
3. Füge den Schlüssel ein und tippe auf **Speichern & testen**.

> ⚠️ Bei diesem Weg wird der Schlüssel nur in diesem Browser gespeichert, im `localStorage`. Er geht von dort direkt an die Claude API. Jeder mit Zugriff auf diesen Browser kann ihn auslesen. Nutze diesen Weg nur auf deinem eigenen Gerät und setze in der Console ein Ausgabelimit. Sicherer ist der Proxy.

Als Modell nutzt INFINITI standardmäßig Claude Opus 5.5. In den Einstellungen kannst du auf Sonnet 5.5 oder Haiku 5.5 wechseln.

## Datenschutz

- Kamerabild, Handerkennung, Fotos, Notizen und Zeichnungen bleiben auf deinem Gerät.
- Fragen an den Assistenten gehen an die Claude API.
- Die Spracherkennung von Chrome und Edge verarbeitet Sprache über die Server des Browser-Herstellers.
- Die grünen und orangen Punkte oben rechts zeigen, wann Kamera und Mikrofon an sind.

## Hilfe bei Problemen

| Problem | Lösung |
|---|---|
| Kein Kamerabild | Erlaube die Kamera in der Adressleiste. Öffne INFINITI über `localhost` oder `https://`. |
| Hand wird nicht erkannt | Sorge für gutes Licht und etwas Abstand. Halte die Handfläche zur Kamera. Im Gesten-Trainer siehst du, was erkannt wird. |
| „Infiniti“ wird nicht gehört | Spracherkennung gibt es in Chrome und Edge. Zweimal Klatschen funktioniert überall. Einmal klicken schaltet Ton und Mikrofon frei. |
| Zweimal Klatschen wird nicht erkannt | Klatsche zweimal kräftig und kurz hintereinander, mit etwa einer halben Sekunde Abstand und einer kleinen Pause davor und danach. Stell unter **Einstellungen → Sprache & Zuhören** die Klatsch-Empfindlichkeit höher. Während du tippst, sprichst oder INFINITI Töne abspielt, pausiert die Erkennung kurz. So löst nichts aus Versehen aus. |
| Der Assistent öffnet sich von allein | Stell die Klatsch-Empfindlichkeit niedriger. Du kannst „Zweimal klatschen“ unter **Einstellungen → Sprache & Zuhören** auch ausschalten. |
| Eine Anpassung macht Probleme | Öffne die Seite mit `#safe` am Ende der Adresse, zum Beispiel `http://localhost:4173/#safe`. Dann laufen keine Anpassungen. |
| Proxy: „Port 8787 ist schon belegt“ | Der Proxy läuft schon. Oder starte ihn auf einem anderen Port: `INFINITI_PROXY_PORT=8788 npm run proxy` |

## iPad

Die PC-Version hat Vorrang. Die volle iPad-Unterstützung folgt als Nächstes. Touch-Bedienung ist schon eingebaut. Auf dem iPad braucht die Kamera eine `https://`-Adresse, zum Beispiel über GitHub Pages.

## Für Entwickler

- Vanilla JavaScript mit [Vite](https://vite.dev)
- [three.js](https://threejs.org) für das 3D Studio
- [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) für die Handerkennung:
  - Sie läuft lokal in einem Web Worker, damit die Oberfläche flüssig bleibt. Ohne Worker-Unterstützung läuft sie direkt auf der Seite.
  - Modell und WASM liegen in `public/`. Sie gehören zu Version 1.4.0 des npm-Pakets, deshalb ist die Version fest eingetragen.
- [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript) für Claude

Ordner:

- `src/core`: Kamera, Handerkennung, Gesten und Eingabe
- `src/ui`: Menürad, Kontrollzentrum, Fenster und Bedienelemente
- `src/assistant`: Assistent, Spracherkennung, Klatschen und Claude
- `src/apps`: alle Apps
- `src/tutorial`: Willkommensbildschirm und Tutorial
- `server/claude-proxy.mjs`: lokaler Claude-Proxy
- `tests`: Tests der Gesten- und Klatsch-Erkennung (`npm test`)
