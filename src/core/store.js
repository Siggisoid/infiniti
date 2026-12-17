// Persistent storage: localStorage for small things, IndexedDB for blobs.
import { Emitter } from './util.js';

const P = 'inf2.';
const mem = new Map();

export const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(P + k);
      return v == null ? (mem.has(k) ? mem.get(k) : d) : JSON.parse(v);
    } catch {
      return mem.has(k) ? mem.get(k) : d;
    }
  },
  set(k, v) {
    mem.set(k, v);
    try {
      localStorage.setItem(P + k, JSON.stringify(v));
    } catch {
      /* storage full or unavailable: keep in memory */
    }
  },
  del(k) {
    mem.delete(k);
    try {
      localStorage.removeItem(P + k);
    } catch {}
  },
  keys() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(P)) out.push(k.slice(P.length));
      }
    } catch {}
    return out;
  },
};

export const DEFAULTS = {
  // hand control
  hand: 'right', // right | left | auto
  reach: 1.35, // cursor gain
  smoothing: 0.55, // 0..1
  pinchSens: 0.5, // 0..1
  magnet: 0.6, // 0..1 magnetic selection strength
  mirror: true,
  showSkeleton: true, // the 21 hand points
  gestureHints: true,
  handControl: true,
  // camera
  cameraOn: true,
  cameraId: '',
  dim: 0.22,
  // voice
  listen: true,
  wakeWord: true,
  clap: true,
  clapSens: 0.55,
  speak: true,
  voice: 'glassy',
  rate: 1,
  volume: 0.9,
  sysVoice: '',
  // claude
  provider: 'auto', // auto | claude | api
  apiKey: '',
  claudeVia: 'key', // key | proxy
  proxyUrl: 'http://localhost:8787',
  pairToken: '', // from the QR code of `npm run ipad`: lets this device use the computer's proxy
  model: 'claude-opus-5-5',
  aiMode: 'fast', // fast | smart
  // look
  accent: '#f2f2f7',
  camLook: 'mono', // color | muted | mono: how the camera picture behind the app looks
  iconStyle: 'mono', // mono (graphite) | color: the app symbols
  lookV: 3,
  reduceMotion: false,
  sounds: true,
  // customization
  modsEnabled: true,
  // onboarding
  tutorialDone: false,
  welcomed: false,
  hintsDone: false,
};

class Settings extends Emitter {
  constructor() {
    super();
    const saved = store.get('settings', {}) || {};
    this.v = { ...DEFAULTS, ...saved };
    // INFINITI 2.1 went from blue to graphite: move the old default accent along, keep a color someone picked
    if ((saved.lookV || 1) < 2 && Object.keys(saved).length) {
      if (saved.accent === '#0a84ff') this.v.accent = DEFAULTS.accent;
      this.v.lookV = 2;
    }
    // 2.2 shows the 21 hand points again
    if ((saved.lookV || 1) < 3 && Object.keys(saved).length) {
      this.v.showSkeleton = true;
      this.v.lookV = 3;
      store.set('settings', this.v);
    }
  }
  get(k) {
    return this.v[k];
  }
  set(k, val) {
    if (this.v[k] === val) return;
    this.v[k] = val;
    store.set('settings', this.v);
    this.emit('change', k, val);
    this.emit('change:' + k, val);
  }
  patch(obj) {
    for (const [k, v] of Object.entries(obj)) this.set(k, v);
  }
  reset() {
    this.v = { ...DEFAULTS };
    store.set('settings', this.v);
    for (const k of Object.keys(DEFAULTS)) this.emit('change:' + k, this.v[k]);
    this.emit('change', '*');
  }
}

export const settings = new Settings();

// ---------- IndexedDB (photos, drawings) ----------
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open('infiniti2', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch {
      res(null);
    }
  });
  return dbp;
}

const memPhotos = new Map();

export const photos = {
  async all() {
    const d = await db();
    if (!d) return [...memPhotos.values()].sort((a, b) => b.t - a.t);
    return new Promise((res) => {
      try {
        const q = d.transaction('photos').objectStore('photos').getAll();
        q.onsuccess = () => res((q.result || []).sort((a, b) => b.t - a.t));
        q.onerror = () => res([]);
      } catch {
        res([]);
      }
    });
  },
  async put(p) {
    const d = await db();
    if (!d) {
      memPhotos.set(p.id, p);
      return;
    }
    return new Promise((res) => {
      try {
        const tx = d.transaction('photos', 'readwrite');
        tx.objectStore('photos').put(p);
        tx.oncomplete = () => res();
        tx.onerror = () => {
          memPhotos.set(p.id, p);
          res();
        };
      } catch {
        memPhotos.set(p.id, p);
        res();
      }
    });
  },
  async del(id) {
    memPhotos.delete(id);
    const d = await db();
    if (!d) return;
    return new Promise((res) => {
      try {
        const tx = d.transaction('photos', 'readwrite');
        tx.objectStore('photos').delete(id);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      } catch {
        res();
      }
    });
  },
};

// ---------- key/value blobs in IndexedDB (drawings and other larger data) ----------
const memKv = new Map();

export const kv = {
  async get(key, d = null) {
    const x = await db();
    if (!x) return memKv.has(key) ? memKv.get(key) : d;
    return new Promise((res) => {
      try {
        const q = x.transaction('kv').objectStore('kv').get(key);
        q.onsuccess = () => res(q.result === undefined ? (memKv.has(key) ? memKv.get(key) : d) : q.result);
        q.onerror = () => res(d);
      } catch {
        res(d);
      }
    });
  },
  async set(key, val) {
    memKv.set(key, val);
    const x = await db();
    if (!x) return;
    return new Promise((res) => {
      try {
        const tx = x.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(val, key);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      } catch {
        res();
      }
    });
  },
  async del(key) {
    memKv.delete(key);
    const x = await db();
    if (!x) return;
    return new Promise((res) => {
      try {
        const tx = x.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(key);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      } catch {
        res();
      }
    });
  },
};

/** Delete everything INFINITI stored in this browser. */
export async function wipeAll() {
  for (const k of store.keys()) store.del(k);
  mem.clear();
  memPhotos.clear();
  memKv.clear();
  const x = await db();
  if (!x) return;
  await new Promise((res) => {
    try {
      const tx = x.transaction(['photos', 'kv'], 'readwrite');
      tx.objectStore('photos').clear();
      tx.objectStore('kv').clear();
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    } catch {
      res();
    }
  });
}
