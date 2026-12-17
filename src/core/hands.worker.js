// Runs MediaPipe HandLandmarker off the main thread: loading the WASM, setting up the GPU and every
// detection. The page stays smooth while the hands are tracked. Protocol:
//   in:  { type: 'init', loaderUrl, wasmUrl, model: ArrayBuffer, opts }
//        { type: 'frame', bitmap: ImageBitmap, t }            (t: ms, increasing)
//   out: { type: 'ready', delegate } | { type: 'error', message }
//        { type: 'result', t, ms, res: { landmarks, handedness } | null }
import { HandLandmarker } from '@mediapipe/tasks-vision';
import { duo } from './duo.js';

let cfg = null; // { loaderText, wasmUrl, model, opts }
let landmarker = null;
let delegate = null;
let fails = 0;
let rebuilding = false;

async function create(del, numHands) {
  // The WASM loader is a classic script that defines self.ModuleFactory. A module worker cannot
  // importScripts it, so it is evaluated in the global scope; an empty wasmLoaderPath then tells
  // MediaPipe to use the factory that is already there.
  (0, eval)(cfg.loaderText);
  return HandLandmarker.createFromOptions(
    { wasmLoaderPath: '', wasmBinaryPath: cfg.wasmUrl },
    { ...cfg.opts, numHands, baseOptions: { modelAssetBuffer: cfg.model, delegate: del } },
  );
}

async function toCPU() {
  rebuilding = true;
  try {
    const old = landmarker;
    landmarker = await duo(create, 'CPU');
    delegate = 'CPU';
    fails = 0;
    try {
      old?.close?.();
    } catch {}
    console.warn('[hands] auf CPU umgestellt');
  } catch (e) {
    console.error('[hands] CPU-Neustart fehlgeschlagen', e);
  } finally {
    rebuilding = false;
  }
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      const r = await fetch(m.loaderUrl);
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + m.loaderUrl);
      cfg = { loaderText: await r.text(), wasmUrl: m.wasmUrl, model: new Uint8Array(m.model), opts: m.opts };
      try {
        landmarker = await duo(create, 'GPU');
        delegate = 'GPU';
      } catch (err) {
        console.warn('[hands] GPU nicht verfügbar, nutze CPU', err);
        landmarker = await duo(create, 'CPU');
        delegate = 'CPU';
      }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err?.message || err) });
    }
    return;
  }
  if (m.type === 'frame') {
    const bm = m.bitmap;
    let res = null;
    let ms = 0;
    if (landmarker && !rebuilding) {
      const t0 = performance.now();
      try {
        const r = landmarker.detectForVideo(bm, m.t);
        res = { landmarks: r.landmarks, handedness: r.handedness };
        fails = 0;
      } catch (err) {
        fails++;
        if (fails === 1 || fails % 30 === 0) console.warn('[hands] detect failed', err);
        // a broken GPU context: rebuild once on the CPU
        if (fails >= 8 && delegate === 'GPU' && !rebuilding) toCPU();
      }
      ms = performance.now() - t0;
    }
    bm.close?.();
    self.postMessage({ type: 'result', t: m.t, ms, res });
  }
};
