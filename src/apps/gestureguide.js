// Gesten: every gesture with a live hand preview. Cards light up when a gesture is recognised.
import { h } from '../core/util.js';
import { store, settings } from '../core/store.js';
import { input } from '../core/input.js';
import { tracker } from '../core/tracker.js';
import { status } from '../core/status.js';
import { POSE_LABEL } from '../core/gestures.js';
import { handSVG, twoHandsSVG } from '../ui/handart.js';
import { ic } from '../ui/icons.js';
import { settingSlider, settingToggle, settingSeg, row, sliderRow, btn } from '../ui/controls.js';
import { sfx } from '../ui/sfx.js';
import { clap } from '../assistant/clap.js';
import { voice } from '../assistant/voice.js';
import { coarsePointer } from '../core/platform.js';

export const spec = { w: 840, h: 680, minW: 360, minH: 460 };

export const GESTURES = [
  { id: 'point', title: 'Zeigen', how: 'Zeigefinger ausstrecken', does: 'Bewegt den Zeiger. Knöpfe in der Nähe werden automatisch ausgewählt.', art: () => handSVG('point') },
  { id: 'pinch', title: 'Tippen', how: 'Daumen und Zeigefinger zusammen', does: 'Klickt das Ausgewählte. Zusammen lassen und bewegen: ziehen, scrollen, malen.', art: () => handSVG('pinch') },
  { id: 'mpinch', title: 'Menü', how: 'Daumen und Mittelfinger zusammen', does: 'Öffnet das Halbkreis-Menü um deinen Finger. Hand in eine Richtung bewegen, loslassen.', art: () => handSVG('mpinch') },
  { id: 'fist', title: 'Greifen', how: 'Faust machen', does: 'Greift Fenster und 3D-Objekte: bewegen, zu dir heranziehen, Handgelenk drehen.', art: () => handSVG('fist') },
  { id: 'palm', title: 'Schließen', how: 'Offene Hand still halten', does: 'Schließt das Menü, den Assistenten oder das vorderste Fenster.', art: () => handSVG('palm', { extra: 'hold' }) },
  { id: 'victory', title: 'Foto', how: 'Victory-Zeichen ✌️ halten', does: 'Macht ein Foto: Kamerabild mit 3D-Objekten und Zeichnungen.', art: () => handSVG('victory', { extra: 'hold' }) },
  { id: 'thumbsUp', title: 'Bestätigen', how: 'Daumen hoch halten', does: 'Drückt den Hauptknopf, zum Beispiel „Starten“ oder „Weiter“.', art: () => handSVG('thumbsUp', { extra: 'hold' }) },
  { id: 'swipe', title: 'Wischen', how: 'Offene Hand schnell zur Seite', does: 'Holt das nächste Fenster nach vorn. In Fotos: nächstes Bild.', art: () => handSVG('palm', { extra: 'swipe' }) },
  { id: 'zoom', title: 'Zoomen', how: 'Beide Hände tippen und auseinanderziehen', does: 'Vergrößert Fenster, skaliert und dreht 3D-Objekte.', art: () => twoHandsSVG() },
  { id: 'clap', title: 'Klatschen', how: 'Zweimal schnell klatschen', does: 'Ruft den Assistenten – auch ohne Hand im Bild.', art: () => `<span class="gg-ico">${ic.clap}</span>` },
  { id: 'wake', title: '„Infiniti“', how: 'Einfach sagen', does: 'Weckt den Assistenten. Danach direkt weitersprechen.', art: () => `<span class="gg-ico">${ic.mic}</span>` },
];

const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

