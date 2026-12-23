# Infiniti entfernen: Programmordner und Verknuepfungen. Einstellungen bleiben, falls du neu installierst.
$dst = Split-Path -Parent $PSScriptRoot
Write-Host "`nInfiniti deinstallieren`n" -ForegroundColor Cyan
Write-Host "Geloescht wird: $dst (Programm, Python, Pakete) und die Verknuepfungen."
$answer = Read-Host 'Wirklich entfernen? (j/n)'
if ($answer -notmatch '^[jJyY]') { Write-Host 'Abgebrochen.'; Start-Sleep 2; exit }

Set-Location $env:TEMP
Get-Process python, pythonw -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($dst, [StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
$programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
Remove-Item -Force -ErrorAction SilentlyContinue `
    "$([Environment]::GetFolderPath('Desktop'))\Infiniti.lnk", "$programs\Infiniti.lnk", "$programs\Infiniti deinstallieren.lnk"
Remove-Item -Recurse -Force $dst -ErrorAction SilentlyContinue
if (Test-Path $dst) { Write-Host "Einige Dateien sind noch in Benutzung. Bitte $dst spaeter von Hand loeschen." -ForegroundColor Yellow }
else { Write-Host 'Infiniti wurde entfernt.' -ForegroundColor Green }
Write-Host "Deine Einstellungen und Zeichen liegen noch in $env:APPDATA\Infiniti (kannst du loeschen, wenn du willst)."
Read-Host 'Enter zum Schliessen'
