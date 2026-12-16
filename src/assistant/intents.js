// Fast local understanding of common German voice commands (works offline, answers instantly).
import { norm } from '../core/util.js';

const NUM = {
  null: 0, ein: 1, eine: 1, einen: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
  elf: 11, zwoelf: 12, dreizehn: 13, vierzehn: 14, fuenfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  zwanzig: 20, dreissig: 30, vierzig: 40, fuenfzig: 50, sechzig: 60, neunzig: 90, hundert: 100,
};

export function parseNumber(s) {
  s = norm(s);
  if (!s) return null;
  if (/^\d+([.,]\d+)?$/.test(s)) return parseFloat(s.replace(',', '.'));
  if (s === 'halbe' || s === 'halben' || s === 'halb') return 0.5;
  if (s === 'eineinhalb' || s === 'anderthalb') return 1.5;
  if (NUM[s] != null) return NUM[s];
  // "fuenfundzwanzig"
  const m = /^(\w+?)und(\w+)$/.exec(s);
  if (m && NUM[m[1]] != null && NUM[m[2]] != null) return NUM[m[1]] + NUM[m[2]];
  return null;
}

/** Parse a duration like "5 Minuten", "eine halbe Stunde", "90 Sekunden", "2 Minuten 30". Returns seconds. */
export function parseDuration(text) {
  const n = norm(text);
  if (/halbe stunde/.test(n)) return 1800;
  if (/viertelstunde|viertel stunde/.test(n)) return 900;
  let total = 0;
  const re = /(\d+(?:[.,]\d+)?|[a-z]+)\s*(sekunden?|sek|minuten?|min|stunden?|std)\b/g;
  let m;
  while ((m = re.exec(n))) {
    const v = parseNumber(m[1]);
    if (v == null) continue;
    const u = m[2];
    total += v * (u.startsWith('s') && !u.startsWith('st') ? 1 : u.startsWith('st') ? 3600 : 60);
  }
  if (total > 0) {
    // "2 minuten 30" => trailing seconds
    const tail = /minuten?\s+(\d+)\s*$/.exec(n);
    if (tail) total += +tail[1];
    return Math.round(total);
  }
  return null;
}

const SHAPES = {
  wuerfel: 'cube', box: 'cube', kiste: 'cube', quader: 'cube',
  kugel: 'sphere', ball: 'sphere',
  zylinder: 'cylinder', saeule: 'cylinder', rolle: 'cylinder',
  ring: 'torus', donut: 'torus', torus: 'torus', reifen: 'torus',
  kegel: 'cone', huetchen: 'cone',
  pyramide: 'pyramid',
};
const COLORS = {
  rot: '#ff453a', orange: '#ff9f0a', gelb: '#ffd60a', gruen: '#30d158', blau: '#0a84ff', hellblau: '#64d2ff', tuerkis: '#40e0d0',
  lila: '#bf5af2', violett: '#bf5af2', pink: '#ff375f', rosa: '#ff8fb1', weiss: '#f2f2f7', schwarz: '#1c1c1e', grau: '#8e8e93',
  gold: '#e6b450', silber: '#c7c7cc', braun: '#a2845e',
};

export function findColor(n) {
  for (const w of n.split(' ')) {
    const base = w.replace(/(e|en|er|es|em)$/, '');
    if (COLORS[w]) return COLORS[w];
    if (COLORS[base]) return COLORS[base];
  }
  return null;
}

/**
 * Try to understand text locally.
 * apps: [{id, name, words: [...]}]
 * Returns { type, ...args } or null.
 */
