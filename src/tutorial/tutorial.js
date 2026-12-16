// First start: a welcome screen, then an interactive tour that waits for every gesture.
// Each step explains one thing, listens for it to happen and moves on by itself.
import { h } from '../core/util.js';
import { settings, store } from '../core/store.js';
import { status } from '../core/status.js';
import { coarsePointer } from '../core/platform.js';
import { ic } from '../ui/icons.js';
import { handSVG, twoHandsSVG } from '../ui/handart.js';
import { sfx } from '../ui/sfx.js';
import { toast } from '../ui/toast.js';
import { springAnimate, easeAnimate, done } from '../ui/anim.js';
import { ai } from '../assistant/ai.js';

let gid = 0;
function orbSVG(c1 = '#c9d4ff', c2 = '#6b5cff') {
  const id = 'tg' + ++gid;
  return `<svg viewBox="0 0 64 64" aria-hidden="true" class="tut-orbart"><defs>
<radialGradient id="${id}a" cx="38%" cy="34%" r="68%"><stop offset="0" stop-color="#fff"/><stop offset=".22" stop-color="${c1}"/><stop offset=".62" stop-color="${c2}"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></radialGradient>
<radialGradient id="${id}b" cx="50%" cy="50%" r="50%"><stop offset=".55" stop-color="${c2}" stop-opacity=".0"/><stop offset=".8" stop-color="${c2}" stop-opacity=".45"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></radialGradient></defs>
<circle cx="32" cy="32" r="30" fill="url(#${id}b)"/><circle cx="32" cy="32" r="21" fill="url(#${id}a)"/></svg>`;
}
const INFINITY_PATH = 'M60 30C47 10 18 10 18 30s29 20 42 0 42-20 42 0-29 20-42 0z';

// Which way of using the app the alternative hints talk about.
const alt = (o) => (coarsePointer ? o.touch : o.mouse);

/**
 * Steps. enter(t) registers listeners and returns a list of functions that remove them;
 * call t.complete() when the user did it. live(t) -> {text, tone} for a status line.
 */
