"""Infiniti – KI-Assistent mit Handsteuerung. Startpunkt (pythonw: ohne Konsolenfenster)."""
import logging
import os
import sys
import threading
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# pythonw hat keine Konsole: Ausgaben ins Leere leiten, sonst bricht jedes print/jede Warnung ab
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w")

from core import ASSETS, DATA_DIR, IS_WIN, LOG_FILE, load_settings, setup_logging  # noqa: E402

STYLE = """
QWidget { font-family: "Nunito", "Segoe UI", "DejaVu Sans", Arial; font-size: 14px; color: #2d3340; }
QDialog, QMessageBox, QInputDialog { background: #e6e9ef; }
QLabel { background: transparent; }
QLineEdit, QComboBox, QSpinBox, QListWidget { background: #dfe3ea; border: 1px solid #ccd1da;
    border-top-color: #bcc2cd; border-left-color: #bcc2cd; border-radius: 12px; padding: 8px 12px;
    color: #2d3340; selection-background-color: #e85d4a; selection-color: #ffffff; }
QLineEdit:focus, QComboBox:focus, QSpinBox:focus, QListWidget:focus { border: 2px solid #e85d4a; padding: 7px 11px; }
QLineEdit:disabled { color: #8a909c; }
QComboBox::drop-down { border: none; width: 30px; }
QComboBox::down-arrow { image: url(@UI@/down.svg); width: 14px; height: 14px; }
QSpinBox { padding-right: 30px; }
QSpinBox::up-button, QSpinBox::down-button { border: none; background: transparent; width: 26px; }
QSpinBox::up-arrow { image: url(@UI@/up.svg); width: 12px; height: 12px; }
QSpinBox::down-arrow { image: url(@UI@/down.svg); width: 12px; height: 12px; }
QComboBox QAbstractItemView { background: #f4f6f9; border: 1px solid #ccd1da; border-radius: 10px;
    selection-background-color: #f6d9d4; selection-color: #2d3340; outline: none; }
QPushButton { background: #eceff4; border: 1px solid #d5dae2; border-bottom: 2px solid #c3c8d2;
    border-right: 2px solid #c3c8d2; border-radius: 14px; padding: 9px 18px; font-weight: 700; }
QPushButton:hover { border-color: #e85d4a; }
QPushButton:pressed { background: #dfe3ea; border: 1px solid #c3c8d2; border-top: 2px solid #bcc2cd;
    border-left: 2px solid #bcc2cd; }
QPushButton:focus { border: 2px solid #e85d4a; }
QPushButton#primary { background: #e85d4a; color: #ffffff; border: none; border-bottom: 2px solid #b83a28;
    font-size: 15px; padding: 11px; }
QPushButton#primary:hover { background: #d94f3c; }
QPushButton#primary:pressed { background: #b83a28; }
QPushButton:disabled { color: #8a909c; border-color: #d5dae2; }
QSlider::groove:horizontal { height: 6px; background: #d3d8e0; border-radius: 3px; }
QSlider::sub-page:horizontal { background: #e85d4a; border-radius: 3px; }
QSlider::handle:horizontal { background: #f8f9fb; border: 1px solid #c3c8d2; width: 18px; margin: -7px 0;
    border-radius: 10px; }
QSlider::handle:horizontal:hover { border-color: #e85d4a; }
QCheckBox { spacing: 10px; }
QCheckBox::indicator { width: 20px; height: 20px; border: 1px solid #c3c8d2; border-radius: 7px; background: #f4f6f9; }
QCheckBox::indicator:checked { background: #e85d4a; border-color: #b83a28; image: url(@UI@/check.svg); }
QCheckBox::indicator:focus { border: 2px solid #e85d4a; }
QProgressBar { background: #dfe3ea; border: none; border-radius: 6px; max-height: 12px; }
QProgressBar::chunk { background: #e85d4a; border-radius: 6px; }
QListWidget::item { padding: 8px; border-radius: 8px; }
QListWidget::item:selected { background: #f6d9d4; color: #2d3340; }
QScrollBar:vertical { background: transparent; width: 10px; }
QScrollBar::handle:vertical { background: #c3c8d2; border-radius: 5px; min-height: 24px; }
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical { height: 0; }
QScrollBar:horizontal { background: transparent; height: 10px; }
QScrollBar::handle:horizontal { background: #c3c8d2; border-radius: 5px; min-width: 24px; }
QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal { width: 0; }
QToolTip { background: #f8f9fb; color: #2d3340; border: 1px solid #ccd1da; border-radius: 8px; padding: 6px 8px; }
QPushButton#tab { background: transparent; border: none; border-bottom: 3px solid transparent; border-radius: 0;
    padding: 8px 14px; color: #5b6272; font-size: 15px; }
QPushButton#tab:checked { color: #b83a28; border-bottom: 3px solid #e85d4a; }
QPushButton#tab:hover { color: #2d3340; }
QTextBrowser { background: transparent; border: none; }
""".replace("@UI@", (ASSETS / "ui").as_posix())


def main():
    setup_logging()
    logging.info("Infiniti startet (Python %s)", sys.version.split()[0])
    if IS_WIN:
        import ctypes
        # eigenes Taskleisten-Symbol statt des Python-Symbols
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Infiniti.Assistent")

    from PySide6.QtCore import QLockFile, Qt
    from PySide6.QtGui import QFontDatabase, QGuiApplication, QIcon, QSurfaceFormat
    from PySide6.QtWidgets import QApplication, QMessageBox

    cfg = load_settings()
    os.environ.setdefault("INFINITI_GPU", "1" if cfg["gpu"] else "0")
    fmt = QSurfaceFormat()
    fmt.setSamples(4)                       # Kantenglättung für die GPU-3D-Flächen
    fmt.setSwapInterval(1)
    QSurfaceFormat.setDefaultFormat(fmt)
    app = QApplication(sys.argv)
    app.setApplicationName("Infiniti")
    app.setStyle("Fusion")
    if hasattr(QGuiApplication.styleHints(), "setColorScheme"):
        QGuiApplication.styleHints().setColorScheme(Qt.ColorScheme.Light)
    for font in sorted((ASSETS / "fonts").glob("*.ttf")):        # Nunito mitgeliefert (SIL OFL)
        QFontDatabase.addApplicationFont(str(font))
    app.setStyleSheet(STYLE)
    app.setWindowIcon(QIcon(str(ASSETS / "infiniti.ico")))

    def excepthook(t, v, tb):
        logging.critical("Unbehandelter Fehler:\n%s", "".join(traceback.format_exception(t, v, tb)))
        QMessageBox.critical(None, "Infiniti – Fehler", f"{t.__name__}: {v}\n\nDetails stehen in:\n{LOG_FILE}")

    sys.excepthook = excepthook
    threading.excepthook = lambda a: logging.error("Fehler im Thread %s:\n%s", a.thread.name if a.thread else "?",
                                                   "".join(traceback.format_exception(a.exc_type, a.exc_value,
                                                                                      a.exc_traceback)))
    lock = QLockFile(str(DATA_DIR / "infiniti.lock"))
    if not lock.tryLock(100):
        QMessageBox.information(None, "Infiniti", "Infiniti läuft bereits.")
        return 0

    from app import MainWindow
    window = MainWindow(cfg)
    window.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
