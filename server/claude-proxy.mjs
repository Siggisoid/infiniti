#!/usr/bin/env node
// Lokaler Claude-Proxy für INFINITI.
//
// Die App im Browser schickt ihre Anfragen an diesen kleinen Server statt direkt an die Claude API.
// Der Server meldet sich selbst bei Claude an und leitet die Anfragen weiter, so dass der
// Browser nie einen Schlüssel sieht.
//
// Anmeldung (die erste gefundene gilt):
//   1. ANTHROPIC_API_KEY oder ANTHROPIC_AUTH_TOKEN in der Umgebung
//   2. die Anmeldung von "ant auth login" (Profil der Claude Console)
//
// Start:   npm run proxy
// Optional: INFINITI_PROXY_PORT (Standard 8787), INFINITI_PROXY_HOST (Standard 127.0.0.1),
//           INFINITI_ORIGINS (weitere erlaubte Adressen der App, durch Komma getrennt)
import http from 'node:http';
import { Readable } from 'node:stream';
import Anthropic, { APIError, APIConnectionError, CredentialsError } from '@anthropic-ai/sdk';

const PORT = Number(process.env.INFINITI_PROXY_PORT || 8787);
const HOST = process.env.INFINITI_PROXY_HOST || '127.0.0.1';
const LOCAL_ONLY = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
const MAX_BODY = 32 * 1024 * 1024;
const ORIGINS = new Set([
  'http://localhost:4173', 'http://127.0.0.1:4173',
  'http://localhost:5173', 'http://127.0.0.1:5173',
  ...(process.env.INFINITI_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
]);
// headers the API sends that the app may read (retry hints, request id)
const PASS_HEADERS = ['request-id', 'retry-after', 'retry-after-ms', 'x-should-retry'];

// Retries are left to the app, so a failing request is not retried twice.
const client = new Anthropic({ maxRetries: 0 });

const ROUTES = {
  '/v1/messages': (body, opts) => client.beta.messages.create(body, opts),
  '/v1/messages/count_tokens': (body, opts) => client.beta.messages.countTokens(body, opts),
};

function sendJSON(res, status, data, extra = {}) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(data));
}
const apiError = (type, message) => ({ type: 'error', error: { type, message } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function forward(req, res, route) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
  } catch (e) {
    return sendJSON(res, e.status || 400, apiError('invalid_request_error', e.status === 413 ? 'Die Anfrage ist zu groß.' : 'Die Anfrage ist kein gültiges JSON.'));
  }

  const headers = {};
  const beta = req.headers['anthropic-beta'];
  if (beta) headers['anthropic-beta'] = String(beta);

  // stop the request to Claude when the app goes away (window closed, "Stopp" pressed)
  const ac = new AbortController();
  res.on('close', () => !res.writableFinished && ac.abort());

  try {
    const up = await route(body, { headers, signal: ac.signal }).asResponse();
    const out = { 'Content-Type': up.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' };
    for (const k of PASS_HEADERS) if (up.headers.get(k)) out[k] = up.headers.get(k);
    res.writeHead(up.status, out);
    if (!up.body) return res.end();
    Readable.fromWeb(up.body)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch (e) {
    if (ac.signal.aborted) return res.destroy();
    if (e instanceof APIError && e.status) {
      const extra = {};
      for (const k of PASS_HEADERS) {
        const v = e.headers?.get?.(k);
        if (v) extra[k] = v;
      }
      return sendJSON(res, e.status, e.error && typeof e.error === 'object' ? e.error : apiError('api_error', e.message), extra);
    }
    if (e instanceof CredentialsError || /credential|api key|authentication/i.test(String(e?.message))) {
      return sendJSON(res, 401, apiError('authentication_error', 'Der Proxy ist nicht bei Claude angemeldet. Starte ihn mit ANTHROPIC_API_KEY oder melde dich vorher mit „ant auth login“ an.'));
    }
    if (e instanceof APIConnectionError) {
      return sendJSON(res, 502, apiError('api_error', 'Der Proxy erreicht die Claude API nicht. Ist der Computer online?'));
    }
    console.error('[proxy]', e);
    return sendJSON(res, 500, apiError('api_error', 'Interner Fehler im Proxy: ' + (e?.message || e)));
  }
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin;
  // only pages of INFINITI may use the proxy (protects against other websites in the same browser)
  if (origin && !ORIGINS.has(origin)) {
    return sendJSON(res, 403, apiError('permission_error', `Diese Adresse darf den Proxy nicht nutzen: ${origin}. Erlaube sie mit INFINITI_ORIGINS=${origin}`));
  }
  // and only under its own name (protects against DNS rebinding)
  if (LOCAL_ONLY && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) {
    return sendJSON(res, 403, apiError('permission_error', 'Unerwarteter Host.'));
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', PASS_HEADERS.join(', '));
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    const pre = {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'content-type',
      'Access-Control-Max-Age': '600',
    };
    if (req.headers['access-control-request-private-network']) pre['Access-Control-Allow-Private-Network'] = 'true';
    res.writeHead(204, pre);
    return res.end();
  }

  const path = new URL(req.url || '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'GET' && (path === '/' || path === '/health')) {
    return sendJSON(res, 200, { ok: true, name: 'infiniti-claude-proxy' });
  }
  const route = ROUTES[path];
  if (!route) return sendJSON(res, 404, apiError('not_found_error', 'Unbekannter Pfad: ' + path));
  if (req.method !== 'POST') return sendJSON(res, 405, apiError('invalid_request_error', 'Nur POST ist erlaubt.'));
  forward(req, res, route);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} ist schon belegt. Läuft der Proxy schon? Sonst: INFINITI_PROXY_PORT=8788 npm run proxy\n`);
  else console.error('[proxy]', e);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  const shown = HOST.includes(':') ? `[${HOST}]` : HOST;
  console.log(`\n  INFINITI Claude-Proxy läuft auf http://${shown === '127.0.0.1' ? 'localhost' : shown}:${PORT}`);
  console.log(`  Erlaubte Adressen der App: ${[...ORIGINS].join(', ')}`);
  // check the sign-in once, so problems show up here and not only in the app
  try {
    await client.models.list({ limit: 1 });
    console.log('  Anmeldung bei Claude: OK\n');
  } catch (e) {
    const why = e instanceof APIError && e.status === 401 ? 'Schlüssel oder Anmeldung ungültig'
      : e instanceof APIConnectionError ? 'Claude API nicht erreichbar'
        : 'keine Anmeldung gefunden';
    console.log(`  Anmeldung bei Claude: FEHLT (${why}).`);
    console.log('  Melde dich mit „ant auth login“ an oder starte mit ANTHROPIC_API_KEY=… npm run proxy\n');
  }
});

const stop = () => {
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
