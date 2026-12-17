// `npm run ipad`: INFINITI für iPad und andere Geräte im selben WLAN.
//
// - HTTPS: Safari erlaubt die Kamera nur auf sicheren Seiten (localhost oder https). Das Zertifikat
//   ist selbst signiert; das iPad fragt deshalb einmal nach, ob es die Seite trotzdem öffnen soll.
// - QR-Code im Terminal: mit der iPad-Kamera scannen, schon ist die App offen.
// - Kopplung: Der QR-Code enthält einen geheimen Code. Mit ihm darf das iPad den Claude-Proxy auf
//   diesem Computer benutzen (über /claude auf derselben Adresse) und braucht keinen eigenen Schlüssel.
//   Geräte ohne den Code werden abgewiesen. Der Code bleibt zwischen zwei Starts gleich, damit das
//   iPad gekoppelt bleibt; zum Erneuern die Datei node_modules/.vite/infiniti-pair.txt löschen.
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import basicSsl from '@vitejs/plugin-basic-ssl';
import qrcode from 'qrcode-terminal';

const PROXY_PORT = Number(process.env.INFINITI_PROXY_PORT || 8787);
const apiError = (type, message) => JSON.stringify({ type: 'error', error: { type, message } });
// with HTTPS the preview server speaks HTTP/2: its pseudo-headers (:method, :path …) and the
// connection headers of HTTP/1.1 must not be passed on in either direction
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'http2-settings', 'host']);
const passable = (headers, drop = []) => {
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (!k.startsWith(':') && !HOP.has(k) && !drop.includes(k) && v !== undefined) out[k] = v;
  return out;
};

function pairingCode(cacheDir) {
  const file = join(cacheDir, 'infiniti-pair.txt');
  try {
    const code = readFileSync(file, 'utf8').trim();
    if (/^[\w-]{32,}$/.test(code)) return code;
  } catch {}
  const code = randomBytes(24).toString('base64url');
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, code, { mode: 0o600 });
  } catch {}
  return code;
}

function claudeBridge(code) {
  const want = Buffer.from(code);
  return (req, res) => {
    const got = Buffer.from(String(req.headers['x-infiniti-pair'] || ''));
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(apiError('permission_error', 'Dieses Gerät ist nicht mit dem Computer gekoppelt. Scanne den QR-Code aus „npm run ipad“ noch einmal.'));
    }
    // to the proxy this looks like the app on the computer itself (it only accepts local pages)
    const headers = { ...passable(req.headers, ['x-infiniti-pair', 'cookie', 'referer', 'origin']), host: `127.0.0.1:${PROXY_PORT}`, origin: 'http://localhost:4173' };
    const up = http.request({ host: '127.0.0.1', port: PROXY_PORT, method: req.method, path: req.url, headers }, (r) => {
      // CORS headers of the proxy name the computer's own address: the device asks on its own address, so they are not needed
      res.writeHead(r.statusCode || 502, passable(r.headers, ['access-control-allow-origin', 'access-control-expose-headers', 'vary']));
      r.pipe(res);
    });
    up.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(apiError('api_error', 'Der Claude-Proxy auf dem Computer läuft nicht. Starte ihn dort in einem zweiten Terminal mit „npm run proxy“.'));
    });
    // the app stopped the answer (or went away): stop asking Claude too
    res.on('close', () => !res.writableFinished && up.destroy());
    req.pipe(up);
  };
}

function printQr(urls, code) {
  // home WLANs are mostly 192.168.x; 172.x is often a virtual adapter (WSL, Hyper-V, Docker) the iPad cannot reach
  const lan = [/^https:\/\/192\.168\./, /^https:\/\/10\./, /^https:\/\/172\.(1[6-9]|2\d|3[01])\./].map((re) => urls.find((u) => re.test(u))).find(Boolean) || urls[0];
  if (!lan) {
    console.log('\n  Kein Netzwerk gefunden: Ist der Computer mit dem WLAN verbunden?\n');
    return;
  }
  const url = `${lan.replace(/\/?$/, '/')}#pair=${code}`;
  console.log('\n  iPad: Kamera-App öffnen und diesen Code scannen (iPad und Computer im selben WLAN):\n');
  qrcode.generate(url, { small: true }, (q) => console.log(q.replace(/^/gm, '    ')));
  console.log(`  Oder in Safari eingeben: ${lan}`);
  console.log('  Eingetippt ist Claude nicht gekoppelt. Dafür den Code scannen oder den vollständigen Link öffnen:');
  console.log(`    ${url}`);
  console.log('  Safari warnt vor dem Zertifikat: „Details einblenden“ → „diese Website besuchen“ → bestätigen.');
  console.log('  Claude auf dem iPad: hier in einem zweiten Terminal „npm run proxy“ starten (Anmeldung mit „ant auth login“).\n');
}

/** Plugins for `vite preview --mode ipad`. */
export function ipadServer() {
  let cacheDir = 'node_modules/.vite';
  return [
    basicSsl({ name: 'infiniti', ttlDays: 365 }),
    {
      name: 'infiniti-ipad',
      configResolved(c) {
        cacheDir = c.cacheDir;
      },
      configurePreviewServer(server) {
        const code = pairingCode(cacheDir);
        server.middlewares.use('/claude', claudeBridge(code));
        const print = server.printUrls.bind(server);
        server.printUrls = () => {
          print();
          printQr(server.resolvedUrls?.network || [], code);
        };
      },
    },
  ];
}
