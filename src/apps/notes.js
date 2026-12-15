// Notizen: list and editor, autosave, dictation into the note.
import { h, debounce } from '../core/util.js';
import { inClaude, cap } from '../core/platform.js';
import { ic } from '../ui/icons.js';
import { roundBtn } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { notes, noteTitle, notePreview } from './notesdb.js';
import { voice } from '../assistant/voice.js';

export const spec = { w: 760, h: 560, minW: 340, minH: 320 };

const fmt = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function build(win, ctx, opts = {}) {
  let cur = opts.id ? notes.get(opts.id) : notes.list()[0] || null;
  let releaseDictation = null;

  const list = h('div.nt-list.scroll');
  const area = h('textarea.nt-text', { placeholder: 'Schreib etwas …', spellcheck: 'true', 'aria-label': 'Notiztext' });
  const empty = h('div.nt-empty', h('b', { text: 'Keine Notiz ausgewählt' }), h('small', { text: 'Tippe auf + für eine neue Notiz.' }));
  const meta = h('div.nt-meta');
  const back = roundBtn('chevL', 'Zurück zur Liste', () => root.classList.remove('editing'), 's');
  back.classList.add('nt-back');
  const editor = h('div.nt-ed', h('div.nt-edbar', back, meta), area, empty);
  const root = h('div.nt', list, editor);

  const add = roundBtn('plus', 'Neue Notiz', () => {
    const n = notes.add('');
    select(n.id);
    area.focus({ preventScroll: true });
  }, 's');
  const mic = roundBtn('mic', 'Diktieren', () => toggleDictation(), 's');
  const del = roundBtn('trash', 'Notiz löschen', () => {
    if (!cur) return;
    const removed = notes.remove(cur.id);
    cur = notes.list()[0] || null;
    render();
    toast('Notiz gelöscht', { icon: 'trash', action: { label: 'Rückgängig', fn: () => { notes.restore(removed); select(removed.id); } } });
  }, 's');
  win.addAction(add);
  win.addAction(mic);
  win.addAction(del);

  const save = debounce(() => cur && notes.update(cur.id, area.value), 350);
  area.addEventListener('input', () => {
    save();
    meta.textContent = 'Wird gespeichert …';
  });
  area.addEventListener('blur', () => cur && notes.update(cur.id, area.value));

  function select(id) {
    if (cur && area.value !== cur.text) notes.update(cur.id, area.value);
    cur = notes.get(id);
    root.classList.add('editing');
    render();
  }

  function render() {
    const items = notes.list();
    list.replaceChildren(
      ...items.map((n) => {
        const b = h('button.nt-item' + (cur?.id === n.id ? '.on' : ''), h('b', { text: noteTitle(n) }), h('small', h('span', { text: fmt.format(n.t) }), ' ', notePreview(n)));
        b.addEventListener('click', () => select(n.id));
        return b;
      }),
    );
    if (!items.length) list.append(h('div.nt-none', { text: 'Noch keine Notizen' }));
    const has = !!cur;
    area.hidden = !has;
    empty.hidden = has;
    if (has && document.activeElement !== area) area.value = cur.text;
    meta.textContent = has ? 'Bearbeitet ' + fmt.format(cur.t) : '';
    del.disabled = !has;
    ctx.input.invalidate();
  }

  // dictation: system speech recognition, or Claude's dictation inside claude.ai
  let dict = null;
  if (inClaude()) cap('dictation').then((d) => (dict = d));
  function insert(text) {
    if (!cur) cur = notes.add('');
    const v = area.value;
    const sep = v && !/\s$/.test(v) ? ' ' : '';
    area.value = v + sep + text;
    notes.update(cur.id, area.value);
    render();
  }
  function toggleDictation() {
    if (releaseDictation) return stopDictation();
    if (dict) {
      dict.onFinal?.(({ text }) => releaseDictation && insert(text));
      dict.onState?.(({ state }) => state === 'idle' && stopDictation());
      dict.start().catch(() => stopDictation());
      releaseDictation = () => dict.stop().catch(() => {});
    } else if (voice.supported && voice.state === 'on') {
      const rel = voice.capture((text, final) => {
        if (final && text) insert(text);
        meta.textContent = final ? 'Diktat läuft …' : '„' + text + '“';
      });
      releaseDictation = rel;
    } else {
      toast('Diktieren braucht das Mikrofon. Schalte „Zuhören“ im Kontrollzentrum ein.', { icon: 'micOff' });
      return;
    }
    mic.classList.add('on', 'accent');
    meta.textContent = 'Diktat läuft …';
  }
  function stopDictation() {
    const r = releaseDictation;
    releaseDictation = null;
    r?.();
    mic.classList.remove('on', 'accent');
    render();
  }

  const off = notes.on('change', () => document.activeElement !== area && render());
  win.onClose(() => {
    off();
    if (cur) notes.update(cur.id, area.value);
    stopDictation();
  });
  win.spec.onReopen = (w, o) => o?.id && select(o.id);
  if (cur) root.classList.add('editing');
  render();
  return root;
}
