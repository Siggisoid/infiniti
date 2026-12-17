// Einstellungen: Claude, hand control, camera, voice, look, data.
import { h, debounce } from '../core/util.js';
import { settings, wipeAll } from '../core/store.js';
import { inClaude } from '../core/platform.js';
import { camera } from '../core/camera.js';
import { status } from '../core/status.js';
import { ic } from '../ui/icons.js';
import { row, sliderRow, settingToggle, settingSlider, settingSeg, segmented, btn, roundBtn, watchSetting } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { sfx } from '../ui/sfx.js';
import { ai, MODELS } from '../assistant/ai.js';
import { tts } from '../assistant/tts.js';
import { voice } from '../assistant/voice.js';

export const spec = { w: 780, h: 700, minW: 360, minH: 460 };

const SECTIONS = [
  { id: 'claude', name: 'Claude', icon: 'sparkle' },
  { id: 'hand', name: 'Hand & Gesten', icon: 'hand' },
  { id: 'camera', name: 'Kamera', icon: 'camera' },
  { id: 'voice', name: 'Sprache & Zuhören', icon: 'mic' },
  { id: 'look', name: 'Darstellung', icon: 'palette' },
  { id: 'data', name: 'Daten & Info', icon: 'info' },
];
const ACCENTS = [
  ['#f2f2f7', 'Weiß'], ['#aeaeb2', 'Silber'], ['#0a84ff', 'Blau'], ['#5e5ce6', 'Indigo'],
  ['#bf5af2', 'Lila'], ['#ff375f', 'Pink'], ['#ff9f0a', 'Orange'], ['#64d2ff', 'Hellblau'],
];
const KEY_URL = 'https://platform.claude.com/keys/api-keys';