export function parseLocal(text, apps) {
  const n = norm(text);
  if (!n) return null;
  const words = n.split(' ');
  const has = (re) => re.test(n);

  if (/^(stopp?|stop|abbrechen|ruhe|sei still|danke( schoen)?|tschuess|ende|fertig|schliessen|nichts)$/.test(n)) return { type: 'dismiss' };
  // only the plain question: "in Tokio", "in drei Wochen", "wenn …" need Claude
  const plain = !has(/\b(in|im|nach|bei|zeitzone|wenn|falls|vor|seit|bis|morgen|gestern|uebermorgen)\b/);
  if (plain && has(/\b(wie spaet|uhrzeit|wie viel uhr|wieviel uhr)\b/)) return { type: 'time' };
  if (plain && has(/\b(welcher tag|welches datum|der wievielte|heutiges datum|welchen tag)\b/)) return { type: 'date' };

  // timers
  if (has(/\b(timer|wecker|countdown|erinner)/) || has(/^stell\w* .*(minute|sekunde|stunde)/)) {
    const s = parseDuration(n);
    if (s) return { type: 'timer', seconds: s };
    if (has(/\btimer\b/) && !has(/\b(stopp|stop|aus|beend|abbrech)/)) return { type: 'open', app: 'timer' };
  }

  // photo
  if (has(/\b(mach|nimm|schiess)\w* (ein |mal ein |bitte ein )?(foto|bild|selfie)\b/) || /^(foto|selfie|cheese|bitte laecheln)$/.test(n)) return { type: 'photo' };

  // notes
  const m = /^(?:neue notiz|notiz|notiere|notier|schreib(?:e)? auf|merk(?:e)? dir)(?=\s|:|$)\s*:?\s*(.*)$/.exec(n);
  if (m) {
    const raw = String(text).replace(/^\s*(neue notiz|notiz|notiere|notier|schreib(e)? auf|merk(e)? dir)(?=\s|:|$)\s*:?\s*/i, '').trim();
    if (raw.length > 1) return { type: 'note', text: raw };
    return { type: 'open', app: 'notes' };
  }

  // 3D objects
  if (has(/\b(fueg|erstell|mach|bau|setz|zeig|erzeug|platzier)\w*\b/) || has(/\b(neue[rnsm]?|ein(e|en)?)\b/)) {
    for (const w of words) {
      const base = w.replace(/(n|en|e|s)$/, '');
      const shape = SHAPES[w] || SHAPES[base];
      if (shape) {
        const cnt = words.map(parseNumber).find((v) => v && v > 1 && v <= 12) || 1;
        return { type: 'studio', shape, color: findColor(n), count: cnt };
      }
    }
  }

  // close
  if (has(/^(schliess|beende|mach (alles|alle fenster) zu|zu machen)/) || has(/\b(schliess\w*|beend\w*)\b/)) {
    if (has(/\b(alle|alles)\b/)) return { type: 'closeAll' };
    const app = matchApp(n, apps);
    if (app) return { type: 'close', app };
    if (has(/\bfenster\b/)) return { type: 'closeTop' };
  }

  // settings
  if (has(/\bkamera\b/) && has(/\b(aus|ausschalten|stopp|deaktivier\w*)\b/)) return { type: 'set', key: 'cameraOn', value: false };
  if (has(/\bkamera\b/) && has(/\b(an|ein|einschalten|starten|aktivier\w*)\b/)) return { type: 'set', key: 'cameraOn', value: true };
  if (has(/\b(toene|sounds|geraeusche)\b/) && has(/\b(aus|stumm)\b/)) return { type: 'set', key: 'sounds', value: false };
  if (has(/\b(toene|sounds|geraeusche)\b/) && has(/\b(an|ein)\b/)) return { type: 'set', key: 'sounds', value: true };
  if (has(/\b(skelett|handlinien)\b/)) return { type: 'set', key: 'showSkeleton', value: !has(/\b(aus|weg|verstecken)\b/) };
  if (has(/\b(tutorial|einfuehrung|anleitung)\b/)) return { type: 'tutorial' };
  if (has(/\b(menue|app rad|rad)\b/) && has(/\b(oeffne|zeig)\w*\b/)) return { type: 'menu' };

  // open an app
  if (has(/\b(oeffne|oeffnen|starte|starten|zeig|zeige|geh zu|wechsel zu|mach .* auf|ruf .* auf)\b/) || words.length <= 2) {
    const app = matchApp(n, apps);
    if (app) return { type: 'open', app };
  }
  return null;
}

export function matchApp(n, apps) {
  let best = null, bestLen = 0;
  for (const a of apps) {
    for (const w of a.words) {
      const k = norm(w);
      if (!k) continue;
      const re = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
      if (re.test(n) && k.length > bestLen) {
        best = a.id;
        bestLen = k.length;
      }
    }
  }
  return best;
}