const STEPS = [
  {
    id: 'hand',
    title: 'Zeig deine Hand',
    text: 'Halte deine rechte Hand vor die Kamera, etwa eine Armlänge entfernt. Dein Zeigefinger ist ab jetzt der Cursor.',
    alt: { mouse: 'Keine Kamera? Maus und Tastatur funktionieren überall genauso.', touch: 'Keine Kamera? Touch funktioniert überall genauso.' },
    art: () => handSVG('point'),
    hot: '#64d2ff',
    gesture: 'point',
    live: () => {
      const hs = status.get('hand');
      if (hs === 'visible') return { text: 'Hand erkannt', tone: 'ok' };
      if (hs === 'loading') return { text: `Handerkennung lädt … ${Math.round((status.get('handProgress') || 0) * 100)} %`, tone: 'busy' };
      if (hs === 'ready') return { text: 'Warte auf deine Hand …', tone: 'busy' };
      if (hs === 'nocam') return { text: 'Die Kamera ist aus. Du kannst trotzdem weitermachen.', tone: 'warn' };
      if (hs === 'off') return { text: 'Die Handsteuerung ist ausgeschaltet.', tone: 'warn' };
      return { text: 'Die Handerkennung ist hier nicht verfügbar.', tone: 'warn' };
    },
    extra: (t) => {
      const out = [];
      if (!settings.get('cameraOn')) out.push(t.button('Kamera einschalten', 'camera', () => settings.set('cameraOn', true)));
      else if (!settings.get('handControl')) out.push(t.button('Handsteuerung an', 'hand', () => settings.set('handControl', true)));
      return out;
    },
    enter: (t) => {
      const check = () => {
        t.renderLive();
        if (status.get('hand') === 'visible') t.complete();
      };
      check();
      return [status.on('change:hand', check), settings.on('change', () => t.renderExtra())];
    },
  },
  {
    id: 'click',
    title: 'Tippen mit zwei Fingern',
    text: 'Führe den Cursor zu einer Kugel: In der Nähe springt er von selbst darauf. Dann tippe Daumen und Zeigefinger kurz zusammen.',
    alt: { mouse: 'Mit der Maus: einfach anklicken.', touch: 'Mit Touch: einfach antippen.' },
    art: () => handSVG('pinch'),
    hot: '#ffd60a',
    gesture: 'pinch',
    practice: (t) => {
      const colors = [['#ffe680', '#ff9f0a'], ['#9fe7ff', '#0a84ff'], ['#ffb3d1', '#ff375f']];
      t.orbsLeft = colors.length;
      const box = h('div.tut-orbs');
      colors.forEach(([a, b], i) => {
        const o = h('button.tut-orb', { 'aria-label': `Kugel ${i + 1} antippen`, html: orbSVG(a, b) });
        o.style.animationDelay = i * 0.35 + 's';
        o.addEventListener('click', () => {
          if (o.classList.contains('pop')) return;
          o.classList.add('pop');
          o.disabled = true;
          sfx.play('pop', true);
          if (--t.orbsLeft === 0) t.complete();
          else t.renderLive();
        });
        box.append(o);
      });
      return box;
    },
    live: (t) => ({ text: t.orbsLeft >= 3 ? 'Tippe alle drei Kugeln an' : t.orbsLeft === 1 ? 'Noch eine Kugel' : `Noch ${t.orbsLeft} Kugeln`, tone: '' }),
  },
  {
    id: 'menu',
    title: 'Das Menü öffnen',
    text: 'Halte Daumen und Mittelfinger zusammen: Das Menü öffnet sich als Halbkreis um deinen Finger. Mit allen Apps, Schaltern und offenen Fenstern.',
    alt: { mouse: 'Mit der Maus: Rechtsklick oder Leertaste.', touch: 'Mit Touch: lange auf den Hintergrund drücken.' },
    art: () => handSVG('mpinch'),
    hot: '#bf5af2',
    gesture: 'mpinch',
    enter: (t) => [t.ctx.events.on('wheel:open', () => t.complete())],
  },
  {
    id: 'pick',
    title: 'Eine App auswählen',
    text: 'Halte die Finger zusammen und bewege die Hand in Richtung einer App. Am Rand dreht sich das Rad weiter. Lass los, um sie zu öffnen, zum Beispiel Notizen.',
    alt: { mouse: 'Mit der Maus: Menü öffnen und eine App anklicken. Mausrad oder Pfeiltasten blättern.', touch: 'Mit Touch: lange drücken, auf eine App ziehen und loslassen.' },
    art: () => handSVG('mpinch', { extra: 'swipe' }),
    hot: '#bf5af2',
    enter: (t) => [t.ctx.events.on('wheel:select', () => t.complete())],
  },
  {
    id: 'grab',
    title: 'Greifen mit der Faust',
    text: 'Mach über einem Fenster eine Faust und bewege sie: Das Fenster folgt dir. Näher zur Kamera macht es größer, weiter weg kleiner.',
    alt: { mouse: 'Mit der Maus: an der Titelleiste oder der Leiste unter dem Fenster ziehen.', touch: 'Mit Touch: an der Titelleiste oder der Leiste unter dem Fenster ziehen.' },
    art: () => handSVG('fist'),
    hot: '#30d158',
    gesture: 'fist',
    extra: (t) => (t.ctx.wm.windows.length ? [] : [t.button('Notizen öffnen', 'note', () => t.ctx.apps.open('notes'))]),
    enter: (t) => {
      let grabbed = false;
      return [
        t.ctx.events.on('grab', (on, what) => {
          if (on && what === 'window') grabbed = true;
          else if (!on && grabbed) t.complete();
        }),
        t.ctx.wm.on('change', () => t.renderExtra()),
      ];
    },
  },
  {
    id: 'swipe',
    title: 'Wischen',
    text: 'Wische mit der offenen Hand schnell nach links oder rechts: Das nächste Fenster kommt nach vorn. In Fotos blätterst du so durch deine Bilder.',
    alt: { mouse: 'Mit der Maus: Menü öffnen und unten auf ein Fenster klicken.', touch: 'Mit Touch: Menü öffnen und unten auf ein Fenster tippen.' },
    art: () => handSVG('palm', { extra: 'swipe' }),
    hot: '#64d2ff',
    gesture: 'swipe',
    swipe: true,
  },
  {
    id: 'palm',
    title: 'Offene Hand: zurück',
    text: 'Halte die offene Hand still, bis der Kreis voll ist: Das vordere Fenster schließt sich. So schließt du auch das Menü und den Assistenten.',
    alt: { mouse: 'Mit der Maus: das × unter dem Fenster oder die Taste Esc.', touch: 'Mit Touch: das × unter dem Fenster.' },
    art: () => handSVG('palm', { extra: 'hold' }),
    hot: '#ff9f0a',
    gesture: 'palm',
    hold: 'palm',
  },
  {
    id: 'thumbs',
    title: 'Daumen hoch: bestätigen',
    text: 'Halte den Daumen hoch: INFINITI drückt den leuchtenden Hauptknopf. Probier es gleich hier aus, mit „Weiter“.',
    alt: { mouse: 'Mit der Maus: einfach auf „Weiter“ klicken.', touch: 'Mit Touch: einfach auf „Weiter“ tippen.' },
    art: () => handSVG('thumbsUp', { extra: 'hold' }),
    hot: '#30d158',
    primary: 'Weiter',
  },
  {
    id: 'photo',
    title: 'Victory-Zeichen: Foto',
    text: 'Zeig das Victory-Zeichen und halte es kurz: INFINITI macht ein Foto, mit allem, was du gerade siehst.',
    alt: { mouse: 'Ohne Geste: in der App Fotos auf den Auslöser.', touch: 'Ohne Geste: in der App Fotos auf den Auslöser.' },
    art: () => handSVG('victory', { extra: 'hold' }),
    hot: '#ff375f',
    gesture: 'victory',
    hold: 'victory',
  },
  {
    id: 'studio',
    title: '3D-Objekte greifen',
    text: 'Im 3D Studio greifst du Objekte mit der Faust. Bewege die Faust zum Verschieben und dreh dein Handgelenk, um das Objekt zu drehen.',
    alt: { mouse: 'Mit der Maus: Objekt anklicken und ziehen. Das Mausrad zoomt.', touch: 'Mit Touch: Objekt antippen und ziehen. Mit zwei Fingern drehst und skalierst du es.' },
    art: () => handSVG('fist'),
    hot: '#ff453a',
    extra: (t) => (t.ctx.wm.immersive?.app === 'studio' ? [] : [t.button('3D Studio öffnen', 'cube', () => t.openStudio())]),
    enter: (t) => [
      t.ctx.events.on('grab', (on, what) => !on && what === 'studio' && t.complete()),
      t.ctx.wm.on('change', () => t.renderExtra()),
    ],
  },
  {
    id: 'zoom',
    title: 'Zwei Hände',
    text: 'Tippe mit beiden Händen Daumen und Zeigefinger zusammen und zieh sie auseinander: Fenster und Objekte werden größer. Drehen geht genauso.',
    alt: { mouse: 'Ohne Hände: Fenster an der Ecke unten rechts größer ziehen.', touch: 'Mit Touch: zwei Finger auf ein Fenster oder Objekt legen und auseinanderziehen oder drehen.' },
    art: () => twoHandsSVG(),
    hot: '#64d2ff',
    gesture: 'zoom',
    enter: (t) => [t.ctx.events.on('zoom', () => t.complete())],
  },
  {
    id: 'assistant',
    title: 'Dein Assistent',
    text: 'Sag „Infiniti“ oder klatsche zweimal: INFINITI hört immer zu. Frag zum Beispiel „Mach drei blaue Kugeln“ oder „Timer fünf Minuten“.',
    alt: { mouse: 'Mit der Tastatur: Taste A. Oder im Menü: Assistent.', touch: 'Mit Touch: mit zwei Fingern gleichzeitig tippen. Oder im Menü: Assistent.' },
    art: () => orbSVG('#d7dcff', '#7c6bff'),
    hot: '#a5b4ff',
    live: () => {
      const l = status.get('listen');
      if (l === 'on') return { text: 'Ich höre zu …', tone: 'ok' };
      if (l === 'unsupported') return { text: 'Spracherkennung gibt es in diesem Browser nicht (Chrome oder Edge nutzen). Klatschen und Tippen gehen trotzdem.', tone: 'warn' };
      if (l === 'blocked') return { text: 'Das Mikrofon ist blockiert. Erlaube es in der Adressleiste.', tone: 'warn' };
      if (l === 'off') return { text: 'Zuhören ist ausgeschaltet.', tone: 'warn' };
      return { text: 'Einmal klicken oder tippen, dann höre ich zu.', tone: 'busy' };
    },
    extra: (t) => [t.button('Assistent öffnen', 'sparkle', () => t.ctx.assistant.open({ via: 'tutorial', fromClick: true }))],
    enter: (t) => [t.ctx.events.on('assistant:open', () => t.complete()), status.on('change:listen', () => t.renderLive())],
  },
  {
    id: 'claude',
    title: 'Claude verbinden',
    text: 'Verbinde Claude in den Einstellungen. Dann beantwortet INFINITI jede Frage und kann sich mit „Anpassen“ sogar selbst verändern, zum Beispiel: „Mach die App lila“.',
    alt: { mouse: 'Du kannst das auch später machen: Menü → Einstellungen → Claude.', touch: 'Du kannst das auch später machen: Menü → Einstellungen → Claude.' },
    art: () => orbSVG('#ffd7c2', '#ff7a50'),
    hot: '#ff7a50',
    live: () => (ai.connected ? { text: 'Claude ist verbunden', tone: 'ok' } : { text: 'Noch nicht verbunden', tone: '' }),
    extra: (t) => (ai.connected ? [] : [t.button('Claude verbinden', 'link', () => t.ctx.apps.open('settings', null, { section: 'claude' }))]),
    enter: (t) => [
      status.on('change:claude', () => {
        t.renderLive();
        t.renderExtra();
      }),
    ],
  },
  {
    id: 'done',
    title: 'Fertig!',
    text: 'Du kennst jetzt alles Wichtige. In der App „Gesten“ übst du jede Geste in Ruhe, und das Tutorial findest du jederzeit im Menü.',
    art: () => orbSVG('#c8ffd8', '#30d158'),
    hot: '#30d158',
    primary: 'Los geht’s',
    extra: (t) => [t.button('Gesten üben', 'hand', () => {
      t.finish();
      t.ctx.apps.open('gestures');
    })],
    final: true,
  },
];

