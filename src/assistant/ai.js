// Claude connection: the viewer's own Claude account inside claude.ai (sample capability),
// or an API key in the stand-alone web app. Claude controls the app through tools.
import { Emitter } from '../core/util.js';
import { settings } from '../core/store.js';
import { status } from '../core/status.js';
import { inClaude, cap } from '../core/platform.js';

const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);
export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
];

/** Friendly German message for any failure. */
function errorText(e) {
  const code = e?.code;
  if (code === 'not_granted' || code === 'sampling_disabled' || code === 'not_declared' || code === 'capability_disabled') return 'Claude ist für diese Ansicht nicht freigegeben.';
  if (code === 'rate_limited') return e?.reason === 'usage_limit' ? 'Dein Claude-Nutzungslimit ist erreicht. Versuch es später noch einmal.' : 'Gerade zu viele Anfragen. Versuch es gleich noch einmal.';
  if (code === 'session_expired') return 'Bitte melde dich bei Claude neu an.';
  if (code === 'refused') return 'Dabei kann ich leider nicht helfen.';
  const name = e?.constructor?.name || e?.name || '';
  const st = e?.status;
  if (name === 'AuthenticationError' || st === 401) return 'Der API-Schlüssel wurde nicht akzeptiert. Prüfe ihn in den Einstellungen.';
  if (name === 'PermissionDeniedError' || st === 403) return 'Dieser API-Schlüssel hat keinen Zugriff auf das Modell.';
  if (name === 'RateLimitError' || st === 429) return 'Zu viele Anfragen an die Claude API. Warte kurz.';
  if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError' || name === 'TypeError') return 'Keine Verbindung zur Claude API.';
  if (st === 529 || name === 'OverloadedError') return 'Claude ist gerade ausgelastet. Versuch es gleich noch einmal.';
  if (st === 400) return 'Die Anfrage wurde abgelehnt (' + String(e?.message || '').slice(0, 120) + ').';
  return 'Das hat nicht geklappt. Versuch es noch einmal.';
}

class AI extends Emitter {
  constructor() {
    super();
    this.tools = [];
    this.turns = []; // [{role, content: string}] for the claude.ai provider
    this.apiHistory = []; // append-only content blocks for the API provider
    this.lastT = 0;
    this.sample = null;
    this.sampleTools = false;
    this.client = null;
    this.clientKey = '';
  }

  /** tools: [{name, description, input_schema, validate(input) -> string|null, execute(input)}] */
  setTools(tools) {
    this.tools = tools;
  }
  setContext(fn) {
    this.contextFn = fn;
  }

  async init() {
    if (inClaude()) {
      status.set('claude', 'checking');
      this.sample = await cap('sample');
      if (this.sample) {
        try {
          const lim = await this.sample.limits();
          this.sampleTools = !!lim?.tools;
        } catch {
          this.sampleTools = false;
        }
      }
    }
    this._status();
    for (const k of ['apiKey', 'claudeVia', 'proxyUrl', 'pairToken']) {
      settings.on('change:' + k, () => {
        this.client = null;
        this.apiHistory = [];
        this._status();
      });
    }
    settings.on('change:model', () => (this.apiHistory = []));
  }

  _status() {
    status.set('claude', this.provider() || 'none');
  }

  /** 'claude' (claude.ai account), 'api' (own key) or null */
  provider() {
    if (this.sample && !this.sampleDenied) return 'claude';
    if (this.viaProxy) return 'api';
    if ((settings.get('apiKey') || '').trim().length > 20) return 'api';
    return null;
  }

  /** True when requests go through the local proxy (the key stays on the computer). */
  get viaProxy() {
    return settings.get('claudeVia') === 'proxy' && /^https?:\/\/\S+$/i.test((settings.get('proxyUrl') || '').trim());
  }

  get connected() {
    return !!this.provider();
  }

  reset() {
    this.turns = [];
    this.apiHistory = [];
  }

  _rules() {
    const ctx = this.contextFn?.() || '';
    return [
      'Du bist INFINITI, der Sprachassistent einer Kamera-App, die mit Handgesten und Stimme gesteuert wird (auf iPad und im Browser).',
      'Antworte immer auf Deutsch, kurz und natürlich gesprochen: meist ein bis drei Sätze. Keine Aufzählungszeichen, kein Markdown, keine Emojis – deine Antworten werden vorgelesen.',
      'Nutze die Werkzeuge, wenn der Nutzer etwas in der App tun möchte (Apps öffnen oder schließen, Notizen, Timer, Fotos, 3D-Objekte, Einstellungen, Tutorial).',
      'Möchte der Nutzer die App selbst verändern (Aussehen, neue Funktionen, neue Apps), nutze customize_app mit einer genauen Beschreibung des Wunsches.',
      'Bestätige ausgeführte Aktionen knapp. Erfinde keine Funktionen, die es nicht gibt. Nenne deinen eigenen Namen nicht.',
      ctx ? 'Aktueller Zustand der App:\n' + ctx : '',
    ].filter(Boolean).join('\n');
  }

