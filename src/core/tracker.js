// Loads MediaPipe HandLandmarker (local files first, CDN fallback) and runs it on the camera: in a
// worker where the browser allows it (smooth page), else on the page itself.
import { Emitter } from './util.js';
import { duo } from './duo.js';
import { camera } from './camera.js';
import { GestureEngine } from './gestures.js';
import { settings } from './store.js';

const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const CDN_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';

async function fetchWithProgress(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !total) {
    const b = new Uint8Array(await r.arrayBuffer());
    onProgress?.(1);
    return b;
  }
  const reader = r.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

class Tracker extends Emitter {
  constructor() {
    super();
    this.engine = new GestureEngine();
    this.landmarker = null;
    this.loading = null;
    this.running = false;
    this.status = 'idle'; // idle | loading | ready | running | error
    this.progress = 0;
    this.lastVideoTime = -1;
    this.avgMs = 0;
    this.skip = 0;
    this.lost = 0; // worker frames that never came back, in a row
    this.bitmapFails = 0;
    this._syncOpts();
    settings.on('change', () => this._syncOpts());
    addEventListener('resize', () => this._view());
  }

  _syncOpts() {
    this.engine.setOptions({
      hand: settings.get('hand'),
      reach: settings.get('reach'),
      smoothing: settings.get('smoothing'),
      pinchSens: settings.get('pinchSens'),
      mirror: settings.get('mirror'),
    });
  }

  _view() {
    const v = camera.video;
    this.engine.setView({ vw: v?.videoWidth || 640, vh: v?.videoHeight || 480, sw: innerWidth, sh: innerHeight });
  }

  _setStatus(s) {
    this.status = s;
    this.emit('status', s, this.progress);
  }

  /** Where the MediaPipe WASM files come from: shipped with the app, or the CDN. */
  async _wasmBase() {
    const local = new URL('./mediapipe', document.baseURI).href;
    try {
      const head = await fetch(local + '/vision_wasm_internal.js', { method: 'HEAD' });
      if (head.ok) return local;
    } catch {
      // no network at all: the CDN is out of reach as well, the local copy is the only chance
      if (!navigator.onLine) return local;
    }
    return CDN_WASM;
  }

  async _fetchModel() {
    const onProgress = (p) => {
      this.progress = p;
      this.emit('status', 'loading', p);
    };
    try {
      return await fetchWithProgress(new URL('./models/hand_landmarker.task', document.baseURI).href, onProgress);
    } catch {
      return await fetchWithProgress(CDN_MODEL, onProgress);
    }
  }

  _options() {
    return {
      runningMode: 'VIDEO',
      numHands: 2,
      // MediaPipe's defaults: higher values lose the hand in dim rooms
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    };
  }

  static get workerSupported() {
    return typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function';
  }

