// Notes storage (localStorage), shared by the Notes app and the assistant.
import { Emitter, uid } from '../core/util.js';
import { store } from '../core/store.js';

class Notes extends Emitter {
  constructor() {
    super();
    this.items = (store.get('notes', []) || []).filter((n) => n && typeof n.text === 'string');
    if (!store.get('notesSeeded', false) && !this.items.length) {
      this.items.push({
        id: uid('n'),
        text: 'Willkommen bei INFINITI\nSag „Infiniti, neue Notiz …“, um etwas zu notieren, oder tippe hier einfach los.',
        c: Date.now(),
        t: Date.now(),
      });
      store.set('notesSeeded', true);
      this._save();
    }
  }
  _save() {
    store.set('notes', this.items);
    this.emit('change');
  }
  list() {
    return [...this.items].sort((a, b) => b.t - a.t);
  }
  get(id) {
    return this.items.find((n) => n.id === id) || null;
  }
  add(text = '') {
    const n = { id: uid('n'), text: String(text), c: Date.now(), t: Date.now() };
    this.items.push(n);
    this._save();
    return n;
  }
  update(id, text) {
    const n = this.get(id);
    if (!n || n.text === text) return;
    n.text = String(text);
    n.t = Date.now();
    this._save();
  }
  remove(id) {
    const i = this.items.findIndex((n) => n.id === id);
    if (i < 0) return null;
    const [n] = this.items.splice(i, 1);
    this._save();
    return n;
  }
  restore(n) {
    if (!n || this.get(n.id)) return;
    this.items.push(n);
    this._save();
  }
}

export const notes = new Notes();

export function noteTitle(n) {
  const first = (n.text || '').split('\n').find((l) => l.trim()) || 'Neue Notiz';
  return first.trim().slice(0, 80);
}
export function notePreview(n) {
  const lines = (n.text || '').split('\n').filter((l) => l.trim());
  return (lines[1] || '').trim().slice(0, 120);
}
