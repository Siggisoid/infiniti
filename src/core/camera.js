// Full-screen camera background with graceful fallback.
import { Emitter } from './util.js';
import { settings } from './store.js';

class Camera extends Emitter {
  constructor() {
    super();
    this.video = null;
    this.stream = null;
    this.active = false;
    this.error = null; // 'unsupported' | 'insecure' | 'denied' | 'notfound' | 'blocked' | 'other'
    this.starting = null;
  }

  attach(video) {
    this.video = video;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.autoplay = true;
    this.applyMirror();
    settings.on('change:mirror', () => this.applyMirror());
    setInterval(() => this._watch(), 1500);
  }

  // A camera can count as running and still show black: iPadOS mutes or ends it after the background or
  // Control Center, another app takes it, or no frame ever arrives. Stuck for ~4 s: report it lost so it is
  // started afresh (via main.js revive); a camera that stays stuck is retried less and less often.
  _watch() {
    const v = this.video;
    if (!this.active || !v || document.hidden || this.starting) {
      this._still = 0;
      this._lastT = -1;
      return;
    }
    const tr = this.stream?.getVideoTracks()[0];
    const t = v.currentTime;
    const stuck = !tr || tr.readyState === 'ended' || tr.muted || v.readyState < 2 || !v.videoWidth || t === this._lastT;
    this._lastT = t;
    this._still = stuck ? (this._still || 0) + 1 : 0;
    if (!stuck) this._backoff = 3;
    if (this._still === 1) v.play().catch(() => {});
    if (this._still >= (this._backoff || 3)) {
      this._still = 0;
      this._backoff = Math.min(20, (this._backoff || 3) * 2);
      console.warn('[camera] kein Bild – starte neu');
      this.stop();
      this.emit('lost');
    }
  }

  applyMirror() {
    this.video?.classList.toggle('mirror', !!settings.get('mirror'));
  }

  get supported() {
    return !!navigator.mediaDevices?.getUserMedia;
  }

  async start() {
    if (this.active) return true;
    if (this.starting) return this.starting;
    this.starting = this._start().finally(() => (this.starting = null));
    return this.starting;
  }

  async _start() {
    if (!this.supported) {
      // camera access needs https or localhost; on plain http the API is missing entirely
      this.error = window.isSecureContext === false ? 'insecure' : 'unsupported';
      this.emit('state', this);
      return false;
    }
    const id = settings.get('cameraId');
    const tries = [
      { video: { deviceId: id ? { exact: id } : undefined, facingMode: id ? undefined : 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }, audio: false },
      { video: { facingMode: 'user' }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr = null;
    for (const c of tries) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(c);
        break;
      } catch (e) {
        lastErr = e;
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) break;
      }
    }
    if (!this.stream) {
      const n = lastErr?.name || '';
      this.error = n === 'NotAllowedError' ? 'denied' : n === 'SecurityError' ? 'blocked' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'notfound' : 'other';
      // inside a sandboxed frame without camera permission the error is usually NotAllowedError
      if (this.error === 'denied' && window.self !== window.top) this.error = 'blocked';
      this.emit('state', this);
      return false;
    }
    this.error = null;
    const v = this.video;
    v.srcObject = this.stream;
    try {
      await v.play();
    } catch {
      /* autoplay may need a gesture; muted inline video normally plays */
    }
    await new Promise((r) => {
      if (v.readyState >= 2 && v.videoWidth) return r();
      const done = () => r();
      v.addEventListener('loadeddata', done, { once: true });
      setTimeout(done, 2500);
    });
    this.active = true;
    v.classList.add('on');
    const stream = this.stream;
    for (const tr of stream.getVideoTracks()) {
      tr.addEventListener('ended', () => {
        // the system took the camera away (iPadOS in the background, another app): report it so it can come back
        if (this.stream !== stream) return;
        this.stop();
        this.emit('lost');
      });
    }
    this.emit('state', this);
    return true;
  }

  /** After the app was in the background: a video the system paused plays again. */
  resume() {
    const v = this.video;
    if (!this.active || !v) return;
    // WebKit can keep a resumed video black although its stream runs: attaching it again redraws it
    v.srcObject = null;
    v.srcObject = this.stream;
    v.play().catch(() => {});
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (this.video) {
      this.video.classList.remove('on');
      this.video.srcObject = null;
    }
    const was = this.active;
    this.active = false;
    if (was) this.emit('state', this);
  }

  async devices() {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    } catch {
      return [];
    }
  }

  /** Grab the current frame as a canvas (mirrored like the screen). */
  snapshot(maxW = 1920) {
    const v = this.video;
    if (!this.active || !v?.videoWidth) return null;
    const s = Math.min(1, maxW / v.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * s);
    c.height = Math.round(v.videoHeight * s);
    const g = c.getContext('2d');
    if (settings.get('mirror')) {
      g.translate(c.width, 0);
      g.scale(-1, 1);
    }
    g.drawImage(v, 0, 0, c.width, c.height);
    return c;
  }

  errorText() {
    switch (this.error) {
      case 'blocked':
        return 'In dieser Ansicht erlaubt der Browser keine Kamera. Öffne INFINITI als eigene Web-App, um Kamera und Handsteuerung zu nutzen.';
      case 'denied':
        return 'Der Kamerazugriff wurde abgelehnt. Erlaube die Kamera in den Browser-Einstellungen.';
      case 'notfound':
        return 'Es wurde keine Kamera gefunden.';
      case 'insecure':
        return 'Die Kamera braucht eine sichere Verbindung. Öffne INFINITI über https:// oder auf diesem Gerät über localhost.';
      case 'unsupported':
        return 'Dieser Browser unterstützt keine Kamera.';
      default:
        return 'Die Kamera konnte nicht gestartet werden.';
    }
  }
}

export const camera = new Camera();
