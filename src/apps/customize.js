// Anpassen: describe a change, Claude writes it, you check and install it.
import { h } from '../core/util.js';
import { mods, MOD_GUIDE } from '../core/mods.js';
import { settings } from '../core/store.js';
import { ic } from '../ui/icons.js';
import { btn, toggle, roundBtn } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { sfx } from '../ui/sfx.js';
import { springAnimate } from '../ui/anim.js';
import { ai } from '../assistant/ai.js';

export const spec = { w: 720, h: 700, minW: 360, minH: 480 };

const EXAMPLES = [
  'Mach die Akzentfarbe lila und die Fenster noch runder',
  'Neue App „Würfel“: tippen würfelt zwei Würfel mit Animation',
  'Zeig oben links eine große, schlichte Uhr',
  'Neue App „Pomodoro“: 25 Minuten Fokus, 5 Minuten Pause',
  'Wenn ich zweimal wische, soll Konfetti fliegen',
];

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    summary: { type: 'string' },
    css: { type: 'string' },
    js: { type: 'string' },
  },
  required: ['name', 'summary', 'css', 'js'],
  additionalProperties: false,
};

function buildPrompt(wish, base) {
  const others = mods.list.filter((m) => !base || m.id !== base.id).map((m) => `- ${m.name}: ${m.summary}${m.enabled ? '' : ' (aus)'}`).join('\n');
  return [
    MOD_GUIDE,
    others ? '\nAlready installed modifications (do not break them):\n' + others : '',
    base ? `\nChange this existing modification instead of starting from scratch. Return the complete new version.\nname: ${base.name}\nsummary: ${base.summary}\ncss:\n${base.css}\njs:\n${base.js}` : '',
    `\nThe user's wish (German): """${wish}"""`,
  ].join('\n');
}