class Tutorial {
  constructor() {
    this.active = false;
    this.i = -1;
    this.offs = [];
    this.welcomeEl = null;
  }

  /** True while the welcome screen covers everything. */
  get blocking() {
    return !!this.welcomeEl;
  }

  init(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.countEl = h('div.tut-count');
    this.dots = h('div.tut-dots', ...STEPS.map(() => h('i')));
    this.xBtn = h('button.tut-x', { 'aria-label': 'Tutorial beenden', title: 'Tutorial beenden', html: ic.close });
    this.body = h('div.tut-body');
    this.skipBtn = h('button.btn.s.lq.tut-skip', { text: 'Überspringen' });
    this.extraEl = h('div.tut-extra');
    this.nextBtn = h('button.btn.s.primary.tut-next', { 'data-primary': '' }, h('span', { text: 'Weiter' }));
    this.card = h('div.tut-card.glass', { role: 'dialog', 'aria-label': 'Tutorial' },
      h('div.tut-top', this.countEl, this.dots, this.xBtn),
      this.body,
      h('div.tut-foot', this.skipBtn, this.extraEl, this.nextBtn));
    this.el = h('div#tut', { hidden: true }, this.card);
    root.append(this.el);

    this.xBtn.addEventListener('click', () => this.stop());
    this.skipBtn.addEventListener('click', () => this.next());
    this.nextBtn.addEventListener('click', () => (STEPS[this.i]?.final ? this.finish() : this.next()));
    // keep the card out of the way of the menu and the assistant
    ctx.events.on('wheel:open', () => this.el.classList.add('wheel'));
    ctx.events.on('wheel:close', () => this.el.classList.remove('wheel'));
    ctx.events.on('assistant:open', () => this.el.classList.add('under'));
    ctx.events.on('assistant:close', () => {
      this.el.classList.remove('under');
      if (this.waitAssistant) {
        this.waitAssistant = false;
        setTimeout(() => this.active && this.next(), 500);
      }
    });
    status.on('change:handProgress', () => this.active && STEPS[this.i]?.id === 'hand' && this.renderLive());
  }