  /**
   * Ask Claude. opts: { onText(textSoFar), signal }
   * Resolves { text } – never rejects (errors become a spoken message with error: true).
   */
  async ask(text, opts = {}) {
    const p = this.provider();
    if (!p) return { text: '', error: true, offline: true };
    // forget the conversation after a long pause
    if (Date.now() - this.lastT > 6 * 60 * 1000) this.reset();
    this.lastT = Date.now();
    try {
      if (p === 'claude') return await this._askSample(text, opts);
      return await this._askApi(text, opts);
    } catch (e) {
      if (e?.code === 'cancelled' || e?.name === 'AbortError' || e?.constructor?.name === 'APIUserAbortError') return { text: '', cancelled: true };
      console.warn('[ai]', e);
      if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(e?.code)) {
        this.sampleDenied = true;
        this._status();
      }
      return { text: this.errorText(e), error: true, partial: e?.text || '' };
    }
  }

  // ---------- claude.ai: the viewer's account ----------
  async _askSample(text, { onText, signal }) {
    const fast = settings.get('aiMode') !== 'smart';
    const input = [{ role: 'user', content: this._rules() }];
    for (const t of this.turns.slice(-10)) input.push(t);
    input.push({ role: 'user', content: text });
    const tools = this.sampleTools
      ? this.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.input_schema,
          execute: async (inp) => {
            const err = t.validate?.(inp);
            if (err) throw new Error(err);
            const r = await t.execute(inp || {});
            return typeof r === 'string' ? r : JSON.stringify(r ?? { ok: true }).slice(0, 4000);
          },
        }))
      : undefined;
    const res = await this.sample(input, {
      onText: ({ text: t }) => onText?.(t),
      signal,
      tools,
      modelTier: fast ? 'quick' : 'default',
      cache: false,
    });
    const reply = String(res?.text || '').trim();
    this.turns.push({ role: 'user', content: text }, { role: 'assistant', content: reply || '…' });
    return { text: reply, truncated: !!res?.truncated };
  }

  // ---------- stand-alone: Claude API with the user's key ----------
  async _client() {
    const proxy = this.viaProxy ? (settings.get('proxyUrl') || '').trim().replace(/\/+$/, '') : '';
    const key = (settings.get('apiKey') || '').trim();
    // the pairing code of `npm run ipad` only ever goes to the computer the page came from
    const pair = proxy && this.pairedProxy ? settings.get('pairToken') : '';
    const sig = proxy ? 'proxy:' + proxy + ':' + pair : 'key:' + key;
    if (this.client && this.clientKey === sig) return this.client;
    const mod = await import('@anthropic-ai/sdk');
    const Anthropic = mod.default || mod.Anthropic;
    // through the proxy the real key is added on the computer; the browser only holds a placeholder
    this.client = proxy
      ? new Anthropic({ apiKey: 'via-local-proxy', baseURL: proxy, dangerouslyAllowBrowser: true, maxRetries: 1, defaultHeaders: pair ? { 'x-infiniti-pair': pair } : undefined })
      : new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
    this.clientKey = sig;
    return this.client;
  }

  /** The proxy is reached through the computer this page came from (paired with `npm run ipad`). */
  get pairedProxy() {
    if (!this.viaProxy || !settings.get('pairToken')) return false;
    try {
      return new URL(settings.get('proxyUrl').trim()).origin === location.origin;
    } catch {
      return false;
    }
  }

  /** German error text, with a hint when the local proxy is not running. */
  errorText(e) {
    const name = e?.constructor?.name || e?.name || '';
    if (this.viaProxy && (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError' || name === 'TypeError')) {
      return this.pairedProxy
        ? 'Der Computer antwortet nicht. Läuft dort noch „npm run ipad“?'
        : 'Der lokale Claude-Proxy antwortet nicht. Starte ihn im Projektordner mit „npm run proxy“.';
    }
    if (this.viaProxy) {
      const st = e?.status;
      // the proxy explains its own problems (not running, not paired, address not allowed) in German
      const own = e?.error?.error?.message;
      if (st === 401) return 'Der Proxy ist nicht bei Claude angemeldet. Melde dich auf dem Computer mit „ant auth login“ an und starte „npm run proxy“ neu.';
      if ((st === 403 || st === 502) && own) return own;
    }
    return errorText(e);
  }

  _params(extra = {}) {
    const model = settings.get('model') || 'claude-opus-5-5';
    const p = {
      model,
      max_tokens: 4096,
      system: this._rules(),
      output_config: { effort: settings.get('aiMode') === 'smart' ? 'medium' : 'low' },
      ...extra,
    };
    if (FALLBACK_MODELS.has(model)) {
      p.betas = ['server-side-fallback-2026-07-01'];
      p.fallbacks = 'default';
    }
    return p;
  }

  async _askApi(text, { onText, signal }) {
    const client = await this._client();
    if (this.apiHistory.length > 40) this.apiHistory = [];
    const mark = this.apiHistory.length;
    this.apiHistory.push({ role: 'user', content: text });
    const tools = this.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, eager_input_streaming: true }));
    let said = '';
    try {
      for (let round = 0; round < 6; round++) {
        const prefix = said ? said + '\n\n' : '';
        const stream = client.beta.messages.stream({ ...this._params(), messages: this.apiHistory, tools }, { signal });
        stream.on('text', (_d, snap) => onText?.(prefix + snap));
        const msg = await stream.finalMessage();
        this.apiHistory.push({ role: 'assistant', content: msg.content });
        const roundText = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
        if (roundText) said = prefix + roundText;
        if (msg.stop_reason === 'refusal') {
          return { text: said || 'Dabei kann ich leider nicht helfen.' };
        }
        if (msg.stop_reason !== 'tool_use') break;
        const results = [];
        for (const b of msg.content) {
          if (b.type !== 'tool_use') continue;
          const t = this.tools.find((x) => x.name === b.name);
          let content, isErr = false;
          if (!t) {
            content = 'Unbekanntes Werkzeug.';
            isErr = true;
          } else {
            const err = t.validate?.(b.input);
            if (err) {
              content = 'INVALID_INPUT: ' + err;
              isErr = true;
            } else {
              try {
                const r = await t.execute(b.input || {});
                content = typeof r === 'string' ? r : JSON.stringify(r ?? { ok: true }).slice(0, 4000);
              } catch (e) {
                content = 'Fehler: ' + (e?.message || e);
                isErr = true;
              }
            }
          }
          results.push({ type: 'tool_result', tool_use_id: b.id, content, ...(isErr ? { is_error: true } : {}) });
        }
        this.apiHistory.push({ role: 'user', content: results });
      }
      return { text: said };
    } catch (e) {
      // keep the history consistent: drop the unanswered turn
      this.apiHistory.length = mark;
      throw e;
    }
  }

  /** Quick check that the connection works. Resolves { ok, text }. */
  async test() {
    const p = this.provider();
    if (!p) return { ok: false, text: 'Noch nicht verbunden.' };
    try {
      if (p === 'claude') {
        const r = await this.sample('Antworte nur mit dem Wort: Verbunden', { modelTier: 'quick', cache: false });
        return { ok: true, text: 'Verbunden über dein Claude-Konto. ' + String(r.text || '').slice(0, 60) };
      }
      const client = await this._client();
      const msg = await client.beta.messages.create({ ...this._params({ max_tokens: 1024, system: undefined, output_config: { effort: 'low' } }), messages: [{ role: 'user', content: 'Antworte nur mit dem Wort: Verbunden' }] });
      const t = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      return { ok: true, text: 'Verbunden (' + msg.model + '). ' + t.slice(0, 40) };
    } catch (e) {
      return { ok: false, text: this.errorText(e) };
    }
  }

  /**
   * Ask for structured data (used by "Anpassen" to create app modifications).
   * Resolves the parsed object or throws an Error with a German message.
   */
  async json(prompt, schema, { signal, onText } = {}) {
    const p = this.provider();
    if (!p) throw new Error('Verbinde zuerst Claude in den Einstellungen.');
    try {
      if (p === 'claude') {
        return await this.sample.json(prompt, { modelTier: 'default', cache: false, signal, onText: onText ? ({ text }) => onText(text) : undefined });
      }
      const client = await this._client();
      const stream = client.beta.messages.stream(
        {
          ...this._params({ max_tokens: 16000, system: undefined, output_config: { effort: 'medium', format: { type: 'json_schema', schema } } }),
          messages: [{ role: 'user', content: prompt }],
        },
        { signal },
      );
      if (onText) stream.on('text', (_d, snap) => onText(snap));
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw { code: 'refused' };
      if (msg.stop_reason === 'max_tokens') throw friendly('Die Antwort war zu lang. Beschreibe eine kleinere Änderung.');
      const txt = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      return JSON.parse(txt);
    } catch (e) {
      if (e?._friendly) throw e;
      if (e?.code === 'cancelled' || e?.constructor?.name === 'APIUserAbortError') throw friendly('Abgebrochen.');
      if (e?.code === 'invalid_json' || e instanceof SyntaxError) throw friendly('Claude hat keine gültige Antwort geliefert. Versuch es noch einmal.');
      throw friendly(this.errorText(e));
    }
  }
}

function friendly(msg) {
  const e = new Error(msg);
  e._friendly = true;
  return e;
}

export const ai = new AI();
export { errorText };
