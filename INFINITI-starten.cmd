@echo off
rem INFINITI per Doppelklick: installiert beim ersten Mal alles Noetige und startet die App.
setlocal
title INFINITI
cd /d "%~dp0"
rem "ipad" (from INFINITI-iPad.cmd): serve the app in the home network for the iPad
set "MODE=%~1"

rem Chrome bevorzugen, sonst Edge (beide koennen Kamera, Gesten und App-Installation)
set "BROWSER=msedge"
reg query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" >nul 2>nul && set "BROWSER=chrome"
reg query "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" >nul 2>nul && set "BROWSER=chrome"

if /i "%MODE%"=="ipad" goto checkNode
rem Laeuft INFINITI schon? Dann nur den Browser oeffnen.
curl -s -o nul -m 2 http://localhost:4173/ >nul 2>nul
if not errorlevel 1 goto openOnly


:checkNode
where node >nul 2>nul
if not errorlevel 1 goto checkVersion
if exist "%ProgramFiles%\nodejs\node.exe" goto addPath
echo.
echo  Node.js fehlt. Es wird jetzt automatisch installiert.
echo  Wenn Windows fragt, ob Aenderungen erlaubt sind: auf "Ja" klicken.
echo.
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
:addPath
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto noNode

:checkVersion
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)||(a===20&&b>=19)?0:1)"
if errorlevel 1 goto oldNode

if exist "node_modules\vite\package.json" goto build
echo.
echo  Einmalige Einrichtung, das dauert 1-2 Minuten ...
echo.
call npm ci --no-audit --no-fund
if errorlevel 1 goto fail

:build
if /i "%MODE%"=="ipad" goto ipad
echo.
echo  INFINITI wird vorbereitet ...
call npm run build --silent
if errorlevel 1 goto fail
echo.
echo  ==============================================================
echo   INFINITI laeuft. Der Browser oeffnet sich gleich.
echo   Dieses Fenster offen lassen - Schliessen beendet INFINITI.
echo  ==============================================================
echo.
call npm run serve --silent -- --open
goto fail

:ipad
echo.
echo  ==============================================================
echo   INFINITI fuer das iPad startet. Gleich erscheint ein QR-Code.
echo   Fragt Windows nach der Firewall: "Private Netzwerke" anhaken
echo   und "Zugriff zulassen" klicken.
echo   Dieses Fenster offen lassen, solange du das iPad nutzt.
echo  ==============================================================
echo.
call npm run ipad --silent
goto fail

:openOnly
start "" %BROWSER% http://localhost:4173/
exit /b 0

:noNode
echo.
echo  Node.js konnte nicht automatisch installiert werden.
echo  Die Download-Seite oeffnet sich: "Windows Installer (.msi)" laden,
echo  installieren und danach diese Datei erneut doppelklicken.
start "" https://nodejs.org/de/download
pause
exit /b 1

:oldNode
echo.
echo  Deine Node.js-Version ist zu alt (noetig: 22 oder neuer).
echo  Die Download-Seite oeffnet sich: neue Version installieren
echo  und danach diese Datei erneut doppelklicken.
start "" https://nodejs.org/de/download
pause
exit /b 1

:fail
echo.
echo  Da ist etwas schiefgelaufen. Die Meldung steht oben.
pause
exit /b 1
