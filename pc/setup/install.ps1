# Infiniti - Installation (ohne Admin-Rechte). Wird von "Infiniti installieren.bat" gestartet.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$src = Split-Path -Parent $PSScriptRoot
$dst = Join-Path $env:LOCALAPPDATA 'Programs\Infiniti'

function Step($n, $text) { Write-Host "`n[$n/5] $text" -ForegroundColor Cyan }

function Make-Link($path, $target, $arguments, $desc) {
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    $link.TargetPath = $target
    $link.Arguments = $arguments
    $link.WorkingDirectory = $dst
    $link.IconLocation = "$dst\assets\infiniti.ico"
    $link.Description = $desc
    $link.Save()
}

try {
    Write-Host ''
    Write-Host '   I N F I N I T I   -   Installation' -ForegroundColor Cyan
    Write-Host '   KI-Assistent mit Handsteuerung' -ForegroundColor DarkCyan

    # Laufendes Infiniti beenden, sonst sind Dateien gesperrt
    Get-Process python, pythonw -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($dst, [StringComparison]::OrdinalIgnoreCase) } |
        Stop-Process -Force -ErrorAction SilentlyContinue

    Step 1 "Programmdateien nach $dst kopieren"
    New-Item -ItemType Directory -Force -Path $dst | Out-Null
    if ((Resolve-Path $src).Path.TrimEnd('\') -ne (Resolve-Path $dst).Path.TrimEnd('\')) {
        robocopy $src $dst /E /XD .venv python uv __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Kopieren fehlgeschlagen (robocopy-Code $LASTEXITCODE)." }
    }

    Step 2 'Paketverwaltung uv bereitstellen'
    $uv = "$dst\uv\uv.exe"
    if (-not (Test-Path $uv)) {
        Write-Host '    Lade uv von astral.sh ...'
        $env:UV_INSTALL_DIR = "$dst\uv"
        $env:UV_NO_MODIFY_PATH = '1'
        Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
        if (-not (Test-Path $uv)) { throw 'uv konnte nicht installiert werden.' }
    }

    Step 3 'Python 3.12 einrichten (eigene Kopie, aendert nichts an deinem System)'
    $env:UV_PYTHON_INSTALL_DIR = "$dst\python"
    if (-not (Test-Path "$dst\.venv\Scripts\pythonw.exe")) {
        & $uv venv "$dst\.venv" --python 3.12 --python-preference only-managed
        if ($LASTEXITCODE) { throw 'Python konnte nicht eingerichtet werden.' }
    }

    Step 4 'Pakete installieren (einmalig ca. 300 MB Download, dauert ein paar Minuten)'
    & $uv pip install --python "$dst\.venv\Scripts\python.exe" -r "$dst\requirements.txt" --no-cache
    if ($LASTEXITCODE) { throw 'Pakete konnten nicht installiert werden. Besteht eine Internetverbindung?' }

    Step 5 'Verknuepfungen anlegen'
    $pyw = "$dst\.venv\Scripts\pythonw.exe"
    $programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    $desktop = [Environment]::GetFolderPath('Desktop')
    Make-Link "$desktop\Infiniti.lnk" $pyw "`"$dst\infiniti.pyw`"" 'Infiniti - KI-Assistent mit Handsteuerung'
    Make-Link "$programs\Infiniti.lnk" $pyw "`"$dst\infiniti.pyw`"" 'Infiniti - KI-Assistent mit Handsteuerung'
    Make-Link "$programs\Infiniti deinstallieren.lnk" 'powershell.exe' `
        "-NoProfile -ExecutionPolicy Bypass -File `"$dst\setup\uninstall.ps1`"" 'Infiniti entfernen'

    Write-Host "`nFertig! Infiniti startet jetzt. Spaeter einfach ueber das Symbol auf dem Desktop." -ForegroundColor Green
    Start-Process -FilePath $pyw -ArgumentList "`"$dst\infiniti.pyw`"" -WorkingDirectory $dst
    Start-Sleep -Seconds 4
}
catch {
    Write-Host "`nFEHLER: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Pruefe die Internetverbindung und starte den Installer noch einmal.'
    Read-Host 'Enter zum Schliessen'
    exit 1
}