export function build(win, ctx, opts = {}) {
  const offs = [];
  const secs = new Map();
  const main = h('div.se-main.scroll');
  const nav = h('nav.se-nav.scroll');
  const navBtns = new Map();

  function section(id, ...content) {
    const meta = SECTIONS.find((s) => s.id === id);
    const el = h('section.se-sec', { 'data-sec': id },
      h('h2.se-h', h('span.ico', { html: ic[meta.icon] }), meta.name),
      ...content,
    );
    secs.set(id, el);
    main.append(el);
    const b = h('button.se-nb', { 'aria-label': meta.name }, h('span.ico', { html: ic[meta.icon] }), h('span', { text: meta.name }));
    b.addEventListener('click', () => go(id));
    navBtns.set(id, b);
    nav.append(b);
    return el;
  }
  const note = (text, cls = '') => h('p.se-note' + (cls ? '.' + cls : ''), { text });

  // ================= Claude =================
  const stIco = h('span.se-st-ico');
  const stTitle = h('b');
  const stSub = h('small');
  const stCard = h('div.se-status.group', stIco, h('div.lbl', stTitle, stSub));
  const testOut = h('p.se-test');
  const viaSeg = settingSeg('claudeVia', [{ value: 'key', label: 'API-Schlüssel' }, { value: 'proxy', label: 'Lokaler Proxy' }], 'Verbindung');

  const keyField = h('input.field', { type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Claude API-Schlüssel' });
  keyField.value = settings.get('apiKey') || '';
  const eye = roundBtn('eye', 'Schlüssel zeigen', () => {
    keyField.type = keyField.type === 'password' ? 'text' : 'password';
    eye.classList.toggle('on', keyField.type === 'text');
  }, 's');
  const saveKey = btn('Speichern & testen', () => {
    const v = keyField.value.trim();
    if (v && !/^sk-ant-/.test(v)) {
      testOut.textContent = 'Das sieht nicht wie ein Claude API-Schlüssel aus (er beginnt mit „sk-ant-“).';
      testOut.className = 'se-test bad';
      return;
    }
    settings.set('apiKey', v);
    if (v) runTest();
    else render();
  }, 'primary', 'check');
  saveKey.setAttribute('data-primary', '');
  const removeKey = btn('Entfernen', () => {
    keyField.value = '';
    settings.set('apiKey', '');
    testOut.textContent = 'Schlüssel entfernt.';
    testOut.className = 'se-test';
  }, 'lq', 'trash');
  const getKey = h('a.btn.lq', { href: KEY_URL, target: '_blank', rel: 'noopener noreferrer' }, h('span', { html: ic.key }), h('span', { text: 'Schlüssel erstellen' }));
  const keyBox = h('div.se-box',
    h('div.se-field', keyField, eye),
    h('div.se-btns', saveKey, removeKey, getKey),
    h('ol.se-steps',
      h('li', { text: 'Öffne platform.claude.com und melde dich an (eigenes Konto, unabhängig von claude.ai).' }),
      h('li', { text: 'Erstelle unter „API Keys“ einen neuen Schlüssel und kopiere ihn.' }),
      h('li', { text: 'Füge ihn hier ein und tippe auf „Speichern & testen“.' }),
    ),
    note('Wichtig: Der Schlüssel wird nur in diesem Browser gespeichert (localStorage) und von hier direkt an die Claude API geschickt. Jeder mit Zugriff auf diesen Browser oder auf eingebauten Code kann ihn auslesen. Setze in der Console ein Ausgabelimit. Sicherer ist der lokale Proxy.', 'warn'),
  );

  const proxyField = h('input.field', { type: 'url', placeholder: 'http://localhost:8787', spellcheck: 'false', 'aria-label': 'Adresse des lokalen Proxys' });
  proxyField.value = settings.get('proxyUrl') || '';
  proxyField.addEventListener('change', () => settings.set('proxyUrl', proxyField.value.trim()));
  const testProxy = btn('Verbindung testen', () => {
    settings.set('proxyUrl', proxyField.value.trim());
    runTest();
  }, 'primary', 'link');
  // paired by the QR code of `npm run ipad`: Claude runs through that computer's proxy and sign-in
  const unpair = btn('Entkoppeln', () => {
    settings.set('pairToken', '');
    settings.set('proxyUrl', 'http://localhost:8787');
    settings.set('claudeVia', 'key');
    proxyField.value = settings.get('proxyUrl');
    testOut.textContent = 'Entkoppelt.';
    testOut.className = 'se-test';
  }, 'lq', 'close');
  const pairNote = note('Gekoppelt mit dem Computer, auf dem „npm run ipad“ läuft: Claude nutzt dessen Anmeldung, dieses Gerät hat keinen Schlüssel. Dort muss zusätzlich „npm run proxy“ laufen.');
  const pairBox = h('div', pairNote, h('div.se-btns', unpair));
  const proxyBox = h('div.se-box',
    pairBox,
    h('div.se-field', proxyField),
    h('div.se-btns', testProxy),
    note('Der Proxy meldet sich auf deinem Computer bei Claude an – der Browser sieht nie einen Schlüssel. Starte ihn in einem zweiten Terminal im Projektordner:'),
    h('pre.se-code', { text: 'npm run proxy' }),
    note('Anmeldung: einmal „ant auth login“ ausführen (Anthropic-CLI) – oder den Schlüssel beim Start mitgeben: ANTHROPIC_API_KEY=sk-ant-… npm run proxy (Windows PowerShell: $env:ANTHROPIC_API_KEY="sk-ant-…"; npm run proxy)'),
  );

  const modelSeg = settingSeg('model', MODELS.map((m) => ({ value: m.id, label: m.label })), 'Modell');
  const modeSeg = settingSeg('aiMode', [{ value: 'fast', label: 'Schnell' }, { value: 'smart', label: 'Gründlich' }], 'Antwortmodus');
  const claudeGroup = h('div.group',
    row({ icon: 'sparkle', title: 'Modell', sub: 'Opus ist am klügsten, Haiku am schnellsten', control: modelSeg }),
    row({ icon: 'bolt', title: 'Antworten', sub: 'Schnell für Gespräche, gründlich für knifflige Fragen', control: modeSeg }),
  );
  const accountNote = note('Du nutzt INFINITI in claude.ai: Claude läuft über dein eigenes Claude-Konto, kein Schlüssel nötig.');
  section('claude',
    stCard,
    inClaude() ? accountNote : h('div', h('div.se-row', h('span', { text: 'Verbindung' }), viaSeg), keyBox, proxyBox),
    testOut,
    claudeGroup,
    note('Claude steuert INFINITI über Werkzeuge: Apps öffnen, Notizen, Timer, Fotos, 3D-Objekte, Einstellungen – und mit „Anpassen“ kann Claude die App selbst verändern.'),
  );

  async function runTest() {
    testOut.className = 'se-test busy';
    testOut.replaceChildren(h('span.spinner'), h('span', { text: 'Teste die Verbindung …' }));
    status.set('claude', 'checking');
    const r = await ai.test();
    ai._status?.();
    testOut.replaceChildren(h('span', { text: r.text }));
    testOut.className = 'se-test ' + (r.ok ? 'good' : 'bad');
    sfx.play(r.ok ? 'done' : 'error');
    render();
  }

  function render() {
    const p = ai.provider();
    const via = settings.get('claudeVia');
    stCard.classList.toggle('ok', !!p);
    stIco.innerHTML = p ? ic.check : ic.link;
    stTitle.textContent = p === 'claude' ? 'Verbunden mit deinem Claude-Konto' : p ? (ai.pairedProxy ? 'Verbunden über deinen Computer' : ai.viaProxy ? 'Verbunden über den lokalen Proxy' : 'Mit API-Schlüssel verbunden') : 'Claude ist nicht verbunden';
    stSub.textContent = p ? 'Der Assistent beantwortet alles und kann die App verändern.' : 'Ohne Claude versteht der Assistent nur einfache Befehle (Timer, Notizen, Apps öffnen …).';
    keyBox.hidden = via !== 'key';
    proxyBox.hidden = via !== 'proxy';
    pairBox.hidden = !ai.pairedProxy;
    ctx.input.invalidate();
  }
  offs.push(settings.on('change:claudeVia', render), settings.on('change:apiKey', render), settings.on('change:pairToken', render), status.on('change:claude', render));

  // ================= Hand =================
  section('hand',
    h('div.group',
      row({ icon: 'hand', title: 'Handsteuerung', sub: 'Zeiger und Gesten über die Kamera', control: settingToggle('handControl', 'Handsteuerung') }),
      row({ icon: 'hand', title: 'Steuerhand', control: settingSeg('hand', [{ value: 'right', label: 'Rechts' }, { value: 'left', label: 'Links' }, { value: 'auto', label: 'Auto' }], 'Steuerhand') }),
      sliderRow({ icon: 'expand', title: 'Reichweite', sub: 'Größer = kleine Bewegungen reichen bis zum Rand', slider: settingSlider('reach', { min: 1, max: 2.2, step: 0.05, label: 'Reichweite' }) }),
      sliderRow({ icon: 'wave', title: 'Ruhige Hand', sub: 'Glättung gegen Zittern', slider: settingSlider('smoothing', { min: 0, max: 1, step: 0.05, label: 'Glättung' }) }),
      sliderRow({ icon: 'bolt', title: 'Tipp-Empfindlichkeit', slider: settingSlider('pinchSens', { min: 0, max: 1, step: 0.05, label: 'Tipp-Empfindlichkeit' }) }),
      sliderRow({ icon: 'sparkle', title: 'Magnet', sub: 'Wie stark Knöpfe den Zeiger anziehen', slider: settingSlider('magnet', { min: 0, max: 1, step: 0.05, label: 'Magnet' }) }),
      row({ icon: 'eye', title: 'Hand-Skelett zeigen', control: settingToggle('showSkeleton', 'Hand-Skelett zeigen') }),
      row({ icon: 'info', title: 'Gesten-Hinweise', control: settingToggle('gestureHints', 'Gesten-Hinweise') }),
    ),
    h('div.se-btns', btn('Gesten üben', () => ctx.apps.open('gestures'), 'lq', 'hand')),
  );

  // ================= Camera =================
  const camErr = note('', 'warn');
  const devList = h('div.group');
  async function renderDevices() {
    const devs = await camera.devices();
    const curId = settings.get('cameraId');
    const items = [{ deviceId: '', label: 'Automatisch (Frontkamera)' }, ...devs];
    devList.replaceChildren(...items.map((d, i) => {
      const on = d.deviceId === curId;
      const r = row({ icon: 'camera', title: d.label || 'Kamera ' + i, control: h('span.se-check' + (on ? '.on' : ''), { html: ic.check }), onClick: () => settings.set('cameraId', d.deviceId) });
      return r;
    }));
    ctx.input.invalidate();
  }
  function renderCam() {
    const err = settings.get('cameraOn') && !camera.active && camera.error;
    camErr.hidden = !err;
    if (err) camErr.textContent = camera.errorText();
  }
  section('camera',
    h('div.group',
      row({ icon: 'camera', title: 'Kamera', sub: 'Hintergrund und Handsteuerung', control: settingToggle('cameraOn', 'Kamera') }),
      row({ icon: 'image', title: 'Kamerabild', sub: 'So erscheint das Bild hinter der App. Fotos bleiben in Farbe.', control: settingSeg('camLook', [{ value: 'color', label: 'Farbe' }, { value: 'muted', label: 'Gedämpft' }, { value: 'mono', label: 'Schwarzweiß' }], 'Kamerabild') }),
      sliderRow({ icon: 'sun', title: 'Hintergrund abdunkeln', sub: 'Mehr Kontrast für Fenster und Menü', slider: settingSlider('dim', { min: 0, max: 0.8, step: 0.02, label: 'Abdunkeln' }) }),
    ),
    camErr,
    h('div.h-sec', { text: 'Kamera wählen' }),
    devList,
  );
  offs.push(settings.on('change:cameraId', renderDevices), camera.on('state', () => {
    renderCam();
    renderDevices();
  }));

  // ================= Voice =================
  const voiceList = h('div.group.se-voices');
  function renderVoices() {
    const vs = tts.voices();
    const cur = settings.get('sysVoice');
    if (!vs.length) {
      voiceList.replaceChildren(row({ icon: 'volume', title: inClaude() ? 'Claude-Stimme' : 'Keine deutsche Systemstimme gefunden', sub: inClaude() ? 'In claude.ai spricht INFINITI mit einer Claude-Stimme.' : 'Installiere eine deutsche Stimme in den Systemeinstellungen.' }));
      return;
    }
    const items = [{ voiceURI: '', name: 'Automatisch (beste Stimme)' }, ...vs];
    voiceList.replaceChildren(...items.map((v) => {
      const on = (v.voiceURI || '') === (cur || '');
      return row({ icon: 'volume', title: v.name, sub: v.lang || '', control: h('span.se-check' + (on ? '.on' : ''), { html: ic.check }), onClick: () => {
        settings.set('sysVoice', v.voiceURI || '');
        renderVoices();
        tts.speak('Hallo, ich bin Infiniti.');
      } });
    }));
    ctx.input.invalidate();
  }
  offs.push(tts.on('voices', renderVoices));
  section('voice',
    voice.supported ? null : note(inClaude() ? 'In claude.ai ist das Mikrofon gesperrt: tippe im Assistenten auf das Mikrofon, um zu diktieren.' : 'Dieser Browser hat keine Spracherkennung. Nutze Chrome oder Edge, damit INFINITI dauerhaft zuhören kann.', 'warn'),
    h('div.group',
      row({ icon: 'mic', title: 'Immer zuhören', sub: 'Nötig für das Weckwort und Klatschen', control: settingToggle('listen', 'Immer zuhören') }),
      row({ icon: 'sparkle', title: '„Infiniti“ als Weckwort', control: settingToggle('wakeWord', 'Weckwort') }),
      row({ icon: 'clap', title: 'Zweimal klatschen', sub: 'Öffnet den Assistenten', control: settingToggle('clap', 'Klatschen') }),
      sliderRow({ icon: 'wave', title: 'Klatsch-Empfindlichkeit', slider: settingSlider('clapSens', { min: 0, max: 1, step: 0.05, label: 'Klatsch-Empfindlichkeit' }) }),
      row({ icon: 'volume', title: 'Antworten vorlesen', control: settingToggle('speak', 'Antworten vorlesen') }),
      sliderRow({ icon: 'bolt', title: 'Sprechtempo', slider: settingSlider('rate', { min: 0.7, max: 1.4, step: 0.05, label: 'Sprechtempo' }) }),
      sliderRow({ icon: 'volume', title: 'Lautstärke', slider: settingSlider('volume', { min: 0, max: 1, step: 0.05, label: 'Lautstärke' }) }),
    ),
    h('div.se-btns', btn('Stimme testen', () => tts.speak('Hallo! Ich bin Infiniti. Sag einfach meinen Namen, wenn du etwas brauchst.'), 'lq', 'play')),
    h('div.h-sec', { text: 'Stimme' }),
    voiceList,
  );

  // ================= Look =================
  const accents = h('div.se-accents', ...ACCENTS.map(([c, name]) => {
    const b = h('button.dr-sw', { 'aria-label': 'Akzentfarbe ' + name, title: name, style: { '--c': c } });
    b.dataset.c = c;
    b.addEventListener('click', () => {
      settings.set('accent', c);
      sfx.play('tick');
    });
    return b;
  }));
  const renderAccent = () => {
    for (const b of accents.children) b.classList.toggle('on', b.dataset.c === settings.get('accent'));
  };
  watchSetting(accents, 'accent', renderAccent);
  section('look',
    h('div.group',
      row({ icon: 'palette', title: 'Akzentfarbe', sub: 'Für Knöpfe, Schalter und Regler', control: accents }),
      row({ icon: 'grid', title: 'App-Symbole', sub: 'Im Menü, in den Fenstern und Tabs', control: settingSeg('iconStyle', [{ value: 'mono', label: 'Graphit' }, { value: 'color', label: 'Farbig' }], 'App-Symbole') }),
      row({ icon: 'sparkle', title: 'Bewegung reduzieren', sub: 'Weniger Animationen', control: settingToggle('reduceMotion', 'Bewegung reduzieren') }),
      row({ icon: 'volume', title: 'Klänge', sub: 'Leise Töne beim Tippen, Öffnen und Schließen', control: settingToggle('sounds', 'Klänge') }),
    ),
  );

  // ================= Data =================
  const installBtn = btn('Als App installieren', async () => {
    const ok = await ctx.install?.();
    if (ok === false) toast('Installation abgebrochen.');
  }, 'lq', 'download');
  installBtn.hidden = !ctx.canInstall?.();
  const resetBtn = btn('Alles zurücksetzen', () => {
    toast('Wirklich alle Daten von INFINITI löschen?', {
      icon: 'trash',
      ms: 7000,
      action: {
        label: 'Löschen',
        fn: async () => {
          await wipeAll();
          location.reload();
        },
      },
    });
  }, 'danger', 'trash');
  section('data',
    h('div.group',
      row({ icon: 'star', title: 'Tutorial', sub: 'Die Einführung noch einmal ansehen', control: btn('Starten', () => ctx.startTutorial?.(), 'lq s') }),
      row({ icon: 'wand', title: 'Anpassungen', sub: 'Von Claude erstellte Änderungen an der App', control: btn('Verwalten', () => ctx.apps.open('customize'), 'lq s') }),
    ),
    h('div.se-btns', installBtn, resetBtn),
    note('Kamerabilder und Fotos bleiben auf diesem Gerät. Fragen an den Assistenten gehen an die Claude API. Die Spracherkennung von Chrome und Edge verarbeitet Sprache über die Server des Browser-Herstellers.'),
    note('INFINITI ' + (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '') + ' · Notfall: Seite mit #safe am Ende öffnen, um alle Anpassungen zu überspringen.', 'dim'),
  );

  // ---------- navigation ----------
  let picked = null; // section chosen in the nav; it stays marked even when it cannot scroll to the top
  function go(id, smooth = true) {
    const el = secs.get(id);
    if (!el) return;
    picked = id;
    main.scrollTo({ top: el.offsetTop - 8, behavior: smooth ? 'smooth' : 'auto' });
    mark(id);
  }
  function mark(id) {
    for (const [k, b] of navBtns) b.classList.toggle('on', k === id);
  }
  main.addEventListener('scroll', debounce(() => {
    const atEnd = main.scrollTop + main.clientHeight >= main.scrollHeight - 4;
    if (picked && atEnd && secs.get(picked).offsetTop >= main.scrollTop - 8) return mark(picked);
    picked = null;
    let cur = SECTIONS[0].id;
    for (const [id, el] of secs) if (el.offsetTop - 60 <= main.scrollTop) cur = id;
    mark(cur);
  }, 60), { passive: true });

  const root = h('div.se', nav, main);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => root.classList.toggle('narrow', root.clientWidth < 620)) : null;
  ro?.observe(root);

  win.spec.onReopen = (w, o) => o?.section && go(o.section);
  win.onClose(() => {
    ro?.disconnect();
    offs.forEach((f) => f());
  });

  render();
  renderCam();
  renderDevices();
  renderVoices();
  renderAccent();
  mark(opts.section || 'claude');
  if (opts.section) requestAnimationFrame(() => go(opts.section, false));
  return root;
}