export function build(win, ctx, opts = {}) {
  let busy = null; // AbortController while Claude writes
  let draft = null; // generated modification waiting for confirmation
  let base = null; // modification being changed

  // ---------- composer ----------
  const field = h('textarea.field', { rows: '3', placeholder: 'Was soll INFINITI anders machen? Zum Beispiel: „Neue App, die mir jeden Tag ein Zitat zeigt“', 'aria-label': 'Wunsch' });
  const baseTag = h('div.cz-base', { hidden: true });
  const chips = h('div.cz-chips', ...EXAMPLES.map((t) => {
    const c = h('button.chip.lq', { text: t });
    c.addEventListener('click', () => {
      field.value = t;
      field.focus({ preventScroll: true });
    });
    return c;
  }));
  const go = btn('Mit Claude erstellen', () => generate(), 'primary', 'wand');
  go.setAttribute('data-primary', '');
  const connect = btn('Claude verbinden', () => ctx.apps.open('settings', null, { section: 'claude' }), 'lq', 'link');
  const progress = h('div.cz-progress', { hidden: true });
  const composer = h('div.cz-card.group', baseTag, field, chips, h('div.se-btns', go, connect), progress);

  // ---------- preview ----------
  const preview = h('div.cz-preview.group', { hidden: true });

  // ---------- installed ----------
  const list = h('div.group.cz-list');
  const safeNote = h('p.se-note.warn', { hidden: true, text: 'Sicherer Modus (#safe): Anpassungen werden gerade nicht ausgeführt. Lade die Seite ohne #safe neu, um sie wieder zu nutzen.' });
  const offAll = btn('Alle ausschalten', () => {
    mods.disableAll();
    toast('Alle Anpassungen sind aus.', { icon: 'check' });
  }, 'lq s', 'close');

  const root = h('div.cz.scroll',
    h('div.cz-hero',
      h('span.cz-hero-ico', { html: ic.wand }),
      h('div', h('b', { text: 'INFINITI mit Claude verändern' }), h('small', { text: 'Beschreibe eine Änderung oder eine neue App. Claude schreibt den Code, du prüfst und installierst ihn.' })),
    ),
    composer,
    preview,
    h('div.cz-head', h('div.h-sec', { text: 'Deine Anpassungen' }), offAll),
    safeNote,
    list,
    h('p.se-note.dim', { text: 'Anpassungen laufen direkt in dieser Seite. Installiere nur, was du verstehst und möchtest. Notfall: Seite mit #safe am Ende der Adresse öffnen.' }),
  );

  function renderComposer() {
    const connected = ai.connected;
    connect.hidden = connected;
    go.disabled = !!busy || !connected;
    field.disabled = !!busy;
    baseTag.hidden = !base;
    if (base) {
      baseTag.replaceChildren(h('span', { html: ic.wand }), h('span', { text: 'Ändere: ' + base.name }), roundBtn('close', 'Nicht mehr ändern', () => {
        base = null;
        renderComposer();
      }, 's'));
    }
    ctx.input.invalidate();
  }

  async function generate(text = null) {
    const wish = (text ?? field.value).trim();
    if (!wish) {
      field.focus({ preventScroll: true });
      springAnimate(field, [{ transform: 'translateX(-8px)' }, { transform: 'none' }], { stiffness: 600, damping: 12 });
      return;
    }
    if (!ai.connected) {
      toast('Verbinde zuerst Claude in den Einstellungen.', { icon: 'link' });
      return;
    }
    if (busy) return;
    field.value = wish;
    busy = new AbortController();
    draft = null;
    preview.hidden = true;
    const stopBtn = btn('Abbrechen', () => busy?.abort(), 'lq s', 'close');
    const label = h('span', { text: 'Claude schreibt die Anpassung …' });
    progress.replaceChildren(h('span.spinner'), label, stopBtn);
    progress.hidden = false;
    renderComposer();
    try {
      const out = await ai.json(buildPrompt(wish, base), SCHEMA, {
        signal: busy.signal,
        onText: (t) => (label.textContent = `Claude schreibt die Anpassung … ${(String(t).length / 1000).toFixed(1)}k Zeichen`),
      });
      if (!out || typeof out.js !== 'string' || typeof out.css !== 'string') throw new Error('Claude hat keine gültige Anpassung geliefert.');
      draft = { name: String(out.name || 'Anpassung').slice(0, 60), summary: String(out.summary || ''), css: out.css, js: out.js, replace: base?.id || null };
      showPreview();
      sfx.play('done');
    } catch (e) {
      toast(e?.message || 'Das hat nicht geklappt.', { icon: 'info', ms: 5000 });
      sfx.play('error');
    } finally {
      busy = null;
      progress.hidden = true;
      renderComposer();
    }
  }

  function showPreview() {
    const code = h('pre.cz-code', { hidden: true, text: (draft.css ? '/* CSS */\n' + draft.css + '\n\n' : '') + '// JavaScript\n' + draft.js });
    const codeBtn = btn('Code ansehen', () => {
      code.hidden = !code.hidden;
      codeBtn.querySelector('span:last-child').textContent = code.hidden ? 'Code ansehen' : 'Code ausblenden';
      ctx.input.invalidate();
    }, 'lq s', 'type');
    const install = btn(draft.replace ? 'Ersetzen' : 'Installieren', () => {
      const m = mods.add(draft, draft.replace);
      if (m) {
        toast(`„${m.name}“ ist aktiv.`, { icon: 'check' });
        sfx.play('select');
      }
      draft = null;
      base = null;
      field.value = '';
      preview.hidden = true;
      renderComposer();
      renderList();
    }, 'primary', 'check');
    install.setAttribute('data-primary', '');
    const discard = btn('Verwerfen', () => {
      draft = null;
      preview.hidden = true;
      ctx.input.invalidate();
    }, 'lq', 'trash');
    preview.replaceChildren(
      h('div.cz-pv-head', h('span.cz-pv-ico', { html: ic.sparkle }), h('div', h('b', { text: draft.name }), h('small', { text: draft.summary }))),
      h('div.se-btns', install, discard, codeBtn),
      code,
    );
    preview.hidden = false;
    springAnimate(preview, [{ opacity: 0, transform: 'translateY(14px) scale(0.97)' }, { opacity: 1, transform: 'none' }], { stiffness: 240, damping: 22 });
    preview.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    ctx.input.invalidate();
  }

  function renderList() {
    safeNote.hidden = !mods.safe;
    offAll.hidden = !mods.list.some((m) => m.enabled);
    if (!mods.list.length) {
      list.replaceChildren(h('div.cz-none', { text: 'Noch keine Anpassungen. Beschreibe oben deine erste Idee.' }));
    } else {
      list.replaceChildren(...mods.list.map((m) => {
        const tg = toggle({ checked: m.enabled, label: m.name + ' aktiv', onChange: (v) => mods.setEnabled(m.id, v) });
        const edit = roundBtn('wand', 'Mit Claude ändern', () => {
          base = m;
          field.value = '';
          field.placeholder = `Was soll sich an „${m.name}“ ändern?`;
          renderComposer();
          field.focus({ preventScroll: true });
          composer.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        }, 's');
        const del = roundBtn('trash', 'Löschen', () => {
          mods.remove(m.id);
          toast(`„${m.name}“ gelöscht`, { icon: 'trash' });
        }, 's');
        return h('div.row',
          h('span.ico', { style: { background: m.enabled ? '#ff7a50' : '#3a3a3c' }, html: ic.wand }),
          h('div.lbl', h('b', { text: m.name }), h('small', { text: m.error ? 'Fehler: ' + m.error : m.summary })),
          edit, del, tg,
        );
      }));
    }
    ctx.input.invalidate();
  }

  const offs = [mods.on('change', renderList), settings.on('change:apiKey', renderComposer), settings.on('change:claudeVia', renderComposer)];
  win.spec.onReopen = (w, o) => {
    if (o?.prompt) {
      field.value = o.prompt;
      if (o.auto) generate(o.prompt);
    }
  };
  win.onClose(() => {
    busy?.abort();
    offs.forEach((f) => f());
  });

  renderComposer();
  renderList();
  if (opts.prompt) {
    field.value = opts.prompt;
    if (opts.auto) setTimeout(() => generate(opts.prompt), 300);
  }
  return root;
}
