// All apps of the wheel, the shared context they get, and opening them.
import { Emitter } from '../core/util.js';
import { appTile } from '../ui/icons.js';
import { wm } from '../ui/windows.js';
import { toast } from '../ui/toast.js';

export const BUILTIN = [
  { id: 'photos', name: 'Fotos', color: '#ff375f', hint: 'Aufnehmen und ansehen', words: ['fotos', 'foto app', 'galerie', 'bilder'], load: () => import('./photos.js') },
  { id: 'draw', name: 'Zeichnen', color: '#ff9f0a', hint: 'In die Luft malen', words: ['zeichnen', 'malen', 'zeichnung', 'mal app'], load: () => import('./draw.js') },
  { id: 'studio', name: '3D Studio', color: '#ff453a', hint: 'Formen erschaffen und greifen', words: ['3d studio', '3d', 'studio', 'drei d'], load: () => import('./studio.js') },
  { id: 'assistant', name: 'Assistent', color: '#a5b4ff', hint: 'Frag INFINITI', words: ['assistent', 'assistentin', 'ki', 'claude'] },
  { id: 'music', name: 'Musik', color: '#0a84ff', hint: 'Pads, Beats und Theremin', words: ['musik', 'music', 'drums', 'schlagzeug', 'theremin', 'beats'], load: () => import('./music.js') },
  { id: 'notes', name: 'Notizen', color: '#ffd60a', hint: 'Schreiben und diktieren', words: ['notizen', 'notizblock', 'notes'], load: () => import('./notes.js') },
  { id: 'timer', name: 'Timer', color: '#30d158', hint: 'Timer und Stoppuhr', words: ['timer', 'stoppuhr', 'countdown'], load: () => import('./timer.js') },
  { id: 'gestures', name: 'Gesten', color: '#64d2ff', hint: 'Alle Handgesten üben', words: ['gesten', 'handgesten', 'handsteuerung'], load: () => import('./gestureguide.js') },
  { id: 'customize', name: 'Anpassen', color: '#ff7a50', hint: 'INFINITI mit Claude verändern', words: ['anpassen', 'mods', 'erweiterungen', 'veraendern'], load: () => import('./customize.js') },
  { id: 'settings', name: 'Einstellungen', color: '#aeaeb2', hint: 'Claude, Kamera, Stimme', words: ['einstellungen', 'optionen', 'settings'], load: () => import('./settings.js') },
  { id: 'tutorial', name: 'Tutorial', color: '#5ac8fa', hint: 'Alles Schritt für Schritt', words: ['tutorial', 'einfuehrung', 'anleitung', 'hilfe'] },
];

class Registry extends Emitter {
  constructor() {
    super();
    this.custom = new Map(); // apps registered by modifications
    this.launchers = {}; // id -> fn(from, opts) for non-window apps (assistant, tutorial)
    this.ctx = null;
  }

  setContext(ctx) {
    this.ctx = ctx;
  }

  all() {
    return [...BUILTIN, ...this.custom.values()];
  }

  get(id) {
    return BUILTIN.find((a) => a.id === id) || this.custom.get(id) || null;
  }

  register(app) {
    this.custom.set(app.id, app);
    this.emit('change');
  }

  unregister(id) {
    if (!this.custom.delete(id)) return;
    wm.close(id);
    this.emit('change');
  }

  /** Words the assistant can use to refer to apps. */
  vocab() {
    return this.all().map((a) => ({ id: a.id, name: a.name, words: [a.name, ...(a.words || [])] }));
  }

  /** Open (or focus) an app. from: DOMRect of the tile that was chosen. */
  async open(id, from = null, opts = {}) {
    const app = this.get(id);
    if (!app) return null;
    if (this.launchers[id]) return this.launchers[id](from, opts);
    const existing = wm.get(id);
    if (existing) {
      wm.focus(existing, true);
      existing.pulse();
      existing.spec.onReopen?.(existing, opts);
      return existing;
    }
    let mod;
    try {
      mod = app.load ? await app.load() : app.module;
    } catch (e) {
      console.error('[apps] load failed', id, e);
      toast('Die App konnte nicht geladen werden. Prüfe die Internetverbindung.', { icon: 'info' });
      return null;
    }
    const spec = mod.spec || {};
    return wm.open({
      app: id,
      title: app.name,
      color: app.color,
      tile: appTile(id, app.color, app.glyph),
      from,
      ...spec,
      build: (win) => mod.build(win, this.ctx, opts),
      onReopen: mod.onReopen,
    });
  }
}

export const apps = new Registry();