  // ------------------------------------------------------------ welcome screen
  welcome({ onStart }) {
    if (this.welcomeEl) return;
    const path = (cls) => `<path class="${cls}" d="${INFINITY_PATH}" pathLength="300"/>`;
    const logo = h('div.tw-logo', {
      html: `<svg viewBox="0 0 120 60" aria-hidden="true"><defs><linearGradient id="twg" x1="0" x2="1"><stop offset="0" stop-color="#64d2ff"/><stop offset=".5" stop-color="#bf5af2"/><stop offset="1" stop-color="#ff375f"/></linearGradient></defs>${path('tw-base')}${path('tw-run')}${path('tw-run tw-run2')}</svg>`,
    });
    const feat = (icon, title, text) => h('div.tw-f', h('span.tw-fi', { html: ic[icon] }), h('div', h('b', { text: title }), h('small', { text })));
    const go = h('button.btn.l.primary.tw-go', { 'data-primary': '' }, h('span', { text: 'Tutorial starten' }));
    go.insertAdjacentHTML('beforeend', ic.chevR);
    const skip = h('button.btn.l.lq.tw-skip', { text: 'Ohne Tutorial loslegen' });
    const el = h('div.tut-welcome', { role: 'dialog', 'aria-label': 'Willkommen bei INFINITI' },
      h('div.tw-glow', h('i'), h('i'), h('i')),
      h('div.tw-content',
        logo,
        h('h1.tw-title', { text: 'INFINITI' }),
        h('p.tw-sub', { text: 'Die Kamera ist dein Bildschirm. Steuere alles mit deinen Händen, deiner Stimme oder per Touch.' }),
        h('div.tw-feats',
          feat('hand', 'Handgesten', 'Zeigen, tippen, greifen'),
          feat('mic', 'Immer bereit', '„Infiniti“ oder zweimal klatschen'),
          feat('sparkle', 'Mit Claude', 'Fragen und die App verändern')),
        h('div.tw-btns', go, skip),
        h('p.tw-note', { html: `${ic.lock}<span>Gleich fragt der Browser nach Kamera und Mikrofon. Bild und Ton werden nur auf diesem Gerät verarbeitet.</span>` })));
    this.welcomeEl = el;
    this.root.append(el);
    this.ctx.input.invalidate();
    const finish = (withTutorial) => {
      if (!this.welcomeEl) return;
      this.welcomeEl = null;
      el.classList.add('out');
      sfx.play('select');
      setTimeout(() => el.remove(), 900);
      this.ctx.input.invalidate();
      onStart?.(withTutorial);
    };
    go.addEventListener('click', () => finish(true));
    skip.addEventListener('click', () => finish(false));
    requestAnimationFrame(() => el.classList.add('in'));
  }