export function build(win, ctx) {
  const seen = new Set(store.get('gest.seen', []) || []);
  const offs = [];

  // ---------- live preview ----------
  const cv = h('canvas.gg-cv');
  const poseLbl = h('b.gg-pose', { text: '—' });
  const poseSub = h('small.gg-sub');
  const camBtn = btn('Kamera einschalten', () => settings.set('cameraOn', true), 'primary s', 'camera');
  const live = h('div.gg-live.group', h('div.gg-cvwrap', cv), h('div.gg-now', h('small', { text: 'Erkannt' }), poseLbl, poseSub, camBtn));

  // ---------- cards ----------
  const cards = new Map();
  const grid = h('div.gg-cards');
  for (const g of GESTURES) {
    const c = h('div.gg-card' + (seen.has(g.id) ? '.seen' : ''), { 'data-g': g.id },
      h('div.gg-art', { html: g.art() }),
      h('div.gg-txt', h('b', { text: g.title }), h('span.gg-how', { text: g.how })),
      h('small.gg-does', { text: g.does }),
      h('span.gg-check', { html: ic.check, title: 'Schon geübt' }),
    );
    cards.set(g.id, c);
    grid.append(c);
  }
  const progress = h('small.gg-prog');

  function hit(id) {
    const c = cards.get(id);
    if (!c) return;
    c.classList.remove('hit');
    void c.offsetWidth;
    c.classList.add('hit');
    clearTimeout(c._t);
    c._t = setTimeout(() => c.classList.remove('hit'), 900);
    if (!seen.has(id)) {
      seen.add(id);
      store.set('gest.seen', [...seen]);
      c.classList.add('seen');
      sfx.play('done');
      renderProgress();
    }
  }
  function renderProgress() {
    progress.textContent = `${seen.size} von ${GESTURES.length} geübt`;
  }

  // ---------- fine tuning ----------
  const tune = h('div.group',
    row({ icon: 'hand', color: '#0a84ff', title: 'Steuerhand', sub: 'Welche Hand den Zeiger bewegt', control: settingSeg('hand', [{ value: 'right', label: 'Rechts' }, { value: 'left', label: 'Links' }, { value: 'auto', label: 'Auto' }], 'Steuerhand') }),
    sliderRow({ icon: 'expand', color: '#5e5ce6', title: 'Reichweite', sub: 'Größer = kleine Handbewegungen reichen bis zum Rand', slider: settingSlider('reach', { min: 1, max: 2.2, step: 0.05, label: 'Reichweite' }) }),
    sliderRow({ icon: 'wave', color: '#30d158', title: 'Ruhige Hand', sub: 'Mehr Glättung gegen Zittern, etwas mehr Verzögerung', slider: settingSlider('smoothing', { min: 0, max: 1, step: 0.05, label: 'Glättung' }) }),
    sliderRow({ icon: 'bolt', color: '#ff9f0a', title: 'Tipp-Empfindlichkeit', sub: 'Höher = Finger müssen sich weniger nah kommen', slider: settingSlider('pinchSens', { min: 0, max: 1, step: 0.05, label: 'Tipp-Empfindlichkeit' }) }),
    sliderRow({ icon: 'sparkle', color: '#bf5af2', title: 'Magnet', sub: 'Wie stark Knöpfe den Zeiger anziehen', slider: settingSlider('magnet', { min: 0, max: 1, step: 0.05, label: 'Magnet' }) }),
    row({ icon: 'flip', color: '#64d2ff', title: 'Kamera spiegeln', sub: 'Wie ein Spiegel (empfohlen)', control: settingToggle('mirror', 'Kamera spiegeln') }),
    row({ icon: 'eye', color: '#8e8e93', title: 'Hand-Skelett zeigen', control: settingToggle('showSkeleton', 'Hand-Skelett zeigen') }),
    row({ icon: 'info', color: '#ff375f', title: 'Gesten-Hinweise', sub: 'Kurze Einblendung, welche Geste erkannt wurde', control: settingToggle('gestureHints', 'Gesten-Hinweise') }),
  );
  // ---------- touch (iPad): the finger gestures, as a quick reference ----------
  const touch = coarsePointer ? [
    h('div.h-sec', { text: 'Mit den Fingern' }),
    h('div.group',
      row({ icon: 'touch', color: '#0a84ff', title: 'Lange drücken', sub: 'Auf den Hintergrund: öffnet das Menü. Finger in eine Richtung ziehen, loslassen öffnet die App.' }),
      row({ icon: 'sparkle', color: '#bf5af2', title: 'Mit zwei Fingern tippen', sub: 'Auf eine freie Stelle: ruft den Assistenten.' }),
      row({ icon: 'scale', color: '#30d158', title: 'Zwei Finger auseinanderziehen oder drehen', sub: 'Vergrößert Fenster, zoomt Zeichnungen, skaliert und dreht 3D-Objekte.' }),
      row({ icon: 'move', color: '#ff9f0a', title: 'Titelleiste ziehen', sub: 'Verschiebt ein Fenster. Die Ecke unten rechts ändert seine Größe.' }),
      row({ icon: 'drum', color: '#ff375f', title: 'Mehrere Finger gleichzeitig', sub: 'Spielt in „Musik“ Akkorde auf den Pads.' }),
    ),
  ] : [];

  const reset = btn('Übungsstand zurücksetzen', () => {
    seen.clear();
    store.set('gest.seen', []);
    for (const c of cards.values()) c.classList.remove('seen');
    renderProgress();
  }, 'lq s', 'refresh');

  const root = h('div.gg.scroll',
    live,
    h('div.gg-head', h('div.h-sec', { text: 'Alle Gesten – probiere sie aus' }), progress),
    grid,
    ...touch,
    h('div.h-sec', { text: 'Feinabstimmung' }),
    tune,
    h('div.gg-foot', reset),
  );

  // ---------- recognition ----------
  offs.push(input.on('pose', (to) => {
    if (['point', 'pinch', 'mpinch', 'fist'].includes(to)) hit(to);
  }));
  offs.push(input.on('holdDone', (kind) => hit(kind)));
  offs.push(input.on('swipe', () => hit('swipe')));
  offs.push(tracker.engine.on('zoomStart', () => hit('zoom')));
  offs.push(clap.on('double', () => hit('clap')));
  offs.push(voice.on('wake', () => hit('wake')));
  // practising here must not close windows, take photos or press buttons
  win.spec.onHold = (kind) => {
    hit(kind);
    return true;
  };
  win.spec.onSwipe = () => {
    hit('swipe');
    return true;
  };

  // ---------- drawing the live hand ----------
  let lastFrame = null;
  offs.push(input.on('handFrame', (f) => (lastFrame = f)));
  let raf = 0;
  function draw() {
    raf = requestAnimationFrame(draw);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = cv.getBoundingClientRect();
    if (!r.width) return;
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const fresh = lastFrame && performance.now() - input.lastHandT < 400;
    const hands = fresh ? lastFrame.hands : [];
    const st = status.get('hand');
    if (!hands.length) {
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.font = '500 14px -apple-system, system-ui, sans-serif';
      g.textAlign = 'center';
      const msg = !settings.get('cameraOn') ? 'Kamera ist aus' : st === 'loading' ? 'Handerkennung lädt …' : st === 'error' ? 'Handerkennung nicht verfügbar' : 'Halte eine Hand vor die Kamera';
      g.fillText(msg, r.width / 2, r.height / 2 + 5);
      return;
    }
    const n = hands.length;
    hands.forEach((hd, i) => {
      const P = hd.screenLm;
      if (!P?.length) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of P) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      }
      const cw = r.width / n;
      const s = Math.min((cw * 0.8) / Math.max(1, maxX - minX), (r.height * 0.82) / Math.max(1, maxY - minY), 3);
      const ox = cw * i + cw / 2 - ((minX + maxX) / 2) * s;
      const oy = r.height / 2 - ((minY + maxY) / 2) * s;
      const X = (p) => ox + p.x * s, Y = (p) => oy + p.y * s;
      g.lineCap = 'round';
      g.lineWidth = 3;
      g.strokeStyle = hd.primary ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.45)';
      g.shadowColor = 'rgba(100,180,255,0.9)';
      g.shadowBlur = hd.primary ? 12 : 0;
      g.beginPath();
      for (const [a, b] of BONES) {
        g.moveTo(X(P[a]), Y(P[a]));
        g.lineTo(X(P[b]), Y(P[b]));
      }
      g.stroke();
      g.shadowBlur = 0;
      for (let k = 0; k < 21; k++) {
        const tip = k === 4 || k === 8 || k === 12;
        g.fillStyle = tip && hd.primary ? '#64d2ff' : '#fff';
        g.beginPath();
        g.arc(X(P[k]), Y(P[k]), tip ? 5 : 3, 0, Math.PI * 2);
        g.fill();
      }
    });
  }

  function renderStatus() {
    const camOn = settings.get('cameraOn');
    const st = status.get('hand');
    camBtn.hidden = camOn;
    const p = input.hand.visible ? input.hand.pose : null;
    poseLbl.textContent = !camOn ? 'Kamera aus' : p ? POSE_LABEL[p] || p : st === 'loading' ? 'Lädt …' : 'Keine Hand';
    poseSub.textContent = !camOn
      ? 'Für Handgesten braucht INFINITI die Kamera.'
      : st === 'error'
        ? 'Die Handerkennung konnte nicht geladen werden.'
        : p
          ? 'Probiere die Gesten unten aus – sie leuchten auf.'
          : 'Am besten mit etwas Abstand, gut beleuchtet, Handfläche zur Kamera.';
  }
  offs.push(input.on('pose', renderStatus));
  offs.push(status.on('change:hand', renderStatus));
  offs.push(settings.on('change:cameraOn', renderStatus));
  const poll = setInterval(renderStatus, 700);

  win.onClose(() => {
    cancelAnimationFrame(raf);
    clearInterval(poll);
    offs.forEach((f) => f());
  });

  renderProgress();
  renderStatus();
  raf = requestAnimationFrame(draw);
  return root;
}
