"""Erkennt lokal (ohne Internet), ob gerade gespielt oder telefoniert wird – dann fragt Infiniti vor der Handsteuerung."""
import ctypes
import os

from core import IS_WIN

CALL_APPS = {"zoom.exe", "teams.exe", "ms-teams.exe", "webex.exe", "ciscowebexstart.exe", "atmgr.exe", "skype.exe",
             "facetime", "gotomeeting.exe", "jitsi meet.exe"}
GAME_APPS = {"robloxplayerbeta.exe", "minecraft.exe", "javaw.exe", "fortniteclient-win64-shipping.exe", "cs2.exe",
             "valorant-win64-shipping.exe", "gta5.exe", "rocketleague.exe", "leagueoflegends.exe", "overwatch.exe",
             "r5apex.exe", "eldenring.exe", "fc25.exe", "fc26.exe", "dota2.exe", "rainbowsix.exe", "cod.exe"}
GAME_PATHS = ("steamapps\\common", "epic games", "riot games", "xboxgames", "ubisoft game launcher\\games",
              "ea games", "gog galaxy\\games", "battle.net")
NOT_GAMES = {"chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "brave.exe", "vlc.exe", "explorer.exe",
             "powerpnt.exe", "python.exe", "pythonw.exe", "mpc-hc64.exe", "wmplayer.exe", "netflix.exe",
             "applicationframehost.exe", "unrealeditor.exe", "blender.exe"}


def foreground():
    """(Programmname, Pfad, Fenstertitel, Vollbild?) des aktiven Fensters – nur Windows."""
    if not IS_WIN:
        return None
    import psutil
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    title = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(hwnd, title, 256)
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    mon = user32.MonitorFromWindow(hwnd, 2)

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT),
                    ("dwFlags", wintypes.DWORD)]
    mi = MONITORINFO(cbSize=ctypes.sizeof(MONITORINFO))
    user32.GetMonitorInfoW(mon, ctypes.byref(mi))
    m = mi.rcMonitor
    full = rect.left <= m.left and rect.top <= m.top and rect.right >= m.right and rect.bottom >= m.bottom
    try:
        proc = psutil.Process(pid.value)
        return proc.name().lower(), (proc.exe() or "").lower(), title.value, full
    except (psutil.Error, OSError):
        return None


def classify(name, path, title, fullscreen):
    """'game', 'call' oder None."""
    browser_call = name in {"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"} and \
        any(w in title.lower() for w in ("google meet", "meet -", "zoom", "teams", "jitsi"))
    if name in CALL_APPS or browser_call:
        return "call"
    if name in GAME_APPS or any(g in path for g in GAME_PATHS):
        return "game"
    if fullscreen and name not in NOT_GAMES and not path.startswith(os.environ.get("WINDIR", "c:\\windows").lower()):
        return "game"                                # Vollbild-Programm, das kein Browser/Player ist
    return None


def current():
    fg = foreground()
    if not fg:
        return None, None
    return classify(*fg), fg[0]
