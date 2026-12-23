// INFINITI service worker: after the first visit the app also starts without internet.
// The build writes the list of files into PRECACHE (see vite.config.js).
const PRECACHE = /*__PRECACHE__*/ null;
const PREFIX = 'infiniti-';
const CACHE = PREFIX + (PRECACHE ? PRECACHE.version : 'dev');
const INDEX = new URL('./', self.location).href;
// large files that never change between builds of the same version (wasm, hand model, hashed assets)
const IMMUTABLE = /\/assets\/|\.(wasm|task)$/;
// Servers may answer with "Vary: Origin" (vite preview does). Module scripts and stylesheets are requested
// with an Origin header, the precache without one, so a Vary-aware lookup would miss every saved file offline.
// The files are static and content-hashed, so the Vary header can be ignored safely.
const MATCH = { ignoreVary: true };

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (!PRECACHE) return;
    const cache = await caches.open(CACHE);
    const urls = [INDEX, ...PRECACHE.files.filter((f) => f !== 'index.html').map((f) => new URL(f, self.location).href)];
    // one failing file does not stop the installation; it is fetched again when it is needed
    await Promise.all(urls.map((u) => cache.add(new Request(u, { cache: IMMUTABLE.test(u) ? 'default' : 'no-cache' })).catch(() => {})));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' && req.method !== 'HEAD') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Claude API, CDN fallbacks: always the network
  if (url.pathname.startsWith(new URL('app/', self.location).pathname)) return; // the new Infiniti (public/app)
  if (req.method === 'HEAD') return void event.respondWith(head(req));
  if (req.headers.has('range')) return;
  if (req.mode === 'navigate') event.respondWith(page(req));
  else event.respondWith(asset(req));
});

/** Pages: the newest version from the network, the saved one when offline. */
async function page(req) {
  try {
    const res = await withTimeout(fetch(req), 4000);
    if (res.ok) {
      const cache = await caches.open(CACHE);
      cache.put(INDEX, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const hit = (await caches.match(INDEX, { ...MATCH, ignoreSearch: true })) || (await caches.match(req, { ...MATCH, ignoreSearch: true }));
    return hit || new Response('<!doctype html><meta charset="utf-8"><title>INFINITI</title><body style="background:#000;color:#fff;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0">INFINITI ist offline und wurde noch nie geladen.</body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

/** "Is this file there?" probes: answered from the cache when it holds the file, so they work offline too. */
async function head(req) {
  const hit = await caches.match(req, { ...MATCH, ignoreMethod: true });
  if (hit) return new Response(null, { status: hit.status, statusText: hit.statusText, headers: hit.headers });
  return fetch(req);
}

/** Files: from the cache when saved, otherwise from the network (and saved for next time). */
async function asset(req) {
  const hit = await caches.match(req, MATCH);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') {
    const cache = await caches.open(CACHE);
    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => {
      clearTimeout(t);
      resolve(v);
    }, (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}
