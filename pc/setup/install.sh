#!/bin/sh
# Infiniti - Installation fuer macOS (Apple Silicon, ab macOS 15) und Linux. Ohne Admin-Rechte.
set -e
SRC="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$(uname)" = "Darwin" ]; then
    APP="$HOME/Applications/Infiniti.app"
    DST="$APP/Contents/Resources/Infiniti"
else
    DST="$HOME/.local/share/infiniti"
fi
echo ""
echo "   I N F I N I T I   -   Installation"
echo ""
echo "[1/5] Programmdateien nach $DST kopieren"
mkdir -p "$DST"
if [ "$SRC" != "$DST" ]; then
    (cd "$SRC" && tar cf - --exclude .venv --exclude ./python --exclude ./uv --exclude __pycache__ .) | (cd "$DST" && tar xf -)
fi

echo "[2/5] Paketverwaltung uv bereitstellen"
UV="$DST/uv/uv"
if [ ! -x "$UV" ]; then
    curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="$DST/uv" UV_NO_MODIFY_PATH=1 sh
fi

echo "[3/5] Python 3.12 einrichten (eigene Kopie)"
export UV_PYTHON_INSTALL_DIR="$DST/python"
[ -x "$DST/.venv/bin/python" ] || "$UV" venv "$DST/.venv" --python 3.12 --python-preference only-managed

echo "[4/5] Pakete installieren (einmalig ca. 300 MB)"
"$UV" pip install --python "$DST/.venv/bin/python" -r "$DST/requirements.txt" --no-cache

echo "[5/5] Verknuepfungen anlegen"
if [ "$(uname)" = "Darwin" ]; then
    mkdir -p "$APP/Contents/MacOS"
    cat > "$APP/Contents/MacOS/Infiniti" <<EOF
#!/bin/sh
exec "$DST/.venv/bin/python" "$DST/infiniti.pyw"
EOF
    chmod +x "$APP/Contents/MacOS/Infiniti"
    ICONSET="$(mktemp -d)/Infiniti.iconset"
    mkdir -p "$ICONSET"
    for s in 16 32 128 256 512; do
        sips -z $s $s "$DST/assets/infiniti.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    done
    iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Infiniti.icns" || true
    cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Infiniti</string>
  <key>CFBundleIdentifier</key><string>app.infiniti.assistent</string>
  <key>CFBundleExecutable</key><string>Infiniti</string>
  <key>CFBundleIconFile</key><string>Infiniti</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSCameraUsageDescription</key><string>Infiniti erkennt deine Hand, um den Mauszeiger zu steuern.</string>
  <key>NSMicrophoneUsageDescription</key><string>Infiniti hoert auf das Wort Infiniti.</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
    ln -sf "$APP" "$HOME/Desktop/Infiniti"
    echo ""
    echo "Fertig! Wichtig: Systemeinstellungen > Datenschutz & Sicherheit > Bedienungshilfen: Infiniti erlauben"
    echo "(sonst kann Infiniti die Maus nicht bewegen)."
    open "$APP"
else
    DESKTOP_FILE="$HOME/.local/share/applications/infiniti.desktop"
    mkdir -p "$(dirname "$DESKTOP_FILE")"
    cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Infiniti
Comment=KI-Assistent mit Handsteuerung
Exec="$DST/.venv/bin/python" "$DST/infiniti.pyw"
Icon=$DST/assets/infiniti.png
Terminal=false
Categories=Utility;
EOF
    chmod +x "$DESKTOP_FILE"
    DESK="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
    [ -d "$DESK" ] && cp "$DESKTOP_FILE" "$DESK/" && chmod +x "$DESK/infiniti.desktop"
    echo ""
    echo "Fertig! Infiniti startet jetzt (Startmenue / Desktop-Symbol)."
    nohup "$DST/.venv/bin/python" "$DST/infiniti.pyw" >/dev/null 2>&1 &
fi