  // ------------------------------------------------------------ the tour
  start() {
    if (this.blocking) return;
    const { assistant } = this.ctx;
    if (assistant.isOpen) assistant.close();
    this._exit?.cancel?.();
    this._exit = null;
    if (this.active) {
      this.go(0);
      return;
    }
    this.active = true;
    this.el.hidden = false;
    this.el.classList.remove('out');
    springAnimate(this.card, [{ opacity: 0, transform: 'translateY(40px) scale(0.9)', filter: 'blur(10px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { stiffness: 220, damping: 22 });
    this.go(0);
    this.ctx.input.invalidate();
  }

  go(i) {
    this._leave();
    this.i = Math.max(0, Math.min(STEPS.length - 1, i));
    this.doneStep = false;
    this.waitAssistant = false;
    const s = STEPS[this.i];
    this.countEl.textContent = `${this.i + 1} von ${STEPS.length}`;
    [...this.dots.children].forEach((d, k) => {
      d.classList.toggle('on', k === this.i);
      d.classList.toggle('past', k < this.i);
    });
    this.nextBtn.firstElementChild.textContent = s.primary || 'Weiter';
    this.skipBtn.hidden = !!s.final;

    this.liveEl = h('div.tut-live');
    this.artEl = h('div.tut-art', { html: s.art() });
    this.card.style.setProperty('--hot', s.hot || 'var(--accent)');
    const txt = h('div.tut-txt',
      h('h3.tut-title', { text: s.title }),
      h('p.tut-text', { text: s.text }),
      s.alt ? h('p.tut-alt', { html: (coarsePointer ? ic.touch : ic.pointer) + `<span></span>` }) : null,
      this.liveEl);
    if (s.alt) txt.querySelector('.tut-alt span').textContent = alt(s.alt);
    const content = h('div.tut-content', this.artEl, txt);
    const practice = s.practice ? h('div.tut-practice', s.practice(this)) : null;
    const page = h('div.tut-page', content, practice);

    const old = this.body.querySelector('.tut-page:not(.leaving)');
    const oldH = this.body.offsetHeight;
    if (old) {
      old.classList.add('leaving');
      done(easeAnimate(old, [{ opacity: 1, transform: 'none', filter: 'blur(0px)' }, { opacity: 0, transform: 'translateX(-28px)', filter: 'blur(6px)' }], { duration: 220 })).then(() => old.remove());
    }
    this.body.append(page);
    // the card grows or shrinks smoothly to the new content
    const newH = this.body.offsetHeight;
    if (old && oldH && Math.abs(newH - oldH) > 2) {
      springAnimate(this.body, [{ height: oldH + 'px' }, { height: newH + 'px' }], { stiffness: 240, damping: 28 });
    }
    springAnimate(page, [{ opacity: 0, transform: 'translateX(34px)', filter: 'blur(8px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { stiffness: 230, damping: 24, delay: old ? 90 : 0, fill: 'backwards' });
    springAnimate(this.artEl, [{ transform: 'scale(0.7) rotate(-8deg)' }, { transform: 'none' }], { stiffness: 260, damping: 16, delay: old ? 140 : 60, fill: 'backwards' });

    this.renderLive();
    this.renderExtra();
    this.offs = s.enter?.(this) || [];
    this.ctx.input.invalidate();
    if (this.i > 0) sfx.play('tick');
  }

  _leave() {
    for (const off of this.offs) {
      try {
        off?.();
      } catch {}
    }
    this.offs = [];
    clearTimeout(this.nextT);
  }

  /** Small action button for a step (e.g. "3D Studio öffnen"). */
  button(text, icon, fn) {
    const b = h('button.btn.s.lq');
    if (icon) b.insertAdjacentHTML('afterbegin', ic[icon] || '');
    b.append(h('span', { text }));
    b.addEventListener('click', fn);
    return b;
  }

  renderLive() {
    const s = STEPS[this.i];
    if (!s || !this.liveEl) return;
    if (this.doneStep) return;
    const l = s.live?.(this);
    this.liveEl.className = 'tut-live' + (l?.tone ? ' ' + l.tone : '');
    this.liveEl.hidden = !l;
    if (l) this.liveEl.innerHTML = (l.tone === 'ok' ? ic.check : l.tone === 'warn' ? ic.info : l.tone === 'busy' ? '<span class="tut-spin"></span>' : '') + `<span></span>`;
    if (l) this.liveEl.lastElementChild.textContent = l.text;
  }

  renderExtra() {
    const s = STEPS[this.i];
    if (!s) return;
    const items = s.extra?.(this) || [];
    this.extraEl.replaceChildren(...items);
    this.ctx.input.invalidate();
  }

  /** The user did what the step asked: celebrate briefly and move on. */
  complete() {
    if (!this.active || this.doneStep) return;
    this.doneStep = true;
    const s = STEPS[this.i];
    sfx.play('done', true);
    try {
      navigator.vibrate?.(12);
    } catch {}
    this.card.classList.add('success');
    setTimeout(() => this.card.classList.remove('success'), 900);
    this.artEl.classList.add('done');
    this.artEl.insertAdjacentHTML('beforeend', `<span class="tut-check">${ic.check}</span>`);
    this.liveEl.hidden = false;
    this.liveEl.className = 'tut-live ok';
    this.liveEl.innerHTML = ic.check + '<span>Geschafft!</span>';
    // done with the hand (not mouse or touch): mark the gesture as practised in the gesture guide
    if (s.gesture && this.ctx.input.handActive) {
      const seen = new Set(store.get('gest.seen', []) || []);
      seen.add(s.gesture);
      store.set('gest.seen', [...seen]);
    }
    if (this.ctx.assistant.isOpen) {
      this.waitAssistant = true;
      return;
    }
    const at = this.i;
    this.nextT = setTimeout(() => this.active && this.i === at && this.next(), 1150);
  }

  next() {
    if (!this.active) return;
    if (this.i >= STEPS.length - 1) return this.finish();
    this.go(this.i + 1);
  }

  /** Close the tour. finished: reached the end (otherwise it was cancelled). */
  stop(finished = false) {
    if (!this.active) return;
    this._leave();
    this.active = false;
    this.i = -1;
    settings.set('tutorialDone', true);
    const a = (this._exit = easeAnimate(this.card, [{ opacity: 1, transform: 'none', filter: 'blur(0px)' }, { opacity: 0, transform: 'translateY(30px) scale(0.92)', filter: 'blur(8px)' }], { duration: 300 }));
    done(a).then(() => {
      if (this.active || this._exit !== a) return;
      this.el.hidden = true;
      this.body.replaceChildren();
      a.cancel?.();
      this._exit = null;
    });
    this.ctx.input.invalidate();
    if (!finished) toast('Tutorial beendet. Du findest es jederzeit im Menü.', { icon: 'info' });
  }

  finish() {
    this.stop(true);
    toast('Viel Spaß mit INFINITI!', { icon: 'star' });
  }

  // ------------------------------------------------------------ hooks from main.js (true = consumed)
  onHold(kind) {
    if (this.blocking) return true;
    const s = this.active && STEPS[this.i];
    if (s?.hold === kind) this.complete();
    return false;
  }

  onSwipe() {
    if (this.blocking) return true;
    const s = this.active && STEPS[this.i];
    if (s?.swipe) this.complete();
    return false;
  }

  onEscape() {
    if (this.blocking) return true;
    if (!this.active) return false;
    this.stop();
    return true;
  }

  async openStudio() {
    const w = await this.ctx.apps.open('studio');
    if (!w) return;
    const mod = await import('../apps/studio.js');
    if (mod.active && !mod.active.count) mod.active.add('cube', '#ff453a', 1);
  }
}

export const tutorial = new Tutorial();
