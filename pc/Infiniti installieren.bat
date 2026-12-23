@echo off
title Infiniti - Installation
if not exist "%~dp0setup\install.ps1" (
  echo Bitte zuerst die ZIP-Datei entpacken ^(Rechtsklick - Alle extrahieren^) und dann diese Datei starten.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\install.ps1"
