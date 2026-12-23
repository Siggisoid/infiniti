// Handerkennung im Hintergrund, damit die Oberfläche flüssig bleibt. Bilder verlassen das Gerät nicht.
self.exports = {}; self.module = { exports: self.exports };
importScripts("../lib/vision_bundle.js");
const { FilesetResolver, HandLandmarker } = self.module.exports.HandLandmarker ? self.module.exports : self.exports;
let lm = null, last = 0;
onmessage = async ({ data }) => {
  if (data.model) {
    const files = { wasmLoaderPath: data.base + "vision_wasm_internal.js", wasmBinaryPath: data.base + "vision_wasm_internal.wasm" };
    for (const delegate of data.gpu ? ["GPU", "CPU"] : ["CPU"]) {
      try {
        lm = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: new Uint8Array(data.model.slice(0)), delegate }, runningMode: "VIDEO", numHands: 1, minHandDetectionConfidence: .6, minHandPresenceConfidence: .5, minTrackingConfidence: .5 });
        return postMessage({ ready: delegate });
      } catch (e) { if (delegate === "CPU") postMessage({ error: String(e?.message || e) }); }
    }
  } else if (data.bmp) {
    let hands = [];
    try {
      last = Math.max(last + 1, data.ts); const r = lm.detectForVideo(data.bmp, last);
      hands = r.landmarks.map((p, i) => ({ lm: p.map(q => [1 - q.x, q.y, q.z]), left: r.handedness[i]?.[0]?.categoryName === "Right" }));   // Bild wird gespiegelt gezeigt
    } catch (e) { postMessage({ error: String(e?.message || e) }); }
    data.bmp.close(); postMessage({ hands, ts: data.ts });
  }
};