  /** Loads the hand model: in a worker where possible (keeps the page smooth), else on the page. */
  async load() {
    if (this.landmarker || this.worker) return true;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.progress = 0;
      this._setStatus('loading');
      const [model, base] = await Promise.all([this._fetchModel(), this._wasmBase()]);
      let ok = false;
      if (Tracker.workerSupported) {
        try {
          await this._startWorker(model, base);
          ok = true;
        } catch (e) {
          console.warn('[hands] Worker nicht verfügbar, erkenne auf der Seite', e);
        }
      }
      if (!ok) await this._loadOnPage(model, base);
      this._setStatus('ready');
      return true;
    })().catch((e) => {
      console.error('[hands] load failed', e);
      this.loading = null;
      this._setStatus('error');
      throw e;
    });
    return this.loading;
  }

  async _startWorker(model, base) {
    const w = new Worker(new URL('./hands.worker.js', import.meta.url), { type: 'module', name: 'hands' });
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Zeitüberschreitung beim Laden')), 60000);
        w.onmessage = (e) => {
          const m = e.data;
          if (m?.type === 'ready') {
            clearTimeout(timer);
            this.delegate = m.delegate;
            resolve();
          } else if (m?.type === 'error') {
            clearTimeout(timer);
            reject(new Error(m.message));
          }
        };
        w.onerror = (e) => {
          clearTimeout(timer);
          e.preventDefault?.();
          reject(new Error(e.message || 'Worker konnte nicht starten'));
        };
        const copy = model.slice().buffer; // the page keeps its copy for a fallback
        w.postMessage(
          { type: 'init', loaderUrl: base + '/vision_wasm_internal.js', wasmUrl: base + '/vision_wasm_internal.wasm', model: copy, opts: this._options() },
          [copy],
        );
      });
    } catch (e) {
      w.terminate();
      throw e;
    }
    w.onmessage = (e) => this._onWorker(e.data);
    w.onerror = (e) => console.error('[hands] worker', e.message || e);
    this.worker = w;
    this.mode = 'worker';
  }

  async _loadOnPage(model, base) {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(base);
    this._fileset = fileset;
    this._HL = HandLandmarker;
    const opts = (this._opts = (delegate, numHands) => ({ ...this._options(), numHands, baseOptions: { modelAssetBuffer: model, delegate } }));
    const make = (this._make = (del) => duo((d, n) => HandLandmarker.createFromOptions(fileset, opts(d, n)), del));
    try {
      this.landmarker = await make('GPU');
      this.delegate = 'GPU';
    } catch (e) {
      console.warn('[hands] GPU nicht verfügbar, nutze CPU', e);
      this.landmarker = await make('CPU');
      this.delegate = 'CPU';
    }
    this.mode = 'page';
  }

  /** The worker cannot get frames (or stopped answering): carry on with the model on the page. */
  async _workerToPage(reason) {
    if (this.mode !== 'worker' || this.switching) return;
    this.switching = true;
    console.warn('[hands] Worker liefert keine Ergebnisse, erkenne auf der Seite:', reason);
    try {
      this.worker.terminate();
    } catch {}
    this.worker = null;
    this.inflight = false;
    try {
      const [model, base] = await Promise.all([this._fetchModel(), this._wasmBase()]);
      await this._loadOnPage(model, base);
    } catch (e) {
      console.error('[hands] Erkennung auf der Seite fehlgeschlagen', e);
      this._setStatus('error');
    }
    this.switching = false;
  }

  _onWorker(m) {
    if (m?.type !== 'result') return;
    this.lastResultAt = performance.now();
    this.bitmapFails = 0;
    this.lost = 0;
    this.inflight = false;
    this.avgMs = this.avgMs * 0.9 + m.ms * 0.1;
    if (m.res && this.running) this.engine.process(m.res, m.t);
  }

  async start() {
    if (this.running) return true;
    if (!camera.active) return false;
    try {
      await this.load();
    } catch {
      return false;
    }
    if (!camera.active) return false;
    this._view();
    this.running = true;
    this.inflight = false;
    this.gen = (this.gen || 0) + 1;
    this._setStatus('running');
    this._loop(this.gen);
    return true;
  }

  async _toCPU() {
    this.rebuilding = true;
    try {
      const old = this.landmarker;
      this.landmarker = await this._make('CPU');
      this.delegate = 'CPU';
      this.fails = 0;
      try {
        old?.close?.();
      } catch {}
      console.warn('[hands] auf CPU umgestellt');
    } catch (e) {
      console.error('[hands] CPU-Neustart fehlgeschlagen', e);
    } finally {
      this.rebuilding = false;
    }
  }

  stop() {
    this.running = false;
    this.inflight = false;
    this.lost = 0;
    this.engine.clear();
    if (this.status === 'running') this._setStatus('ready');
  }

  _loop = (gen) => {
    // a stop() followed by start() must not leave two loops running
    if (!this.running || gen !== this.gen) return;
    const v = camera.video;
    if (!camera.active || !v) {
      this.stop();
      return;
    }
    // worker: one frame at a time; a frame that got lost is given up after a second,
    // and a worker that keeps losing them (crashed, out of memory) is replaced by the page
    if (this.inflight && performance.now() - this.inflightAt > 1000) {
      this.inflight = false;
      // (before the first answer the GPU may still be compiling its shaders: give it longer)
      if (++this.lost >= (this.lastResultAt ? 6 : 20)) this._workerToPage('keine Antwort');
    }
    if (this.worker && v.readyState >= 2 && v.currentTime !== this.lastVideoTime && !document.hidden && !this.inflight) {
      this.lastVideoTime = v.currentTime;
      if (v.videoWidth !== this.engine.view.vw || v.videoHeight !== this.engine.view.vh) this._view();
      const t = performance.now();
      this.inflight = true;
      this.inflightAt = t;
      // a 640 px frame is copied and uploaded ~4x faster than 720p; the landmarks are relative, so nothing else changes
      const small = !this.noResize && v.videoWidth > 640 ? { resizeWidth: 640, resizeHeight: Math.round((640 * v.videoHeight) / v.videoWidth), resizeQuality: 'low' } : undefined;
      (small ? createImageBitmap(v, small) : createImageBitmap(v)).then(
        (bitmap) => {
          if (!this.running || gen !== this.gen) {
            bitmap.close();
            this.inflight = false;
            return;
          }
          if (!this.worker) {
            bitmap.close();
            return;
          }
          this.worker.postMessage({ type: 'frame', bitmap, t }, [bitmap]);
        },
        (e) => {
          this.inflight = false;
          // a browser without resize options gets full frames from now on
          if (small) return void (this.noResize = true);
          // some browsers cannot copy video frames into a bitmap: detect on the page instead
          if (++this.bitmapFails >= 20) this._workerToPage(e?.message || 'createImageBitmap');
        },
      );
    } else if (!this.worker && this.landmarker && v.readyState >= 2 && v.currentTime !== this.lastVideoTime && !document.hidden) {
      this.lastVideoTime = v.currentTime;
      if (this.skip > 0) this.skip--;
      else {
        if (v.videoWidth !== this.engine.view.vw || v.videoHeight !== this.engine.view.vh) this._view();
        const t0 = performance.now();
        let res = null;
        try {
          res = this.landmarker.detectForVideo(v, t0);
          this.fails = 0;
        } catch (e) {
          this.fails = (this.fails || 0) + 1;
          if (this.fails === 1 || this.fails % 30 === 0) console.warn('[hands] detect failed', e);
          // a broken GPU context: rebuild once on the CPU
          if (this.fails >= 8 && this.delegate === 'GPU' && !this.rebuilding) this._toCPU();
        }
        const ms = performance.now() - t0;
        this.avgMs = this.avgMs * 0.9 + ms * 0.1;
        // slow devices: process every other frame
        if (this.avgMs > 38) this.skip = 1;
        if (res) this.engine.process(res, t0);
      }
    }
    const next = () => this._loop(gen);
    if (typeof v.requestVideoFrameCallback === 'function') v.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
  };
}

export const tracker = new Tracker();
