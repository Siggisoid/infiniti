"""Geräte verbinden: Infiniti startet einen verschlüsselten Server im Heimnetz (HTTPS + WebSocket).
Ein Handy öffnet die Seite, erkennt die Hand selbst im Browser und schickt nur die Handpunkte (+ kleines Vorschaubild).
Zugang nur mit geheimem Schlüssel (steckt im QR-Code)."""
import asyncio
import base64
import datetime
import hmac
import ipaddress
import json
import logging
import socket
import threading

from core import APP_DIR, ASSETS, DATA_DIR

PORT = 8765
WEB = APP_DIR / "web"


def local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))     # kein echter Versand – nur um die Netzwerk-IP zu erfahren
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def ensure_cert(ip):
    """Selbst signiertes Zertifikat (nötig, damit der Handy-Browser die Kamera freigibt)."""
    cert, key, ipf = DATA_DIR / "remote_cert.pem", DATA_DIR / "remote_key.pem", DATA_DIR / "remote_cert.ip"
    if cert.exists() and key.exists() and ipf.exists() and ipf.read_text(encoding="utf-8") == ip:
        return cert, key
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID
    k = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Infiniti")])
    now = datetime.datetime.now(datetime.timezone.utc)
    c = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(k.public_key())
         .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
         .not_valid_after(now + datetime.timedelta(days=3650))
         .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(ip)),
                                                     x509.DNSName("localhost")]), critical=False)
         .sign(k, hashes.SHA256()))
    key.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                    serialization.NoEncryption()))
    cert.write_bytes(c.public_bytes(serialization.Encoding.PEM))
    ipf.write_text(ip, encoding="utf-8")
    return cert, key


class RemoteServer:
    """on_hands(hands, aspect, jpeg) für Handpunkte, on_command(text) für Befehle; say(text) schickt ans Handy."""

    def __init__(self, token, on_hands, on_command, on_status):
        self.token, self.on_hands, self.on_command, self.on_status = token, on_hands, on_command, on_status
        self.loop, self.clients, self.thread = None, set(), None
        self.ip = local_ip()

    @property
    def url(self):
        return f"https://{self.ip}:{PORT}/?t={self.token}"

    def start(self):
        if self.thread:
            return
        self.thread = threading.Thread(target=self._run, name="Geräte-Server", daemon=True)
        self.thread.start()

    def _ok(self, request):
        return hmac.compare_digest(request.query.get("t", ""), self.token)

    def _run(self):
        from aiohttp import WSMsgType, web
        import ssl

        async def page(request):
            if not self._ok(request):
                return web.Response(status=403, text="Kein Zugang. Bitte den QR-Code in Infiniti scannen.")
            return web.FileResponse(WEB / "phone.html", headers={"Cache-Control": "no-store"})

        async def model(request):
            if not self._ok(request):
                return web.Response(status=403)
            return web.FileResponse(ASSETS / "hand_landmarker.task")

        async def static(request):
            name = request.match_info["name"]
            files = {"manifest.json": WEB / "manifest.json", "icon.png": ASSETS / "infiniti.png"}
            return web.FileResponse(files[name]) if name in files else web.Response(status=404)

        async def ws_handler(request):
            if not self._ok(request):
                return web.Response(status=403)
            ws = web.WebSocketResponse(max_msg_size=512 * 1024, heartbeat=20)
            await ws.prepare(request)
            self.clients.add(ws)
            self.on_status(f"Gerät verbunden ({request.remote})", "ok")
            try:
                async for msg in ws:
                    if msg.type != WSMsgType.TEXT:
                        continue
                    try:
                        data = json.loads(msg.data)
                        if data.get("type") == "hands":
                            hands = [{"lm": h["lm"][:21], "hand": h.get("hand", "Right")}
                                     for h in data.get("hands", [])[:2] if len(h.get("lm", [])) >= 21]
                            jpeg = base64.b64decode(data["jpeg"]) if data.get("jpeg") else None
                            self.on_hands(hands, float(data.get("aspect", 1.333)), jpeg)
                        elif data.get("type") == "cmd" and str(data.get("text", "")).strip():
                            self.on_command(str(data["text"])[:500])
                    except (ValueError, KeyError, TypeError) as e:
                        logging.warning("Ungültige Nachricht vom Gerät: %s", e)
            finally:
                self.clients.discard(ws)
                self.on_status("Gerät getrennt", "warn")
            return ws

        app = web.Application()
        app.add_routes([web.get("/", page), web.get("/model", model), web.get("/ws", ws_handler),
                        web.get("/{name}", static)])
        cert, key = ensure_cert(self.ip)
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(str(cert), str(key))
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        runner = web.AppRunner(app, access_log=None)
        self.loop.run_until_complete(runner.setup())
        try:
            self.loop.run_until_complete(web.TCPSite(runner, "0.0.0.0", PORT, ssl_context=ctx).start())
        except OSError as e:
            self.on_status(f"Geräte-Server konnte nicht starten: {e}", "err")
            return
        self.on_status(f"Geräte-Server bereit: {self.ip}:{PORT}", "ok")
        self.loop.run_forever()

    def say(self, text):
        """Antwort an alle verbundenen Geräte (die lesen sie vor)."""
        if self.loop and self.clients:
            msg = json.dumps({"type": "reply", "text": text})
            for ws in list(self.clients):
                asyncio.run_coroutine_threadsafe(ws.send_str(msg), self.loop)
